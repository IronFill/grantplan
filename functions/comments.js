// Cloudflare Pages Function: коментарі відвідувачів (парний ендпоінт до
// netlify/functions/comments.mts — на випадок деплою на Cloudflare Pages
// замість Netlify). Потребує KV namespace, прив'язаний під назвою COMMENTS_KV
// (Cloudflare Pages → Settings → Functions → KV namespace bindings).
//
// Без прив'язаного KV коментарі показати чи зберегти неможливо — ендпоінт
// чесно повертає 503, а не вдає, що дані збереглись.
//
// МОДЕРАЦІЯ: коментар НЕ з'являється на сайті одразу. Новий коментар лягає
// в окремий ключ `pending:<id>` і потрапляє в публічний список лише після
// явного схвалення адміністратором. До цього сайт консультаційної практики
// був відкритий для миттєвої публікації будь-чого — реклами конкурентів,
// образ, спаму — без жодного бар'єру.
//
// Побічний виграш: публічний POST більше не робить read-modify-write над
// спільним ключем `list`, тож два одночасні коментарі не затирають один
// одного (у KV немає транзакцій — попередня схема це допускала).
//
// Ендпоінти:
//   GET    /comments                      — схвалені коментарі (без email)
//   POST   /comments                      — надіслати коментар на модерацію
//   GET    /comments?pending=1            — черга модерації (X-Admin-Token)
//   POST   /comments?action=approve&id=…  — схвалити коментар (X-Admin-Token)
//   DELETE /comments?id=…                 — видалити коментар (X-Admin-Token)
//   GET    /comments?photo=<id>&n=<0-2>   — фото схваленого коментаря
//   GET    /comments?photo=<id>&n=<0-2>&pending=1 — фото з черги модерації (X-Admin-Token)
//
// ФОТО (скріншоти). Форма надсилає multipart/form-data з полем `photos` (до трьох файлів), старий JSON без фото
// теж працює. Перевірка файлів і ліміти — у src/lib/comment-images.js. Байти лежать окремими ключами
// `img:<id>:<n>`, у самому коментарі лише метадані. Поки коментар на модерації, фото живуть із тим самим TTL,
// а після схвалення переписуються без TTL.

import {
  IMAGE_LIMITS, PHOTO_ERROR_STATUS, parseCommentRequest, validateUpload, photoKey, photoMeta,
  parsePhotoQuery, photoResponse, sendTelegramPhotos,
} from '../src/lib/comment-images.js';

const MAX_COMMENTS = 300;
const NAME_MAX = 80;
const BUSINESS_MAX = 100;
const EMAIL_MAX = 120;
const TEXT_MIN = 5;
const TEXT_MAX = 1000;

// Ліміт на надсилання коментарів з однієї IP (див. той самий підхід у submit.js)
const RATE_LIMIT_MAX = 3;
const RATE_LIMIT_WINDOW_SEC = 3600;

const PENDING_PREFIX = 'pending:';
const PENDING_TTL_SEC = 60 * 60 * 24 * 90; // нерозглянуті самознищуються через 90 днів

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_CHARS_RE = new RegExp('[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]', 'g');
const cleanText = (s) => s.replace(CONTROL_CHARS_RE, '').replace(/[^\S\r\n]+/g, ' ').trim();

const escapeHtml = (s = '') =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const publicView = ({ email, ...rest }) => rest;

async function getList(kv) {
  return (await kv.get('list', { type: 'json' })) || [];
}

function isAdmin(request, env) {
  const adminToken = env.COMMENTS_ADMIN_TOKEN;
  if (!adminToken) return false;
  return request.headers.get('x-admin-token') === adminToken;
}

async function checkRateLimit(env, request) {
  const kv = env.RATE_LIMIT_KV || env.COMMENTS_KV;
  if (!kv) return { allowed: true };

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = `rl:comments:${ip}`;

  try {
    const current = Number((await kv.get(key)) || 0);
    if (current >= RATE_LIMIT_MAX) return { allowed: false };
    await kv.put(key, String(current + 1), { expirationTtl: RATE_LIMIT_WINDOW_SEC });
    return { allowed: true };
  } catch (err) {
    console.error('Rate limit check failed:', err);
    return { allowed: true };
  }
}

async function notifyTelegram(env, comment, images = []) {
  const token = env.TG_BOT_TOKEN;
  const chatId = env.TG_CHAT_ID;
  if (!token || !chatId) return;

  const lines = [
    '💬 <b>Коментар на модерації — ГрантПлан</b>',
    `👤 <b>Ім'я:</b> ${escapeHtml(comment.name)}`,
    comment.business ? `🏢 <b>Напрямок:</b> ${escapeHtml(comment.business)}` : '',
    `✉️ <b>Email:</b> ${escapeHtml(comment.email)}`,
    `📝 <b>Текст:</b> ${escapeHtml(comment.text)}`,
    images.length ? `📷 <b>Фото:</b> ${images.length} (надсилаємо нижче)` : '',
    '',
    `<b>ID для схвалення:</b> <code>${escapeHtml(comment.id)}</code>`,
  ].filter(Boolean);

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: lines.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true }),
    });
  } catch (err) {
    console.error('Comment TG notify failed:', err);
  }
  await sendTelegramPhotos(token, chatId, comment.id, images);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const kv = env.COMMENTS_KV;
  if (!kv) {
    return Response.json({ ok: false, error: 'storage_not_configured' }, { status: 503 });
  }

  const url = new URL(request.url);

  // Фото коментаря: схваленого публічно, з черги модерації лише адміністратору.
  if (url.searchParams.has('photo')) {
    const q = parsePhotoQuery(url);
    if (!q) return Response.json({ ok: false, error: 'bad_request' }, { status: 400 });
    const fromQueue = url.searchParams.get('pending') === '1';
    if (fromQueue && !isAdmin(request, env)) {
      return Response.json({ ok: false, error: 'forbidden' }, { status: 403 });
    }
    const comment = fromQueue
      ? await kv.get(PENDING_PREFIX + q.id, { type: 'json' })
      : (await getList(kv)).find((c) => c.id === q.id);
    const meta = comment?.photos?.find((ph) => ph.n === q.n);
    const bytes = meta ? await kv.get(photoKey(q.id, q.n), { type: 'arrayBuffer' }) : null;
    if (!bytes) return Response.json({ ok: false, error: 'not_found' }, { status: 404 });
    return photoResponse(bytes, meta.type, { isPrivate: fromQueue });
  }

  // Черга модерації — тільки для адміністратора.
  if (url.searchParams.get('pending') === '1') {
    if (!isAdmin(request, env)) {
      return Response.json({ ok: false, error: 'forbidden' }, { status: 403 });
    }
    const { keys } = await kv.list({ prefix: PENDING_PREFIX });
    const pending = [];
    for (const k of keys) {
      const c = await kv.get(k.name, { type: 'json' });
      if (c) pending.push(c);
    }
    pending.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return Response.json({ ok: true, pending });
  }

  const list = await getList(kv);
  return Response.json({ ok: true, comments: list.map(publicView) });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const kv = env.COMMENTS_KV;
  if (!kv) {
    return Response.json({ ok: false, error: 'storage_not_configured' }, { status: 503 });
  }

  const url = new URL(request.url);

  // --- Схвалення коментаря адміністратором ---
  if (url.searchParams.get('action') === 'approve') {
    if (!isAdmin(request, env)) {
      return Response.json({ ok: false, error: 'forbidden' }, { status: 403 });
    }
    const id = url.searchParams.get('id');
    if (!id) {
      return Response.json({ ok: false, error: 'missing_id' }, { status: 400 });
    }

    const pendingKey = PENDING_PREFIX + id;
    const comment = await kv.get(pendingKey, { type: 'json' });
    if (!comment) {
      return Response.json({ ok: false, error: 'not_found' }, { status: 404 });
    }

    // Фото схваленого коментаря мають жити без TTL: переписуємо їх, а відсутні прибираємо з метаданих.
    const photos = [];
    for (const meta of comment.photos || []) {
      const bytes = await kv.get(photoKey(comment.id, meta.n), { type: 'arrayBuffer' });
      if (!bytes) continue;
      await kv.put(photoKey(comment.id, meta.n), bytes);
      photos.push(meta);
    }

    const list = await getList(kv);
    if (!list.some((c) => c.id === comment.id)) {
      list.unshift({ ...comment, photos, approvedAt: new Date().toISOString() });
      if (list.length > MAX_COMMENTS) list.length = MAX_COMMENTS;
      await kv.put('list', JSON.stringify(list));
    }
    await kv.delete(pendingKey);

    return Response.json({ ok: true, approved: comment.id });
  }

  // --- Новий коментар від відвідувача ---
  const parsed = await parseCommentRequest(request);
  if (parsed.error) {
    return Response.json({ ok: false, error: parsed.error }, { status: PHOTO_ERROR_STATUS[parsed.error] ?? 400 });
  }
  const { data, files } = parsed;

  if (data.hp_gp_comment) {
    return Response.json({ ok: true, status: 'pending' });
  }

  const name = cleanText(String(data.name ?? '')).slice(0, NAME_MAX);
  const business = cleanText(String(data.business ?? '')).slice(0, BUSINESS_MAX);
  const email = String(data.email ?? '').trim().slice(0, EMAIL_MAX);
  const text = cleanText(String(data.text ?? '')).slice(0, TEXT_MAX);

  // Ім'я та прізвище — хоча б два слова.
  if (name.split(/\s+/).filter(Boolean).length < 2) {
    return Response.json({ ok: false, error: 'invalid_name' }, { status: 422 });
  }
  if (!EMAIL_RE.test(email)) {
    return Response.json({ ok: false, error: 'invalid_email' }, { status: 422 });
  }
  if (text.length < TEXT_MIN) {
    return Response.json({ ok: false, error: 'invalid_text' }, { status: 422 });
  }

  const upload = validateUpload(files);
  if (!upload.ok) {
    return Response.json({ ok: false, error: upload.error }, { status: PHOTO_ERROR_STATUS[upload.error] ?? 422 });
  }

  const { allowed } = await checkRateLimit(env, request);
  if (!allowed) {
    return Response.json({ ok: false, error: 'rate_limited' }, { status: 429 });
  }

  const comment = {
    id: crypto.randomUUID(),
    name,
    business,
    email,
    text,
    photos: photoMeta(upload.images),
    createdAt: new Date().toISOString(),
  };

  // Спочатку фото, потім сам коментар: коментар ніколи не посилається на неіснуючі файли.
  for (let n = 0; n < upload.images.length; n++) {
    const { bytes } = upload.images[n];
    await kv.put(photoKey(comment.id, n), bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), {
      expirationTtl: PENDING_TTL_SEC,
    });
  }

  // Пишемо в окремий ключ, а не в спільний масив: немає read-modify-write,
  // тож одночасні надсилання не затирають одне одного.
  await kv.put(PENDING_PREFIX + comment.id, JSON.stringify(comment), {
    expirationTtl: PENDING_TTL_SEC,
  });

  await notifyTelegram(env, comment, upload.images);

  // Коментар свідомо НЕ повертається для миттєвого показу — він ще не схвалений.
  return Response.json({ ok: true, status: 'pending' });
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const kv = env.COMMENTS_KV;
  if (!kv) {
    return Response.json({ ok: false, error: 'storage_not_configured' }, { status: 503 });
  }

  if (!env.COMMENTS_ADMIN_TOKEN) {
    return Response.json({ ok: false, error: 'delete_disabled' }, { status: 403 });
  }
  if (!isAdmin(request, env)) {
    return Response.json({ ok: false, error: 'forbidden' }, { status: 403 });
  }

  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  if (!id) {
    return Response.json({ ok: false, error: 'missing_id' }, { status: 400 });
  }

  // Видаляємо і зі схвалених, і з черги модерації — id той самий.
  const list = await getList(kv);
  const next = list.filter((c) => c.id !== id);
  if (next.length !== list.length) {
    await kv.put('list', JSON.stringify(next));
  }
  await kv.delete(PENDING_PREFIX + id);
  for (let n = 0; n < IMAGE_LIMITS.maxCount; n++) await kv.delete(photoKey(id, n));

  return Response.json({ ok: true, removed: list.length - next.length });
}
