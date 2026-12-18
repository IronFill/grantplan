// Netlify Function: приймає заявку з форми та надсилає її в Telegram.
// Змінні оточення (Netlify → Site settings → Environment variables):
//   TG_BOT_TOKEN — токен бота від @BotFather
//   TG_CHAT_ID   — id чату/каналу для заявок
//
// Ендпоінт: /.netlify/functions/submit  (POST; на сайті — /submit, див. netlify.toml)
//   JSON — сторінка надсилає заявку через fetch і показує результат на місці;
//   application/x-www-form-urlencoded — та сама форма без JavaScript: у відповідь
//   редирект 303 на сторінку результату (див. src/lib/lead-form-post.js).

import { validateLead, validateTelegramText } from '../../src/lib/lead-validation.js';
import { deliverLead, leadMessage } from '../../src/lib/lead-delivery.js';
import { isFormPost, isSameOriginPost, leadFromFormBody, leadResultPath } from '../../src/lib/lead-form-post.js';
import { connectLambda, getStore } from '@netlify/blobs';

// Відповідь на відхилену заявку: лише безпечні поля, без внутрішніх деталей.
const rejection = ({ error, scope, field, max, length, message }) =>
  ({ status: 422, body: { ok: false, error, scope, field, max, length, message } });

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  // Заявку приймаємо лише з наших сторінок (пояснення — в isSameOriginPost).
  const headers = event.headers ?? {};
  const sameOrigin = isSameOriginPost({
    secFetchSite: headers['sec-fetch-site'],
    origin: headers.origin,
    host: headers.host,
  });
  if (!sameOrigin) {
    return { statusCode: 403, body: JSON.stringify({ ok: false, error: 'cross_site' }) };
  }

  // Форма без JavaScript: браузер чекає сторінку, а не JSON.
  if (isFormPost(headers['content-type'])) {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
    const { status, body } = await processLead(leadFromFormBody(raw, headers.referer), event);
    return { statusCode: 303, headers: { Location: leadResultPath(status, body), 'Cache-Control': 'no-store' }, body: '' };
  }

  let data;
  try {
    data = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: 'Bad JSON' };
  }
  const { status, body } = await processLead(data, event);
  return { statusCode: status, body: JSON.stringify(body) };
};

// Обробка заявки однакова для обох способів відправки; різниться лише форма відповіді.
async function processLead(data, event) {
  // Honeypot — тихо ігноруємо ботів (справжні заявки з цим полем не блокуємо жорстко)
  if (data && typeof data === 'object' && data.hp_gp_2026) {
    return { status: 200, body: { ok: true } };
  }

  // Явна валідація до Telegram: надто довгі значення — це 422 з назвою поля,
  // а не мовчазне обрізання. Межі спільні з формами і з Cloudflare-обробником:
  // src/lib/lead-validation.js.
  const checked = validateLead(data);
  if (!checked.ok) return rejection(checked);
  const text = leadMessage(checked.values);

  // Екранування подовжує текст (& → &amp;), тож перевіряємо вже готове повідомлення.
  const sized = validateTelegramText(text);
  if (!sized.ok) return rejection(sized);

  // Netlify uses the existing Blobs service; local unit tests have no site context.
  let store;
  if (event.blobs || process.env.NETLIFY === 'true' || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    try {
      if (event.blobs) connectLambda(event);
      const blobs = getStore({ name: 'grantplan-leads', consistency: 'strong' });
      store = { get: key => blobs.get(key), put: (key, value) => blobs.set(key, value) };
      const ip = event.headers?.['x-nf-client-connection-ip'];
      if (!ip) return { status: 503, body: { ok: false, error: 'rate_limit_unavailable' } };
      const key = 'rate:' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip)))).map(n => n.toString(16).padStart(2,'0')).join('');
      const prior = await blobs.get(key, { type: 'json' });
      const now = Date.now();
      const current = prior && prior.until > now ? prior : { count: 0, until: now + 3600000 };
      if (current.count >= 5) return { status: 429, body: { ok: false, error: 'rate_limited' } };
      await blobs.setJSON(key, { ...current, count: current.count + 1 });
    } catch {
      return { status: 503, body: { ok: false, error: 'storage_unavailable' } };
    }
  }
  return deliverLead({ store, token: process.env.TG_BOT_TOKEN,
    chatId: process.env.TG_CHAT_ID, requestId: data.requestId, values: checked.values, text });
}
