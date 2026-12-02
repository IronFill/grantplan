// Фото (скріншоти) до коментарів: перевірка на сервері й допоміжні функції для обох бекендів
// (functions/comments.js на Cloudflare Pages і netlify/functions/comments.mts).
//
// Принципи:
//  * довіряємо лише вмісту файлу, а не розширенню чи MIME, який надіслав браузер: тип визначається за
//    сигнатурою, розміри картинки читаються з заголовка, тож «бомба розпакування» не пройде;
//  * приймаємо JPEG, PNG і WebP, не більше трьох файлів, ліміти на розмір кожного й сумарно;
//  * тип у відповіді при показі завжди береться з того, що ми визначили самі, а не від відвідувача,
//    і додаються заголовки, що забороняють виконання (nosniff, sandbox).

export const IMAGE_LIMITS = Object.freeze({
  maxCount: 3,
  maxBytes: 1_500_000,
  maxTotalBytes: 4_000_000,
  maxRequestBytes: 5_000_000,
  maxSide: 8000,
  maxPixels: 24_000_000,
});

export const PHOTO_ERROR_STATUS = Object.freeze({
  too_many_photos: 422,
  photo_type: 415,
  photo_invalid: 422,
  photo_dimensions: 422,
  photo_too_large: 413,
  photos_too_large: 413,
  request_too_large: 413,
  bad_form: 400,
  bad_json: 400,
});

const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u16le = (b, i) => b[i] | (b[i + 1] << 8);
const u32be = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const ascii = (b, i, s) => [...s].every((ch, k) => b[i + k] === ch.charCodeAt(0));

/** Тип зображення за сигнатурою або null. */
export function sniffImage(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && ascii(bytes, 1, 'PNG') && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return 'image/webp';
  return null;
}

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Ширина й висота з заголовка файлу або null, якщо заголовок пошкоджений. */
export function imageSize(bytes, type) {
  try {
    if (type === 'image/png') {
      if (bytes.length < 24 || !ascii(bytes, 12, 'IHDR')) return null;
      return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
    }
    if (type === 'image/jpeg') {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) return null;
        const marker = bytes[i + 1];
        if (marker === 0xff) { i++; continue; }
        if (SOF.has(marker)) return { height: u16be(bytes, i + 5), width: u16be(bytes, i + 7) };
        if (marker === 0xda) return null;
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        i += 2 + u16be(bytes, i + 2);
      }
      return null;
    }
    if (type === 'image/webp') {
      if (bytes.length < 30) return null;
      if (ascii(bytes, 12, 'VP8X')) {
        return { width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) };
      }
      if (ascii(bytes, 12, 'VP8L')) {
        if (bytes[20] !== 0x2f) return null;
        const bits = (bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)) >>> 0;
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      if (ascii(bytes, 12, 'VP8 ')) {
        if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
        return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Перевірка одного файлу.
 * @param {Uint8Array} bytes
 * @returns {{ ok: true, type: string, width: number, height: number, size: number } | { ok: false, error: string }}
 */
export function checkImage(bytes) {
  const type = sniffImage(bytes);
  if (!type) return { ok: false, error: 'photo_type' };
  if (bytes.length > IMAGE_LIMITS.maxBytes) return { ok: false, error: 'photo_too_large' };
  const size = imageSize(bytes, type);
  if (!size || !size.width || !size.height) return { ok: false, error: 'photo_invalid' };
  if (size.width > IMAGE_LIMITS.maxSide || size.height > IMAGE_LIMITS.maxSide || size.width * size.height > IMAGE_LIMITS.maxPixels) {
    return { ok: false, error: 'photo_dimensions' };
  }
  return { ok: true, type, width: size.width, height: size.height, size: bytes.length };
}

/**
 * Перевірка всього набору файлів.
 * @param {Uint8Array[]} files
 * @returns {{ ok: true, images: { type: string, bytes: Uint8Array, size: number }[] } | { ok: false, error: string }}
 */
export function validateUpload(files) {
  if (files.length > IMAGE_LIMITS.maxCount) return { ok: false, error: 'too_many_photos' };
  const total = files.reduce((sum, f) => sum + f.length, 0);
  if (total > IMAGE_LIMITS.maxTotalBytes) return { ok: false, error: 'photos_too_large' };
  const images = [];
  for (const bytes of files) {
    const res = checkImage(bytes);
    if (!res.ok) return { ok: false, error: res.error };
    images.push({ type: res.type, bytes, size: res.size });
  }
  return { ok: true, images };
}

/**
 * Розбирає запит на новий коментар. Підтримує multipart/form-data (з фото) і старий JSON (без фото).
 * Повертає { data, files } або { error }.
 */
export async function parseCommentRequest(request) {
  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  if (contentType.startsWith('multipart/form-data')) {
    if (Number(request.headers.get('content-length') || 0) > IMAGE_LIMITS.maxRequestBytes) return { error: 'request_too_large' };
    let form;
    try {
      form = await request.formData();
    } catch {
      return { error: 'bad_form' };
    }
    const data = {};
    for (const key of ['name', 'business', 'email', 'text', 'hp_gp_comment']) {
      const v = form.get(key);
      data[key] = typeof v === 'string' ? v : '';
    }
    const files = [];
    for (const v of form.getAll('photos')) {
      if (typeof v === 'string' || !v || typeof v.arrayBuffer !== 'function' || v.size === 0) continue;
      if (v.size > IMAGE_LIMITS.maxBytes) return { error: 'photo_too_large' };
      files.push(new Uint8Array(await v.arrayBuffer()));
      if (files.length > IMAGE_LIMITS.maxCount) return { error: 'too_many_photos' };
    }
    return { data, files };
  }
  try {
    return { data: await request.json(), files: [] };
  } catch {
    return { error: 'bad_json' };
  }
}

// ---- зберігання й показ

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isCommentId = (value) => typeof value === 'string' && UUID_RE.test(value);
export const photoKey = (id, n) => `img:${id}:${n}`;

/** Розбирає ?photo=<id>&n=<індекс>. Повертає { id, n } або null. */
export function parsePhotoQuery(url) {
  const id = url.searchParams.get('photo');
  const n = Number(url.searchParams.get('n') ?? '0');
  if (!isCommentId(id) || !Number.isInteger(n) || n < 0 || n >= IMAGE_LIMITS.maxCount) return null;
  return { id, n };
}

/** Метадані фото для збереження в коментарі (без самих байтів). */
export const photoMeta = (images) => images.map((img, n) => ({ n, type: img.type, size: img.size }));

/** Відповідь із зображенням: тип лише наш, будь-яке виконання заборонено. */
export function photoResponse(bytes, type, { isPrivate = false } = {}) {
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Disposition': 'inline',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': isPrivate ? 'private, no-store' : 'public, max-age=3600',
    },
  });
}

/** Надсилає фото на модерацію в Telegram (по одному). Помилки не переривають роботу. */
export async function sendTelegramPhotos(token, chatId, commentId, images, fetchImpl = fetch) {
  if (!token || !chatId) return;
  for (let n = 0; n < images.length; n++) {
    try {
      const form = new FormData();
      form.set('chat_id', String(chatId));
      form.set('caption', `Фото ${n + 1} з ${images.length} до коментаря ${commentId}`);
      form.set('photo', new Blob([images[n].bytes], { type: images[n].type }), `photo-${n + 1}`);
      await fetchImpl(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', body: form });
    } catch (err) {
      console.error('Comment photo TG notify failed:', err);
    }
  }
}
