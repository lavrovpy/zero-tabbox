# End-to-end tests

The unit tests in `tests/` run against mocked extension APIs, and mocks cannot
reproduce what MV3 actually does: stop the background after ~30 s idle,
re-create it for an alarm, restore a session asynchronously, stamp
`lastAccessed` on its own. These tests load the built extension into a real
browser and let the real alarms fire.

```bash
bun run test:e2e                         # both browsers, every file, in parallel
E2E_BROWSERS=chrome bun run test:e2e     # one browser
bun run test:e2e e2e/stale.e2e.ts        # some files
E2E_HEADED=1 bun run test:e2e            # watch the windows
```

`scripts/run-e2e.mjs` builds `dist/<browser>` and `dist/e2e-<browser>` first,
fails if the clock seam reached `dist/<browser>`, and then runs each file under
each browser in its own `bun test` process. A full run takes about three
minutes, because the scenarios wait for real cutoffs on the next whole minute.

## Browsers

- **Chrome for Testing**, from `CHROME_PATH`, or else the newest one in
  Playwright's cache. Branded Chrome 137+ ignores `--load-extension`.
  This fetches one and points the tests at it:

  ```sh
  export CHROME_PATH="$(bunx @puppeteer/browsers install chrome@stable --path ~/.cache/chrome-for-testing --format '{{path}}')"
  ```
- **Firefox** release, from `FIREFOX_PATH` or the usual install path.

No browser library is a dependency: `cdp.ts` speaks the Chrome DevTools
Protocol and `firefox.ts` speaks WebDriver BiDi, each over Bun's `WebSocket`.

## Scenarios

| File | Checks | Chrome | Firefox |
|---|---|---|---|
| `cutoff.e2e.ts` | the cutoff alarm closes every tab in three windows; one window with one new tab is left; `lastSweep`, `stats` and the marker are written and storage holds only the D6 keys, with no URL in it | ✓ | ✓ |
| `restart.e2e.ts` | quit before a cutoff, relaunch after it with session restore: the catch-up sweeps; then the settle pass closes a late window and spares the clean one, folding its count into the catch-up | ✓ | skipped |
| `stale.e2e.ts` | D15: a tab used an hour past the missed cutoff makes the heartbeat let the catch-up go; the same setup with recent use only still sweeps | ✓ | ✓ |
| `consent.e2e.ts` | without `accepted` nothing is armed and a wake at the cutoff sweeps nothing; "End day now" in the popup still sweeps and writes no marker | ✓ | ✓ |
| `wake.e2e.ts` | the badge shows the minutes left; the background, stopped, is restarted by the countdown alarm and ticks the badge; stopped again, it is restarted by the cutoff alarm and sweeps, with no settle pass | ✓ | ✓ |

## What is real and what is stood in for

Real: the built bundles, the browser's alarm scheduling and delivery, the
background being torn down and re-created, session restore, `lastAccessed`,
the onboarding and popup buttons being clicked.

Stood in for, and why:

- **The clock, in `stale.e2e.ts` only.** It loads `dist/e2e-<browser>`, where
  `src/clock.ts` reads an offset from `globalThis.__zeroTabboxClockOffsetMs`.
  The test moves the schedule ahead by 15 minutes and then by 8 minutes to
  check both sides of the 10-minute rule. Every other file loads the
  shipping `dist/<browser>`, where that branch is compiled out.
- **Idle termination.** An attached debugger keeps Chrome's service worker
  alive, so `wake.e2e.ts` stops it itself (CDP `ServiceWorker.stopAllWorkers`;
  on Firefox the parent-process `terminateBackground()` that about:debugging
  uses). The restart that follows is the browser's own.
- **`runtime.onStartup`, in `restart.e2e.ts`.** Chrome treats every launch of
  an extension loaded with `--load-extension` (or CDP `Extensions.loadUnpacked`)
  as a fresh install: `onInstalled` fires with reason `install`, a second
  onboarding tab opens, and `onStartup` never fires. The catch-up therefore
  runs from the cold-start bootstrap, as it does at a real start, but nothing
  arms the settle pass, so the test creates `settle:<window>` itself the way
  `background.ts`'s `onStartup` handler does. The pass itself then runs from
  the real alarm. `tests/reconcile.test.ts` invokes the registered `onStartup`
  listener and checks that it arms the 60-second alarm for the clean window.
- **"Continue where you left off".** That setting is a protected preference
  Chrome resets when a file edit sets it; the relaunch passes
  `--restore-last-session` instead.

## Firefox limits

- BiDi will not navigate a tab to a `moz-extension:` page, so the harness
  works from pages the extension opens: the onboarding tab, and from it a
  popup window showing the options page. Popup windows are outside every
  sweep, so that page survives them.
- The extension is a temporary add-on, which Firefox uninstalls when it
  quits; release Firefox installs nothing unsigned for good. So the restart
  scenarios are skipped. Running them would need an AMO-signed build, or
  Firefox Developer Edition with `xpinstall.signatures.required` off (not
  tried; `@puppeteer/browsers install firefox@devedition` fetches one).
- The clock seam is set on the running event page only; a page re-created
  later starts on the real clock.

## Cleanup

Every launch creates its profile under the OS temp directory
(`zero-tabbox-e2e-*`) and deletes it when the file finishes. A run killed
halfway can leave one behind.
