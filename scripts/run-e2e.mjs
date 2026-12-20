/**
 * Runs the end-to-end suite: the built extension in a real Chrome for Testing
 * and a real Firefox (e2e/README.md).
 *
 *   bun run test:e2e                              # every e2e/*.e2e.ts, both browsers
 *   E2E_BROWSERS=chrome bun run test:e2e          # one browser
 *   bun run test:e2e e2e/stale.e2e.ts             # just these files
 *
 * Builds first: dist/<browser> is what most scenarios load, dist/e2e-<browser>
 * (the same build plus the test clock seam) is what the D15 scenario loads.
 * Each file and browser gets its own `bun test` process and its own browser,
 * so they run side by side; E2E_JOBS caps how many at once.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const browsers = (process.env.E2E_BROWSERS ?? 'chrome,firefox').split(',').filter(Boolean);
const flags = browsers.map((browser) => `--browser=${browser}`);
for (const args of [flags, [...flags, '--e2e']]) {
  const { status } = spawnSync('bun', ['./build.mjs', ...args], { cwd: ROOT, stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}
// The seam must never reach the bundles that ship (src/clock.ts).
for (const browser of browsers) {
  const bundle = join(ROOT, 'dist', browser, 'background.js');
  if (readFileSync(bundle, 'utf8').includes('__zeroTabboxClockOffsetMs')) {
    console.error(`${bundle} contains the e2e clock seam`);
    process.exit(1);
  }
}

const requested = process.argv.slice(2);
const files = requested.length > 0
  ? requested
  : [...new Bun.Glob('e2e/*.e2e.ts').scanSync(ROOT)].sort();
const runs = browsers.flatMap((browser) => files.map((file) => ({ browser, file })));
const jobs = Math.max(1, Number(process.env.E2E_JOBS) || runs.length);

/** Runs one file, buffering its output so parallel runs do not interleave. */
function run({ browser, file }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const label = `${browser} ${file}`;
    // `./` makes `bun test` take a file whose name is not *.test.ts.
    const child = spawn('bun', ['test', `./${file}`], {
      cwd: ROOT,
      env: { ...process.env, E2E_BROWSER: browser },
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('close', (code) => {
      const seconds = ((Date.now() - started) / 1000).toFixed(0);
      process.stdout.write(`\n=== ${label} (${code === 0 ? 'pass' : 'FAIL'}, ${seconds}s)\n${output}`);
      resolve({ label, ok: code === 0 });
    });
  });
}

const queue = [...runs];
const results = [];
await Promise.all(
  Array.from({ length: Math.min(jobs, runs.length) }, async () => {
    while (queue.length > 0) results.push(await run(queue.shift()));
  }),
);

const failed = results.filter((result) => !result.ok).map((result) => result.label);
if (failed.length > 0) {
  console.error(`\n${failed.length} of ${runs.length} e2e runs failed:\n  ${failed.join('\n  ')}`);
  process.exit(1);
}
console.log(`\nall ${runs.length} e2e runs passed`);
