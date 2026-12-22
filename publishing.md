# Publishing

Local installs (Chrome unpacked, Firefox temporary add-on) are covered in the
[README](README.md#install); the Safari local build is covered [below](#safari). This file covers getting a build in front of
users outside a local checkout.

## Firefox (signed, permanent)

Firefox will not permanently install an unsigned extension. Mozilla signs
self-distributed builds without a public listing, through the "unlisted"
channel:

1. Generate a JWT issuer and secret at
   <https://addons.mozilla.org/developers/addon/api/key/>.
2. Sign the build:

   ```bash
   bunx web-ext sign \
     --channel unlisted \
     --api-key "$AMO_JWT_ISSUER" \
     --api-secret "$AMO_JWT_SECRET" \
     --source-dir dist/firefox \
     --artifacts-dir artifacts
   ```

   A first-ever submission additionally needs `--amo-metadata <file.json>`.
3. Install the resulting `.xpi` from `about:addons` → gear icon → **Install
   Add-on From File…**.

The add-on id (`zero-tabbox@lavrov.dev`) is fixed in the manifest, which AMO
requires for Manifest V3 submissions and which keeps updates on the same id.

To let it sweep private windows, open `about:addons` → the extension → **Run in
Private Windows: Allow**.

## Safari

### Run the local build

`bun scripts/safari-app.mjs --open` builds `dist/safari`, regenerates the Xcode
wrapper in `build/safari/`, compiles it with an ad-hoc signature, and launches
the app once so macOS registers the extension with Safari. Then, in Safari:

1. **Safari › Settings › Advanced**: turn on **Show features for web
   developers**.
2. **Safari › Settings › Developer**: turn on **Allow unsigned extensions**
   and enter your Mac password.
3. **Safari › Settings › Extensions**: tick **zero-tabbox**, then accept the
   contract on the page that opens.
4. To let it sweep private windows, select zero-tabbox in the same tab and
   turn on **Allow in Private Browsing**.

"Allow unsigned extensions" switches itself off whenever Safari quits, and
Safari then hides the extension until you switch it on again. That is why the
local build is for trying the extension out, not for living with it. Apple's
docs say an app signed with a development certificate does not need the
switch. In Xcode that means picking a team under Signing & Capabilities
instead of "Sign to Run Locally". This has not been tried with this project.

### Publishing (not done)

Distributing the Safari version would need:

- A paid Apple Developer Program membership. The app has to be signed with a
  team certificate, and a build that is not from the App Store also has to be
  notarized.
- An App Store Connect record for the app, with a bundle id the team owns.
  `dev.lavrov.zero-tabbox` is a placeholder set in `scripts/safari-app.mjs`.
- The usual App Store metadata: screenshots of the app and the extension, a
  privacy policy URL ([`PRIVACY.md`](PRIVACY.md) works as the text), and the
  App Privacy answer "Data Not Collected".
- A decision on whether the containing app should do more than the packager's
  default "enable me in Safari Settings" window. App Review has rejected
  wrapper apps that do nothing else.

## Store listings

Chrome Web Store and AMO public listings are an optional follow-up — neither
exists yet. [`store-compliance.md`](store-compliance.md) audits both builds
against the Chrome Web Store program policies and the Mozilla add-on policies —
the code and both manifests pass, and what is left is submission paperwork: the
Chrome privacy-practices answers (which must give the same answer the Firefox
manifest already gives: no data collected — see [README § Data
collection](README.md#data-collection)), the AMO source-code build
instructions, and the listing copy. The paperwork is drafted there ready to
paste, and [`store/listing.md`](store/listing.md) has the Chrome listing copy
field by field.
[`PRIVACY.md`](PRIVACY.md) is the privacy policy a listing can link to. The
listing screenshots live in `store/`, regenerated from the real extension by
two scripts — see [`store/README.md`](store/README.md).
