/**
 * One sweep: the thing the whole extension exists to do (design.md D4,
 * tab-sweep.spec).
 *
 * Nothing in here persists anything about the
 * tabs it closes — only counts, via `storage.ts`.
 */
import { clearBadge, setClosedBadge } from './badge';
import { bookmarkAtRiskTabs } from './bookmarks';
import { api, capabilities, forgetClosed } from './platform';
import { bumpStats, getLastSweep, getSettings, setLastSweep } from './storage';
import type { SweepReason } from './types';

/** Caller-supplied context that never changes what a sweep closes. */
export interface SweepOptions {
  /**
   * The popup already ran "Bookmark all" in this popup session, so the sweep
   * record can say the tabs were saved first (design.md D12). Display-only.
   */
  alreadyBookmarked?: boolean;
}

/**
 * Narrows what a sweep closes. Only the startup settle pass (design.md D8)
 * passes one; every other sweep closes every tab in every normal window.
 */
export interface SweepScope {
  /**
   * The clean regular window the catch-up sweep left behind. It survives
   * whole — every tab in it is the user's, opened after the catch-up — and
   * only the *other* regular windows are swept: the ones session restore
   * materialised late. Private windows are left alone too, because session
   * restore never brings one back. If this window no longer exists the sweep
   * does nothing: closing everything would close the user's work instead.
   */
  cleanWindowId: number;
}

/** Outcome of a single sweep, for stats and the post-sweep badge. */
export interface SweepResult {
  /**
   * Number of tabs the sweep asked the browser to close.
   *
   * A tab that survives because it showed a `beforeunload` dialog is still
   * counted: the sweep is atomic from the user's perspective and is recorded as
   * completed either way (tab-sweep.spec "Sweep is atomic from the user's
   * perspective").
   */
  closed: number;
  /**
   * The regular window left clean — the one a {@link SweepScope} names on the
   * settle pass that follows a startup catch-up. Absent when the profile had
   * no regular window to keep.
   */
  cleanWindowId?: number | undefined;
}

/**
 * A normal window, narrowed to the fields the algorithm needs and with the
 * optionals resolved. `windows.getAll` types `id` and `tabs` as optional;
 * a window without an id cannot be operated on, so it is dropped up front.
 */
interface NormalWindow {
  id: number;
  focused: boolean;
  incognito: boolean;
  tabs: chrome.tabs.Tab[];
}

/**
 * Closes every tab in every normal window of this profile.
 *
 * Contract (tab-sweep.spec):
 *  - Enumerates only `windowTypes: ['normal']` — popup, PWA and devtools
 *    windows are out of scope. Private windows appear in the enumeration only
 *    when the user has granted private-browsing access, which is what makes the
 *    default "leave private alone" behaviour free.
 *  - Exactly one clean *regular* window survives, holding a single new-tab page
 *    — or the kept pinned tabs when `keepPinned` is on, with a new-tab page
 *    added only if there would otherwise be none.
 *  - With `keepPinned` on, pinned tabs are consolidated into the surviving
 *    window of their own context; pinned tabs never cross the private/regular
 *    boundary, and no new-tab page is ever created in a private window.
 *  - No exemption exists other than `keepPinned` — audible, grouped and
 *    discarded tabs are closed like any other, as are the extension's own pages.
 *
 * Side effects on completion: `lastSweep` and `stats` are written, the badge is
 * set to the closed count (the caller clears it within 60 s), and
 * `platform.forgetClosed()` is called so Firefox's recently-closed list does not
 * become the archive this extension refuses to keep.
 *
 * `reason` never changes which tabs are closed. It only decides bookkeeping:
 * `auto` advances `lastAutoCutoffId` (done by the caller), `manual` and
 * `settle` do not (design.md D3/D8). A `settle` pass folds its count into the
 * sweep it belongs to rather than recording a second sweep. What a sweep
 * closes is narrowed only by `scope`, which the settle pass passes to spare
 * the clean window the catch-up left (see {@link SweepScope}).
 *
 * Never rejects for a per-tab failure; rejects only if the tab enumeration
 * itself fails.
 */
export async function sweep(
  reason: SweepReason,
  options: SweepOptions = {},
  scope?: SweepScope,
): Promise<SweepResult> {
  const settings = await getSettings();
  const cleanWindowId = scope?.cleanWindowId;

  // A scoped sweep whose clean window is gone has nothing it may safely do:
  // without that window there is no telling restored tabs from the user's.
  if (cleanWindowId !== undefined) {
    const current = await enumerateNormalWindows();
    if (!current.some((window) => window.id === cleanWindowId && !window.incognito)) {
      return { closed: 0 };
    }
  }

  // The opt-in "Bookmark everything first" (design.md D12) runs before any tab
  // is touched, so the saved set is exactly the set about to be closed. A
  // bookmarking failure is logged, not fatal: the sweep stays unavoidable.
  // Without a bookmarks API (Safari) the settings page shows the option as
  // unavailable, so skipping it here is what the user was told would happen.
  let bookmarked = options.alreadyBookmarked === true;
  if (settings.autoBookmark && capabilities().bookmarks) {
    try {
      await bookmarkAtRiskTabs(settings.keepPinned, new Date(), { exceptWindowId: cleanWindowId });
      bookmarked = true;
    } catch (error) {
      console.warn('[zero-tabbox] auto-bookmark before the sweep failed', error);
    }
  }

  const windows = await enumerateNormalWindows();

  // Private and regular windows are two independent contexts: `tabs.move`
  // cannot cross the boundary, and the clean window is always a regular one.
  const regular = windows.filter((window) => !window.incognito);
  // A scoped sweep leaves private windows alone: none of them is restored.
  const priv = scope ? [] : windows.filter((window) => window.incognito);

  const regularPlan = await planContext(regular, settings.keepPinned, {
    allowNewTab: true,
    cleanWindowId,
  });
  const privatePlan = await planContext(priv, settings.keepPinned, { allowNewTab: false });
  const toClose = [...regularPlan.toClose, ...privatePlan.toClose];
  let leftClean = regularPlan.keepWindowId;

  // A private-only profile state would leave zero windows behind; keep the
  // browser alive with one regular window (tab-sweep.spec "one clean window").
  if (regular.length === 0 && toClose.length > 0) {
    leftClean = await createCleanWindow();
  }

  // Read before the removal: it bounds `forgetClosed` to the entries this
  // sweep creates, so tabs and windows the user closed by hand earlier stay in
  // the browser's recently-closed list.
  const removalStarted = Date.now();
  if (toClose.length > 0) {
    // One batch call: the browser completes it even if the background dies
    // mid-sweep, and a window whose last tab goes closes itself.
    try {
      await api.tabs.remove(toClose);
    } catch (error) {
      // `beforeunload` stragglers and tabs that vanished between enumeration
      // and removal both land here. The sweep still counts as completed.
      console.warn('[zero-tabbox] some tabs could not be closed', error);
    }
  }

  await record(reason, toClose.length, bookmarked);
  await forgetClosed(removalStarted);
  return { closed: toClose.length, cleanWindowId: leftClean };
}

/**
 * Whether any tab in a normal window was last activated in `[fromMs, toMs)` —
 * the evidence that decides whether a catch-up sweep has gone stale
 * (design.md D15).
 *
 * Tabs without `lastAccessed` (Chrome < 121) count as unused, which falls back
 * to sweeping.
 */
export async function tabUsedBetween(fromMs: number, toMs: number): Promise<boolean> {
  const windows = await enumerateNormalWindows();
  return windows.some((window) =>
    window.tabs.some((tab) => {
      const at: unknown = tab.lastAccessed;
      return typeof at === 'number' && at >= fromMs && at < toMs;
    }),
  );
}

/** Reads the normal windows of this profile, dropping any without an id. */
async function enumerateNormalWindows(): Promise<NormalWindow[]> {
  // Allow-list, not deny-list: the documented default filter is
  // ['normal', 'popup'], so omitting `windowTypes` would sweep popups.
  const windows = await api.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const normal: NormalWindow[] = [];
  for (const window of windows) {
    if (window.id === undefined || window.id === api.windows.WINDOW_ID_NONE) continue;
    normal.push({
      id: window.id,
      focused: window.focused,
      incognito: window.incognito,
      tabs: window.tabs ?? [],
    });
  }
  return normal;
}

/**
 * Plans (and performs the pinned-tab moves for) one context.
 *
 * With `cleanWindowId` (the scoped settle pass) that window is the
 * keep-window and every tab in it survives; otherwise the keep-window is
 * chosen by {@link chooseKeepWindow} and only its pinned tabs may survive.
 *
 * @returns the ids of the tabs to close in this context, and the window kept
 */
async function planContext(
  windows: NormalWindow[],
  keepPinned: boolean,
  options: { allowNewTab: boolean; cleanWindowId?: number | undefined },
): Promise<{ toClose: number[]; keepWindowId?: number }> {
  const keepWindow =
    options.cleanWindowId === undefined
      ? chooseKeepWindow(windows, keepPinned)
      : windows.find((window) => window.id === options.cleanWindowId);
  if (!keepWindow) return { toClose: [] };

  const kept = new Set<number>();
  for (const tab of keepWindow.tabs) {
    if (tab.id === undefined) continue;
    if (options.cleanWindowId !== undefined || (keepPinned && tab.pinned)) kept.add(tab.id);
  }
  if (keepPinned) {
    const strays = windows
      .filter((window) => window.id !== keepWindow.id)
      .flatMap((window) => window.tabs)
      .filter((tab) => tab.pinned && tab.id !== undefined);
    for (const id of await consolidatePinned(keepWindow, strays, countPinned(keepWindow))) {
      kept.add(id);
    }
  }

  // The new tab is created *before* the removal so the keep-window never drops
  // to zero tabs, which would close it and possibly exit the browser.
  if (options.allowNewTab && kept.size === 0) {
    await createNewTab(keepWindow.id);
  }

  const toClose: number[] = [];
  for (const window of windows) {
    for (const tab of window.tabs) {
      if (tab.id === undefined || kept.has(tab.id)) continue;
      toClose.push(tab.id);
    }
  }
  return { toClose, keepWindowId: keepWindow.id };
}

/**
 * The window that survives this context: with `keepPinned`, the one holding the
 * most pinned tabs (ties broken by focus, then enumeration order); otherwise
 * the focused window, else the first.
 */
function chooseKeepWindow(
  windows: NormalWindow[],
  keepPinned: boolean,
): NormalWindow | undefined {
  if (windows.length === 0) return undefined;
  let contenders = windows;
  if (keepPinned) {
    const most = Math.max(...windows.map(countPinned));
    contenders = windows.filter((window) => countPinned(window) === most);
  }
  return contenders.find((window) => window.focused) ?? contenders[0];
}

function countPinned(window: NormalWindow): number {
  return window.tabs.filter((tab) => tab.pinned).length;
}

/**
 * Moves pinned tabs from the other windows of a context into the keep-window,
 * re-asserting `pinned` afterwards.
 *
 * Two documented hazards drive the shape of this: moving a pinned tab to a
 * position after unpinned tabs fails *silently* (so the insert index is the end
 * of the pinned block, and the result is verified by re-query), and whether a
 * cross-window move preserves the pinned flag is not specified anywhere (so it
 * is re-asserted either way).
 *
 * @param pinnedInKeepWindow how many pinned tabs the keep-window already holds,
 *   i.e. the first index after its pinned block
 * @returns the ids that survive the sweep — the consolidated ones plus any that
 *   could not be moved, which stay pinned where they are
 */
async function consolidatePinned(
  keepWindow: NormalWindow,
  strays: chrome.tabs.Tab[],
  pinnedInKeepWindow: number,
): Promise<number[]> {
  const keptIds: number[] = [];
  let index = pinnedInKeepWindow;
  for (const tab of strays) {
    const id = tab.id;
    if (id === undefined) continue;
    keptIds.push(id);
    if (!(await moveInto(id, keepWindow.id, index)) && !(await moveInto(id, keepWindow.id, -1))) {
      // Kept where it is: the exemption outranks the one-window guarantee, so
      // the stray window survives holding it. Should not happen in practice.
      console.warn('[zero-tabbox] could not consolidate pinned tab', id);
      continue;
    }
    index += 1;
  }
  return keptIds;
}

/** One move attempt, verified by re-query because failures can be silent. */
async function moveInto(tabId: number, windowId: number, index: number): Promise<boolean> {
  try {
    await api.tabs.move(tabId, { windowId, index });
    await api.tabs.update(tabId, { pinned: true });
  } catch (error) {
    console.warn('[zero-tabbox] pinned-tab move failed', error);
  }
  try {
    const tab = await api.tabs.get(tabId);
    return tab.windowId === windowId;
  } catch {
    return false;
  }
}

/** The single new-tab page the surviving window is guaranteed to hold. */
async function createNewTab(windowId: number): Promise<void> {
  try {
    await api.tabs.create({ windowId, active: true });
  } catch (error) {
    console.warn('[zero-tabbox] could not create the clean new tab', error);
  }
}

/**
 * Last resort when the profile holds private windows and nothing else.
 *
 * @returns the new window's id, or `undefined` if it could not be created
 */
async function createCleanWindow(): Promise<number | undefined> {
  try {
    const window = await api.windows.create({ incognito: false });
    return window?.id;
  } catch (error) {
    console.warn('[zero-tabbox] could not create the clean window', error);
    return undefined;
  }
}

/**
 * How long after a catch-up sweep a `settle` pass may still fold into it. The
 * pass is armed for 60 s later (design.md D8); the rest is slack for a late
 * alarm delivery.
 */
const SETTLE_FOLD_WINDOW_MS = 5 * 60_000;

/**
 * Writes the aggregate record of a sweep. Nothing per-tab is stored, ever
 * (tab-sweep.spec "Sweep does not create a recoverable archive").
 *
 * A `settle` pass is not a sweep of its own (design.md D8): it folds its count
 * into the catch-up sweep that spawned it, so the popup shows one sweep with
 * the full total. It folds only into *that* sweep, though — an "End day now"
 * that lands in the 60 s gap replaces `lastSweep` with a `manual` record, and
 * folding into that one would rewrite the user's manual sweep instead.
 */
async function record(reason: SweepReason, closed: number, bookmarked: boolean): Promise<void> {
  let total = closed;
  if (reason === 'settle') {
    const previous = await getLastSweep();
    const owns =
      previous !== undefined &&
      previous.reason === 'auto' &&
      Date.now() - previous.at <= SETTLE_FOLD_WINDOW_MS;
    total = owns ? previous.closed + closed : closed;
    // Folding keeps the owning sweep's `bookmarked`: the settle pass either
    // bookmarked under the same setting or had nothing new to save.
    const foldedBookmarked = owns ? previous.bookmarked === true || bookmarked : bookmarked;
    await setLastSweep({ reason: 'auto', at: Date.now(), closed: total, bookmarked: foldedBookmarked });
  } else {
    await setLastSweep({
      reason: reason === 'manual' ? 'manual' : 'auto',
      at: Date.now(),
      closed,
      bookmarked,
    });
  }
  await bumpStats(closed);
  await (total > 0 ? setClosedBadge(total) : clearBadge());
}
