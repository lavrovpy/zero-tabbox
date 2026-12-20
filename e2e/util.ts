import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Must match the global `src/clock.ts` reads in the e2e build. */
export const CLOCK_OFFSET_GLOBAL = '__zeroTabboxClockOffsetMs';

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `check` until it returns truthy, or throws after `timeoutMs`. */
export async function waitFor<T>(
  check: () => T | Promise<T>,
  { timeoutMs = 10_000, intervalMs = 200, what = 'condition' } = {},
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    try {
      const value = await check();
      if (value) return value as NonNullable<T>;
    } catch (error) {
      last = error;
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}${last ? `: ${String(last)}` : ''}`);
    }
    await sleep(intervalMs);
  }
}

/** Zero-padded local `HH:MM` of `date`. */
export function hhmm(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Local `YYYY-MM-DDTHH:MM`, the extension's cutoffId shape. */
export function cutoffIdOf(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}T${hhmm(date)}`;
}

/**
 * The next whole local minute at least `leadMs` away — a cutoff the test can
 * wait for in real time.
 */
export function nextMinuteAtLeast(leadMs: number, now = new Date()): Date {
  const at = new Date(now.getTime() + leadMs);
  at.setSeconds(0, 0);
  if (at.getTime() - now.getTime() < leadMs) at.setMinutes(at.getMinutes() + 1);
  return at;
}

/** Serves numbered plain pages on 127.0.0.1, so tabs have real, restorable URLs. */
export function servePages(): { url(n: number | string): string; stop(): void } {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const name = new URL(request.url).pathname.slice(1) || 'index';
      return new Response(`<!doctype html><title>${name}</title><p>${name}</p>`, {
        headers: { 'content-type': 'text/html' },
      });
    },
  });
  return {
    url: (n) => `http://127.0.0.1:${server.port}/${n}`,
    stop: () => void server.stop(true),
  };
}

export function removeProfile(profile: string): void {
  rmSync(profile, { recursive: true, force: true });
}
