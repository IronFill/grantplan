// Тест клієнта модерації (src/lib/moderation.js) проти справжнього бекенду functions/comments.js:
// сховище підміняється об'єктом у пам'яті, мережі немає. Запуск: node scripts/test-moderation.mjs
import assert from 'node:assert/strict';
import {
  cleanToken, loadPending, loadPublished, approveComment, removeComment, loadPendingPhoto,
  normalizeComment, photoPath, formatSize, formatWhen, MESSAGES,
} from '../src/lib/moderation.js';

const ADMIN = 'test-admin-token';
const cf = await import('../functions/comments.js');

function makeKV() {
  const data = new Map();
  return {
    data,
    async get(key, opts) {
      const raw = data.get(key); if (raw === undefined) return null;
      if (opts?.type === 'json') return JSON.parse(raw);
      if (opts?.type === 'arrayBuffer') return raw instanceof ArrayBuffer ? raw : null;
      return raw;
    },
    async put(key, value) { data.set(key, value); },
    async delete(key) { data.delete(key); },
    async list({ prefix = '' } = {}) { return { keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; },
  };
}

// fetch, який веде у справжній обробник Cloudflare Functions
function makeFetch(kv, { offline = false, status = 0 } = {}) {
  let ip = 0;
  return async (path, init = {}) => {
    if (offline) throw new TypeError('offline');
    const url = new URL(path, 'https://x');
    const headers = new Headers(init.headers);
    headers.set('CF-Connecting-IP', `10.0.0.${++ip}`);
    const request = new Request(url, { method: init.method ?? 'GET', headers, body: init.body });
    const handler = { GET: cf.onRequestGet, POST: cf.onRequestPost, DELETE: cf.onRequestDelete }[request.method];
    const res = await handler({ request, env: { COMMENTS_KV: kv, COMMENTS_ADMIN_TOKEN: ADMIN } });
    return status ? new Response(res.body, { status }) : res;
  };
}

const PNG = (() => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, 640); new DataView(b.buffer).setUint32(20, 480);
  return b;
})();

async function submit(fetchImpl, fields, photos = 0) {
  const f = new FormData();
  for (const [k, v] of Object.entries({ name: 'Олена Шевченко', business: 'Кав’ярня', email: 'o@example.com', text: 'Дякую, усе вдалося.', ...fields })) f.set(k, v);
  for (let i = 0; i < photos; i++) f.append('photos', new Blob([PNG], { type: 'image/png' }), `s${i}.png`);
  const res = await fetchImpl('/comments', { method: 'POST', body: f });
  assert.equal(res.status, 200);
}

// ---- токен
assert.deepEqual(cleanToken('  abc123  '), { ok: true, token: 'abc123' });
assert.equal(cleanToken('').reason, 'empty');
assert.equal(cleanToken('   ').reason, 'empty');
assert.equal(cleanToken('токен').reason, 'token_format', 'кирилиця не пройде в заголовок');
assert.equal(cleanToken('a\nb').reason, 'token_format');
assert.equal(cleanToken('x'.repeat(257)).reason, 'token_format');
assert.equal(cleanToken('a b').ok, true, 'пробіл усередині допустимий');

// ---- нормалізація запису
assert.equal(normalizeComment(null), null);
assert.equal(normalizeComment({ id: '../etc', text: 'x' }), null, 'id перевіряється');
{
  const c = normalizeComment({
    id: '3f0b8f6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', name: 7, text: '<img src=x onerror=alert(1)>',
    photos: [{ n: 0, size: 10 }, { n: 5 }, { n: 'a' }, null, { n: 2, size: 'x' }],
  });
  assert.equal(c.name, '7');
  assert.equal(c.text, '<img src=x onerror=alert(1)>', 'текст не змінюється, показ лише через textContent');
  assert.deepEqual(c.photos, [{ n: 0, size: 10 }, { n: 2, size: 0 }], 'чужі номери фото відкидаються');
}
assert.equal(photoPath('abc', 1, true), '/comments?photo=abc&n=1&pending=1');
assert.equal(photoPath('abc', 0, false), '/comments?photo=abc&n=0');
assert.equal(formatSize(0), '');
assert.equal(formatSize(850_000), '850 КБ');
assert.equal(formatSize(1_250_000), '1,3 МБ');
assert.equal(formatWhen('не дата'), '');
assert.match(formatWhen('2026-12-02T10:00:00Z'), /2026/);

// ---- повний цикл: відвідувач пише, модератор бачить, публікує, видаляє
{
  const kv = makeKV();
  const f = makeFetch(kv);

  const empty = await loadPending(ADMIN, f);
  assert.equal(empty.ok, true); assert.deepEqual(empty.comments, []);

  await submit(f, { name: 'Іван Петренко', text: 'Перший коментар без фото.' });
  await submit(f, {}, 2);

  const bad = await loadPending('wrong', f);
  assert.deepEqual([bad.ok, bad.reason], [false, 'forbidden'], 'хибний токен');
  assert.equal((await loadPending('', f)).reason, 'forbidden', 'без токена теж відмова');

  const q = await loadPending(ADMIN, f);
  assert.equal(q.ok, true);
  assert.equal(q.comments.length, 2);
  const withPhotos = q.comments.find((c) => c.photos.length === 2);
  const plain = q.comments.find((c) => c.photos.length === 0);
  assert.ok(withPhotos && plain);
  assert.equal(withPhotos.email, 'o@example.com', 'модератор бачить email');
  assert.equal(withPhotos.name, 'Олена Шевченко');

  // публічний список поки порожній, email там не з'являється
  assert.deepEqual((await loadPublished(f)).comments, []);

  // фото з черги: потрібен токен
  const ph = await loadPendingPhoto(ADMIN, withPhotos.id, 1, f);
  assert.equal(ph.ok, true);
  assert.equal(ph.blob.type, 'image/png');
  assert.equal(ph.blob.size, PNG.length);
  assert.equal((await loadPendingPhoto('wrong', withPhotos.id, 0, f)).reason, 'forbidden');
  assert.equal((await loadPendingPhoto(ADMIN, withPhotos.id, 2, f)).reason, 'not_found', 'третього фото немає');
  assert.equal((await f(photoPath(withPhotos.id, 0, false))).status, 404, 'неопубліковане фото публічно не віддається');

  // публікація
  assert.equal((await approveComment('wrong', withPhotos.id, f)).reason, 'forbidden');
  assert.equal((await approveComment(ADMIN, 'не-uuid', f)).reason, 'not_found');
  assert.equal((await approveComment(ADMIN, withPhotos.id, f)).ok, true);
  assert.equal((await approveComment(ADMIN, withPhotos.id, f)).reason, 'not_found', 'повторно вже немає в черзі');

  const pub = await loadPublished(f);
  assert.equal(pub.comments.length, 1);
  assert.equal(pub.comments[0].id, withPhotos.id);
  assert.equal(pub.comments[0].email, '', 'публічний список без email');
  assert.equal(pub.comments[0].photos.length, 2);
  assert.equal((await f(photoPath(withPhotos.id, 0, false))).status, 200, 'після схвалення фото публічне');
  assert.equal((await loadPending(ADMIN, f)).comments.length, 1);

  // видалення з черги й з опублікованих
  assert.equal((await removeComment('wrong', plain.id, f)).reason, 'forbidden');
  assert.equal((await removeComment(ADMIN, plain.id, f)).ok, true);
  assert.equal((await loadPending(ADMIN, f)).comments.length, 0);
  assert.equal((await removeComment(ADMIN, withPhotos.id, f)).ok, true);
  assert.deepEqual((await loadPublished(f)).comments, []);
  assert.equal((await f(photoPath(withPhotos.id, 0, false))).status, 404, 'фото видалені разом із коментарем');
  assert.deepEqual([...kv.data.keys()].filter((k) => k.startsWith('img:')), [], 'у сховищі не лишилось фото');
}

// ---- помилки мережі й сервера
assert.equal((await loadPending(ADMIN, makeFetch(makeKV(), { offline: true }))).reason, 'network');
assert.equal((await loadPublished(makeFetch(makeKV(), { offline: true }))).reason, 'network');
assert.equal((await loadPendingPhoto(ADMIN, '3f0b8f6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', 0, makeFetch(makeKV(), { offline: true }))).reason, 'network');
assert.equal((await loadPending(ADMIN, makeFetch(makeKV(), { status: 503 }))).reason, 'storage');
assert.equal((await loadPending(ADMIN, makeFetch(makeKV(), { status: 500 }))).reason, 'server');
assert.equal((await loadPending(ADMIN, makeFetch(makeKV(), { status: 429 }))).reason, 'rate');
assert.equal((await loadPending(ADMIN, async () => new Response('<html>не json</html>', { status: 200 }))).reason, 'server', 'відповідь не JSON');
assert.equal((await loadPending(ADMIN, async () => Response.json({ ok: false }))).reason, 'server');
assert.equal((await loadPendingPhoto(ADMIN, '3f0b8f6e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', 0, async () => new Response('x', { status: 200, headers: { 'content-type': 'text/html' } }))).reason, 'server', 'не зображення не приймаємо');
for (const reason of ['empty', 'token_format', 'forbidden', 'storage', 'network', 'not_found', 'rate', 'server']) {
  assert.ok(MESSAGES[reason], `є текст для ${reason}`);
}

console.log('Модерація: усі перевірки пройдено');
