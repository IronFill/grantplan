// Заявка звичайною HTML-формою, без JavaScript.
//
// Сторінка надсилає заявку через fetch (JSON) і показує результат на місці.
// Якщо скрипт не завантажився або вимкнений, браузер відправляє ту саму форму
// сам: POST application/x-www-form-urlencoded на /submit. Такий запит не може
// прочитати JSON-відповідь, тож обробник відповідає редиректом 303 на готову
// сторінку результату.
//
// Модуль спільний для обох обробників (functions/submit.js — Cloudflare Pages,
// netlify/functions/submit.mjs — запасний хостинг), щоб вони не розійшлися.

import { campaignFromUrl } from './campaigns.js';
import { normalizePhone } from './lead-validation.js';

/** Сторінки результату. Адреси звіряє scripts/check-built-forms.mjs. */
export const LEAD_RESULT_PAGES = Object.freeze({
  sent: '/diakuiemo/',
  failed: '/zaiavka-ne-nadislana/',
});

/**
 * Причини, які сторінка помилки вміє пояснити окремо. Кожна — це id блоку на
 * сторінці: блок показується через :target, тобто теж без JavaScript.
 */
export const LEAD_FAILURE_REASONS = Object.freeze(['name', 'phone', 'consent', 'too-long', 'limit', 'saved']);
const reasonAnchor = (reason) => `#reason-${reason}`;

export const isFormPost = (contentType) =>
  /^application\/x-www-form-urlencoded\b/i.test(String(contentType ?? '').trim());

/**
 * Чи прийшов POST із нашої ж сторінки.
 *
 * Чужий сайт може відправити форму на /submit з браузера свого відвідувача:
 * кожен такий запит іде з нової IP і обходить ліміт заявок. Браузер сам
 * повідомляє, звідки запит (Sec-Fetch-Site, для старих версій — Origin), тому
 * запити з іншого походження відхиляємо. Запити без цих заголовків пропускаємо:
 * це старі браузери або не браузер узагалі, а від прямого curl захищає ліміт.
 * Origin: null буває і на нашій формі (політика no-referrer), тому не блокує.
 */
export function isSameOriginPost({ secFetchSite, origin, host }) {
  if (secFetchSite) return secFetchSite === 'same-origin' || secFetchSite === 'none';
  if (origin && origin !== 'null') {
    try {
      return Boolean(host) && new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Тіло форми → той самий об'єкт, який сторінка надсилає через fetch.
 * Без скрипта немає трьох речей, які робить сторінка, тож їх доробляє сервер:
 *   - маски телефону: номер зводимо до +380XXXXXXXXX (нічого не відрізаючи);
 *   - requestId: генеруємо свій, якщо поле порожнє;
 *   - мітки розміщення: беремо з адреси сторінки (Referer) і зберігаємо лише
 *     код із публічного реєстру, сама адреса нікуди не потрапляє.
 */
export function leadFromFormBody(rawBody, referer) {
  const data = Object.create(null); // без прототипу: поле з назвою на кшталт toString лишається звичайним полем
  for (const [key, value] of new URLSearchParams(String(rawBody ?? ''))) {
    // Браузер кодує перенос рядка у формі як CRLF; maxlength рахує його за
    // один символ, тож повертаємо LF, інакше межі на сторінці й тут розійдуться.
    if (!(key in data)) data[key] = value.replace(/\r\n?/g, '\n');
  }
  if (typeof data.phone === 'string') data.phone = normalizePhone(data.phone);
  if (!data.requestId) data.requestId = crypto.randomUUID();
  data.campaignId = referer ? campaignFromUrl(referer) : '';
  return data;
}

/** Куди відправити людину після обробки: статус і тіло ті самі, що у JSON-відповіді. */
export function leadResultPath(status, body) {
  if (status === 200 && body?.ok === true) return LEAD_RESULT_PAGES.sent;
  let reason = '';
  if (status === 422) {
    // Спершу довжина: задовге ім'я теж приходить з field: 'name', але причина інша.
    if (body?.error === 'too_long') reason = 'too-long';
    else if (['name', 'phone', 'consent'].includes(body?.field)) reason = body.field;
  } else if (status === 429) {
    reason = 'limit';
  } else if (body?.saved) {
    reason = 'saved';
  }
  return LEAD_RESULT_PAGES.failed + (reason ? reasonAnchor(reason) : '');
}
