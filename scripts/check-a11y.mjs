// Перевірка доступності й верстки зібраного сайту в справжньому браузері.
//
// Відкриває КОЖНУ сторінку з dist/ у чотирьох режимах (1440 і 390 px, світла й
// темна тема) і ловить те, чого не бачать інші перевірки:
//   - порушення axe-core (WCAG 2.2 A/AA і найкращі практики);
//   - горизонтальну прокрутку й помилки в консолі;
//   - вміст, що ховається під шапку на початку сторінки;
//   - сторінки без єдиного h1 і пропуски рівнів заголовків;
//   - розміри тексту поза шкалою 14, 16, 18, 22, 28, 40 px.
// Знімки ключових сторінок складає в test-results/screens/ (у CI це артефакт).
//
// Запуск: npm run build && npm run check:a11y
// Потрібен Chromium. У CI його ставить крок `npx playwright-core install chromium`;
// локально можна вказати власний через змінну CHROMIUM_PATH.
// Один режим: node scripts/check-a11y.mjs L390

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const OUT = fileURLToPath(new URL('../test-results/screens/', import.meta.url));
if (!fs.existsSync(DIST)) {
  console.error('✗ Немає dist/ — спершу npm run build');
  process.exit(1);
}

/** Шкала тексту з дизайн-системи. Інший розмір на сторінці — це помилка. */
const TYPE_SCALE = [14, 16, 18, 22, 28, 40];
/** Сторінки, з яких зберігаємо знімок першого екрана. */
const SCREENSHOTS = new Set(['/', '/poslugy/', '/umovy-prohramy/', '/keisy/', '/case-bpla/', '/instrumenty/', '/granty/', '/blog/', '/vidhuky/', '/pro-nas/']);
const MODES = [
  { name: 'L1440', width: 1440, height: 900, theme: 'light', mobile: false },
  { name: 'D1440', width: 1440, height: 900, theme: 'dark', mobile: false },
  { name: 'L390', width: 390, height: 844, theme: 'light', mobile: true },
  { name: 'D390', width: 390, height: 844, theme: 'dark', mobile: true },
];
const only = process.argv[2];

// --- Сторінки: усе, що зібрав Astro ---------------------------------------------
function routes(dir, base = '/') {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) found.push(...routes(path.join(dir, entry.name), `${base}${entry.name}/`));
    else if (entry.name === 'index.html') found.push(base);
    else if (entry.name === '404.html' && base === '/') found.push('/404.html');
  }
  return found;
}
const pages = routes(DIST).sort();
// Причину на сторінці помилки заявки показує :target, тож перевіряємо і цей стан.
if (pages.includes('/zaiavka-ne-nadislana/')) pages.push('/zaiavka-ne-nadislana/#reason-phone');

// --- Локальний сервер зі збіркою ------------------------------------------------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf', '.webmanifest': 'application/manifest+json', '.vtt': 'text/vtt', '.mp4': 'video/mp4',
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  // Обробників (functions/) тут немає: стрічка коментарів отримує порожній список,
  // інакше сторінка відгуків показала б помилку завантаження.
  if (url.pathname === '/comments') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true,"comments":[]}');
    return;
  }
  let file = path.join(DIST, decodeURIComponent(url.pathname));
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': TYPES['.html'] });
    res.end(fs.readFileSync(path.join(DIST, '404.html')));
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

// --- Браузер --------------------------------------------------------------------
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
let browser;
try {
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
} catch (error) {
  console.error('✗ Не вдалося запустити Chromium. Встановіть його: npx playwright-core install chromium');
  console.error(String(error.message || error).split('\n')[0]);
  server.close();
  process.exit(1);
}

/** Усе, що міряємо на сторінці. Виконується в браузері. */
function measure([scale, screenWidth]) {
  const visible = (el) => {
    if (!el || !el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0.01;
  };
  const problems = [];
  // Порівнюємо із заданою шириною екрана, а не з window.innerWidth: на телефоні
  // браузер сам віддаляє сторінку, щоб вмістити ширший вміст, і innerWidth росте
  // разом із ним, тож невелике переповнення лишилося б непоміченим.
  if (document.documentElement.scrollWidth > screenWidth + 1) {
    problems.push(`горизонтальна прокрутка: ширина вмісту ${document.documentElement.scrollWidth}px при екрані ${screenWidth}px`);
  }
  const h1 = document.querySelectorAll('h1').length;
  if (h1 !== 1) problems.push(`заголовків h1: ${h1}, має бути один`);
  const levels = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(visible).map((el) => ({ level: Number(el.tagName[1]), text: el.textContent.trim().slice(0, 50) }));
  for (let i = 1; i < levels.length; i++) {
    if (levels[i].level - levels[i - 1].level > 1) problems.push(`пропуск рівня заголовка: h${levels[i - 1].level} → h${levels[i].level} «${levels[i].text}»`);
  }
  // Розміри тексту: кожен видимий текстовий вузол має бути зі шкали.
  const offScale = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const text = node.nodeValue.trim();
    const el = node.parentElement;
    if (!text || !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName) || !visible(el)) continue;
    const size = Math.round(parseFloat(getComputedStyle(el).fontSize) * 10) / 10;
    if (!scale.includes(size) && !offScale.has(size)) offScale.set(size, text.slice(0, 40));
  }
  for (const [size, sample] of offScale) problems.push(`розмір тексту ${size}px поза шкалою: «${sample}»`);
  // Початок сторінки не має ховатися під закріплену шапку.
  const header = document.querySelector('[data-header]');
  const first = document.querySelector('main h1, main nav[aria-label="Шлях до сторінки"] a');
  if (header && first && window.scrollY === 0 && visible(first)) {
    const gap = first.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
    if (gap < -1) problems.push(`початок сторінки під шапкою на ${Math.round(-gap)}px`);
  }
  return problems;
}

async function runAxe(page) {
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async () => {
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
      resultTypes: ['violations'],
    });
    return result.violations.map((v) => `axe ${v.id} (${v.impact}), елементів: ${v.nodes.length}, перший: ${String(v.nodes[0]?.target?.[0] ?? '').slice(0, 90)}`);
  });
}

async function runMode(mode) {
  const context = await browser.newContext({
    viewport: { width: mode.width, height: mode.height },
    isMobile: mode.mobile,
    hasTouch: mode.mobile,
    // Без анімацій: блоки не чекають прокрутки, щоб з'явитися, і контраст міряється чесно.
    reducedMotion: 'reduce',
  });
  // Тема й відповідь на банер cookie задаються до завантаження сторінки.
  // Адреса з ?first-visit імітує перший візит: відповіді ще немає, банер видно.
  await context.addInitScript((theme) => {
    try {
      localStorage.setItem('theme', theme);
      if (location.search === '?first-visit') localStorage.removeItem('gp_cookie_consent');
      else localStorage.setItem('gp_cookie_consent', 'denied');
    } catch { /* сховище недоступне */ }
  }, mode.theme);
  // Зовнішні запити (аналітика) блокуємо: перевірка не має залежати від мережі.
  await context.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()));
  const page = await context.newPage();
  let errors = [];
  page.on('pageerror', (e) => errors.push(`помилка скрипта: ${e.message.slice(0, 160)}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/net::ERR_FAILED|ERR_BLOCKED|Failed to load resource/.test(m.text())) errors.push(`консоль: ${m.text().slice(0, 160)}`);
  });
  page.on('response', (r) => {
    const url = new URL(r.url());
    if (url.hostname === '127.0.0.1' && r.status() >= 400) errors.push(`відповідь ${r.status()} на ${url.pathname}`);
  });

  const failures = [];
  // Головну перевіряємо двічі: звичайну і перший візит, коли видно банер cookie.
  const targets = [...pages, '/?first-visit'];
  for (const target of targets) {
    errors = [];
    try {
      await page.goto(BASE + target, { waitUntil: 'load', timeout: 30000 });
      await page.waitForTimeout(200);
      const problems = await page.evaluate(measure, [TYPE_SCALE, mode.width]);
      problems.push(...(await runAxe(page)));
      problems.push(...errors);
      if (problems.length) failures.push({ target, problems });
      if (SCREENSHOTS.has(target)) {
        const dir = path.join(OUT, mode.name);
        fs.mkdirSync(dir, { recursive: true });
        const name = target === '/' ? 'home' : target.replace(/^\/|\/$/g, '').replace(/\//g, '_');
        await page.screenshot({ path: path.join(dir, `${name}.jpg`), type: 'jpeg', quality: 70 });
      }
    } catch (error) {
      failures.push({ target, problems: [`сторінка не відкрилась: ${String(error.message).split('\n')[0].slice(0, 200)}`] });
    }
  }
  await context.close();
  return { mode: mode.name, checked: targets.length, failures };
}

const started = Date.now();
const results = await Promise.all(MODES.filter((m) => !only || m.name === only).map(runMode));
await browser.close();
server.close();

let failed = 0;
for (const { mode, checked, failures } of results) {
  if (!failures.length) {
    console.log(`✓ ${mode}: сторінок ${checked}, порушень немає`);
    continue;
  }
  failed += failures.length;
  console.error(`✗ ${mode}: сторінок із проблемами ${failures.length} з ${checked}`);
  for (const { target, problems } of failures) {
    console.error(`  ${target}`);
    for (const problem of problems.slice(0, 8)) console.error(`    - ${problem}`);
    if (problems.length > 8) console.error(`    … і ще ${problems.length - 8}`);
  }
}
const seconds = Math.round((Date.now() - started) / 1000);
if (failed) {
  console.error(`\n✗ Доступність і верстка: проблеми на ${failed} сторінках (${seconds} с)`);
  process.exit(1);
}
console.log(`✓ Доступність і верстка: ${pages.length} сторінок у ${results.length} режимах без порушень (${seconds} с)`);
