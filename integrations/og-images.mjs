// Картинки для соцмереж і месенджерів (og:image), 1200×630. Кожна сторінка має власну:
// знак, назва розділу й заголовок сторінки. Малює їх збірка, тож нова сторінка чи
// програма в каталозі отримує картинку сама, а заголовок на ній не розходиться зі сторінкою.
//
// Як це працює. Layout пише в og:image адресу /og/<шлях сторінки>.png (src/lib/og-path.js).
// Після збірки інтеграція читає готові сторінки: для кожної адреси з /og/ бере заголовок
// з og:title і малює файл. Текст верстає satori шрифтами сайту (Manrope, Inter з @fontsource)
// і перетворює літери на контури, тому картинка однакова на будь-якій машині й не залежить
// від шрифтів, установлених у системі. Растр робить sharp.
//
// Файл лежить поза src/ навмисно: Tailwind читає текст усіх файлів у src/ і прийняв би
// значення стилів звідси (flex, absolute, uppercase) за класи для сторінок.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import sharp from 'sharp';
import { OG_CARD_WIDTH, OG_CARD_HEIGHT, isOgCardPath, ogCardPath } from '../src/lib/og-path.js';

const require = createRequire(import.meta.url);

// Кольори темної теми сайту (global.css) і акцент знака з favicon.
const INK = '#F3F6F9';
const MUTED = '#9AA7B4';
const BG = '#14181C';
const ACCENT = '#FF8A2A';

// Шрифт у @fontsource порізаний на набори знаків: кирилиця, латиниця з цифрами й
// розділовими знаками, розширені набори (у них, зокрема, знак гривні). satori з кількох
// файлів з однією назвою бере лише один, тому кожен набір отримує власну назву, а в
// стилі тексту вони перелічені по черзі: знак береться з першого набору, де він є.
const SUBSETS = ['cyrillic', 'latin', 'cyrillic-ext', 'latin-ext'];
const FONT_FILES = [
  { name: 'Manrope', pkg: '@fontsource/manrope', file: 'manrope', weight: 700 },
  { name: 'Inter', pkg: '@fontsource/inter', file: 'inter', weight: 500 },
];
/** @param {string} name */
const family = (name) => SUBSETS.map((subset) => `${name} ${subset}`).join(', ');
const DISPLAY = family('Manrope');
const SANS = family('Inter');

let fontsCache;
function loadFonts() {
  if (!fontsCache) {
    fontsCache = FONT_FILES.flatMap(({ name, pkg, file, weight }) => {
      const dir = path.join(path.dirname(require.resolve(`${pkg}/package.json`)), 'files');
      return SUBSETS.map((subset) => ({
        name: `${name} ${subset}`,
        weight,
        style: 'normal',
        data: fs.readFileSync(path.join(dir, `${file}-${subset}-${weight}-normal.woff`)),
      }));
    });
  }
  return fontsCache;
}

/**
 * Вузол розмітки для satori (той самий вигляд, що в елемента React, але без React).
 * @param {string} type
 * @param {Record<string, string | number>} style
 * @param {unknown} [children]
 */
const el = (type, style, children) => ({ type, props: { style, children } });

/**
 * Назва розділу над заголовком. Лише там, де заголовок сам не каже, що це за сторінка.
 * @param {string} route шлях сторінки, напр. «/granty/x/»
 */
export function cardLabel(route) {
  if (/^\/granty\/[^/]+\/$/.test(route)) return 'Каталог грантів';
  if (/^\/blog\/[^/]+\/$/.test(route)) return 'Блог';
  if (/^\/video\/[^/]+\/$/.test(route)) return 'Відео';
  return '';
}

const NBSP = '\u00A0';
// Невидимий знак без ширини, що забороняє перенос у цьому місці (word joiner).
// У шрифтах його немає, і не треба: він нічого не малює.
const JOINER = '\u2060';

/**
 * Нерозривні місця, щоб рядок на картці не обривався на «у», «на», «для», «і», перед тире,
 * посеред суми чи дати («500 000 ₴», «20 тис. євро», «з 1 вересня»), посеред короткої назви
 * в лапках («Власна справа») та на дефісі чи короткому тире всередині слова й діапазону
 * («бізнес-план», «18–25»).
 * @param {string} text
 */
export function tidy(text) {
  return text
    .replace(/«[^«»]{1,24}»/gu, (name) => (name.split(' ').length <= 3 ? name.replaceAll(' ', NBSP) : name))
    .replace(/(\d) (?=\d{3}(?!\d))/gu, `$1${NBSP}`)
    .replace(/(\d) (?=(?:₴|%|грн|тис\.|млн|млрд|га|євро)(?![\p{L}\p{N}]))/gu, `$1${NBSP}`)
    .replace(/(?<![\d.,])(\d{1,2}) (?=\p{L})/gu, `$1${NBSP}`)
    .replace(/ (?=[—–])/gu, NBSP)
    .replace(/(?<![\p{L}\p{N}])(\p{L}{1,2}|для|про|від|під|без|при|над|між) (?=\S)/giu, `$1${NBSP}`)
    .replace(/(?<=[\p{L}\p{N}])([-–])(?=[\p{L}\p{N}])/gu, `$1${JOINER}`);
}

/**
 * Заголовок для картки з og:title: без хвоста з назвою сайту (на картці вона вже є поруч зі знаком).
 * @param {string} ogTitle
 */
export function cardTitle(ogTitle) {
  return tidy(ogTitle.replace(/\s*\|\s*(?:Гранти )?ГрантПлан\s*$/u, '').trim());
}

// Розмір заголовка за довжиною: короткий стоїть крупно, довгий вміщається в три рядки.
// Пари «до скількох знаків, кегль»; другий ряд для вузької колонки поруч із кадром відео.
const TITLE_SIZES = [[28, 80], [44, 68], [64, 58], [90, 48], [Infinity, 40]];
const TITLE_SIZES_NARROW = [[24, 64], [40, 56], [60, 48], [90, 40], [Infinity, 34]];

// Фон: сітка й тепла пляма у верхньому правому куті, як на першій картинці сайту.
const BACKDROP = `
<defs>
  <radialGradient id="og-glow" cx="1050" cy="90" r="420" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="${ACCENT}" stop-opacity="0.30"/>
    <stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/>
  </radialGradient>
  <pattern id="og-grid" width="32" height="32" patternUnits="userSpaceOnUse">
    <path d="M0 32V0H32" fill="none" stroke="#FFFFFF" stroke-opacity="0.035" stroke-width="1"/>
  </pattern>
</defs>
<rect width="${OG_CARD_WIDTH}" height="${OG_CARD_HEIGHT}" fill="${BG}"/>
<rect width="${OG_CARD_WIDTH}" height="${OG_CARD_HEIGHT}" fill="url(#og-grid)"/>
<rect width="${OG_CARD_WIDTH}" height="${OG_CARD_HEIGHT}" fill="url(#og-glow)"/>`;

// Поля картки й місце під вертикальний кадр (9:16) на сторінках з відео.
const PAD_X = 80;
const PAD_TOP = 64;
const PAD_BOTTOM = 58;
const PHOTO_W = 292;
const PHOTO_H = 520;
const GAP = 56;

// Ширина колонки тексту: на всю картку або вужча, коли праворуч стоїть кадр відео.
const TEXT_W = OG_CARD_WIDTH - PAD_X * 2;
const TEXT_W_NARROW = TEXT_W - PHOTO_W - GAP;

// Знак: той самий, що у favicon.svg.
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 52 52"><rect width="52" height="52" rx="14" fill="${ACCENT}"/><path d="M13 33 L22 24 L29 31 L40 19" fill="none" stroke="${BG}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const MARK_SRC = `data:image/svg+xml;base64,${Buffer.from(MARK).toString('base64')}`;

/** @param {string} value текст з атрибута HTML */
const decode = (value) => value
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * Блок заголовка. Спільний для картки й для підбору розміру (titleLayout).
 * @param {string} title
 * @param {number} width ширина колонки
 * @param {number} size кегль
 */
function titleNode(title, width, size) {
  return el('div', {
    display: 'flex', width,
    fontFamily: DISPLAY, fontWeight: 700, fontSize: size, lineHeight: 1.14, color: INK, letterSpacing: '-0.015em',
    // Рядки заголовка виходять приблизно однакової довжини, без одного слова в останньому.
    textWrap: 'balance',
  }, title);
}

/**
 * Верстає вузол шрифтами сайту й повертає SVG.
 * @param {unknown} node
 * @param {number} width
 * @param {number} height
 * @param {string} title заголовок картки, для тексту помилки
 * @param {boolean} [outlines] літери контурами (для картинки) чи текстом (для перевірки переносів)
 */
async function typeset(node, width, height, title, outlines = true) {
  const missing = new Set();
  const svg = await satori(/** @type {any} */ (node), {
    width,
    height,
    fonts: loadFonts(),
    embedFont: outlines,
    // Сюди satori приходить по знак, якого немає в жодному із завантажених шрифтів.
    // Підвантажувати шрифт з мережі не будемо: збираємо такі знаки й зупиняємо збірку.
    loadAdditionalAsset: async (_code, segment) => {
      if (segment !== JOINER) missing.add(segment);
      return [];
    },
  });
  if (missing.size) {
    throw new Error(`Картка «${title}»: у шрифтах немає знаків ${[...missing].map((s) => `«${s}»`).join(', ')}. Приберіть знак із заголовка або додайте набір шрифту в integrations/og-images.mjs.`);
  }
  return svg;
}

/**
 * Верстає заголовок заданим кеглем: рядки та правий край найдовшого з них.
 * @param {string} title
 * @param {number} width ширина колонки
 * @param {number} size кегль
 */
async function measureTitle(title, width, size) {
  const svg = await typeset(titleNode(title, width, size), width, OG_CARD_HEIGHT, title, false);
  /** @type {Map<string, string>} рядок за його висотою на картці */
  const rows = new Map();
  let right = 0;
  for (const [, x, y, w, chunk] of svg.matchAll(/<text\b[^>]*?\bx="([^"]+)"[^>]*?\by="([^"]+)"[^>]*?\bwidth="([^"]+)"[^>]*>([^<]*)<\/text>/g)) {
    const text = decode(chunk);
    rows.set(y, (rows.get(y) ?? '') + text);
    if (text.trim()) right = Math.max(right, Number(x) + Number(w));
  }
  const lines = [...rows.values()].map((row) => row.replaceAll(JOINER, '').replaceAll(NBSP, ' ').trim());
  return { lines, right };
}

/**
 * Як заголовок ляже на картці: кегль і рядки. Кегль береться за довжиною заголовка; якщо
 * слово чи нерозривна група («на енергообладнання») ширша за колонку, береться менший,
 * доки рядки не вмістяться.
 * @param {string} title заголовок, уже після cardTitle
 * @param {{ narrow?: boolean }} [options] narrow: колонка поруч із кадром відео
 * @returns {Promise<{ size: number, lines: string[] }>}
 */
export async function titleLayout(title, { narrow = false } = {}) {
  const width = narrow ? TEXT_W_NARROW : TEXT_W;
  const steps = narrow ? TITLE_SIZES_NARROW : TITLE_SIZES;
  const length = title.replaceAll(JOINER, '').length;
  const sizes = steps.slice(steps.findIndex(([max]) => length <= max)).map(([, size]) => size);
  for (const size of sizes.slice(0, -1)) {
    const { lines, right } = await measureTitle(title, width, size);
    if (right <= width + 0.5) return { size, lines };
  }
  const size = sizes[sizes.length - 1];
  return { size, lines: (await measureTitle(title, width, size)).lines };
}

/**
 * Малює одну картку.
 * @param {{ title: string, label?: string, photo?: Buffer }} card
 *   photo: вертикальний кадр (9:16), стає праворуч від тексту; для сторінок з відео.
 * @returns {Promise<Buffer>} PNG 1200×630
 */
export async function renderCard({ title, label = '', photo }) {
  const narrow = Boolean(photo);
  let photoSrc;
  if (photo) {
    const resized = await sharp(photo).resize(PHOTO_W * 2, PHOTO_H * 2, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer();
    photoSrc = `data:image/jpeg;base64,${resized.toString('base64')}`;
  }

  // Розміри задано числами, а не відступами контейнера: так текст напевно
  // не виходить за поля, хоч би яким довгим був заголовок.
  const textWidth = narrow ? TEXT_W_NARROW : TEXT_W;
  const { size } = await titleLayout(title, { narrow });
  const text = el('div', {
    display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
    position: 'absolute', left: PAD_X, top: PAD_TOP, width: textWidth, height: OG_CARD_HEIGHT - PAD_TOP - PAD_BOTTOM,
  }, [
    el('div', { display: 'flex', alignItems: 'center' }, [
      { type: 'img', props: { src: MARK_SRC, width: 56, height: 56 } },
      el('div', { marginLeft: 18, fontFamily: DISPLAY, fontWeight: 700, fontSize: 32, color: INK, letterSpacing: '-0.01em' }, 'ГрантПлан'),
    ]),
    el('div', { display: 'flex', flexDirection: 'column', width: textWidth }, [
      label && el('div', { fontFamily: DISPLAY, fontWeight: 700, fontSize: 24, color: ACCENT, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 20 }, label),
      titleNode(title, textWidth, size),
    ].filter(Boolean)),
    el('div', { fontFamily: SANS, fontWeight: 500, fontSize: 26, color: MUTED }, 'grantplan.com.ua'),
  ]);

  const root = el('div', { display: 'flex', position: 'relative', width: OG_CARD_WIDTH, height: OG_CARD_HEIGHT }, [
    text,
    photo && {
      type: 'img',
      props: {
        src: photoSrc, width: PHOTO_W, height: PHOTO_H,
        style: { position: 'absolute', left: OG_CARD_WIDTH - PAD_X - PHOTO_W, top: (OG_CARD_HEIGHT - PHOTO_H) / 2, borderRadius: 20, border: '1px solid rgba(255,255,255,0.14)' },
      },
    },
  ].filter(Boolean));

  const svg = (await typeset(root, OG_CARD_WIDTH, OG_CARD_HEIGHT, title)).replace(/^(<svg\b[^>]*>)/, `$1${BACKDROP}`);
  const image = sharp(Buffer.from(svg));
  // Без фото картка складається з кількох кольорів: палітра дає різкий текст і малий файл.
  return photo
    ? image.png({ compressionLevel: 9, palette: true, colours: 256, dither: 0.6, effort: 8 }).toBuffer()
    : image.png({ compressionLevel: 9, palette: true, colours: 64, dither: 0, effort: 8 }).toBuffer();
}

/**
 * @param {string} html
 * @param {string} property
 */
function metaProperty(html, property) {
  for (const tag of html.match(/<meta\b[^>]*>/g) ?? []) {
    if (!new RegExp(`\\bproperty="${property}"`).test(tag)) continue;
    const content = tag.match(/\bcontent="([^"]*)"/);
    return content ? decode(content[1]) : '';
  }
  return '';
}

/**
 * Усі сторінки готового сайту: шлях, адреса картинки, заголовок, кадр відео.
 * @param {string} root папка збірки
 */
export function readPages(root) {
  /** @type {{ route: string, image: string, title: string, poster: string }[]} */
  const pages = [];
  /** @param {string} folder */
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.html')) {
        const html = fs.readFileSync(full, 'utf8');
        const rel = path.relative(root, full).split(path.sep).join('/');
        const route = `/${rel.replace(/(?:^|\/)index\.html$/, '').replace(/\.html$/, '')}/`.replace('//', '/');
        const imageUrl = metaProperty(html, 'og:image');
        const poster = html.match(/<video\b[^>]*\bposter="([^"]+)"/);
        pages.push({
          route,
          image: imageUrl ? new URL(imageUrl, 'https://site.invalid').pathname : '',
          title: metaProperty(html, 'og:title'),
          poster: poster ? decode(poster[1]) : '',
        });
      }
    }
  };
  walk(root);
  return pages.sort((a, b) => a.route.localeCompare(b.route));
}

/**
 * Малює картинки для всіх сторінок готового сайту. Картку малюємо з даних тієї сторінки,
 * якій вона належить (її шлях дає цю адресу). Інші сторінки можуть на неї лише посилатись:
 * службові сторінки, закриті від пошуку, показують картку головної.
 * @param {string} root папка збірки
 * @returns {Promise<{ file: string, bytes: number }[]>}
 */
export async function buildCards(root) {
  const pages = readPages(root);
  const owners = pages.filter((page) => isOgCardPath(page.image) && page.image === ogCardPath(page.route));
  // Спершу перевірки, малювання потім: помилку в даних видно одразу, а не тоді, коли
  // частину карток уже намальовано.
  const owned = new Set(owners.map((page) => page.image));
  const orphans = pages.filter((page) => isOgCardPath(page.image) && !owned.has(page.image));
  if (orphans.length) {
    throw new Error(`Картинки для соцмереж: на ${orphans.map((p) => `${p.image} (сторінка ${p.route})`).join(', ')} посилаються, але сторінки з таким шляхом немає, тож малювати її нема з чого.`);
  }
  const untitled = owners.find((page) => !page.title);
  if (untitled) throw new Error(`Сторінка ${untitled.route}: немає og:title, картку нема з чого малювати.`);

  const cards = [];
  for (const page of owners) {
    const label = cardLabel(page.route);
    // Кадр відео береться з готового сайту: це той самий файл, що його показує сторінка.
    const posterFile = label === 'Відео' && page.poster.startsWith('/') ? path.join(root, page.poster) : '';
    const png = await renderCard({
      title: cardTitle(page.title),
      label,
      photo: posterFile && fs.existsSync(posterFile) ? fs.readFileSync(posterFile) : undefined,
    });
    const file = path.join(root, page.image);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, png);
    cards.push({ file: page.image, bytes: png.length });
  }
  // Стара адреса спільної картинки. На неї могли лишитись посилання ззовні, тому вона
  // й далі відповідає: це копія картки головної.
  const home = path.join(root, ogCardPath('/'));
  if (fs.existsSync(home)) fs.copyFileSync(home, path.join(root, 'og-default.png'));
  return cards;
}

/** @returns {import('astro').AstroIntegration} */
export default function ogImages() {
  return {
    name: 'grantplan:og-images',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const started = Date.now();
        const cards = await buildCards(fileURLToPath(dir));
        const total = cards.reduce((sum, card) => sum + card.bytes, 0);
        logger.info(`картинок для соцмереж: ${cards.length}, разом ${Math.round(total / 1024)} КБ, ${((Date.now() - started) / 1000).toFixed(1)} с`);
      },
    },
  };
}
