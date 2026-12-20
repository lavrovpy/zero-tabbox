/**
 * Scenario 4, design.md D15: a missed cutoff is let go once tabs were used
 * more than an hour past it — the 29 Oct 2026 incident, where a catch-up
 * closed the next morning's work.
 *
 * Runs the e2e build, whose schedule clock the test shifts 15 minutes ahead
 * (src/clock.ts). Tab use is stamped by ExtensionBrowser in real time, so "a tab used
 * an hour past the cutoff and more than 10 minutes ago" becomes "a tab used
 * just now", with no hour to wait. The heartbeat alarm is the trigger: it is
 * the D15 repair path for a cutoff whose own alarm never swept.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { HOOK_TIMEOUT_MS, launch, type ExtensionBrowser } from './browser';
import {
  QUIET_SETTINGS,
  acceptOnboarding,
  activateTab,
  alarms,
  openWindow,
  storage,
  tabCount,
  windows,
  writeMarker,
  writeSettings,
} from './extension';
import { cutoffIdOf, hhmm, servePages, waitFor } from './util';

const MINUTE = 60_000;
const pages = servePages();
let browser: ExtensionBrowser;

/** 65 minutes ago, on the minute: the cutoff that was missed. */
const missed = new Date(Date.now() - 65 * MINUTE);
missed.setSeconds(0, 0);
/** The same cutoff a day earlier: the last one that did sweep. */
const dayBefore = new Date(missed.getFullYear(), missed.getMonth(), missed.getDate() - 1, missed.getHours(), missed.getMinutes());

beforeAll(async () => {
  browser = await launch({ e2eBuild: true });
  await acceptOnboarding(browser);
  await openWindow(browser, [pages.url('p1'), pages.url('p2'), pages.url('p3')]);
  await writeSettings(browser, { ...QUIET_SETTINGS, cutoffs: [hhmm(missed)] });
  await waitFor(async () => (await storage(browser)).lastAutoCutoffId === cutoffIdOf(missed), {
    what: 'the settings write to settle the marker',
  });
}, HOOK_TIMEOUT_MS);
afterAll(async () => {
  await browser?.dispose();
  pages.stop();
}, HOOK_TIMEOUT_MS);

/** Rewinds the marker so `missed` is owed, uses a tab, and fires the heartbeat. */
async function missTheCutoffAndBeat(): Promise<void> {
  await writeMarker(browser, cutoffIdOf(dayBefore));
  const [window] = (await windows(browser)).filter((w) => w.tabs.some((t) => t.url.includes('/p1')));
  await activateTab(browser, window!.tabs.find((t) => t.url.includes('/p1'))!.id);
  await browser.worker(async () => {
    await globalThis.chrome.alarms.create('heartbeat', { when: Date.now() + 500 });
  });
}

test(
  'a tab used an hour past the missed cutoff lets the catch-up go',
  async () => {
    // Now is 15 minutes later for the schedule, so the tab used just now was
    // used 80 minutes past the cutoff and more than 10 minutes ago.
    await browser.setClockOffset(15 * MINUTE);
    const before = await windows(browser);
    await missTheCutoffAndBeat();

    const stored = await waitFor(
      async () => {
        const now = await storage(browser);
        return now.lastAutoCutoffId === cutoffIdOf(missed) ? now : null;
      },
      { what: 'the heartbeat to settle the missed cutoff' },
    );
    expect(stored.lastSweep).toBeUndefined();
    expect(stored.stats).toBeUndefined();
    expect(tabCount(await windows(browser))).toBe(tabCount(before));

    // The one-shot heartbeat that fired is replaced by the repeating one,
    // after the marker is written.
    const armed = await waitFor(
      async () => {
        const now = await alarms(browser);
        return now.some((a) => a.name === 'heartbeat' && a.periodInMinutes === 15) ? now : null;
      },
      { what: 'the repeating heartbeat' },
    );
    expect(armed.some((a) => a.name.startsWith('settle'))).toBe(false);
  },
  60_000,
);

test(
  'the same catch-up still sweeps when the only use is in the last 10 minutes',
  async () => {
    await browser.setClockOffset(0);
    const before = await windows(browser);
    await missTheCutoffAndBeat();

    const stored = await waitFor(
      async () => {
        const now = await storage(browser);
        return now.lastAutoCutoffId === cutoffIdOf(missed) ? now : null;
      },
      { what: 'the heartbeat catch-up sweep' },
    );
    expect(stored.lastSweep).toMatchObject({ reason: 'auto', closed: tabCount(before) });
    const after = await waitFor(
      async () => {
        const snapshot = await windows(browser);
        return snapshot.length === 1 && snapshot[0]!.tabs.length === 1 ? snapshot : null;
      },
      { what: 'one window with one tab' },
    );
    expect(after[0]!.tabs[0]!.url).toBe(browser.newTabUrl);
  },
  60_000,
);
