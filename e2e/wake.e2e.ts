/**
 * Scenario 6: the badge counts down inside the notice window, and the
 * service worker survives being stopped — each alarm cold-starts it and the
 * work still happens. This is the class of failure behind the 29 Oct 2026
 * incident: MV3 drops the worker after ~30 s idle, and only alarms and
 * storage survive. The test stops it itself (as idle termination would) so
 * it does not depend on ExtensionBrowser's idle timer, which an attached debugger
 * suspends.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { HOOK_TIMEOUT_MS, launch, type ExtensionBrowser } from './browser';
import {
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
import { cutoffIdOf, hhmm, nextMinuteAtLeast, servePages, sleep, waitFor } from './util';

const MINUTE = 60_000;
const pages = servePages();
let browser: ExtensionBrowser;

/** Whole minutes left, as the badge shows them (rounded up). */
const minutesLeft = (cutoff: Date, at = Date.now()) => Math.ceil((cutoff.getTime() - at) / MINUTE);

/**
 * The badge, checked against the minutes left while it was being read. Polled:
 * the extension writes the text just after the alarm the callers wait on.
 */
async function expectCountdown(cutoff: Date): Promise<void> {
  await waitFor(
    async () => {
      const from = minutesLeft(cutoff);
      const text = await badgeText(browser);
      return [String(from), String(minutesLeft(cutoff))].includes(text);
    },
    { what: `the badge to show ${minutesLeft(cutoff)} minutes` },
  );
}

let cutoff: Date;

beforeAll(async () => {
  browser = await launch();
  // Taken after the launch, so a slow start does not eat the countdown.
  cutoff = nextMinuteAtLeast(150_000);
}, HOOK_TIMEOUT_MS);
afterAll(async () => {
  await browser?.dispose();
  pages.stop();
}, HOOK_TIMEOUT_MS);

test(
  'the badge counts down the minutes inside the notice window',
  async () => {
    await acceptOnboarding(browser);
    await openWindow(browser, [pages.url('a1'), pages.url('a2'), pages.url('a3')]);
    await writeSettings(browser, { ...QUIET_SETTINGS, noticeMinutes: 5, cutoffs: [hhmm(cutoff)] });
    await waitFor(async () => (await alarms(browser)).some((a) => a.name === 'badge'), {
      what: 'the countdown alarm',
    });
    expect(minutesLeft(cutoff)).toBeLessThanOrEqual(5);
    await expectCountdown(cutoff);
  },
  30_000,
);

test(
  'a stopped service worker is started again by the countdown alarm',
  async () => {
    const startsBefore = await browser.workerStarts();
    const badgeBefore = await badgeText(browser);
    await browser.stopWorker();
    expect(await browser.workerRunning()).toBe(false);

    await waitFor(async () => (await browser.workerStarts()) > startsBefore, {
      timeoutMs: 75_000,
      intervalMs: 250,
      what: 'the badge alarm to start the worker again',
    });
    // The fresh worker moved the badge on to the new minute.
    await waitFor(async () => (await badgeText(browser)) !== badgeBefore, {
      what: 'the badge to tick',
    });
    await expectCountdown(cutoff);
  },
  90_000,
);

test(
  'the cutoff alarm starts a stopped worker and the sweep runs',
  async () => {
    const expectedClosed = tabCount(await windows(browser));
    // Only the cutoff alarm may wake the stopped worker: a countdown or
    // heartbeat tick in the last seconds would start it first. The sweep's
    // reconcile re-creates the heartbeat.
    await browser.worker(() =>
      Promise.all([globalThis.chrome.alarms.clear('badge'), globalThis.chrome.alarms.clear('heartbeat')]),
    );
    await sleep(Math.max(0, cutoff.getTime() - Date.now() - 8_000));
    await browser.stopWorker();
    const startsBefore = await browser.workerStarts();

    await waitFor(async () => (await browser.workerRunning()) && (await storage(browser)).lastAutoCutoffId === cutoffIdOf(cutoff), {
      timeoutMs: 40_000,
      intervalMs: 500,
      what: 'the cutoff sweep in a restarted worker',
    });
    expect(await browser.workerStarts()).toBeGreaterThan(startsBefore);
    expect((await storage(browser)).lastSweep).toMatchObject({ reason: 'auto', closed: expectedClosed });
    expect(await badgeText(browser)).toBe(String(expectedClosed));

    const armed = (await alarms(browser)).map((a) => a.name);
    expect(armed).not.toContain('badge');
    // The alarm's cold start is a 'wake', never a browser start (design.md D8).
    expect(armed.some((name) => name.startsWith('settle'))).toBe(false);
  },
  // The cutoff is up to 3.5 minutes after the file loads.
  240_000,
);
