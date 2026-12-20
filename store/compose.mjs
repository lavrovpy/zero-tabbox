/**
 * Composites store/.raw/*.png onto the 1280x800 canvases both stores want,
 * and renders the Chrome-only 440x280 small promo tile (store/README.md).
 * Run `capture.mjs` first.
 *
 * This step only frames what capture.mjs produced. store/README.md — "What is
 * real in these images" is the claim it must not break.
 */
import { chromium } from 'playwright';
import { existsSync, readdirSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { HERE, executablePath, removeDir, resetDir } from './shared.mjs';

const RAW = join(HERE, '.raw');
/**
 * Listing language. `en` writes the committed default set (screenshots/ and
 * the promo tile); any other locale writes screenshots-<locale>/ and leaves
 * promo/ alone — the tile cannot be localized on the dashboard, so there is
 * exactly one, in the default language. Run capture.mjs with the same
 * SHOT_LOCALE first, or the captions will not match the UI inside the frames.
 */
const LOCALE = process.env.SHOT_LOCALE ?? 'en';
const OUT = join(HERE, LOCALE === 'en' ? 'screenshots' : `screenshots-${LOCALE}`);
const PROMO = join(HERE, 'promo');
const STAGE = join(HERE, '.stage');
const FONTS = join(HERE, '..', 'src', 'ui', 'fonts');
const ICON = join(HERE, '..', 'icons', 'icon128.png');
const ICON48 = join(HERE, '..', 'icons', 'icon48.png');

/**
 * Every capture a frame below embeds. Checked before OUT is touched, because
 * OUT holds the committed listing images and `store:compose` is a script of
 * its own: run alone on a clean checkout it would otherwise delete all five,
 * then compose frames whose `<img>` sources do not exist. A missing image
 * subresource fails nothing in a page load, so that run would log success and
 * exit 0, having silently replaced the screenshots with art-less ones.
 */
const REQUIRED = [
  'popup-live.png',
  'popup-live-dark.png',
  'onboarding.png',
  'options.png',
  'popup-swept.png',
];

const missing = REQUIRED.filter((name) => !existsSync(join(RAW, name)));
if (missing.length > 0) {
  throw new Error(
    `store/.raw is missing ${missing.join(', ')} — run \`bun store/capture.mjs\` first.`,
  );
}

/*
 * Frames are rendered into STAGE and only moved over OUT once every one of
 * them has succeeded, so no failure part-way through can leave the committed
 * listing images deleted or half-replaced. The check above cannot cover a
 * capture that exists but will not decode, and that is exactly a failure that
 * happens after the first frame is already written.
 */
resetDir(STAGE);

/**
 * Copied out of src/ui/theme.css by hand — nothing here reads that file, so a
 * colour changed there would leave the committed screenshots on the old
 * palette. tests/palette.test.ts fails when these drift: re-copy the values
 * and re-run both scripts.
 */
const PALETTE = {
  bg: '#f4f2ee', border: '#e0ddd4',
  fg: '#171613', fg3: '#79756a',
  accent: '#c2410c', emberSoft: '#ffe3d0',
};

/**
 * On-image copy per listing language. Keys mirror FRAMES names; every locale
 * must caption every frame. None of the non-English sets has been read by a
 * native speaker yet. The Ukrainian lines reuse the shipped UI's own
 * vocabulary (`закриття`, `закладки`, `День завершено` — _locales/uk) and the
 * manifest summary's voice ("коли ви скажете") rather than translating the
 * English captions word for word.
 */
const CAPTIONS = {
  en: {
    '01-popup-live': {
      headline: 'Every tab closes<br>at your cutoff.',
      sub: 'An open tab is an unfinished decision — something you meant to read, and didn\'t. The popup shows what\'s at stake and how long you have.',
    },
    '02-onboarding': {
      headline: 'Nothing closes until<br>you accept.',
      sub: 'Until then the extension does nothing at all.',
    },
    '03-options': {
      headline: 'Flexible setup.',
      sub: 'A deadline is what lets the mind let go — and it works because it cannot be negotiated. These settings choose when, never whether.',
    },
    '04-popup-swept': {
      headline: 'Day ended.',
      sub: 'What mattered is in your bookmarks. Everything else was never going to be read.',
    },
    '05-theme': {
      headline: 'Follows your<br>system theme.',
      sub: 'Light and dark are the same UI. There is deliberately no theme setting to manage.',
    },
  },
  uk: {
    '01-popup-live': {
      headline: 'Всі вкладки закриються,<br>коли ви скажете.',
      sub: 'Відкрита вкладка — незавершене рішення: щось, що ви збиралися прочитати, та так і не прочитали. Розширення показує, що на кону та скільки часу лишилося.',
    },
    '02-onboarding': {
      headline: 'Активується тільки<br>після вашої згоди.',
      sub: 'Вкладки не почнуть закриватися, доки ви не приймете умови.',
      // The uk onboarding card is taller than the en one (its terms run
      // longer), so at the default 525px it climbs into the caption.
      width: 460,
    },
    '03-options': {
      headline: 'Гнучкі налаштування.',
      sub: 'Час закриття не обговорюється — саме тому він працює. Тут ви обираєте, коли це станеться або не станеться.',
    },
    '04-popup-swept': {
      headline: 'День завершено.',
      sub: 'Важливе — у ваших закладках. Решту ви однаково не прочитали б.',
    },
    '05-theme': {
      headline: 'Підлаштовується під<br>тему системи.',
      sub: 'Світла й темна — той самий інтерфейс. Окремого налаштування теми немає — і це навмисно.',
    },
  },
  de: {
    '01-popup-live': {
      headline: 'Jeder Tab schließt<br>zu Ihrer Schließzeit.',
      sub: 'Ein offener Tab ist eine offene Entscheidung – etwas, das Sie lesen wollten und nicht gelesen haben. Das Popup zeigt, was auf dem Spiel steht und wie viel Zeit bleibt.',
    },
    '02-onboarding': {
      headline: 'Nichts schließt, bevor<br>Sie zustimmen.',
      sub: 'Bis dahin tut die Erweiterung gar nichts.',
    },
    '03-options': {
      headline: 'Flexibel einstellbar.',
      sub: 'Eine Frist lässt den Kopf loslassen – und sie wirkt, weil sie nicht verhandelbar ist. Hier wählen Sie, wann, nie ob.',
    },
    '04-popup-swept': {
      headline: 'Tag beendet.',
      sub: 'Was zählte, ist in Ihren Lesezeichen. Den Rest hätten Sie ohnehin nie gelesen.',
    },
    '05-theme': {
      headline: 'Folgt dem<br>Systemdesign.',
      sub: 'Hell und dunkel sind dieselbe Oberfläche. Eine Design-Einstellung gibt es bewusst nicht.',
    },
  },
  es: {
    '01-popup-live': {
      headline: 'Todas las pestañas se cierran<br>a tu hora.',
      sub: 'Una pestaña abierta es una decisión pendiente: algo que ibas a leer y no leíste. La ventana muestra qué está en juego y cuánto tiempo te queda.',
    },
    '02-onboarding': {
      headline: 'Nada se cierra hasta<br>que aceptas.',
      sub: 'Hasta entonces, la extensión no hace nada.',
      // Taller card than en, like uk's: at 525px it climbs into the caption.
      width: 460,
    },
    '03-options': {
      headline: 'Configuración flexible.',
      sub: 'Un plazo es lo que deja descansar a la mente, y funciona porque no se negocia. Aquí eliges cuándo, nunca si ocurre.',
    },
    '04-popup-swept': {
      headline: 'Día terminado.',
      sub: 'Lo importante está en tus marcadores. El resto nunca lo ibas a leer.',
    },
    '05-theme': {
      headline: 'Sigue el tema<br>del sistema.',
      sub: 'Claro y oscuro son la misma interfaz. No hay ningún ajuste de tema, y es a propósito.',
    },
  },
  fr: {
    '01-popup-live': {
      headline: 'Tous les onglets se ferment<br>à votre heure.',
      sub: "Un onglet ouvert est une décision en suspens : quelque chose que vous vouliez lire, et que vous n'avez pas lu. La fenêtre montre ce qui est en jeu et le temps qu'il vous reste.",
    },
    '02-onboarding': {
      headline: 'Rien ne se ferme avant<br>votre accord.',
      sub: "D'ici là, l'extension ne fait strictement rien.",
      // Taller card than en, like uk's: at 525px it climbs into the caption.
      width: 460,
    },
    '03-options': {
      headline: 'Réglages souples.',
      sub: "Une échéance permet à l'esprit de lâcher prise — et elle marche parce qu'elle ne se négocie pas. Ces réglages choisissent quand, jamais si.",
    },
    '04-popup-swept': {
      headline: 'Journée terminée.',
      sub: "Ce qui comptait est dans vos favoris. Le reste, vous ne l'auriez jamais lu.",
    },
    '05-theme': {
      headline: 'Suit le thème<br>du système.',
      sub: "Clair et sombre, c'est la même interface. Aucun réglage de thème, et c'est voulu.",
    },
  },
  pl: {
    '01-popup-live': {
      headline: 'Każda karta zamyka się<br>o twojej godzinie.',
      sub: 'Otwarta karta to niepodjęta decyzja — coś do przeczytania, co wciąż czeka. Okienko pokazuje, co przepadnie i ile zostało czasu.',
    },
    '02-onboarding': {
      headline: 'Nic się nie zamknie<br>bez twojej zgody.',
      sub: 'Do tego czasu rozszerzenie nic nie robi.',
      // Taller card than en, like uk's: at 525px it climbs into the caption.
      width: 460,
    },
    '03-options': {
      headline: 'Elastyczne ustawienia.',
      sub: 'Termin pozwala głowie odpuścić — i działa, bo nie podlega negocjacji. Tu wybierasz, kiedy — nie czy.',
    },
    '04-popup-swept': {
      headline: 'Dzień zakończony.',
      sub: 'To, co ważne, jest w zakładkach. Reszty i tak nikt by nie przeczytał.',
    },
    '05-theme': {
      headline: 'Dopasowuje się<br>do motywu systemu.',
      sub: 'Jasny i ciemny to ten sam interfejs. Ustawienia motywu celowo nie ma.',
    },
  },
  pt_BR: {
    '01-popup-live': {
      headline: 'Todas as guias fecham<br>no seu horário.',
      sub: 'Uma guia aberta é uma decisão pendente: algo que você ia ler e não leu. O pop-up mostra o que está em jogo e quanto tempo falta.',
    },
    '02-onboarding': {
      headline: 'Nada fecha antes<br>do seu aceite.',
      sub: 'Até lá, a extensão não faz nada.',
    },
    '03-options': {
      headline: 'Configuração flexível.',
      sub: 'Um prazo é o que deixa a cabeça descansar — e funciona porque não se negocia. Aqui você escolhe quando, nunca se.',
    },
    '04-popup-swept': {
      headline: 'Dia encerrado.',
      sub: 'O que importava está nos seus favoritos. O resto você nunca ia ler.',
    },
    '05-theme': {
      headline: 'Segue o tema<br>do sistema.',
      sub: 'Claro e escuro são a mesma interface. De propósito, não há ajuste de tema.',
    },
  },
};

if (!CAPTIONS[LOCALE]) {
  throw new Error(`no captions for SHOT_LOCALE=${LOCALE} — add a set to CAPTIONS in compose.mjs`);
}
const C = CAPTIONS[LOCALE];

/**
 * @type {{name:string, headline:string, sub:string, body:string, artStyle?:string}[]}
 *
 * Poster layout: brand lockup, centered headline and caption, capture anchored
 * to (and bleeding off) the bottom edge. Widths are tuned per raw aspect so
 * the art's top edge clears the copy (~340px); the options page is taller than
 * wide, so it pins to the top of the art zone and crops at the bottom instead.
 */
const FRAMES = [
  {
    name: '01-popup-live',
    ...C['01-popup-live'],
    body: `<img class="shot" style="width:710px" src="${RAW}/popup-live.png">`,
  },
  {
    name: '02-onboarding',
    ...C['02-onboarding'],
    body: `<img class="shot" style="width:${C['02-onboarding'].width ?? 525}px" src="${RAW}/onboarding.png">`,
  },
  {
    name: '03-options',
    ...C['03-options'],
    body: `<img class="shot" style="width:620px" src="${RAW}/options.png">`,
    artStyle: 'top:340px;bottom:auto;align-items:flex-start',
  },
  {
    name: '04-popup-swept',
    ...C['04-popup-swept'],
    body: `<img class="shot" style="width:650px" src="${RAW}/popup-swept.png">`,
  },
  {
    name: '05-theme',
    ...C['05-theme'],
    body:
      `<div class="pair">` +
      `<img class="shot" style="width:600px" src="${RAW}/popup-live.png">` +
      `<img class="shot" style="width:600px" src="${RAW}/popup-live-dark.png">` +
      `</div>`,
  },
];

const css = `
@font-face { font-family: 'Geist'; src: url('${FONTS}/Geist-Variable.woff2') format('woff2');
  font-weight: 100 900; font-display: block; }
@font-face { font-family: 'JetBrains Mono'; src: url('${FONTS}/JetBrainsMono-Regular.woff2') format('woff2');
  font-weight: 400; font-display: block; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: 1280px; height: 800px; overflow: hidden; }
body {
  font-family: 'Geist', system-ui, sans-serif;
  background: ${PALETTE.bg};
  color: ${PALETTE.fg};
  display: flex; flex-direction: column; align-items: center; text-align: center;
  padding-top: 64px;
}
/* A soft ember bloom behind the art so the canvas is not a flat rectangle. */
body::before {
  content: ''; position: fixed; inset: auto -20% -45% -20%;
  height: 700px; border-radius: 50%;
  background: radial-gradient(ellipse, ${PALETTE.emberSoft} 0%, rgba(255,227,208,0) 65%);
  z-index: 0;
}
.brand { display: flex; align-items: center; justify-content: center; gap: 9px;
  margin-bottom: 26px; position: relative; z-index: 1; }
.brand img { width: 28px; height: 28px; display: block; }
.brand span { font-size: 18px; font-weight: 500; letter-spacing: -.01em; color: ${PALETTE.fg}; }
h1 { font-size: 50px; line-height: 1.06; letter-spacing: -.028em; font-weight: 500;
  position: relative; z-index: 1; }
p { margin-top: 20px; font-size: 18px; line-height: 1.5; color: ${PALETTE.fg3};
  max-width: 52ch; margin-left: auto; margin-right: auto; position: relative; z-index: 1; }
.art { position: absolute; left: 0; right: 0; bottom: -3px; display: flex;
  justify-content: center; align-items: flex-end; z-index: 1; }
.shot { display: block; border-radius: 12px 12px 0 0; border: 1px solid ${PALETTE.border};
  border-bottom: none; box-shadow: 0 -18px 50px -20px rgba(23,22,19,.30); }
.pair { display: flex; gap: 26px; align-items: flex-end; }
`;


/**
 * The Chrome small promo tile. No capture in it: at 440x280 a popup would be
 * illegible, and the tile is shown next to the listing's own screenshots.
 * Chrome cannot localize this asset, so it carries no more copy than the
 * manifest description already does in every locale.
 */
const TILE = {
  name: 'small-tile-440x280',
  width: 440,
  height: 280,
  html: `<div class="brand"><img src="${ICON48}"><span>zero-tabbox</span></div>
<h1>Every tab closes<br>at your cutoff.</h1>`,
};

/**
 * The screenshots' poster layout at tile scale: same lockup, headline and
 * bottom ember bloom, just centered vertically since there is no art below.
 */
const tileCss = `
html, body { width: ${TILE.width}px; height: ${TILE.height}px; }
body { padding-top: 0; justify-content: center; }
body::before { height: 260px; inset: auto -30% -55% -30%; }
.brand { margin-bottom: 18px; }
.brand img { width: 24px; height: 24px; }
.brand span { font-size: 15px; }
h1 { font-size: 36px; }
`;

const browser = await chromium.launch({
  executablePath,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

for (const f of FRAMES) {
  const html = `<!doctype html><meta charset="utf-8"><style>${css}</style>
<body>
  <div class="brand"><img src="${ICON48}"><span>zero-tabbox</span></div>
  <h1>${f.headline}</h1><p>${f.sub}</p>
  <div class="art"${f.artStyle ? ` style="${f.artStyle}"` : ''}>${f.body}</div>
</body>`;
  const file = join(HERE, '.frame.html');
  writeFileSync(file, html);
  await page.goto(`file://${file}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);

  // The existence check above cannot see a capture that is present but not
  // decodable, and a broken `<img>` still renders a frame the script would
  // happily commit. Ask the document instead of the filesystem.
  const undecoded = await page.evaluate(() =>
    [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src),
  );
  if (undecoded.length > 0) {
    throw new Error(`${f.name}: capture(s) did not decode — ${undecoded.join(', ')}`);
  }

  await page.screenshot({ path: join(STAGE, `${f.name}.png`) });
  console.log('composed', f.name);
}
// The tile exists once, in the default language — see the LOCALE comment.
if (LOCALE === 'en') {
  const html = `<!doctype html><meta charset="utf-8"><style>${css}${tileCss}</style>
<body>${TILE.html}</body>`;
  const file = join(HERE, '.frame.html');
  writeFileSync(file, html);
  await page.setViewportSize({ width: TILE.width, height: TILE.height });
  await page.goto(`file://${file}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  const undecoded = await page.evaluate(() =>
    [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src),
  );
  if (undecoded.length > 0) throw new Error(`${TILE.name}: icon did not decode — ${undecoded.join(', ')}`);
  await page.screenshot({ path: join(STAGE, `${TILE.name}.png`) });
  console.log('composed', TILE.name);
}

await browser.close();
unlinkSync(join(HERE, '.frame.html'));

// Every frame rendered: now, and only now, replace the committed sets.
resetDir(OUT);
if (LOCALE === 'en') resetDir(PROMO);
for (const name of readdirSync(STAGE)) {
  const dest = name === `${TILE.name}.png` ? PROMO : OUT;
  renameSync(join(STAGE, name), join(dest, name));
}
removeDir(STAGE);
console.log(`composed to ${OUT}${LOCALE === 'en' ? ' and store/promo' : ''}`);
