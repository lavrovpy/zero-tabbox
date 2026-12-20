/**
 * The schedule's clock (`defaultDeps.now` in reconcile.ts).
 *
 * In the e2e build only (`build.mjs --e2e`), the end-to-end suite can shift it
 * by setting `globalThis.__zeroTabboxClockOffsetMs` in the background before
 * an event arrives (e2e/README.md). Every other build defines
 * `process.env.ZT_E2E_CLOCK` as `'0'`, so the branch is dead code and Bun
 * leaves it out of the bundle; CI greps dist/ to keep it that way.
 *
 * Only the schedule shifts. Browser-stamped times (`tabs.Tab.lastAccessed`,
 * alarm delivery) and `lastSweep.at` stay real, which is exactly what lets a
 * test put a tab's last use an hour past a missed cutoff without waiting.
 */
export function now(): Date {
  if (process.env.ZT_E2E_CLOCK === '1') {
    const offset: unknown = (globalThis as Record<string, unknown>).__zeroTabboxClockOffsetMs;
    if (typeof offset === 'number') return new Date(Date.now() + offset);
  }
  return new Date();
}
