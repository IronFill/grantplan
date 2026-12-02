// Підготовка скриншотів у браузері перед надсиланням: зменшення й перекодування в JPEG.
// Перекодування через canvas прибирає з файлу метадані (EXIF, геопозицію, модель телефону), а зменшення
// робить файли невеликими, щоб форма працювала й на повільному інтернеті.
// Сервер усе одно перевіряє файли за вмістом (src/lib/comment-images.js), клієнту він не довіряє.

import { IMAGE_LIMITS } from './comment-images.js';

export const CLIENT = Object.freeze({
  maxSide: 2000,
  quality: 0.85,
  targetBytes: 1_200_000,
  maxInputBytes: 25_000_000,
  accept: ['image/jpeg', 'image/png', 'image/webp'],
});

/** Розміри після зменшення: довша сторона не більша за maxSide, пропорції збережено. */
export function fitWithin(width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function decode(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    try {
      return await createImageBitmap(file);
    } catch {
      return null;
    }
  }
}

/**
 * Готує один файл. Причини відмови: type (не JPEG, PNG чи WebP), input_too_large, decode (браузер не зміг
 * прочитати), too_large (не вдалося стиснути).
 * @param {File} file
 * @returns {Promise<{ ok: true, blob: Blob, width: number, height: number } | { ok: false, reason: string }>}
 */
export async function prepareImage(file) {
  if (!CLIENT.accept.includes(file.type)) return { ok: false, reason: 'type' };
  if (file.size > CLIENT.maxInputBytes) return { ok: false, reason: 'input_too_large' };
  const bitmap = await decode(file);
  if (!bitmap) return { ok: false, reason: 'decode' };
  try {
    let side = CLIENT.maxSide;
    let quality = CLIENT.quality;
    for (let attempt = 0; attempt < 5; attempt++) {
      const { width, height } = fitWithin(bitmap.width, bitmap.height, side);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { ok: false, reason: 'decode' };
      ctx.fillStyle = '#ffffff'; // прозорі ділянки PNG стають білими, а не чорними
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= Math.min(CLIENT.targetBytes, IMAGE_LIMITS.maxBytes)) return { ok: true, blob, width, height };
      quality = Math.max(0.5, quality - 0.1);
      side = Math.round(side * 0.8);
    }
    return { ok: false, reason: 'too_large' };
  } finally {
    bitmap.close?.();
  }
}
