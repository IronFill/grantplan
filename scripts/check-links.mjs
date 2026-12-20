// Перевірка внутрішніх посилань у зібраному сайті (dist/).
// Ловить друкарські помилки в href і сторінки, видалені без оновлення посилань —
// на статичному сайті це єдиний тип «404», який можна впіймати до деплою.
// Запуск: node scripts/check-links.mjs   (виконується в CI після build)

import fs from 'node:fs';
import path from 'node:path';

const DIST = 'dist';

if (!fs.existsSync(DIST)) {
  console.error(`✗ Немає теки ${DIST}/ — спершу виконайте npm run build`);
  process.exit(1);
}

/** Рекурсивно збирає всі файли у теці. */
function walk(dir, onFile) {
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (fs.statSync(full).isDirectory()) walk(full, onFile);
    else onFile(full);
  }
}

const pages = [];
const assets = new Set();
walk(DIST, (file) => {
  if (file.endsWith('.html')) pages.push(file);
  assets.add('/' + path.relative(DIST, file).split(path.sep).join('/'));
});

// Маршрути: /about/index.html -> /about, /index.html -> /
const routes = new Set(
  pages.map((p) => {
    const rel = path.relative(DIST, p).split(path.sep).join('/');
    const route = '/' + rel.replace(/index\.html$/, '').replace(/\.html$/, '').replace(/\/$/, '');
    return route === '' ? '/' : route;
  })
);

// Адреси обробників (Cloudflare Pages Functions: functions/submit.js → /submit).
// Це не сторінки, але форма веде на них через action, щоб працювати без
// JavaScript. Список беремо з теки functions/: action на обробник, якого немає,
// лишається помилкою. Звичайне посилання (href) на обробник теж помилка: він
// відповідає лише на POST.
const endpoints = new Set(
  fs.existsSync('functions')
    ? fs.readdirSync('functions').filter((f) => f.endsWith('.js')).map((f) => '/' + f.replace(/\.js$/, ''))
    : []
);

const EXTERNAL = /^(https?:|mailto:|tel:|viber:|data:|#)/;
const broken = [];
// Посилання на сторінку без «/» в кінці: хостинг відповідає редиректом 308,
// тобто кожен такий перехід робить зайвий запит. Сторінки сайту живуть за
// адресами зі слешем (/poslugy/), тож і посилатись треба так само.
const noSlash = [];
// Слово, склеєне з посиланням («на сторінці«Питання…»», «договору.Постанова»).
// Astro прибирає перенос рядка між текстом і тегом <a>/<TextLink> з нового
// рядка, тож пробіл перед посиланням треба ставити явно: {' '} у кінці рядка.
const glued = [];
const textOf = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

for (const page of pages) {
  const html = fs.readFileSync(page, 'utf8');
  if (html.includes('\uFFFD')) {
    broken.push(`  ${path.relative(DIST, page)}: damaged UTF-8 text`);
  }
  const body = (html.match(/<body[\s\S]*<\/body>/) || [''])[0].replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, '');
  for (const m of body.matchAll(/[\p{L}\p{N}.,:;!?»)](<a\b[^>]*>)([\s\S]*?)<\/a>/gu)) {
    const before = textOf(body.slice(Math.max(0, m.index - 80), m.index + 1)).slice(-24);
    glued.push(`  ${path.relative(DIST, page)}: …${before}|${textOf(m[2]).slice(0, 30)}`);
  }
  for (const m of body.matchAll(/<\/a>[\p{L}\p{N}«(]/gu)) {
    glued.push(`  ${path.relative(DIST, page)}: …${textOf(body.slice(Math.max(0, m.index - 80), m.index + 30)).slice(-40)}`);
  }
  const links = [...html.matchAll(/(href|action)="([^"]+)"/g)].map((m) => [m[1], m[2]]);
  for (const [attr, href] of links) {
    if (EXTERNAL.test(href)) continue;
    if (attr === 'action' && endpoints.has(href)) continue;
    const pathPart = href.split('#')[0].split('?')[0];
    const clean = pathPart.replace(/\/$/, '') || '/';
    if (routes.has(clean)) {
      if (pathPart !== '/' && !pathPart.endsWith('/')) noSlash.push(`  ${path.relative(DIST, page)} → ${href}`);
      continue;
    }
    if (assets.has(clean) || assets.has(href)) continue;
    broken.push(`  ${path.relative(DIST, page)} → ${href}`);
  }
}

if (broken.length) {
  console.error(`✗ Знайдено биті внутрішні посилання (${broken.length}):`);
  console.error(broken.join('\n'));
  process.exit(1);
}

if (noSlash.length) {
  console.error(`✗ Посилання на сторінки без «/» в кінці (${noSlash.length}). Допишіть слеш: /poslugy → /poslugy/`);
  console.error(noSlash.slice(0, 40).join('\n'));
  if (noSlash.length > 40) console.error(`  … і ще ${noSlash.length - 40}`);
  process.exit(1);
}

if (glued.length) {
  console.error(`✗ Посилання злиплося з сусіднім словом (${glued.length}). Поставте пробіл явно: {' '} у кінці рядка перед посиланням`);
  console.error(glued.join('\n'));
  process.exit(1);
}

console.log(`✓ Внутрішні посилання цілі, ведуть без редиректу й відділені від тексту пробілом (перевірено ${pages.length} сторінок)`);
