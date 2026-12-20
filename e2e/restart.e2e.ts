/**
 * Scenarios 2 and 3: the browser is quit before a cutoff and relaunched after
 * it with session restore on. The relaunch runs the catch-up sweep, and the
 * settle pass closes what restore brought back late while sparing the window
 * the catch-up left clean (design.md D8).
 *
 * One browser profile carries both tests, in order: the second continues from
 * the state the first leaves.
 *
 * Chrome treats every launch of an extension loaded with `--load-extension`
 * (or CDP `Extensions.loadUnpacked`) as a fresh install: `onInstalled` fires
 * with reason `install` and `runtime.onStartup` never does. So the catch-up
 * here runs from the cold-start bootstrap, as it does at a real browser start,
 * but nothing arms the settle pass. The second test arms `settle:<window>`
 * itself, exactly as background.ts's `onStartup` handler would, and from there
 * the real alarm and the real handler take over (e2e/README.md).
 *
 * Firefox is skipped: it uninstalls a temporary add-on when it quits, and
 * release Firefox installs nothing unsigned for good, so a relaunch has no
 * extension left to catch up.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { BROWSER, HOOK_TIMEOUT_MS, launch, type ExtensionBrowser } from './browser';
import { removeProfile } from './util';
import {
  ALLOWED_STORAGE_KEYS,
  QUIET_SETTINGS,
  acceptOnboarding,
  alarms,
  openTab,
  openWindow,
  storage,
  windows,
  writeSettings,
  type WindowSnapshot,
} from './extension';
import { cutoffIdOf, hhmm, nextMinuteAtLeast, servePages, sleep, waitFor } from './util';

const pages = servePages();
let current: ExtensionBrowser | undefined;
let profile: string | undefined;

/** Filled in by the first test, read by the second. */
const catchUp = { closed: 0, cleanId: 0 };

const relaunchable = BROWSER === 'chrome';

beforeAll(async () => {
  if (!relaunchable) return;
  current = await launch();
  profile = current.profile;
}, HOOK_TIMEOUT_MS);
afterAll(async () => {
  await current?.close();
  if (profile) removeProfile(profile);
  pages.stop();
}, HOOK_TIMEOUT_MS);

const sessionPages = ['main', 'a1', 'a2', 'b1', 'b2', 'b3'].map((name) => pages.url(name));
const isSessionTab = (tab: { url: string }) => sessionPages.includes(tab.url);

test.skipIf(!relaunchable)(
  'a cutoff missed while the browser was closed is swept when it starts again',
  async () => {
    let browser = current!;
    await acceptOnboarding(browser);
    // Every window gets a page of ours, so after the relaunch the only window
    // without one is the window the catch-up left clean.
    const [first] = await windows(browser);
    await openTab(browser, first!.id, sessionPages[0]!);
    await openWindow(browser, sessionPages.slice(1, 3));
    await openWindow(browser, sessionPages.slice(3));

    const cutoff = nextMinuteAtLeast(25_000);
    await writeSettings(browser, { ...QUIET_SETTINGS, cutoffs: [hhmm(cutoff)] });
    await waitFor(async () => (await alarms(browser)).some((a) => a.name === `sweep:${hhmm(cutoff)}`), {
      what: 'the cutoff alarm to be armed',
    });

    // Quit before the cutoff, stay closed across it, start again after it.
    await sleep(Math.max(0, cutoff.getTime() - Date.now() - 12_000));
    expect((await storage(browser)).lastSweep).toBeUndefined();
    await browser.close();
    await sleep(Math.max(0, cutoff.getTime() - Date.now() + 3_000));
    browser = current = await launch({ profile: profile! });

    // The marker is written last, after the sweep's own record.
    const stored = await waitFor(
      async () => {
        const now = await storage(browser);
        return now.lastAutoCutoffId === cutoffIdOf(cutoff) ? now : null;
      },
      { timeoutMs: 20_000, what: 'the catch-up sweep' },
    );
    const swept = stored.lastSweep as { reason: string; closed: number };
    expect(swept.reason).toBe('auto');
    expect(swept.closed).toBeGreaterThan(0);
    expect(Object.keys(stored).sort()).toEqual(ALLOWED_STORAGE_KEYS);
    expect(JSON.stringify(stored)).not.toContain('127.0.0.1');
    // Chrome can sweep its new tab and onboarding even without restoring a
    // session. Count the catch-up plus any fixture tabs restored after it,
    // before introducing the synthetic late window.
    let last = '';
    const restored = await waitFor(
      async () => {
        const snapshot = await windows(browser);
        const now = JSON.stringify(snapshot);
        const stable = now === last;
        last = now;
        const late = snapshot.flatMap((w) => w.tabs).filter(isSessionTab);
        return stable && swept.closed + late.length >= sessionPages.length ? snapshot : null;
      },
      { intervalMs: 1_500, what: 'all session tabs to be swept or restored late' },
    );
    const clean = restored.filter((w) => !w.tabs.some(isSessionTab));
    expect(clean.length).toBe(1);
    catchUp.closed = swept.closed;
    catchUp.cleanId = clean[0]!.id;
  },
  150_000,
);

test.skipIf(!relaunchable)(
  'the settle pass closes late-restored windows and spares the clean one',
  async () => {
    const browser = current!;
    const { cleanId } = catchUp;
    expect(catchUp.closed).toBeGreaterThan(0);

    // What the user opens in front of them in that first minute.
    const userTab = await openTab(browser, cleanId, pages.url('mine'));
    // What restore materialises later still: a whole window.
    await openWindow(browser, [pages.url('late1'), pages.url('late2')]);
    const before = await windows(browser);
    const spared = before.find((w) => w.id === cleanId)!;
    const late = before.filter((w) => w.id !== cleanId);
    const lateTabs = late.reduce((sum, w: WindowSnapshot) => sum + w.tabs.length, 0);
    expect(lateTabs).toBeGreaterThanOrEqual(2);

    // Stands in for background.ts's onStartup handler (see the header). A
    // shorter delay than its 60 s: the handler does not read the delay.
    await browser.worker(async (name: string) => {
      await globalThis.chrome.alarms.create(name, {
        when: Date.now() + 5_000,
        persistAcrossSessions: false,
      });
    }, `settle:${cleanId}`);

    // The record and the counter are two writes; wait for both.
    const settled = await waitFor(
      async () => {
        const now = await storage(browser);
        const record = now.lastSweep as { closed: number } | undefined;
        const stats = now.stats as { lifetimeClosed: number } | undefined;
        return record && record.closed > catchUp.closed && stats && stats.lifetimeClosed > catchUp.closed ? now : null;
      },
      { timeoutMs: 30_000, intervalMs: 500, what: 'the settle pass' },
    );
    const folded = settled.lastSweep as { reason: string; closed: number };
    // Folded into the catch-up's record, not a second sweep (design.md D8).
    expect(folded.reason).toBe('auto');
    expect(folded.closed).toBe(catchUp.closed + lateTabs);
    expect(settled.stats).toEqual({ lifetimeClosed: catchUp.closed + lateTabs });

    const after = await waitFor(
      async () => {
        const snapshot = await windows(browser);
        return snapshot.length === 1 ? snapshot : null;
      },
      { what: 'the late windows to close' },
    );
    expect(after[0]!.id).toBe(cleanId);
    expect(after[0]!.tabs.map((t) => t.id)).toEqual(spared.tabs.map((t) => t.id));
    expect(after[0]!.tabs.some((t) => t.id === userTab)).toBe(true);
    expect((await alarms(browser)).some((a) => a.name.startsWith('settle'))).toBe(false);
  },
  150_000,
);
