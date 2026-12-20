/**
 * Scenario 5, design.md D7: until the user accepts the contract nothing is
 * armed and nothing sweeps, even when the background is woken at a cutoff —
 * but "End day now" still works, because the click is its own consent.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { HOOK_TIMEOUT_MS, launch, type ExtensionBrowser } from './browser';
import {
  ALLOWED_STORAGE_KEYS,
  QUIET_SETTINGS,
  alarms,
  endDayNowFromPopup,
  openWindow,
  storage,
  tabCount,
  windows,
  writeSettings,
} from './extension';
import { hhmm, nextMinuteAtLeast, servePages, sleep, waitFor } from './util';

const pages = servePages();
let browser: ExtensionBrowser;

beforeAll(async () => {
  browser = await launch();
}, HOOK_TIMEOUT_MS);
afterAll(async () => {
  await browser?.dispose();
  pages.stop();
}, HOOK_TIMEOUT_MS);

test(
  'before acceptance a cutoff passes without a sweep',
  async () => {
    await openWindow(browser, [pages.url('a1'), pages.url('a2')]);
    const cutoff = nextMinuteAtLeast(15_000);
    await writeSettings(browser, { ...QUIET_SETTINGS, cutoffs: [hhmm(cutoff)] });
    // Nothing of the schedule is armed.
    await waitFor(async () => (await alarms(browser)).length === 0, {
      what: 'the unaccepted reconcile to leave no alarm',
    });

    // Wake the background at the cutoff anyway, as a leftover alarm would.
    // A listener beside the extension's own records the delivery: the alarm
    // leaving the list would not tell a delivery from a clear.
    const name = `sweep:${hhmm(cutoff)}`;
    await browser.worker(
      async (alarm: string, when: number) => {
        globalThis.chrome.alarms.onAlarm.addListener((fired) => {
          (globalThis as Record<string, unknown>).__zeroTabboxDelivered = fired.name;
        });
        await globalThis.chrome.alarms.create(alarm, { when });
      },
      name,
      cutoff.getTime(),
    );
    const before = await windows(browser);
    await waitFor(
      async () =>
        (await browser.worker(() => (globalThis as Record<string, unknown>).__zeroTabboxDelivered ?? null)) === name,
      {
        timeoutMs: cutoff.getTime() - Date.now() + 20_000,
        intervalMs: 500,
        what: `the ${name} wake to be delivered`,
      },
    );
    // The extension's handler runs alongside; give it time to do what it
    // should not.
    await sleep(3_000);

    const stored = await storage(browser);
    expect(Object.keys(stored).sort()).toEqual(['settings']);
    expect(await alarms(browser)).toEqual([]);
    expect(tabCount(await windows(browser))).toBe(tabCount(before));
    // The onboarding page the install opened is still waiting for an answer.
    expect(before.some((w) => w.tabs.some((t) => t.url.endsWith('/ui/onboarding.html')))).toBe(true);
  },
  120_000,
);

test(
  '"End day now" sweeps before acceptance, and accepts nothing',
  async () => {
    await endDayNowFromPopup(browser);
    const stored = await waitFor(async () => {
      const now = await storage(browser);
      return now.lastSweep ? now : null;
    }, { what: 'the manual sweep' });
    const after = await waitFor(
      async () => {
        const snapshot = await windows(browser);
        return snapshot.length === 1 && snapshot[0]!.tabs.length === 1 ? snapshot : null;
      },
      { what: 'one window with one tab' },
    );
    expect(after[0]!.tabs[0]!.url).toBe(browser.newTabUrl);

    expect(stored.lastSweep).toMatchObject({ reason: 'manual', bookmarked: false });
    // Manual sweeps never write the marker (design.md D3); acceptance stays unset.
    expect(stored.accepted).toBeUndefined();
    expect(stored.lastAutoCutoffId).toBeUndefined();
    for (const key of Object.keys(stored)) expect(ALLOWED_STORAGE_KEYS).toContain(key);
    expect(JSON.stringify(stored)).not.toContain('127.0.0.1');
    // Only the post-sweep badge clear; still no schedule.
    expect((await alarms(browser)).map((a) => a.name)).toEqual(['badge-clear']);
  },
  60_000,
);
