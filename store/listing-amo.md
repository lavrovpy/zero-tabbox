# AMO listing — copy to paste

Every field the AMO submission flow asks for, in the order it asks. The Chrome
equivalent is [`listing.md`](listing.md); the two differ more than they look —
AMO has its own category tree, takes screenshot captions, wants the privacy
policy as *text* rather than a URL, and renders a Markdown subset instead of
Chrome's plain text.

Screenshot captions (both languages) live in [`README.md`](README.md#the-set).
Reviewer notes live in [`store-compliance.md`](../store-compliance.md#5-amo-submission--reviewer-notes).

## Before you start

```bash
bun run verify                  # typecheck, tests, both builds, addons-linter
bun run package                 # artifacts/zero-tabbox-firefox-<version>.zip
git archive --format=zip -o artifacts/zero-tabbox-source-1.0.0.zip HEAD
```

`git archive` is the source archive: tracked files only, so `node_modules/`,
`dist/` and `artifacts/` are excluded by `.gitignore` without a manual filter,
and `bun.lock` — which the reviewer's build needs — is included because it is
committed. Verify with `unzip -l` before uploading.

## Submit a New Add-on

| Step | Answer |
| --- | --- |
| Distribution channel | **On this site** (listed). *Not* "On your own" — that is the unlisted channel in [`publishing.md`](../publishing.md). |
| Upload file | `artifacts/zero-tabbox-firefox-1.0.0.zip` |
| Compatible platforms | Firefox. Android only if `gecko_android` stays in the manifest (see `store-compliance.md` F3). |
| "Do you need to submit source code?" | **Yes** — `Bun.build` is a module bundler. Upload `artifacts/zero-tabbox-source-1.0.0.zip`. |

## Describe Add-on

**Name**

```
zero-tabbox
```

**Add-on URL** (slug)

```
zero-tabbox
```

**Summary** (250 max; this is 100)

```
Closes every tab at your daily cutoff. Yesterday's clutter stops taxing your attention and your RAM.
```

**Description** — AMO renders a Markdown subset: bold, italic, monospace,
links, abbreviations, code blocks, blockquotes, and ordered/unordered lists.
No headings and no tables, which is why this is bold lines rather than `##`.

```
Every tab closes at your cutoff. Your attention is finite, and every open tab keeps a claim on it.

An open tab is an unfinished decision: something you meant to read or deal with, and didn't. Research on task switching shows that unfinished business keeps claiming attention until a deadline ends it — and studies of tab overload find that most people hang on to tabs they know they will never read, and feel worse for it. If you have twenty minutes to read one article, you should spend them reading it, not choosing among twenty.

zero-tabbox is that deadline. It closes every open tab at times of day you choose. That is all it does.

Pick up to four cutoffs a day. Before each one the toolbar badge counts down, and one system notification tells you the time is coming. At the cutoff every tab in every window closes, and you are left with a single clean new tab.

There is no archive, no history, no restore and no snooze. If a page matters, bookmark it — "Bookmark all tabs" in the popup writes the open tabs to a dated folder in your own bookmarks, and a setting can do that automatically before every cutoff. Pinned tabs can be kept.

Nothing is scheduled until you have read and accepted the terms on the page shown at install. Until then the extension does nothing at all.

**Privacy:** the extension makes no network request of any kind. It has no host permissions and no content scripts. Tab titles and URLs are read only to count tabs, close them and write the bookmarks you ask for; they are never stored by the extension or sent anywhere. Firefox states the same thing in the install prompt, from the manifest.

**Keyboard:** Alt+Shift+E ends the day now.

Interface in English and Ukrainian, following your browser.

Works in private windows if you allow it, under the same rules — tabs in a private window are never bookmarked.

Open source, MIT: https://github.com/lavrovpy/zero-tabbox
```

**Categories** (up to 2) — from AMO's own tree, which has no Productivity:

- **Tabs**
- **Bookmarks**

**Tags** — a fixed picker in the dashboard, not free text. Choose from what it
offers; nothing here depends on the selection.

**Support contact**

| Field | Value |
| --- | --- |
| Support site | https://github.com/lavrovpy/zero-tabbox/issues |
| Support email | Optional when a support site is given. Leave blank rather than publishing a personal address. |

**License** — MIT (in AMO's picker; matches [`LICENSE`](../LICENSE)).

**This add-on has a privacy policy** — tick it and paste the block below.
Not required (nothing is transmitted), but the extension's whole claim is that
it records nothing, so make the claim where users read it. AMO requires the
full text; it will not accept a link to a hosted policy, which is why this is
[`PRIVACY.md`](../PRIVACY.md) with its storage table flattened to a list.

```
zero-tabbox collects no data. Nothing you do with it is transmitted anywhere, and nothing about the tabs it closes is retained.

That is the whole policy. The rest of this is the detail behind it, so the claim can be checked rather than taken on faith.

**No data is collected or transmitted**

The extension makes no network request of any kind. It declares no host permissions, runs no content scripts, and contains no analytics, telemetry, crash reporting, advertising or tracking code. Even its two typefaces ship inside the package rather than being fetched, so there is no request to a font host either. There is no server, no account, and no third party involved.

The same declaration is made machine-readably in the manifest, as `data_collection_permissions: {"required": ["none"]}`, which Firefox shows you in the install prompt before you install the extension.

**What is stored on your device**

Everything the extension stores lives in your browser's local extension storage (`storage.local`), on your device, under exactly six keys:

* `settings` — your cutoff times, how many minutes of notice you want, three on/off switches, and which interface language you picked.
* `accepted` — whether you accepted the extension's terms. Nothing is scheduled until you have.
* `lastAutoCutoffId` — which scheduled cutoff last ran, so it does not run twice.
* `lastSweep` — when the last close ran, how many tabs it closed, and whether they were bookmarked first.
* `stats` — how many tabs have been closed since you installed it.
* `version` — the storage format version.

Nothing per-tab is ever written. No URL, no page title, no favicon, no tab group, no window layout — not for the tabs it closes, and not for any other tab. There is no archive, no history and no export, which is the point of the extension rather than an oversight.

Uninstalling the extension removes this storage with it.

**What the extension reads, and why**

To close your tabs it has to enumerate them, so it holds the `tabs` permission, which gives it access to the titles and URLs of your open tabs. Those values are used for three things, all in memory and all on your device:

1. counting how many tabs the next close would take, to show you the number;
2. writing bookmarks, when you press "Bookmark all tabs" or turn on "bookmark everything first";
3. closing the tabs.

They are not written to extension storage, not logged, and not sent anywhere.

**Bookmarks**

Bookmarking is the only way to keep a page past a cutoff, and it happens only when you ask for it — by pressing "Bookmark all tabs" in the popup, or by turning on the "bookmark everything first" setting. Nothing is bookmarked silently.

Bookmarks are written to a dated folder (`zero-tabbox / YYYY-MM-DD`) in **your browser's own bookmarks**. They belong to you and to your browser, not to this extension: the extension keeps no copy and no reference to them, never reads them back, and cannot reopen the pages they point to. Deleting them is entirely your business, in your browser's bookmark manager.

**Private windows**

Firefox does not give extensions access to private browsing unless you switch it on for that extension, and this extension does not ask you to. If you do switch it on, private windows are closed under the same rules — but their tabs are never bookmarked, because a bookmark would outlive the private session and leave exactly the record a private window exists not to leave.

**Notifications**

If the system notification is left on, one notification appears before each cutoff, naming the time. It is generated locally by your browser, has no buttons, and nothing is reported when it appears or is dismissed.

**Children**

The extension is not directed at children and collects no data from anyone, including children.

**Changes to this policy**

If this ever changes — which would mean the extension had stopped being the thing described here — the change will be published with a new date, here and in the extension's store listings.

**Contact**

Questions, or a claim here you think is wrong: open an issue at https://github.com/lavrovpy/zero-tabbox/issues
```

**Experimental** — No. **Requires payment** — No.

**Notes to reviewer** — paste `store-compliance.md` §5 verbatim, and check the
`bun@` version in it still matches [`.bun-version`](../.bun-version).

## Edit Product Page (after the version is created)

**Icon** — `icons/icon128.png`.

**Screenshots** — `store/screenshots/01…05` in order, each with its caption
from [`README.md`](README.md#the-set). AMO takes captions; Chrome does not,
which is the one asset difference between the two listings.

**Add-on Media / homepage** — https://github.com/lavrovpy/zero-tabbox

## Ukrainian locale

AMO localizes listing copy per locale, and the add-on already ships a
Ukrainian UI. The summary is the shipped manifest string:

```
Закриває всі вкладки, коли ви скажете. Вчорашній безлад більше не розсіює вашу увагу та не засмічує оперативну пам'ять.
```

Screenshots: `store/screenshots-uk/01…05`, captions in
[`README.md`](README.md#the-set). The detailed description has no Ukrainian
translation yet — English-only is a complete, submittable listing, and a locale
can be added later without a code review.
