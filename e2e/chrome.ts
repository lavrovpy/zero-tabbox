/**
 * Launches Chrome for Testing with an unpacked build of the extension and
 * gives a test a handle on its service worker, over the DevTools protocol.
 *
 * Chrome for Testing, not branded Chrome: Chrome 137+ ignores
 * `--load-extension`, and Chrome for Testing keeps it.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { extensionDir, type ExtensionBrowser, type LaunchOptions } from './browser';
import { CdpConnection, evaluate } from './cdp';
import { CLOCK_OFFSET_GLOBAL, removeProfile, waitFor } from './util';

/** A running Chrome. `close()` quits it cleanly; `dispose()` also deletes the profile. */
export class Chrome implements ExtensionBrowser {
  readonly kind = 'chrome';
  readonly newTabUrl = 'chrome://newtab/';
  /** How many times the extension's service worker has started under this launch. */
  private starts = 0;
  /** The service worker's console output and uncaught errors, for failure reports. */
  readonly workerLog: string[] = [];
  private workerSession: string | undefined;
  private clockOffsetMs: number | undefined;

  private constructor(
    readonly extensionId: string,
    readonly profile: string,
    private readonly ownsProfile: boolean,
    private readonly process: ChildProcess,
    readonly cdp: CdpConnection,
  ) {}

  static async launch(options: LaunchOptions = {}): Promise<Chrome> {
    const extension = extensionDir('chrome', options.e2eBuild);
    if (!existsSync(join(extension, 'manifest.json'))) {
      throw new Error(`${extension} has no manifest.json; run the build first`);
    }
    const ownsProfile = options.profile === undefined;
    const profile = options.profile ?? mkdtempSync(join(tmpdir(), 'zero-tabbox-e2e-'));
    rmSync(join(profile, 'DevToolsActivePort'), { force: true });

    const args = [
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      `--load-extension=${extension}`,
      `--disable-extensions-except=${extension}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-component-extensions-with-background-pages',
      '--password-store=basic',
      '--use-mock-keychain',
      // Restore crash bubbles and throttling would make the restart and the
      // alarm timings depend on the machine rather than on the extension.
      '--disable-session-crashed-bubble',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ];
    // A relaunch restores the last session, as "Continue where you left off"
    // does for a user. That setting is a protected preference Chrome resets
    // when a file edit sets it, so the switch stands in for it.
    if (!ownsProfile) args.push('--restore-last-session');
    if (process.env.E2E_HEADED !== '1') args.push('--headless=new');
    if (process.platform === 'linux') args.push('--no-sandbox');

    // Cutoffs are local wall-clock times, so the browser must share the test
    // process's zone; `bun test` runs in UTC unless TZ says otherwise.
    const env = { ...process.env, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone };
    const child = spawn(chromeBinary(), args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });

    const portFile = join(profile, 'DevToolsActivePort');
    let cdp: CdpConnection | undefined;
    try {
      await waitFor(() => existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n'), {
        timeoutMs: 20_000,
        what: 'Chrome to open its DevTools port',
      });
      const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
      cdp = await CdpConnection.connect(`ws://127.0.0.1:${port}${path}`);
      const chrome = new Chrome(unpackedExtensionId(extension), profile, ownsProfile, child, cdp);
      await chrome.attachToWorkers();
      await waitFor(() => chrome.workerSession !== undefined, {
        timeoutMs: 15_000,
        what: 'the extension service worker',
      });
      return chrome;
    } catch (error) {
      // The caller gets no handle to dispose, so this launch cleans up after itself.
      cdp?.close();
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((resolve) => child.once('exit', resolve));
        child.kill('SIGKILL');
        await exited;
      }
      if (ownsProfile) removeProfile(profile);
      throw new Error(`${(error as Error).message}\n--- chrome stderr ---\n${stderr}`);
    }
  }

  /**
   * Auto-attaches to every service worker, paused before its script runs, so
   * a worker the browser re-creates (an alarm waking it) is seen from its
   * first instruction and the clock seam is in place before `reconcile` reads
   * the time.
   */
  private async attachToWorkers(): Promise<void> {
    this.cdp.on('Target.attachedToTarget', (params) => {
      const sessionId = params.sessionId as string;
      const info = params.targetInfo as { targetId: string; url: string; type: string };
      const waiting = params.waitingForDebugger === true;
      const ours = info.url === `chrome-extension://${this.extensionId}/background.js`;
      void (async () => {
        if (ours) await this.cdp.send('Runtime.enable', {}, sessionId);
        if (ours && waiting && this.clockOffsetMs !== undefined) {
          await evaluate(this.cdp, sessionId, clockExpression(this.clockOffsetMs));
        }
        if (waiting) await this.cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId);
        // Only now: evaluating in a worker still paused before its script
        // sees no `chrome` global.
        if (ours) {
          this.workerSession = sessionId;
          this.starts += 1;
        }
      })().catch(() => {
        // The target can vanish between attach and run (a stopped worker).
      });
    });
    this.cdp.on('Runtime.consoleAPICalled', (params, sessionId) => {
      if (sessionId !== this.workerSession) return;
      const args = (params.args as { value?: unknown; description?: string }[]).map(
        (arg) => arg.description ?? JSON.stringify(arg.value),
      );
      this.workerLog.push(`${new Date().toISOString()} ${String(params.type)} ${args.join(' ')}`);
    });
    this.cdp.on('Runtime.exceptionThrown', (params, sessionId) => {
      if (sessionId !== this.workerSession) return;
      const details = params.exceptionDetails as { text: string; exception?: { description?: string } };
      this.workerLog.push(`${new Date().toISOString()} uncaught ${details.exception?.description ?? details.text}`);
    });
    this.cdp.on('Target.detachedFromTarget', (params) => {
      if (params.sessionId === this.workerSession) {
        this.workerSession = undefined;
      }
    });
    await this.cdp.send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
      filter: [{ type: 'service_worker' }],
    });
  }

  async workerStarts(): Promise<number> {
    return this.starts;
  }

  async workerRunning(): Promise<boolean> {
    return this.workerSession !== undefined;
  }

  async worker<T, A extends unknown[]>(fn: (...args: A) => T | Promise<T>, ...args: A): Promise<T> {
    await waitFor(() => this.workerSession !== undefined, {
      timeoutMs: 15_000,
      what: 'a running service worker to evaluate in',
    });
    return evaluate<T>(this.cdp, this.workerSession!, `(${fn.toString()})(...${JSON.stringify(args)})`);
  }

  /**
   * Shifts the extension's clock by `offsetMs` (the e2e build's seam; the
   * production build ignores it). Applied to the running worker now and to
   * every worker started later under this launch.
   */
  async setClockOffset(offsetMs: number): Promise<void> {
    this.clockOffsetMs = offsetMs;
    if (this.workerSession) await evaluate(this.cdp, this.workerSession, clockExpression(offsetMs));
  }

  /**
   * Stops the service worker the way idle termination does, and waits until
   * it is gone. The next event the browser routes to the extension — an
   * alarm — has to start it from scratch.
   */
  async stopWorker(): Promise<void> {
    if (!this.workerSession) return;
    // The ServiceWorker domain lives on page sessions, not the browser's.
    const { targetInfos } = await this.cdp.send<{ targetInfos: { targetId: string; type: string }[] }>(
      'Target.getTargets',
    );
    const page = targetInfos.find((target) => target.type === 'page');
    if (!page) throw new Error('no page target to stop the service worker from');
    const { sessionId } = await this.cdp.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId: page.targetId,
      flatten: true,
    });
    // A stopped worker keeps its target and its debugger session, so the
    // stop is observed through the worker's running status instead.
    let stopped = false;
    const off = this.cdp.on('ServiceWorker.workerVersionUpdated', (params) => {
      const versions = params.versions as { scriptURL: string; runningStatus: string }[];
      for (const version of versions) {
        if (version.scriptURL.includes(this.extensionId) && version.runningStatus === 'stopped') {
          stopped = true;
        }
      }
    });
    try {
      await this.cdp.send('ServiceWorker.enable', {}, sessionId);
      await this.cdp.send('ServiceWorker.stopAllWorkers', {}, sessionId);
      await waitFor(() => stopped, { timeoutMs: 10_000, what: 'the service worker to stop' });
      // Detached, so the restart arrives as a fresh auto-attach, paused
      // before its first instruction. A session kept across the stop would
      // see the new worker pause with no event announcing it.
      const worker = this.workerSession;
      this.workerSession = undefined;
      await this.cdp.send('Target.detachFromTarget', { sessionId: worker }).catch(() => undefined);
    } finally {
      off();
      await this.cdp.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
    }
  }

  async click(
    page: string,
    elementId: string,
    options: { open?: boolean; readyWhen?: string } = {},
  ): Promise<void> {
    const url = `chrome-extension://${this.extensionId}/${page}`;
    let targetId: string;
    if (options.open) {
      ({ targetId } = await this.cdp.send<{ targetId: string }>('Target.createTarget', { url }));
    } else {
      ({ targetId } = await waitFor(
        async () => {
          const { targetInfos } = await this.cdp.send<{
            targetInfos: { targetId: string; type: string; url: string }[];
          }>('Target.getTargets');
          return targetInfos.find((info) => info.type === 'page' && info.url.startsWith(url));
        },
        { what: `a tab showing ${page}` },
      ));
    }
    const { sessionId } = await this.cdp.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    await waitFor(
      () => evaluate<boolean>(this.cdp, sessionId, pageReady(url, options.readyWhen)),
      { what: `${page} to load` },
    );
    await evaluate(this.cdp, sessionId, `document.getElementById(${JSON.stringify(elementId)}).click()`);
  }

  /** Quits Chrome the way a user does, so the next launch restores the session. */
  async close(): Promise<void> {
    const exited = new Promise<void>((resolve) => {
      if (this.process.exitCode !== null || this.process.signalCode !== null) resolve();
      else this.process.once('exit', () => resolve());
    });
    // Armed first: a Chrome that never answers Browser.close is still killed.
    const timer = setTimeout(() => this.process.kill('SIGKILL'), 10_000);
    await Promise.race([this.cdp.send('Browser.close').catch(() => undefined), exited]);
    this.cdp.close();
    await exited;
    clearTimeout(timer);
  }

  /** Quits and deletes the profile this launch created. */
  async dispose(): Promise<void> {
    await this.close();
    if (this.ownsProfile) removeProfile(this.profile);
  }
}

/**
 * The id Chrome gives an unpacked extension: the first 128 bits of the
 * SHA-256 of its absolute path, written with the letters a–p.
 */
function unpackedExtensionId(path: string): string {
  const hex = createHash('sha256').update(realpathSync(path)).digest('hex').slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('');
}

/**
 * Loaded, localised (theme.css hides the body until then), and whatever the
 * caller adds. A fresh tab reports `complete` for its initial about:blank
 * first, hence the URL check.
 */
export function pageReady(url: string, extra?: string): string {
  return [
    `location.href.startsWith(${JSON.stringify(url)})`,
    `document.readyState === 'complete'`,
    `!document.documentElement.hasAttribute('data-i18n-pending')`,
    ...(extra ? [`(${extra})`] : []),
  ].join(' && ');
}

function clockExpression(offsetMs: number): string {
  return `globalThis[${JSON.stringify(CLOCK_OFFSET_GLOBAL)}] = ${offsetMs}`;
}

/**
 * `CHROME_PATH`, else the newest Chrome for Testing in Playwright's cache
 * (store/capture.mjs already relies on that cache).
 */
export function chromeBinary(): string {
  const explicit = process.env.CHROME_PATH ?? process.env.CHROMIUM_PATH;
  if (explicit) return explicit;
  const cache =
    process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Caches', 'ms-playwright')
      : join(homedir(), '.cache', 'ms-playwright');
  const builds = existsSync(cache)
    ? readdirSync(cache)
        .filter((name) => /^chromium-\d+$/.test(name))
        .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    : [];
  for (const build of builds) {
    for (const candidate of [
      'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-linux64/chrome',
      'chrome-linux/chrome',
    ]) {
      const path = join(cache, build, candidate);
      if (existsSync(path)) return path;
    }
  }
  throw new Error(
    'No Chrome for Testing found. Set CHROME_PATH, or install one with\n' +
      `  export CHROME_PATH="$(bunx @puppeteer/browsers install chrome@stable --path ~/.cache/chrome-for-testing --format '{{path}}')"`,
  );
}
