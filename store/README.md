# Store listing assets

The screenshots both listings need, and the scripts that regenerate them.

```bash
bun add --dev playwright && bunx playwright install chromium   # once, ad hoc
bun run build                 # store/capture.mjs loads dist/chrome
bun store/capture.mjs         # store/.raw/*.png — the extension, rendering itself
bun store/compose.mjs         # store/screenshots/*.png and store/promo/*.png
```

Playwright is deliberately **not** a devDependency. It is heavy, it is needed
once per listing refresh, and `package.json` staying at five devDependencies is
worth something during AMO source review. `store/.raw/` and `store/.profile/`
are intermediates and are gitignored; only the listing sets —
`store/screenshots/` and one `store/screenshots-<locale>/` per shipped catalog —
are committed.

`CHROMIUM_PATH` — see the header of `store/capture.mjs`.

## What is real in these images

`capture.mjs` drives a real Chromium with `dist/chrome` loaded unpacked. Every
pixel of UI inside every frame is the extension rendering its own HTML, CSS and
fonts against its own `chrome.storage`. "24 tabs close at" is counted live by
`bookmarks.ts` from 24 tabs genuinely open in that profile — the tab strip is
real, but no image shows it, because a page capture only ever sees page
content. The historical numbers are not live: `capture.mjs` seeds the settings
and the history — "4,187 tabs closed" and "31 last sweep" on the options page,
"23 tabs closed" in the swept popup — into `chrome.storage`, because a capture
profile has no past to show. The extension renders those from storage; nothing
is typed into a mockup. The decoy tabs are invented placeholder titles, never
real browsing: these images are public forever, and the listing's whole claim
is that the extension records nothing.

`compose.mjs` frames each capture on a backdrop in the extension's own colours
— copied out of `src/ui/theme.css` by hand, not read from it (see `PALETTE`) —
under a headline and a caption. The frame rounds, borders and shadows the
capture; inside it nothing is retouched, redrawn or enhanced, and no browser
chrome is imitated.

The captures pin `settings.locale` so a rerun is deterministic whatever
language the capturing machine is in; `SHOT_LOCALE` (default `en`) chooses it.
A localized set is regenerated with (Ukrainian shown; `SHOT_LOCALE` is the
`_locales` folder name, and the de, es, fr, pl and pt_BR sets were captured
with `SHOT_LANG` set to `de-DE`, `es-ES`, `fr-FR`, `pl-PL` and `pt-BR`):

```bash
SHOT_LOCALE=uk bun store/capture.mjs
SHOT_LOCALE=uk bun store/compose.mjs   # store/screenshots-uk/*.png
bun store/capture.mjs                  # put .raw back in the default language
```

A non-`en` locale writes `store/screenshots-<locale>/` from the caption copy
in `compose.mjs`'s `CAPTIONS`, and leaves `store/promo/` alone — the tile
cannot be localized on the dashboard, so it exists once, in the default
language. Run both scripts with the same `SHOT_LOCALE`: `.raw` carries no
locale marker, so composing one language's captions over the other's captures
fails nothing visibly — hence the third command above. Listing copy itself
lives in each dashboard and is not covered by `_locales` (see
`store-compliance.md`, finding L1).

## Specs

Both stores are satisfied by one set at **1280×800**.

| | Chrome Web Store | AMO |
| --- | --- | --- |
| Size | 1280×800 (640×400 also accepted) | 1280×800 recommended — the max display size; otherwise 1.6:1 |
| Count | 1–5 | Optional, more allowed |
| Format | 24-bit PNG (no alpha) or JPEG | PNG or JPEG |
| Framing | Full-bleed, square corners, no padding | Same |
| Captions | Not supported | Supported — use them |

The committed files are 1280×800 24-bit RGB PNGs with no alpha channel, so they
satisfy the stricter of the two.

Chrome additionally wants a **440×280 small promo tile**, which `compose.mjs`
also renders, to `store/promo/small-tile-440x280.png`. It holds no capture —
a popup is illegible at that size — only the icon, the name and the tagline.
The optional 1400×560 marquee is not generated. The listing copy to paste
alongside these is in [`listing.md`](listing.md).

## The set

Order matters on Chrome: the first screenshot is what appears on search cards
and at the top of the listing.

| # | File | Shows | AMO caption |
| --- | --- | --- | --- |
| 1 | `01-popup-live.png` | The popup: how many tabs are at risk, the next cutoff, the countdown, both actions | An open tab is an unfinished decision. This is what is at stake, and how long you have. |
| 2 | `02-onboarding.png` | The install-time contract | Nothing is scheduled until you accept these terms. |
| 3 | `03-options.png` | Every setting there is, including the interface language | A deadline is what lets the mind let go — it works because it cannot be negotiated. |
| 4 | `04-popup-swept.png` | The "Day ended" state | The day ends at zero. What mattered is in your bookmarks. |
| 5 | `05-theme.png` | The popup in light and dark | Follows the system theme. |

Shot 2 does double duty: it is the most distinctive thing the extension has,
and it is the answer to the question a reviewer asks first about an extension
that requests `tabs` and then closes everything — *did the user agree to this?*

The Ukrainian set (`store/screenshots-uk/`, same files and order) goes under
the listing's Ukrainian language tab on Chrome. Its AMO captions:

| # | Caption (uk) |
| --- | --- |
| 1 | Відкрита вкладка — незавершене рішення. Ось що на кону і скільки часу лишилося. |
| 2 | Вкладки не почнуть закриватися, доки ви не приймете ці умови. |
| 3 | Час закриття не обговорюється — саме тому він працює. |
| 4 | День закінчується на нулі. Важливе — у закладках. |
| 5 | Підлаштовується під тему системи. |

The German, Spanish, French, Polish and Brazilian Portuguese sets
(`store/screenshots-{de,es,fr,pl,pt_BR}/`) go under their language tabs the
same way. No native speaker has read their captions yet. AMO captions:

| # | de | es | fr | pl | pt_BR |
| --- | --- | --- | --- | --- | --- |
| 1 | Ein offener Tab ist eine offene Entscheidung. Das steht auf dem Spiel, und so viel Zeit bleibt. | Una pestaña abierta es una decisión pendiente. Esto es lo que está en juego y el tiempo que te queda. | Un onglet ouvert est une décision en suspens. Voici ce qui est en jeu, et le temps qu'il vous reste. | Otwarta karta to niepodjęta decyzja. Oto co przepadnie i ile zostało czasu. | Uma guia aberta é uma decisão pendente. Isto é o que está em jogo, e quanto tempo falta. |
| 2 | Nichts wird geplant, bevor Sie diese Bedingungen akzeptieren. | No se programa nada hasta que aceptas estas condiciones. | Rien n'est programmé avant que vous acceptiez ces conditions. | Nic nie zostanie zaplanowane, dopóki nie zaakceptujesz tych warunków. | Nada é agendado até você aceitar estes termos. |
| 3 | Eine Frist lässt den Kopf loslassen – sie wirkt, weil sie nicht verhandelbar ist. | Un plazo deja descansar a la mente, y funciona porque no se negocia. | Une échéance permet à l'esprit de lâcher prise — elle marche parce qu'elle ne se négocie pas. | Termin pozwala głowie odpuścić — działa, bo nie podlega negocjacji. | Um prazo deixa a cabeça descansar — e funciona porque não se negocia. |
| 4 | Der Tag endet bei null. Was zählte, ist in Ihren Lesezeichen. | El día termina en cero. Lo importante está en tus marcadores. | La journée finit à zéro. Ce qui comptait est dans vos favoris. | Dzień kończy się na zerze. To, co ważne, jest w zakładkach. | O dia termina no zero. O que importava está nos seus favoritos. |
| 5 | Folgt dem Systemdesign. | Sigue el tema del sistema. | Suit le thème du système. | Dopasowuje się do motywu systemu. | Segue o tema do sistema. |

**Not covered:** the pre-cutoff badge countdown and the system notification.
Both are browser and OS chrome, which a page screenshot cannot capture — a
headless capture only ever sees page content. Getting those honestly needs a
real desktop screen capture with the extension installed. Do not mock them.

## Shot 3's time format

Chromium formats `<input type="time">` from the browser's UI language, which
`capture.mjs` pins via `SHOT_LANG` (default `en-GB`) — so the committed shot
reads `13:00` / `18:00`, and `SHOT_LANG=en-US` gives the 12-hour render. Why
the chip has to survive either is `sweep-controls.spec.md` § "The cutoff time
is legible in any browser UI language".

`--lang` alone does not pin it. That flag and Playwright's `locale` set
`navigator.language` and `Intl`; this control reads neither. Measured against
the built theme on a host whose own locale is 12-hour: with `--lang=en-GB` and
`locale: 'en-GB'` the chip is still the 12-hour widget at 74px, and only
`LANG=en_GB.UTF-8` in the browser process's environment brings it to 47px.
`capture.mjs` therefore passes `LANG`/`LANGUAGE`/`LC_ALL` through `env` as
well; without that the format is silently inherited from whatever shell the
capture runs in, which is what made an earlier committed set unreproducible on
another machine.

## What "regenerate" does and does not guarantee

Re-running the two scripts reproduces the *content* of the committed set. It
does not reproduce the bytes, and cannot: text rasterization depends on the
host's font stack, so the same commands on two machines give images that
differ across most of the frame while showing the same thing. Measured: on one
machine, a rerun is pixel-identical to that machine's previous run except where
content actually changed, while the same shot rendered on a different machine
differs over the whole canvas.

So do not treat a diff in `store/screenshots/` as a regression, and do not
re-commit a regenerated set just because the bytes moved — only when the
content did. Otherwise the images churn once per contributor.

## Where these get uploaded

**Chrome** — Developer Dashboard → the item → **Store listing** → *Graphic
assets*. Screenshots (drag to order), the 128×128 icon, the 440×280 tile. Save
draft, then **Submit for review**. Screenshots can be swapped later without a
code review, but any listing edit re-enters review.

**AMO** — Developer Hub → the add-on → **Edit Product Page** → *Screenshots*.
Upload and add the caption from the table above to each.
