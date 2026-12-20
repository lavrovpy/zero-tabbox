/**
 * Scenario 1: a normal cutoff, fired by the real alarm in a running browser.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { HOOK_TIMEOUT_MS, launch, type ExtensionBrowser } from './browser';
import {
  ALLOWED_STORAGE_KEYS,
  QUIET_SETTINGS,
  acceptOnboarding,
  alarms,
  badgeText,
  openWindow,
  storage,
  tabCount,
  windows,
  writeSettings,
} from './extension';
import { cutoffIdOf, hhmm, nextMinuteAtLeast, servePages, waitFor } from './util';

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
  'at the cutoff every tab closes, one clean window remains, and only counters are stored',
  async () => {
    await acceptOnboarding(browser);
    await openWindow(browser, [pages.url('a1'), pages.url('a2'), pages.url('a3')]);
    await openWindow(browser, [pages.url('b1'), pages.url('b2')]);

    const cutoff = nextMinuteAtLeast(20_000);
    await writeSettings(browser, { ...QUIET_SETTINGS, cutoffs: [hhmm(cutoff)] });
    await waitFor(async () => (await alarms(browser)).some((a) => a.name === `sweep:${hhmm(cutoff)}`), {
      what: 'the cutoff alarm to be armed',
    });
    const before = await windows(browser);
    expect(before.length).toBe(3);
    const expectedClosed = tabCount(before);

    // The marker is written last, after the sweep's own record.
    await waitFor(async () => (await storage(browser)).lastAutoCutoffId === cutoffIdOf(cutoff), {
      timeoutMs: cutoff.getTime() - Date.now() + 30_000,
      intervalMs: 500,
      what: `the ${hhmm(cutoff)} sweep`,
    });

    const after = await waitFor(
      async () => {
        const snapshot = await windows(browser);
        return snapshot.length === 1 && snapshot[0]!.tabs.length === 1 ? snapshot : null;
      },
      { what: 'one window with one tab' },
    );
    expect(after[0]!.tabs[0]!.url).toBe(browser.newTabUrl);

    const stored = await storage(browser);
    expect(Object.keys(stored).sort()).toEqual(ALLOWED_STORAGE_KEYS);
    expect(stored.lastSweep).toMatchObject({ reason: 'auto', closed: expectedClosed, bookmarked: false });
    expect(stored.stats).toEqual({ lifetimeClosed: expectedClosed });
    // No archive: nothing about the closed tabs survives in storage.
    expect(JSON.stringify(stored)).not.toContain('127.0.0.1');

    expect(await badgeText(browser)).toBe(String(expectedClosed));
    // Re-armed after the marker is written, so it may not be there yet.
    const armed = await waitFor(
      async () => {
        const now = await alarms(browser);
        return now.some((a) => a.name === `sweep:${hhmm(cutoff)}`) ? now : null;
      },
      { what: "tomorrow's cutoff alarm" },
    );
    const next = armed.find((a) => a.name === `sweep:${hhmm(cutoff)}`);
    expect(next?.scheduledTime).toBe(new Date(cutoff.getFullYear(), cutoff.getMonth(), cutoff.getDate() + 1, cutoff.getHours(), cutoff.getMinutes()).getTime());
    // A scheduled cutoff is not a browser start: no settle pass follows it (design.md D8).
    expect(armed.some((a) => a.name.startsWith('settle'))).toBe(false);
  },
  150_000,
);
