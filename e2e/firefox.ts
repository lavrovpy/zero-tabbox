/**
 * Launches the installed Firefox with the extension as a temporary add-on and
 * drives it over WebDriver BiDi — hand-rolled for the same reason as cdp.ts.
 *
 * Three Firefox-specific moves, each forced by the browser:
 *  - BiDi will not navigate a tab to a `moz-extension:` page, so the harness
 *    works from pages the extension opens itself: the onboarding tab the
 *    install opens, and from it a *popup* window showing the options page.
 *    That control page is where `worker()` evaluates, and being in a popup
 *    window it is outside every sweep (`windowTypes: ['normal']`).
 *  - Evaluating in extension pages and in the browser's own chrome needs
 *    `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`.
 *  - The event page is stopped and counted from the parent process, with the
 *    same `terminateBackground()` that about:debugging's "Terminate
 *    background script" calls.
 *
 * A temporary add-on is uninstalled when Firefox quits, and release Firefox
 * installs nothing unsigned permanently, so a profile cannot be relaunched
 * with the extension still in it: `profile` is refused.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extensionDir, type ExtensionBrowser, type LaunchOptions } from './browser';
import { pageReady } from './chrome';
import { CLOCK_OFFSET_GLOBAL, waitFor } from './util';

const ADDON_ID = 'zero-tabbox@lavrov.dev';
/** Pinned through `extensions.webextensions.uuids`, so page URLs are known up front. */
const ADDON_UUID = '0e2e0000-7a6b-4c1d-9e0f-000000000001';
const BASE = `moz-extension://${ADDON_UUID}/`;
const CONTROL_PAGE = 'ui/options.html';

const PREFS: Record<string, unknown> = {
  'extensions.webextensions.uuids': JSON.stringify({ [ADDON_ID]: ADDON_UUID }),
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'browser.startup.homepage_override.mstone': 'ignore',
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'app.update.disabledForTesting': true,
  'browser.tabs.warnOnClose': false,
};

/** The extension object in the parent process, as about:debugging reaches it. */
const PARENT_EXTENSION = `WebExtensionPolicy.getByID(${JSON.stringify(ADDON_ID)}).extension`;

class Bidi {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; method: string }>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        type: string;
        result?: unknown;
        error?: string;
        message?: string;
      };
      if (message.id === undefined) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.type === 'error') pending.reject(new Error(`${pending.method}: ${message.error}: ${message.message}`));
      else pending.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const { reject, method } of this.pending.values()) reject(new Error(`BiDi socket closed before ${method} answered`));
      this.pending.clear();
    });
  }

  static connect(url: string): Promise<Bidi> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.addEventListener('open', () => resolve(new Bidi(socket)), { once: true });
      socket.addEventListener('error', () => reject(new Error(`cannot open ${url}`)), { once: true });
    });
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Evaluates `expression` in `context` and returns its JSON-serialised result. */
  async evaluate<T>(context: string, expression: string): Promise<T> {
    const reply = await this.send<{
      type: 'success' | 'exception';
      result?: { value?: string };
      exceptionDetails?: { text: string };
    }>('script.evaluate', {
      expression: `Promise.resolve(${expression}).then((value) => JSON.stringify(value === undefined ? null : value))`,
      target: { context },
      awaitPromise: true,
    });
    if (reply.type === 'exception') throw new Error(`evaluation failed: ${reply.exceptionDetails?.text}`);
    return JSON.parse(reply.result?.value ?? 'null') as T;
  }

  close(): void {
    this.socket.close();
  }
}

export class Firefox implements ExtensionBrowser {
  readonly kind = 'firefox';
  readonly newTabUrl = 'about:newtab';

  private constructor(
    readonly profile: string,
    private readonly process: ChildProcess,
    private readonly bidi: Bidi,
    private readonly control: string,
    private readonly parent: string,
  ) {}

  static async launch(options: LaunchOptions = {}): Promise<Firefox> {
    if (options.profile !== undefined) {
      throw new Error('Firefox drops a temporary add-on when it quits; a relaunch has no extension to test');
    }
    const extension = extensionDir('firefox', options.e2eBuild);
    if (!existsSync(join(extension, 'manifest.json'))) {
      throw new Error(`${extension} has no manifest.json; run the build first`);
    }
    const profile = mkdtempSync(join(tmpdir(), 'zero-tabbox-e2e-ff-'));
    writeFileSync(
      join(profile, 'user.js'),
      Object.entries(PREFS)
        .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
        .join('\n'),
    );

    const args = ['--no-remote', '--profile', profile, '--remote-debugging-port=0'];
    if (process.env.E2E_HEADED !== '1') args.push('--headless');
    const env = {
      ...process.env,
      MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1',
      // See chrome.ts: the browser must share the test process's zone.
      TZ: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    const child = spawn(firefoxBinary(), args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const endpoint = new Promise<string>((resolve, reject) => {
      const onData = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-4000);
        const match = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(output);
        if (match) resolve(match[1]!);
      };
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      child.once('exit', () => reject(new Error(`Firefox exited before BiDi was up:\n${output}`)));
      setTimeout(() => reject(new Error(`Firefox did not start BiDi in 30 s:\n${output}`)), 30_000);
    });

    try {
      const bidi = await Bidi.connect(`${await endpoint}/session`);
      await bidi.send('session.new', { capabilities: {} });
      await bidi.send('webExtension.install', { extensionData: { type: 'path', path: extension } });

      // The install opens the onboarding tab (design.md D7); the control page
      // is opened from there, in a popup window the sweeps never touch.
      const onboarding = await findContext(bidi, `${BASE}ui/onboarding.html`);
      await bidi.evaluate(
        onboarding,
        `browser.windows.create({ type: 'popup', url: ${JSON.stringify(`/${CONTROL_PAGE}`)} }).then(() => true)`,
      );
      const control = await findContext(bidi, `${BASE}${CONTROL_PAGE}`);
      await waitFor(() => bidi.evaluate<boolean>(control, pageReady(`${BASE}${CONTROL_PAGE}`)), {
        what: 'the control page to load',
      });
      // The scenarios call `globalThis.chrome.*` and expect promises, which
      // Firefox's `browser` namespace gives everywhere.
      await bidi.evaluate(control, `(Object.defineProperty(globalThis, 'chrome', { value: browser, configurable: true }), true)`);

      // The parent-process side is reached through the control popup's own
      // window: every other window is one a sweep may close.
      const tree = (scope: Record<string, string>) =>
        bidi.send<{ contexts: { context: string; clientWindow: string }[] }>('browsingContext.getTree', scope);
      const popupWindow = (await tree({})).contexts.find((c) => c.context === control)!.clientWindow;
      const parent = (await tree({ 'moz:scope': 'chrome' })).contexts.find((c) => c.clientWindow === popupWindow)?.context;
      if (!parent) throw new Error("no chrome context for the control popup's window");
      await bidi.evaluate(
        parent,
        `(globalThis.__zeroTabboxStarts = 0, ${PARENT_EXTENSION}.on('background-script-started', () => globalThis.__zeroTabboxStarts++), true)`,
      );
      return new Firefox(profile, child, bidi, control, parent);
    } catch (error) {
      child.kill('SIGKILL');
      rmSync(profile, { recursive: true, force: true });
      throw error;
    }
  }

  worker<T, A extends unknown[]>(fn: (...args: A) => T | Promise<T>, ...args: A): Promise<T> {
    return this.bidi.evaluate<T>(this.control, `(${fn.toString()})(...${JSON.stringify(args)})`);
  }

  /**
   * Sets the seam on the running event page only: Firefox gives no hook
   * before a re-created page's script runs, so a scenario must deliver its
   * event while this page is still up.
   */
  async setClockOffset(offsetMs: number): Promise<void> {
    await this.bidi.evaluate(
      this.control,
      `browser.runtime.getBackgroundPage().then((page) => { page[${JSON.stringify(CLOCK_OFFSET_GLOBAL)}] = ${offsetMs}; return true; })`,
    );
  }

  async stopWorker(): Promise<void> {
    await this.bidi.evaluate(this.parent, `${PARENT_EXTENSION}.terminateBackground().then(() => true)`);
    await waitFor(async () => !(await this.workerRunning()), { what: 'the event page to stop' });
  }

  workerStarts(): Promise<number> {
    return this.bidi.evaluate<number>(this.parent, 'globalThis.__zeroTabboxStarts');
  }

  async workerRunning(): Promise<boolean> {
    return (await this.bidi.evaluate<string>(this.parent, `${PARENT_EXTENSION}.backgroundState`)) === 'running';
  }

  async click(
    page: string,
    elementId: string,
    options: { open?: boolean; readyWhen?: string } = {},
  ): Promise<void> {
    const url = `${BASE}${page}`;
    if (options.open) {
      await this.bidi.evaluate(this.control, `browser.tabs.create({ url: ${JSON.stringify(`/${page}`)} }).then(() => true)`);
    }
    const context = await findContext(this.bidi, url);
    await waitFor(() => this.bidi.evaluate<boolean>(context, pageReady(url, options.readyWhen)), {
      what: `${page} to load`,
    });
    await this.bidi.evaluate(context, `(document.getElementById(${JSON.stringify(elementId)}).click(), true)`);
  }

  async close(): Promise<void> {
    const exited = new Promise<void>((resolve) => {
      if (this.process.exitCode !== null || this.process.signalCode !== null) resolve();
      else this.process.once('exit', () => resolve());
    });
    // Armed first: see Chrome.close.
    const timer = setTimeout(() => this.process.kill('SIGKILL'), 10_000);
    await Promise.race([this.bidi.send('browser.close').catch(() => undefined), exited]);
    this.bidi.close();
    await exited;
    clearTimeout(timer);
  }

  async dispose(): Promise<void> {
    await this.close();
    rmSync(this.profile, { recursive: true, force: true });
  }
}

async function findContext(bidi: Bidi, url: string): Promise<string> {
  return waitFor(
    async () => {
      const { contexts } = await bidi.send<{ contexts: { context: string; url: string }[] }>(
        'browsingContext.getTree',
        {},
      );
      return contexts.find((context) => context.url.startsWith(url))?.context;
    },
    { what: `a tab showing ${url}` },
  );
}

/** `FIREFOX_PATH`, else the usual install location. */
function firefoxBinary(): string {
  if (process.env.FIREFOX_PATH) return process.env.FIREFOX_PATH;
  for (const path of ['/Applications/Firefox.app/Contents/MacOS/firefox', '/usr/bin/firefox', '/usr/local/bin/firefox']) {
    if (existsSync(path)) return path;
  }
  throw new Error('No Firefox found. Set FIREFOX_PATH.');
}
