// Форма заявки в справжньому браузері, від натискання кнопки до повідомлення в Telegram.
//
// Стенд без мережі: сторінки з dist/, справжній обробник заявок Cloudflare
// (functions/submit.js) і заглушка замість Telegram. Перевіряє три шляхи:
//   1) зі скриптом: помилки під полями, номер після помилки набирається
//      правильно, заявка йде через fetch, подяка показується на місці;
//   2) без JavaScript: перевірка браузера, звичайна відправка, сторінка подяки,
//      сторінка помилки з причиною, кнопка «Назад» зберігає введене;
//   3) скрипт сторінки не завантажився: форма відправляється сама.
//
// Запуск: npm run build && npm run check:lead-form
// Потрібен Chromium, як і для check:a11y.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { onRequestPost } from '../functions/submit.js';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
if (!fs.existsSync(DIST)) {
  console.error('✗ Немає dist/ — спершу npm run build');
  process.exit(1);
}

// --- Заглушка Telegram: обробник думає, що надіслав повідомлення ----------------
let telegram = [];
let telegramWorks = true;
globalThis.fetch = async (url, init) => {
  telegram.push(JSON.parse(init.body).text);
  return new Response(JSON.stringify({ ok: telegramWorks }), { status: telegramWorks ? 200 : 500 });
};

// --- Стенд: статика + /submit ---------------------------------------------------
let requests = [];
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/submit' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value);
    headers.set('CF-Connecting-IP', '203.0.113.7');
    requests.push(String(req.headers['content-type']));
    const out = await onRequestPost({
      request: new Request(url.href, { method: 'POST', headers, body: Buffer.concat(chunks) }),
      env: { TG_BOT_TOKEN: 'test-token', TG_CHAT_ID: '1' },
    });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
    return;
  }
  if (url.pathname === '/comments') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true,"comments":[]}');
    return;
  }
  let file = path.join(DIST, decodeURIComponent(url.pathname));
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!file.startsWith(DIST) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

let failures = 0;
function check(label, condition, detail = '') {
  if (condition) console.log(`  ✓ ${label}`);
  else {
    console.error(`  ✗ ${label}${detail ? ' — ' + detail : ''}`);
    failures++;
  }
}
const reset = (works = true) => { telegram = []; requests = []; telegramWorks = works; };

let browser;
try {
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
} catch (error) {
  console.error('✗ Не вдалося запустити Chromium. Встановіть його: npx playwright-core install chromium');
  console.error(String(error.message || error).split('\n')[0]);
  server.close();
  process.exit(1);
}
// reducedMotion вимикає плавну прокрутку сайту: ціль кліку не рухається під час дії.
// force: true потрібен без JavaScript, де Playwright не може дочекатися «стабільності».
const blockExternal = (context) => context.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.fallback() : route.abort()));
const submit = '#lead-form [data-submit]';
const consent = '#lead-form [name=consent]';

try {
  // ---------------------------------------------------------------- 1. Зі скриптом
  console.log('Зі скриптом:');
  {
    reset();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await blockExternal(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#lead-form')?.noValidate === true);
    await page.click(submit, { force: true });
    await page.waitForTimeout(150);
    check('порожня форма: три помилки під полями, запиту немає', (await page.locator('#lead-form .field-error:visible').count()) === 3 && requests.length === 0);
    await page.fill('#lf-name', 'Іван Скрипт');
    await page.check(consent, { force: true });
    // Номер не набрано: форма сама ставить фокус на телефон. Раніше курсор опинявся
    // перед «+380», і набраний номер мовчки ставав чужим.
    await page.click(submit, { force: true });
    await page.waitForTimeout(150);
    check('після помилки фокус на полі телефону', (await page.evaluate(() => document.activeElement?.id)) === 'lf-phone');
    await page.keyboard.type('0501234567');
    const typed = await page.inputValue('#lf-phone');
    check('номер, набраний одразу після помилки, читається правильно', typed === '+380501234567', typed);
    await page.click(submit, { force: true });
    await page.locator('#lead-success').waitFor({ state: 'visible', timeout: 10000 });
    check('заявка пішла через fetch, подяка показана на місці',
      new URL(page.url()).pathname === '/' && requests.length === 1 && requests[0] === 'application/json'
      && telegram.length === 1 && telegram[0].includes('Іван Скрипт') && telegram[0].includes('+380501234567'), JSON.stringify(requests));
    check('помилок скриптів немає', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ------------------------------------------------------------ 2. Без JavaScript
  for (const [name, viewport] of [['комп’ютер', { width: 1440, height: 900 }], ['телефон', { width: 390, height: 844 }]]) {
    console.log(`Без JavaScript, ${name}:`);
    reset();
    const context = await browser.newContext({ javaScriptEnabled: false, viewport, reducedMotion: 'reduce' });
    await blockExternal(context);
    const page = await context.newPage();
    await page.goto(BASE + '/', { waitUntil: 'load' });
    check('кнопки, що працюють лише зі скриптом, приховані',
      !(await page.locator('[data-lf-mode]').first().isVisible()) && (await page.locator('[data-theme-toggle]:visible').count()) === 0);
    await page.click(submit, { force: true });
    await page.waitForTimeout(200);
    check('порожню форму зупиняє перевірка браузера', new URL(page.url()).pathname === '/' && requests.length === 0);
    await page.fill('#lf-name', 'Олена Тестова');
    await page.fill('#lf-phone', '050 123 45 67');
    await page.fill('#lf-idea', 'Майстерня з ремонту техніки.\nОдне робоче місце.');
    await page.check(consent, { force: true });
    await Promise.all([page.waitForURL('**/diakuiemo/'), page.click(submit, { force: true })]);
    check('відправка формою відкриває сторінку подяки', (await page.locator('h1').innerText()) === 'Заявку надіслано');
    check('заявка дійшла з номером у форматі +380 і текстом ідеї',
      telegram.length === 1 && telegram[0].includes('Олена Тестова') && telegram[0].includes('+380501234567')
      && telegram[0].includes('Майстерня з ремонту техніки.\nОдне робоче місце.') && requests[0].startsWith('application/x-www-form-urlencoded'), telegram[0]);
    await page.reload();
    check('оновлення сторінки подяки не надсилає заявку вдруге', telegram.length === 1);

    // Номер проходить перевірку браузера, але не український: відмовляє сервер.
    reset();
    await page.goto(BASE + '/poslugy/', { waitUntil: 'load' });
    await page.fill('#lf-name', 'Олена Тестова');
    await page.fill('#lf-phone', '+48 501 234 567');
    await page.check(consent, { force: true });
    await Promise.all([page.waitForURL('**/zaiavka-ne-nadislana/**'), page.click(submit, { force: true })]);
    const shown = await page.evaluate(() => [...document.querySelectorAll('[id^="reason-"]')].filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.id).join(','));
    check('чужий номер: сторінка помилки показує причину про телефон', new URL(page.url()).hash === '#reason-phone' && shown === 'reason-phone' && telegram.length === 0, `${page.url()} ${shown}`);
    await page.goBack({ waitUntil: 'load' });
    check('кнопка «Назад» повертає до форми із введеним', new URL(page.url()).pathname === '/poslugy/' && (await page.inputValue('#lf-name')) === 'Олена Тестова');

    // Telegram не відповів: людина не має побачити «надіслано».
    reset(false);
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.fill('#lf-name', 'Олена Тестова');
    await page.fill('#lf-phone', '+380501234567');
    await page.check(consent, { force: true });
    await Promise.all([page.waitForURL('**/zaiavka-ne-nadislana/**'), page.click(submit, { force: true })]);
    check('збій доставки веде на сторінку помилки з контактами', (await page.locator('main a[href^="https://t.me/"]').first().isVisible()));
    await context.close();
  }

  // ------------------------------------------- 3. Скрипт сторінки не завантажився
  console.log('Скрипт сторінки не завантажився:');
  {
    reset();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return url.hostname !== '127.0.0.1' || /^\/_astro\/.*\.js$/.test(url.pathname) ? route.abort() : route.continue();
    });
    const page = await context.newPage();
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.fill('#lf-name', 'Петро Мережа');
    await page.fill('#lf-phone', '+380 67 123 45 67');
    await page.check(consent, { force: true });
    await Promise.all([page.waitForURL('**/diakuiemo/'), page.click(submit, { force: true })]);
    check('форма відправилась сама, заявка дійшла', telegram.length === 1 && telegram[0].includes('+380671234567') && requests[0].startsWith('application/x-www-form-urlencoded'), requests.join(','));
    await context.close();
  }
} catch (error) {
  console.error(`  ✗ сценарій обірвався: ${String(error.message || error).split('\n')[0]}`);
  failures++;
} finally {
  await browser.close();
  server.close();
}

console.log(failures ? `\n✗ Форма заявки в браузері: провалено перевірок: ${failures}` : '✓ Форма заявки в браузері: усі сценарії пройдено');
process.exit(failures ? 1 : 0);
