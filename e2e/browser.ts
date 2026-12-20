/**
 * The one handle a scenario holds: a real browser with the extension
 * installed. `E2E_BROWSER` picks which (`chrome`, the default, or `firefox`);
 * the scenarios do not know or care.
 */
import { join } from 'node:path';
import { ROOT } from './util';

export type BrowserKind = 'chrome' | 'firefox';

export const BROWSER: BrowserKind = process.env.E2E_BROWSER === 'firefox' ? 'firefox' : 'chrome';

/**
 * For every beforeAll and afterAll that starts or quits a browser. bun gives
 * hooks 5 s, and a cold Firefox start on a shared CI runner takes longer;
 * launch() has its own, shorter deadlines that say which step stalled.
 */
export const HOOK_TIMEOUT_MS = 120_000;

export interface LaunchOptions {
  /**
   * Load dist/e2e-<browser> (the build with the clock seam, src/clock.ts)
   * instead of dist/<browser>, the bytes that ship.
   */
  e2eBuild?: boolean;
  /** Reuse this profile: a restart. A fresh profile is created otherwise. */
  profile?: string;
}

export interface ExtensionBrowser {
  readonly kind: BrowserKind;
  readonly profile: string;
  /** What a tab the sweep opens shows. */
  readonly newTabUrl: string;
  /**
   * Evaluates `fn(...args)` in an extension context — the service worker on
   * Chrome, an extension page on Firefox — and returns its JSON result. `fn`
   * is serialised: it may use only its arguments and `globalThis.chrome`.
   */
  worker<T, A extends unknown[]>(fn: (...args: A) => T | Promise<T>, ...args: A): Promise<T>;
  /** Shifts the schedule clock of the e2e build (src/clock.ts). */
  setClockOffset(offsetMs: number): Promise<void>;
  /** Stops the background the way idle termination does. */
  stopWorker(): Promise<void>;
  /** How many times the background has started since launch. */
  workerStarts(): Promise<number>;
  workerRunning(): Promise<boolean>;
  /**
   * Clicks `#elementId` in the extension page `page` (e.g. `ui/popup.html`),
   * in the tab already showing it or, with `open`, in a new tab.
   */
  click(page: string, elementId: string, options?: { open?: boolean; readyWhen?: string }): Promise<void>;
  /** Quits the way a user does. */
  close(): Promise<void>;
  /** Quits and deletes the profile this launch created. */
  dispose(): Promise<void>;
}

export function extensionDir(kind: BrowserKind, e2eBuild = false): string {
  return join(ROOT, 'dist', e2eBuild ? `e2e-${kind}` : kind);
}

export async function launch(options: LaunchOptions = {}): Promise<ExtensionBrowser> {
  if (BROWSER === 'firefox') {
    const { Firefox } = await import('./firefox');
    return Firefox.launch(options);
  }
  const { Chrome } = await import('./chrome');
  return Chrome.launch(options);
}
