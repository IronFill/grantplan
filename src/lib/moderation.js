// Клієнт сторінки модерації коментарів (/moderatsiia/). Це лише обгортка над наявним API /comments:
// черга, схвалення, видалення й фото з черги. Усі виклики приймають fetch як параметр, тож логіка
// перевіряється тестом без мережі (scripts/test-moderation.mjs).
//
// Токен адміністратора (COMMENTS_ADMIN_TOKEN) тут не зберігається: його тримає сторінка в пам'яті вкладки.

import { isCommentId, IMAGE_LIMITS } from './comment-images.js';

export const ENDPOINT = '/comments';

const TOKEN_RE = /^[\x20-\x7e]{1,256}$/; // заголовок приймає лише видимий ASCII, інакше fetch кидає TypeError

export const MESSAGES = Object.freeze({
  empty: 'Введіть токен.',
  token_format: 'У токені є недопустимі символи. Скопіюйте його ще раз.',
  forbidden: 'Токен не підійшов. Перевірте його, а також що змінну COMMENTS_ADMIN_TOKEN задано в Cloudflare Pages.',
  storage: 'На сервері не підключено сховище коментарів (COMMENTS_KV).',
  network: 'Не вдалося з’єднатися із сайтом. Перевірте інтернет і спробуйте ще раз.',
  not_found: 'Такого коментаря вже немає: його могли опублікувати або видалити.',
  rate: 'Забагато запитів. Зачекайте хвилину.',
  server: 'Сервер відповів помилкою. Спробуйте ще раз за хвилину.',
});

/** Токен без зайвих пробілів або null, якщо він порожній чи містить недопустимі символи. */
export function cleanToken(value) {
  const token = String(value ?? '').trim();
  if (!token) return { ok: false, reason: 'empty' };
  if (!TOKEN_RE.test(token)) return { ok: false, reason: 'token_format' };
  return { ok: true, token };
}

function reasonFor(status) {
  if (status === 403 || status === 401) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate';
  if (status === 503) return 'storage';
  return 'server';
}

async function call(path, { method = 'GET', token, fetchImpl = fetch } = {}) {
  const headers = {};
  if (token) headers['X-Admin-Token'] = token;
  let res;
  try {
    res = await fetchImpl(`${ENDPOINT}${path}`, { method, headers, cache: 'no-store' });
  } catch {
    return { ok: false, reason: 'network' };
  }
  if (!res.ok) return { ok: false, reason: reasonFor(res.status), status: res.status };
  return { ok: true, res };
}

async function jsonOf(result) {
  if (!result.ok) return result;
  try {
    const data = await result.res.json();
    return data && data.ok ? { ok: true, data } : { ok: false, reason: 'server' };
  } catch {
    return { ok: false, reason: 'server' };
  }
}

/** Приводить запис коментаря до безпечного вигляду: рядки, коректний id, не більше трьох фото. */
export function normalizeComment(raw) {
  if (!raw || !isCommentId(raw.id)) return null;
  const photos = Array.isArray(raw.photos)
    ? raw.photos
        .filter((p) => p && Number.isInteger(p.n) && p.n >= 0 && p.n < IMAGE_LIMITS.maxCount)
        .map((p) => ({ n: p.n, size: Number.isFinite(p.size) ? p.size : 0 }))
        .slice(0, IMAGE_LIMITS.maxCount)
    : [];
  return {
    id: raw.id,
    name: String(raw.name ?? ''),
    business: String(raw.business ?? ''),
    email: String(raw.email ?? ''),
    text: String(raw.text ?? ''),
    createdAt: String(raw.createdAt ?? ''),
    photos,
  };
}

/** Черга модерації (з email). */
export async function loadPending(token, fetchImpl) {
  const out = await jsonOf(await call('?pending=1', { token, fetchImpl }));
  if (!out.ok) return out;
  const list = Array.isArray(out.data.pending) ? out.data.pending.map(normalizeComment).filter(Boolean) : [];
  return { ok: true, comments: list };
}

/** Опубліковані коментарі (публічний список, без email). */
export async function loadPublished(fetchImpl) {
  const out = await jsonOf(await call('', { fetchImpl }));
  if (!out.ok) return out;
  const list = Array.isArray(out.data.comments) ? out.data.comments.map(normalizeComment).filter(Boolean) : [];
  return { ok: true, comments: list };
}

export async function approveComment(token, id, fetchImpl) {
  if (!isCommentId(id)) return { ok: false, reason: 'not_found' };
  return jsonOf(await call(`?action=approve&id=${encodeURIComponent(id)}`, { method: 'POST', token, fetchImpl }));
}

export async function removeComment(token, id, fetchImpl) {
  if (!isCommentId(id)) return { ok: false, reason: 'not_found' };
  return jsonOf(await call(`?id=${encodeURIComponent(id)}`, { method: 'DELETE', token, fetchImpl }));
}

/** Адреса фото: публічна або з черги (для черги потрібен заголовок з токеном, тому <img src> не підходить). */
export const photoPath = (id, n, pending) => `${ENDPOINT}?photo=${encodeURIComponent(id)}&n=${n}${pending ? '&pending=1' : ''}`;

/** Завантажує фото з черги як Blob. */
export async function loadPendingPhoto(token, id, n, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(photoPath(id, n, true), { headers: { 'X-Admin-Token': token }, cache: 'no-store' });
  } catch {
    return { ok: false, reason: 'network' };
  }
  if (!res.ok) return { ok: false, reason: reasonFor(res.status) };
  const type = res.headers.get('content-type') || '';
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return { ok: false, reason: 'server' };
  return { ok: true, blob: await res.blob() };
}

export function formatWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatSize(bytes) {
  if (!bytes) return '';
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1).replace('.', ',')} МБ` : `${Math.max(1, Math.round(bytes / 1000))} КБ`;
}
