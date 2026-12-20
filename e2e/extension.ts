/**
 * What the scenarios do to and read from the extension, phrased in the
 * product's terms. Everything goes through the real extension APIs inside the
 * service worker, or through the extension's own pages.
 */
import type { ExtensionBrowser } from './browser';
import { waitFor } from './util';

/** design.md D6: the only keys `storage.local` may ever hold. */
export const ALLOWED_STORAGE_KEYS = [
  'accepted',
  'lastAutoCutoffId',
  'lastSweep',
  'settings',
  'stats',
  'version',
];

export interface StoredSettings {
  cutoffs: string[];
  noticeMinutes: number;
  notify: boolean;
  autoBookmark: boolean;
  keepPinned: boolean;
  locale: 'auto' | 'en' | 'uk';
}

export const QUIET_SETTINGS: Omit<StoredSettings, 'cutoffs'> = {
  noticeMinutes: 0,
  notify: false,
  autoBookmark: false,
  keepPinned: false,
  locale: 'en',
};

export interface WindowSnapshot {
  id: number;
  focused: boolean;
  tabs: { id: number; url: string; active: boolean }[];
}

export function storage(browser: ExtensionBrowser): Promise<Record<string, unknown>> {
  return browser.worker(() => globalThis.chrome.storage.local.get(null));
}

export function alarms(
  browser: ExtensionBrowser,
): Promise<{ name: string; scheduledTime: number; periodInMinutes?: number }[]> {
  return browser.worker(() => globalThis.chrome.alarms.getAll());
}

export function badgeText(browser: ExtensionBrowser): Promise<string> {
  return browser.worker(() => globalThis.chrome.action.getBadgeText({}));
}

/** Every normal window and its tabs, in the shape the assertions compare. */
export function windows(browser: ExtensionBrowser): Promise<WindowSnapshot[]> {
  return browser.worker(async () => {
    const all = await globalThis.chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
    return all.map((window) => ({
      id: window.id!,
      focused: window.focused,
      tabs: (window.tabs ?? []).map((tab) => ({
        id: tab.id!,
        url: tab.url || tab.pendingUrl || '',
        active: tab.active,
      })),
    }));
  });
}

export function tabCount(snapshot: WindowSnapshot[]): number {
  return snapshot.reduce((sum, window) => sum + window.tabs.length, 0);
}

/** Opens a new normal window holding `urls`, and returns its id once every tab exists. */
export function openWindow(browser: ExtensionBrowser, urls: string[]): Promise<number> {
  return browser.worker(async (list: string[]) => {
    const window = await globalThis.chrome.windows.create({ url: list, focused: false });
    return window!.id!;
  }, urls);
}

export function openTab(browser: ExtensionBrowser, windowId: number, url: string): Promise<number> {
  return browser.worker(
    async (id: number, href: string) =>
      (await globalThis.chrome.tabs.create({ windowId: id, url: href, active: true })).id!,
    windowId,
    url,
  );
}

/** Makes `tabId` the active tab, which is what stamps its `lastAccessed`. */
export function activateTab(browser: ExtensionBrowser, tabId: number): Promise<void> {
  return browser.worker(async (id: number) => {
    await globalThis.chrome.tabs.update(id, { active: true });
  }, tabId);
}

/**
 * Accepts the contract the way a user does: the "I understand" button on the
 * onboarding page the install opened (design.md D7).
 */
export async function acceptOnboarding(browser: ExtensionBrowser): Promise<void> {
  await browser.click('ui/onboarding.html', 'accept');
  await waitFor(async () => (await storage(browser)).accepted === true, {
    what: 'the onboarding accept to write `accepted`',
  });
}

/**
 * Writes `settings` as the options page does. The write itself is what wakes
 * the background to re-arm the schedule (background.ts `storage.onChanged`).
 */
export async function writeSettings(browser: ExtensionBrowser, settings: StoredSettings): Promise<void> {
  await browser.worker(async (value: StoredSettings) => {
    await globalThis.chrome.storage.local.set({ settings: value });
  }, settings);
}

/** Overwrites the idempotency marker: "the last automatic sweep was for `cutoffId`". */
export async function writeMarker(browser: ExtensionBrowser, cutoffId: string): Promise<void> {
  await browser.worker(async (id: string) => {
    await globalThis.chrome.storage.local.set({ lastAutoCutoffId: id });
  }, cutoffId);
}

/** Clicks "End day now" in the popup, opened as a tab. */
export async function endDayNowFromPopup(browser: ExtensionBrowser): Promise<void> {
  await browser.click('ui/popup.html', 'end-day-now', {
    open: true,
    readyWhen: `document.getElementById('view-live')?.hidden === false`,
  });
}
