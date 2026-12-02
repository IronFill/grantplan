// Тест фото в коментарях: перевірка файлів і весь потік модерації для ОБОХ бекендів
// (Cloudflare functions/comments.js і Netlify netlify/functions/comments.mts) на одному наборі сценаріїв.
// Сховища підміняються об'єктами в пам'яті, мережі немає. Запуск: node scripts/test-comment-photos.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';
import {
  sniffImage, imageSize, checkImage, validateUpload, parsePhotoQuery, isCommentId, IMAGE_LIMITS, sendTelegramPhotos,
} from '../src/lib/comment-images.js';

// ---------------------------------------------------------------- побудова тестових файлів
const png = (w, h, extra = 0) => {
  const b = new Uint8Array(33 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
  return b;
};
const jpeg = (w, h, extra = 0) => {
  const b = new Uint8Array(20 + extra);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11]);
  return b;
};
const webpLossy = (w, h) => {
  const b = new Uint8Array(40);
  b.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0); b.set([...'WEBP'].map((c) => c.charCodeAt(0)), 8); b.set([...'VP8 '].map((c) => c.charCodeAt(0)), 12);
  b.set([0x9d, 0x01, 0x2a], 23); b[26] = w & 255; b[27] = w >> 8; b[28] = h & 255; b[29] = h >> 8;
  return b;
};
const webpLossless = (w, h) => {
  const b = new Uint8Array(40);
  b.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0); b.set([...'WEBP'].map((c) => c.charCodeAt(0)), 8); b.set([...'VP8L'].map((c) => c.charCodeAt(0)), 12);
  b[20] = 0x2f; const bits = (w - 1) | ((h - 1) << 14); new DataView(b.buffer).setUint32(21, bits >>> 0, true);
  return b;
};
const webpExt = (w, h) => {
  const b = new Uint8Array(40);
  b.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0); b.set([...'WEBP'].map((c) => c.charCodeAt(0)), 8); b.set([...'VP8X'].map((c) => c.charCodeAt(0)), 12);
  const [wm, hm] = [w - 1, h - 1];
  b[24] = wm & 255; b[25] = (wm >> 8) & 255; b[26] = (wm >> 16) & 255; b[27] = hm & 255; b[28] = (hm >> 8) & 255; b[29] = (hm >> 16) & 255;
  return b;
};

// ---------------------------------------------------------------- 1. перевірка файлів
assert.equal(sniffImage(png(10, 10)), 'image/png');
assert.equal(sniffImage(jpeg(10, 10)), 'image/jpeg');
assert.equal(sniffImage(webpLossy(10, 10)), 'image/webp');
assert.equal(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null, 'SVG не приймаємо');
assert.equal(sniffImage(new TextEncoder().encode('GIF89a......................')), null, 'GIF не приймаємо');
assert.equal(sniffImage(new Uint8Array(5)), null);
assert.deepEqual(imageSize(png(1280, 720), 'image/png'), { width: 1280, height: 720 });
assert.deepEqual(imageSize(jpeg(1600, 900), 'image/jpeg'), { width: 1600, height: 900 });
assert.deepEqual(imageSize(webpLossy(800, 600), 'image/webp'), { width: 800, height: 600 });
assert.deepEqual(imageSize(webpLossless(801, 601), 'image/webp'), { width: 801, height: 601 });
assert.deepEqual(imageSize(webpExt(2000, 1500), 'image/webp'), { width: 2000, height: 1500 });
assert.equal(checkImage(png(1000, 1000)).ok, true);
assert.equal(checkImage(png(9000, 100)).error, 'photo_dimensions', 'надто широка');
assert.equal(checkImage(png(7000, 7000)).error, 'photo_dimensions', 'забагато пікселів («бомба розпакування»)');
assert.equal(checkImage(png(0, 10)).error, 'photo_invalid');
assert.equal(checkImage(png(100, 100, IMAGE_LIMITS.maxBytes)).error, 'photo_too_large');
assert.equal(checkImage(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0])).error, 'photo_invalid', 'JPEG без заголовка розмірів');
assert.equal(validateUpload([png(10, 10), png(10, 10), png(10, 10), png(10, 10)]).error, 'too_many_photos');
assert.equal(validateUpload([png(10, 10, 1_400_000), png(10, 10, 1_400_000), png(10, 10, 1_400_000)]).error, 'photos_too_large');
assert.equal(validateUpload([png(10, 10), new Uint8Array(100)]).error, 'photo_type');
assert.equal(validateUpload([]).ok, true);
assert.equal(validateUpload([png(10, 10), jpeg(10, 10)]).images.length, 2);
assert.equal(isCommentId('3f0b8f6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b'), true);
assert.equal(isCommentId('../../etc/passwd'), false);
assert.equal(parsePhotoQuery(new URL('https://x/comments?photo=3f0b8f6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b&n=2')).n, 2);
assert.equal(parsePhotoQuery(new URL('https://x/comments?photo=3f0b8f6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b&n=3')), null);
assert.equal(parsePhotoQuery(new URL('https://x/comments?photo=bad&n=0')), null);

// Telegram: фото надсилаються по одному, без токена нічого не робиться
{
  const calls = [];
  const fakeFetch = async (url, init) => { calls.push({ url, form: init.body }); return { ok: true }; };
  await sendTelegramPhotos('', '1', 'id', [{ bytes: png(10, 10), type: 'image/png' }], fakeFetch);
  assert.equal(calls.length, 0);
  await sendTelegramPhotos('TOKEN', '42', 'abc', [{ bytes: png(10, 10), type: 'image/png' }, { bytes: jpeg(10, 10), type: 'image/jpeg' }], fakeFetch);
  assert.equal(calls.length, 2); assert.match(calls[0].url, /\/botTOKEN\/sendPhoto$/);
  assert.equal(calls[0].form.get('chat_id'), '42'); assert.match(calls[0].form.get('caption'), /Фото 1 з 2 до коментаря abc/);
  await sendTelegramPhotos('T', '1', 'x', [{ bytes: png(1, 1), type: 'image/png' }], async () => { throw new Error('offline'); });
}

// ---------------------------------------------------------------- 2. бекенди
const ADMIN = 'test-admin-token';

// Cloudflare
const cf = await import('../functions/comments.js');
function cfKV() {
  const data = new Map(); const ttl = new Map();
  return {
    data, ttl,
    async get(key, opts) {
      const raw = data.get(key); if (raw === undefined) return null;
      if (opts?.type === 'json') return JSON.parse(raw);
      if (opts?.type === 'arrayBuffer') return raw instanceof ArrayBuffer ? raw : null;
      return raw;
    },
    async put(key, value, opts) { data.set(key, value); if (opts?.expirationTtl) ttl.set(key, opts.expirationTtl); else ttl.delete(key); },
    async delete(key) { data.delete(key); ttl.delete(key); },
    async list({ prefix = '' } = {}) { return { keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; },
  };
}
function cloudflareBackend() {
  const kv = cfKV();
  let ip = 0;
  return {
    name: 'Cloudflare',
    kv,
    async call(request, { admin = false } = {}) {
      const headers = new Headers(request.headers);
      if (admin) headers.set('x-admin-token', ADMIN);
      headers.set('CF-Connecting-IP', `10.0.0.${++ip}`);
      const req = new Request(request, { headers });
      const context = { request: req, env: { COMMENTS_KV: kv, COMMENTS_ADMIN_TOKEN: ADMIN } };
      const handler = { GET: cf.onRequestGet, POST: cf.onRequestPost, DELETE: cf.onRequestDelete }[req.method];
      return handler(context);
    },
    hasImage: (id, n) => kv.data.has(`img:${id}:${n}`),
    imageTtl: (id, n) => kv.ttl.get(`img:${id}:${n}`),
  };
}

// Netlify: підміняємо @netlify/blobs хуком завантажувача, потім імпортуємо справжню .mts функцію
globalThis.__blobStores = new Map();
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@netlify/blobs') return { url: 'data:text/javascript,' + encodeURIComponent(\`
    export function getStore(name) {
      const stores = globalThis.__blobStores;
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        async get(key, opts) { const v = m.get(key); if (v === undefined) return null; if (opts?.type === 'json') return JSON.parse(v); if (opts?.type === 'arrayBuffer') return v instanceof ArrayBuffer ? v : null; return v; },
        async set(key, value) { m.set(key, value); },
        async setJSON(key, value) { m.set(key, JSON.stringify(value)); },
        async delete(key) { m.delete(key); },
        async list({ prefix = '' } = {}) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
      };
    }\`), shortCircuit: true };
  return next(specifier, context);
}`));
process.env.COMMENTS_ADMIN_TOKEN = ADMIN;
const nl = await import('../netlify/functions/comments.mts');
function netlifyBackend() {
  globalThis.__blobStores.clear();
  return {
    name: 'Netlify',
    async call(request, { admin = false } = {}) {
      const headers = new Headers(request.headers);
      if (admin) headers.set('x-admin-token', ADMIN);
      return nl.default(new Request(request, { headers }));
    },
    hasImage: (id, n) => globalThis.__blobStores.get('comments')?.has(`img:${id}:${n}`) ?? false,
    imageTtl: () => undefined,
  };
}

// ---------------------------------------------------------------- 3. сценарії
const U = 'https://x/comments';
const VALID = { name: 'Іван Петренко', business: 'СТО', email: 'ivan@example.com', text: 'Дуже корисна допомога, дякую.' };
const form = (fields, photos = []) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ...VALID, ...fields })) f.set(k, v);
  photos.forEach((p, i) => f.append('photos', new Blob([p.bytes], { type: p.mime ?? 'image/png' }), p.name ?? `s${i}.png`));
  return f;
};
const post = (backend, f, opts) => backend.call(new Request(U, { method: 'POST', body: f }), opts);
const get = (backend, query = '', opts) => backend.call(new Request(U + query), opts);

async function scenarios(b) {
  const label = (s) => `[${b.name}] ${s}`;
  const shot1 = png(1200, 800, 500); const shot2 = jpeg(900, 1600, 300);

  // нове фото потрапляє в чергу, а не на сайт
  let r = await post(b, form({}, [{ bytes: shot1 }, { bytes: shot2, mime: 'image/jpeg', name: 's.jpg' }]));
  assert.equal(r.status, 200, label('POST з фото'));
  let pending = (await (await get(b, '?pending=1', { admin: true })).json()).pending;
  assert.equal(pending.length, 1); const c = pending[0];
  assert.deepEqual(c.photos.map((p) => [p.n, p.type]), [[0, 'image/png'], [1, 'image/jpeg']], label('метадані фото в черзі'));
  assert.ok(b.hasImage(c.id, 0) && b.hasImage(c.id, 1), label('байти збережено'));
  if (b.imageTtl(c.id, 0) !== undefined) assert.ok(b.imageTtl(c.id, 0) > 0, label('у черзі фото мають TTL'));
  assert.deepEqual((await (await get(b)).json()).comments, [], label('до схвалення публічний список порожній'));
  assert.equal((await get(b, `?photo=${c.id}&n=0`)).status, 404, label('фото з черги не віддається публічно'));
  assert.equal((await get(b, `?photo=${c.id}&n=0&pending=1`)).status, 403, label('фото з черги без токена: 403'));
  r = await get(b, `?photo=${c.id}&n=1&pending=1`, { admin: true });
  assert.equal(r.status, 200, label('адмін бачить фото з черги'));
  assert.equal(r.headers.get('content-type'), 'image/jpeg'); assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), shot2, label('байти без змін'));

  // схвалення
  r = await b.call(new Request(`${U}?action=approve&id=${c.id}`, { method: 'POST' }), { admin: true });
  assert.equal(r.status, 200, label('схвалення'));
  if (b.imageTtl(c.id, 0) !== undefined) assert.equal(b.imageTtl(c.id, 0), undefined, label('після схвалення фото без TTL'));
  const pub = (await (await get(b)).json()).comments;
  assert.equal(pub.length, 1); assert.equal(pub[0].photos.length, 2); assert.ok(!('email' in pub[0]), label('email не публікується'));
  r = await get(b, `?photo=${c.id}&n=0`);
  assert.equal(r.status, 200, label('публічне фото після схвалення'));
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await get(b, `?photo=${c.id}&n=2`)).status, 404, label('третього фото немає'));
  assert.equal((await get(b, '?photo=../../etc/passwd&n=0')).status, 400, label('чужий шлях відхиляється'));
  assert.equal((await get(b, `?photo=${c.id}&n=9`)).status, 400);

  // відхилення неправильних файлів
  const bad = async (photos, expectedStatus, expectedError, what) => {
    const res = await post(b, form({}, photos)); const body = await res.json();
    assert.equal(res.status, expectedStatus, label(what)); assert.equal(body.error, expectedError, label(what));
  };
  await bad([{ bytes: png(10, 10) }, { bytes: png(10, 10) }, { bytes: png(10, 10) }, { bytes: png(10, 10) }], 422, 'too_many_photos', 'більше трьох');
  await bad([{ bytes: new TextEncoder().encode('<script>alert(1)</script>'), mime: 'image/png', name: 'a.png' }], 415, 'photo_type', 'текст під виглядом картинки');
  await bad([{ bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), mime: 'image/svg+xml', name: 'a.svg' }], 415, 'photo_type', 'SVG');
  await bad([{ bytes: png(10, 10, IMAGE_LIMITS.maxBytes + 10) }], 413, 'photo_too_large', 'завеликий файл');
  await bad([{ bytes: png(7000, 7000) }], 422, 'photo_dimensions', 'надто великі розміри');
  await bad([{ bytes: png(10, 10, 1_400_000) }, { bytes: png(10, 10, 1_400_000) }, { bytes: png(10, 10, 1_400_000) }], 413, 'photos_too_large', 'сумарний розмір');
  let before = (await (await get(b, '?pending=1', { admin: true })).json()).pending.length;
  assert.equal(before, 0, label('відхилені запити нічого не залишили в черзі'));

  // коментар без фото, JSON і multipart
  r = await b.call(new Request(U, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(VALID) }));
  assert.equal(r.status, 200, label('старий JSON працює'));
  r = await post(b, form({ text: 'Коментар без фото, multipart.' }));
  assert.equal(r.status, 200, label('multipart без фото'));
  const q = (await (await get(b, '?pending=1', { admin: true })).json()).pending;
  assert.equal(q.length, 2); assert.ok(q.every((x) => Array.isArray(x.photos) && x.photos.length === 0));

  // honeypot із фото: нічого не зберігається
  const honey = await post(b, form({ hp_gp_comment: 'bot' }, [{ bytes: shot1 }]));
  assert.equal(honey.status, 200); assert.equal((await (await get(b, '?pending=1', { admin: true })).json()).pending.length, 2, label('honeypot нічого не зберіг'));

  // видалення прибирає фото
  r = await b.call(new Request(`${U}?id=${c.id}`, { method: 'DELETE' }), { admin: true });
  assert.equal(r.status, 200, label('видалення'));
  assert.ok(!b.hasImage(c.id, 0) && !b.hasImage(c.id, 1), label('після видалення байтів немає'));
  assert.equal((await get(b, `?photo=${c.id}&n=0`)).status, 404);

  // зламаний multipart
  r = await b.call(new Request(U, { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=zzz' }, body: 'це не multipart' }));
  assert.equal(r.status, 400, label('зламаний multipart'));
  // великий запит за заголовком
  r = await b.call(new Request(U, { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=zzz', 'Content-Length': '9000000' }, body: 'x' }));
  assert.equal(r.status, 413, label('надто великий запит'));
}

await scenarios(cloudflareBackend());
console.log('OK: Cloudflare, фото в коментарях');
await scenarios(netlifyBackend());
console.log('OK: Netlify, фото в коментарях');
console.log('OK: перевірка зображень, ліміти, модерація, показ і видалення фото');
