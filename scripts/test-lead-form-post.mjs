// Заявка звичайною HTML-формою, без JavaScript (application/x-www-form-urlencoded).
// Той самий набір перевірок проганяється через ОБИДВА обробники:
//   functions/submit.js            — Cloudflare Pages (прод)
//   netlify/functions/submit.mjs   — Netlify (запасний хостинг)
// Telegram і KV підмінюються заглушками; мережі немає.
// Запуск: node scripts/test-lead-form-post.mjs

import { onRequestPost } from '../functions/submit.js';
import { handler as netlifyHandler } from '../netlify/functions/submit.mjs';
import { CAMPAIGNS, campaignUrl } from '../src/lib/campaigns.js';
import { LEAD_LIMITS, normalizePhone } from '../src/lib/lead-validation.js';
import {
  LEAD_FAILURE_REASONS, LEAD_RESULT_PAGES, isFormPost, isSameOriginPost, leadFromFormBody, leadResultPath,
} from '../src/lib/lead-form-post.js';

let failures = 0;
function check(label, condition, detail = '') {
  if (condition) console.log(`  ✓ ${label}`);
  else {
    console.error(`  ✗ ${label}${detail ? ' — ' + detail : ''}`);
    failures++;
  }
}

// --- Заглушки -----------------------------------------------------------------
let telegram = [];
let telegramReply = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
globalThis.fetch = async (url, init) => {
  telegram.push({ url: String(url), body: JSON.parse(init.body) });
  return telegramReply();
};
process.env.TG_BOT_TOKEN = 'token';
process.env.TG_CHAT_ID = '123';

function makeKV() {
  const data = new Map();
  return { async get(k) { return data.get(k) ?? null; }, async put(k, v) { data.set(k, v); } };
}

const FORM = 'application/x-www-form-urlencoded';
const SITE = 'https://grantplan.com.ua';
// Те, що браузер надсилає з форми LeadForm без скрипта: requestId порожній,
// honeypot порожній, згода — «on», номер так, як його набрала людина.
const VALID = {
  hp_gp_2026: '', quiz: '', source: 'audit', requestId: '', date: '', time: '',
  name: 'Іван Петренко', phone: '+380501234567', messenger: 'Telegram', idea: '', consent: 'on',
};
const encode = (fields) => new URLSearchParams(fields).toString();

// Однаковий інтерфейс для обох обробників: send(fields, opts) → { status, location, cache, json }
const runners = {
  'Cloudflare (functions/submit.js)': async (fields, { headers = {}, env = { TG_BOT_TOKEN: 'token', TG_CHAT_ID: '123' }, contentType = FORM, raw } = {}) => {
    const res = await onRequestPost({
      request: new Request(`${SITE}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': contentType, 'CF-Connecting-IP': '1.1.1.1', ...headers },
        body: raw ?? encode(fields),
      }),
      env,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* редирект без тіла */ }
    return { status: res.status, location: res.headers.get('Location'), cache: res.headers.get('Cache-Control'), json };
  },
  'Netlify (netlify/functions/submit.mjs)': async (fields, { headers = {}, env, contentType = FORM, raw, base64 = false } = {}) => {
    const saved = { t: process.env.TG_BOT_TOKEN, c: process.env.TG_CHAT_ID };
    if (env && !env.TG_BOT_TOKEN) { delete process.env.TG_BOT_TOKEN; delete process.env.TG_CHAT_ID; }
    try {
      const body = raw ?? encode(fields);
      const lower = Object.fromEntries(Object.entries({ 'content-type': contentType, host: 'grantplan.com.ua', ...headers }).map(([k, v]) => [k.toLowerCase(), v]));
      const res = await netlifyHandler({
        httpMethod: 'POST', headers: lower,
        body: base64 ? Buffer.from(body, 'utf8').toString('base64') : body, isBase64Encoded: base64,
      });
      let json = null;
      try { json = JSON.parse(res.body); } catch { /* редирект без тіла */ }
      return { status: res.statusCode, location: res.headers?.Location ?? null, cache: res.headers?.['Cache-Control'] ?? null, json };
    } finally {
      process.env.TG_BOT_TOKEN = saved.t;
      process.env.TG_CHAT_ID = saved.c;
    }
  },
};

const lastText = () => telegram.at(-1)?.body.text ?? '';
const failed = (reason) => LEAD_RESULT_PAGES.failed + (reason ? `#reason-${reason}` : '');

for (const [runnerName, send] of Object.entries(runners)) {
  console.log(`\n${runnerName}:`);
  const isCloudflare = runnerName.startsWith('Cloudflare');

  // 1. Звичайна заявка: редирект на подяку, повідомлення в Telegram
  {
    telegram = [];
    const res = await send(VALID);
    check('валідна форма → 303 на сторінку подяки', res.status === 303 && res.location === LEAD_RESULT_PAGES.sent, `status=${res.status} location=${res.location}`);
    check('редирект не кешується', res.cache === 'no-store', `Cache-Control=${res.cache}`);
    check('заявка пішла в Telegram з ім’ям, телефоном і назвою форми',
      telegram.length === 1 && lastText().includes('Іван Петренко') && lastText().includes('+380501234567') && lastText().includes('audit'));
  }

  // 2. Номер без маски: людина набирає як звикла, сервер зводить до +380XXXXXXXXX
  for (const typed of ['050 123 45 67', '380501234567', '+38 (050) 123-45-67', ' +380 50 123 45 67 ']) {
    telegram = [];
    const res = await send({ ...VALID, phone: typed });
    check(`номер «${typed.trim()}» приймається як +380501234567`, res.location === LEAD_RESULT_PAGES.sent && lastText().includes('+380501234567'), `location=${res.location}`);
  }

  // 3. Помилки заповнення: редирект на сторінку помилки з причиною, у Telegram нічого
  for (const [label, patch, reason] of [
    ['порожнє ім’я', { name: '   ' }, 'name'],
    ['незаповнений номер (+380)', { phone: '+380' }, 'phone'],
    ['зайва цифра в номері (нічого не відрізаємо)', { phone: '+3805012345678' }, 'phone'],
    ['іноземний номер', { phone: '+48 501 234 567' }, 'phone'],
    ['задовга ідея', { idea: 'я'.repeat(LEAD_LIMITS.idea + 1) }, 'too-long'],
    ['задовге ім’я', { name: 'І'.repeat(LEAD_LIMITS.name + 1) }, 'too-long'],
  ]) {
    telegram = [];
    const res = await send({ ...VALID, ...patch });
    check(`${label} → 303 на ${failed(reason)}`, res.status === 303 && res.location === failed(reason), `status=${res.status} location=${res.location}`);
    check(`${label}: у Telegram нічого не пішло`, telegram.length === 0);
  }
  {
    telegram = [];
    const { consent, ...unchecked } = VALID; // браузер не надсилає непозначений чекбокс зовсім
    const res = await send(unchecked);
    check('без позначки згоди → сторінка помилки з причиною consent', res.status === 303 && res.location === failed('consent') && telegram.length === 0, `location=${res.location}`);
  }

  // 4. Перенос рядка: браузер надсилає CRLF, maxlength рахує його за один символ
  {
    telegram = [];
    const lines = Array.from({ length: LEAD_LIMITS.idea / 2 }, () => 'я').join('\n'); // 500 літер + 499 переносів = 999
    const res = await send({ ...VALID, idea: lines.replace(/\n/g, '\r\n') });
    check('ідея з переносами на межі maxlength приймається (CRLF рахується як один символ)', res.location === LEAD_RESULT_PAGES.sent && lastText().includes(lines), `location=${res.location}`);
  }

  // 5. Honeypot: бот бачить «успіх», заявка нікуди не йде
  {
    telegram = [];
    const res = await send({ ...VALID, hp_gp_2026: 'http://spam.example' });
    check('honeypot → 303 на подяку, у Telegram нічого', res.status === 303 && res.location === LEAD_RESULT_PAGES.sent && telegram.length === 0, `location=${res.location}`);
  }

  // 6. requestId: порожній замінюється серверним, свій коректний зберігається, битий відхиляється
  {
    telegram = [];
    let res = await send({ ...VALID, requestId: '12345678-1234-4123-8123-123456789abc' });
    check('форма з власним коректним requestId приймається', res.location === LEAD_RESULT_PAGES.sent && telegram.length === 1);
    telegram = [];
    res = await send({ ...VALID, requestId: 'не-uuid' });
    check('битий requestId → сторінка помилки без причини', res.location === failed('') && telegram.length === 0, `location=${res.location}`);
  }

  // 7. Мітка розміщення береться з адреси сторінки (Referer); у заявку йде лише код із реєстру
  {
    const campaign = CAMPAIGNS[0];
    telegram = [];
    let res = await send(VALID, { headers: { Referer: campaignUrl(campaign.id, '/blog/') } });
    check('Referer з відомими UTM → у заявці код розміщення', res.location === LEAD_RESULT_PAGES.sent && lastText().includes(campaign.id), lastText());
    telegram = [];
    res = await send(VALID, { headers: { Referer: `${SITE}/?utm_source=x&utm_medium=y&utm_campaign=z&gclid=secret` } });
    check('Referer з невідомими UTM → заявка приймається без розміщення й без адреси',
      res.location === LEAD_RESULT_PAGES.sent && !lastText().includes('Розміщення') && !lastText().includes('secret') && !lastText().includes('utm_'), lastText());
    telegram = [];
    res = await send({ ...VALID, campaignId: campaign.id });
    check('поле campaignId з форми ігнорується (джерело лише Referer)', res.location === LEAD_RESULT_PAGES.sent && !lastText().includes('Розміщення'), lastText());
  }

  // 8. Telegram недоступний або не налаштований: сторінка помилки, а не «успіх»
  {
    telegram = [];
    telegramReply = () => new Response(JSON.stringify({ ok: false }), { status: 500 });
    let res = await send(VALID);
    check('збій Telegram → 303 на сторінку помилки', res.status === 303 && res.location.startsWith(LEAD_RESULT_PAGES.failed), `location=${res.location}`);
    if (isCloudflare) {
      res = await send(VALID, { env: { TG_BOT_TOKEN: 'token', TG_CHAT_ID: '123', LEADS_KV: makeKV() } });
      check('збій Telegram, заявка лежить у сховищі → причина saved', res.location === failed('saved'), `location=${res.location}`);
    }
    telegramReply = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
    telegram = [];
    res = await send(VALID, { env: {} });
    check('Telegram не налаштовано → сторінка помилки, нічого не надсилається', res.status === 303 && res.location === failed('') && telegram.length === 0, `location=${res.location}`);
  }

  // 9. Чужий сайт не може відправити заявку з браузера відвідувача (обидва формати)
  for (const [label, headers, allowed] of [
    ['Sec-Fetch-Site: cross-site', { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://evil.example' }, false],
    ['Sec-Fetch-Site: same-site (інший піддомен)', { 'Sec-Fetch-Site': 'same-site' }, false],
    ['Sec-Fetch-Site: cross-site з Origin: null', { 'Sec-Fetch-Site': 'cross-site', Origin: 'null' }, false],
    ['чужий Origin без Sec-Fetch-Site (старий браузер)', { Origin: 'https://evil.example' }, false],
    ['Sec-Fetch-Site: same-origin', { 'Sec-Fetch-Site': 'same-origin', Origin: SITE }, true],
    ['наш Origin без Sec-Fetch-Site', { Origin: SITE }, true],
    ['Origin: null без Sec-Fetch-Site (політика no-referrer)', { Origin: 'null' }, true],
    ['без обох заголовків', {}, true],
  ]) {
    telegram = [];
    const form = await send(VALID, { headers });
    const json = await send(null, { headers, contentType: 'application/json', raw: JSON.stringify({ ...VALID, requestId: crypto.randomUUID() }) });
    if (allowed) {
      check(`${label}: форма приймається`, form.status === 303 && form.location === LEAD_RESULT_PAGES.sent, `status=${form.status}`);
      check(`${label}: JSON приймається`, json.status === 200 && json.json?.ok === true, `status=${json.status}`);
    } else {
      check(`${label}: форма відхиляється 403, без редиректу`, form.status === 403 && !form.location, `status=${form.status} location=${form.location}`);
      check(`${label}: JSON відхиляється 403`, json.status === 403 && json.json?.error === 'cross_site', `status=${json.status}`);
      check(`${label}: у Telegram нічого не пішло`, telegram.length === 0);
    }
  }

  // 10. JSON-шлях сторінки не змінився: відповідь JSON, без редиректу
  {
    telegram = [];
    const res = await send(null, { contentType: 'application/json', raw: JSON.stringify({ ...VALID, requestId: crypto.randomUUID() }) });
    check('JSON-заявка як і раніше отримує JSON 200', res.status === 200 && res.json?.ok === true && !res.location, `status=${res.status}`);
    const bad = await send(null, { contentType: 'application/json', raw: JSON.stringify({ ...VALID, phone: '050 123 45 67', requestId: crypto.randomUUID() }) });
    check('JSON-шлях номер не виправляє: маска вже відпрацювала на сторінці', bad.status === 422 && bad.json?.field === 'phone', `status=${bad.status}`);
    const noId = await send(null, { contentType: 'application/json', raw: JSON.stringify(VALID) });
    check('JSON-шлях як і раніше вимагає requestId', noId.status === 422 && noId.json?.field === 'requestId', `status=${noId.status}`);
  }
}

// --- Лише Cloudflare: ліміт заявок з однієї IP --------------------------------
{
  console.log('\nЛіміт заявок (Cloudflare, KV):');
  const env = { TG_BOT_TOKEN: 'token', TG_CHAT_ID: '123', COMMENTS_KV: makeKV() };
  const locations = [];
  for (let i = 0; i < 6; i++) locations.push((await runners['Cloudflare (functions/submit.js)'](VALID, { env })).location);
  check('п’ять заявок проходять, шоста → причина limit',
    locations.slice(0, 5).every((l) => l === LEAD_RESULT_PAGES.sent) && locations[5] === failed('limit'), locations.join(' '));
}

// --- Лише Netlify: тіло може прийти в base64 ----------------------------------
{
  console.log('\nТіло в base64 (Netlify):');
  telegram = [];
  const res = await runners['Netlify (netlify/functions/submit.mjs)'](VALID, { base64: true });
  check('форма в base64 розбирається так само', res.location === LEAD_RESULT_PAGES.sent && lastText().includes('Іван Петренко'), `location=${res.location}`);
}

// --- Модуль lead-form-post ----------------------------------------------------
console.log('\nМодуль lead-form-post:');
check('isFormPost розпізнає форму з charset', isFormPost('application/x-www-form-urlencoded; charset=UTF-8') && isFormPost('Application/X-WWW-Form-Urlencoded'));
check('isFormPost не плутає JSON, multipart і порожній заголовок', !isFormPost('application/json') && !isFormPost('multipart/form-data; boundary=x') && !isFormPost(null) && !isFormPost(undefined));
{
  const data = leadFromFormBody('name=A&name=B&toString=x&requestId=&phone=0501234567', null);
  check('повторне поле: береться перше значення', data.name === 'A');
  check('поле з назвою методу об’єкта лишається звичайним полем', data.toString === 'x');
  check('порожній requestId замінюється на UUID v4', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(data.requestId));
  check('два запити без requestId отримують різні', leadFromFormBody('requestId=', null).requestId !== leadFromFormBody('requestId=', null).requestId);
  check('порожнє тіло не ламає розбір', typeof leadFromFormBody('', null).requestId === 'string' && typeof leadFromFormBody(undefined, undefined).requestId === 'string');
}
check('normalizePhone нічого не відрізає і не вгадує',
  normalizePhone('+38050123456789') === '+38050123456789' && normalizePhone('abc') === 'abc' && normalizePhone('') === '' && normalizePhone(undefined) === '');
check('isSameOriginPost: Origin з іншим портом — інше походження', !isSameOriginPost({ origin: 'https://grantplan.com.ua:8443', host: 'grantplan.com.ua' }));
check('isSameOriginPost: битий Origin відхиляється', !isSameOriginPost({ origin: 'not a url', host: 'grantplan.com.ua' }));
check('isSameOriginPost: Sec-Fetch-Site: none (людина сама відкрила адресу) пропускається', isSameOriginPost({ secFetchSite: 'none', host: 'grantplan.com.ua' }));
{
  // Кожна причина, на яку може повести обробник, описана у списку для сторінки помилки.
  const produced = new Set([
    leadResultPath(422, { field: 'name' }), leadResultPath(422, { field: 'phone' }), leadResultPath(422, { field: 'consent' }),
    leadResultPath(422, { error: 'too_long', field: 'idea' }), leadResultPath(422, { error: 'too_long', scope: 'message', field: 'idea' }),
    leadResultPath(429, { error: 'rate_limited' }), leadResultPath(502, { saved: true }), leadResultPath(409, { saved: true }),
  ].map((path) => path.split('#reason-')[1]));
  check('усі причини зі сторінки помилки досяжні, зайвих немає',
    LEAD_FAILURE_REASONS.every((r) => produced.has(r)) && [...produced].every((r) => LEAD_FAILURE_REASONS.includes(r)), [...produced].join(','));
  check('невідома помилка веде на сторінку помилки без причини',
    leadResultPath(503, { error: 'not_configured' }) === LEAD_RESULT_PAGES.failed && leadResultPath(409, { error: 'request_conflict' }) === LEAD_RESULT_PAGES.failed
    && leadResultPath(422, { error: 'invalid', field: 'date' }) === LEAD_RESULT_PAGES.failed && leadResultPath(502, { saved: false }) === LEAD_RESULT_PAGES.failed);
  check('200 без ok:true не вважається успіхом', leadResultPath(200, { ok: false }) === LEAD_RESULT_PAGES.failed && leadResultPath(200, undefined) === LEAD_RESULT_PAGES.failed);
  check('дублікат уже доставленої заявки веде на подяку', leadResultPath(200, { ok: true, duplicate: true }) === LEAD_RESULT_PAGES.sent);
}

console.log(failures ? `\n✗ Провалено перевірок: ${failures}` : '\n✓ Усі перевірки пройдено');
process.exit(failures ? 1 : 0);
