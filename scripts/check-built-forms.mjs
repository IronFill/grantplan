// Перевіряє у ЗІБРАНИХ сторінках, що поля форм мають maxlength із тих самих
// LEAD_LIMITS, за якими сервер відхиляє надто довгі значення (422). Запускати
// після `npm run build` (див. npm run verify і .github/workflows/ci.yml).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEAD_LIMITS } from '../src/lib/lead-validation.js';
import { LEAD_FAILURE_REASONS, LEAD_RESULT_PAGES } from '../src/lib/lead-form-post.js';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
if (!fs.existsSync(DIST)) {
  console.error('✗ Немає dist/ — спершу npm run build');
  process.exit(1);
}

function* htmlFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* htmlFiles(full);
    else if (entry.name.endsWith('.html')) yield full;
  }
}

const tagWith = (html, tag, marker) => {
  const re = new RegExp(`<${tag}\\b[^>]*${marker}[^>]*>`, 'g');
  return html.match(re) ?? [];
};
const maxlengthOf = (tagSrc) => {
  const m = tagSrc.match(/maxlength="?(\d+)"?/);
  return m ? Number(m[1]) : null;
};

let failures = 0;
let formPages = 0;
let quizPages = 0;
for (const file of htmlFiles(DIST)) {
  const html = fs.readFileSync(file, 'utf8');
  const rel = path.relative(DIST, file);

  // Форма з особистими полями не повинна мати GET за замовчуванням: без JS браузер
  // додав би ім'я, e-mail чи телефон в адресу сторінки (історія, логи, Referer).
  for (const [open, body] of html.matchAll(/(<form\b[^>]*>)([\s\S]*?)<\/form>/g).map(m => [m[1], m[2]])) {
    const personal = /(?:name|type)="(?:name|email|phone|tel)"/.test(body);
    if (personal && !/\bmethod="post"/i.test(open)) {
      console.error(`✗ ${rel}: форма з особистими полями без method="post": ${open.slice(0, 80)}`);
      failures++;
    }
  }

  // Основна форма запису (LeadForm): ім'я та ідея
  const hasLead = html.includes('id="lf-name"');
  // Article CTAs must reach their own form, keeping the landing-page UTM
  // parameters instead of navigating to the homepage and losing attribution.
  if (rel.startsWith(`blog${path.sep}`) && rel !== path.join('blog', 'index.html') && hasLead) {
    if (html.includes('href="/#lead"')) {
      console.error(`✗ ${rel}: посилання на аудит втрачає параметри статті`);
      failures++;
    }
    for (const marker of ['data-analytics="click_cta_sticky"', 'data-analytics-location="article_aside"']) {
      const anchors = tagWith(html, 'a', marker);
      if (anchors.length !== 1 || !/\bhref="#lead"/.test(anchors[0])) {
        console.error(`✗ ${rel}: ${marker} має вести на #lead цієї статті`);
        failures++;
      }
    }
  }
  if (hasLead) {
    formPages++;
    // Без JavaScript браузер відправляє форму сам. Їй потрібна адреса обробника
    // (інакше POST піде на статичну сторінку й поверне помилку) і перевірка
    // браузера: novalidate вмикає скрипт, у розмітці його бути не повинно.
    const [leadForm] = tagWith(html, 'form', 'id="lead-form"');
    if (!leadForm || !/\baction="\/submit"/.test(leadForm) || /\bnovalidate\b/.test(leadForm)) {
      console.error(`✗ ${rel}: форма запису має мати action="/submit" і не мати novalidate у розмітці: ${String(leadForm).slice(0, 80)}`);
      failures++;
    }
    for (const [marker, tag, limit] of [['id="lf-name"', 'input', LEAD_LIMITS.name], ['id="lf-idea"', 'textarea', LEAD_LIMITS.idea]]) {
      const found = tagWith(html, tag, marker);
      const actual = found.length === 1 ? maxlengthOf(found[0]) : 'не знайдено';
      if (actual !== limit) {
        console.error(`✗ ${rel}: ${marker} maxlength=${actual}, очікувалось ${limit}`);
        failures++;
      }
    }
  }

  // Форма квізу: поле імені
  if (html.includes('data-quiz-form')) {
    quizPages++;
    const [quizForm] = tagWith(html, 'form', 'data-quiz-form');
    if (!quizForm || !/\baction="\/submit"/.test(quizForm)) {
      console.error(`✗ ${rel}: форма квізу має мати action="/submit"`);
      failures++;
    }
    const form = html.slice(html.indexOf('data-quiz-form'));
    const nameInput = (form.match(/<input\b[^>]*name="name"[^>]*>/) ?? [])[0];
    const actual = nameInput ? maxlengthOf(nameInput) : 'не знайдено';
    if (actual !== LEAD_LIMITS.name) {
      console.error(`✗ ${rel}: квіз, ім'я maxlength=${actual}, очікувалось ${LEAD_LIMITS.name}`);
      failures++;
    }
  }
}

// Сторінки результату для форми без JavaScript: обробник /submit веде на них
// редиректом, тож вони мають існувати, бути закритими від пошуку, а сторінка
// помилки — містити блок для кожної причини, яку обробник уміє назвати.
for (const [kind, route] of Object.entries(LEAD_RESULT_PAGES)) {
  const file = path.join(DIST, route, 'index.html');
  if (!fs.existsSync(file)) {
    console.error(`✗ Немає сторінки результату заявки ${route} (${kind})`);
    failures++;
    continue;
  }
  const html = fs.readFileSync(file, 'utf8');
  if (!/<meta name="robots" content="[^"]*noindex/.test(html)) {
    console.error(`✗ ${route}: сторінка результату заявки має бути noindex`);
    failures++;
  }
  if (kind !== 'failed') continue;
  for (const reason of LEAD_FAILURE_REASONS) {
    const [block] = tagWith(html, 'p', `id="reason-${reason}"`);
    // target:block показує блок лише для своєї причини, без скриптів.
    if (!block || !/\bhidden\b/.test(block) || !/target:block/.test(block)) {
      console.error(`✗ ${route}: немає блоку причини #reason-${reason} (hidden + target:block)`);
      failures++;
    }
  }
}

if (formPages === 0) {
  console.error('✗ Не знайдено жодної сторінки з формою запису — перевірка нічого не перевірила');
  failures++;
}
console.log(failures ? `\n✗ Розбіжностей: ${failures}` : `✓ maxlength форм збігається з серверними межами (форм запису: ${formPages}, квізів: ${quizPages})`);
process.exit(failures ? 1 : 0);
