/**
 * Builds the local, unsigned Safari app that carries the extension.
 *
 *   bun scripts/safari-app.mjs [--open]
 *
 * Safari only loads web extensions shipped inside a macOS app, so this:
 *   1. builds dist/safari (build.mjs),
 *   2. regenerates the Xcode wrapper in build/safari/ with Apple's packager,
 *   3. compiles it with xcodebuild, signed "to run locally" (ad hoc, no team),
 *   4. with --open, launches the app once so macOS registers the extension
 *      with Safari.
 *
 * The Xcode project is generated output, not source: it is the packager's
 * boilerplate plus a pbxproj full of generated object ids, and it points at
 * dist/safari rather than copying it. Regenerating it on every build keeps it
 * out of the repo and keeps it in step with the manifest (design.md D16).
 *
 * Safari ignores ad-hoc-signed extensions until "Allow unsigned extensions" is
 * on, which only a person can switch on — see publishing.md "Safari".
 *
 * Requires macOS with Xcode installed (`xcode-select -p` must point at it).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP_NAME = 'zero-tabbox';
const BUNDLE_ID = 'dev.lavrov.zero-tabbox';
const OUT = join(ROOT, 'build', 'safari');
const PROJECT = join(OUT, APP_NAME, `${APP_NAME}.xcodeproj`);
const DERIVED = join(OUT, 'DerivedData');
const APP = join(DERIVED, 'Build', 'Products', 'Debug', `${APP_NAME}.app`);
/** The app's version follows the extension's; the packager defaults it to 1.0. */
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

function run(command, args) {
  console.log(`$ ${command} ${args.join(' ')}`);
  const { status } = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}

if (process.platform !== 'darwin') {
  console.error('The Safari app can only be built on macOS with Xcode.');
  process.exit(1);
}

run('bun', ['./build.mjs', '--browser=safari']);

run('xcrun', [
  'safari-web-extension-packager',
  join(ROOT, 'dist', 'safari'),
  '--project-location', OUT,
  '--app-name', APP_NAME,
  '--bundle-identifier', BUNDLE_ID,
  '--swift',
  '--macos-only',
  '--no-open',
  '--no-prompt',
  '--force',
]);

run('xcodebuild', [
  '-project', PROJECT,
  '-scheme', APP_NAME,
  '-configuration', 'Debug',
  '-derivedDataPath', DERIVED,
  '-destination', 'generic/platform=macOS',
  `MARKETING_VERSION=${VERSION}`,
  // "Sign to Run Locally": an ad-hoc signature with no team, which is what a
  // machine without a paid Apple Developer membership can produce.
  'CODE_SIGN_IDENTITY=-',
  'CODE_SIGN_STYLE=Manual',
  'DEVELOPMENT_TEAM=',
  '-quiet',
  'build',
]);

if (!existsSync(APP)) {
  console.error(`xcodebuild reported success but ${APP} is missing.`);
  process.exit(1);
}
console.log(`built ${APP}`);

if (process.argv.includes('--open')) {
  run('open', [APP]);
}
