// Перевірка домовленостей дизайн-системи у вихідниках (src/), без збірки.
//
// Вигляд елемента задає клас у розмітці: у global.css немає прихованих правил,
// які перекривають утиліти (раніше такі правила перефарбовували text-accent у
// нейтральний, змінювали розмір заголовків і радіус карток). Натомість ті самі
// домовленості тримає ця перевірка, і помилку видно до збірки, а не на сайті.
//
//  1. Акцентний колір тексту є лише в посиланні <a> і текстовій кнопці .btn-text.
//     Цифри, іконки, надзаголовки й виділення в тексті нейтральні: text-ink, text-muted.
//  2. Акцентних заливок і рамок немає: головна кнопка це .btn-primary, плашка bg-raised,
//     рамка border-border або border-border-strong.
//  3. Кут картки rounded-card (12 px). rounded-2xl і rounded-3xl не використовуємо.
//  4. Заголовок сторінки h1 і заголовок блоку h2 беруть розмір із бази в global.css.
//     На h1 немає утиліт розміру, насиченості, інтерліньяжу й трекінгу; на h2 дозволені
//     лише розміри заголовка картки (text-xl і менші).
//  5. Правила в global.css стоять у шарах (@layer). Поза шарами лише те, що має
//     перемагати утиліти навмисно: темна тема, prefers-reduced-motion і [data-hidden].
//  6. Повторювані елементи беруться з src/components/ui/: блок сторінки, бейдж, плашка
//     з іконкою, посилання в тексті, підпис поля, прапорець. Якщо в розмітці стоїть той
//     самий рядок класів, що вже є в компоненті, перевірка назве компонент.
//
// Запуск: node scripts/check-style.mjs   (входить у npm run verify і CI)

import fs from 'node:fs';
import path from 'node:path';

const SRC = 'src';
const CSS = path.join(SRC, 'styles', 'global.css');

const S = String.raw`(?<![\w:\-/\[\].])`; // початок токена без варіанта (hover:, sm:)
const ANY = String.raw`(?<![\w\-/\[\].])(?:[\w\-\[\]]+:)*`; // токен із будь-якими варіантами
const E = String.raw`(?![\w\-/\[\]])`; // кінець токена

const re = (source) => new RegExp(source, 'g');
const TEXT_ACCENT = re(`${S}text-accent${E}`);
const EXEMPT = re(`${S}(?:btn-text|skip-link)${E}`);
const EVERYWHERE = [
  [re(`${S}text-accent/\\d+${E}`), 'напівпрозорий акцентний текст: візьміть text-muted або text-border-strong'],
  [re(`${S}bg-accent(?:/\\d+)?${E}`), 'акцентна заливка: головна кнопка це .btn-primary, плашка bg-raised, темна мітка bg-ink text-bg'],
  [re(`${S}border-accent(?:/\\d+)?${E}`), 'акцентна рамка: візьміть border-border або border-border-strong'],
  [re(`${ANY}rounded(?:-[trblse]{1,2})?-[23]xl${E}`), 'кут картки задає rounded-card (12 px)'],
];
const H1_UTILS = re(
  `${ANY}(?:text-(?:xs|sm|base|lg|xl|[2-9]xl)|leading-[\\w.\\[\\]]+|tracking-[\\w.\\[\\]]+|font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black))${E}`,
);
const H2_SIZES = re(`${ANY}text-[2-9]xl${E}`);

/** Усі файли з розширеннями exts у теці. */
function walk(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, exts, out);
    else if (exts.includes(path.extname(entry.name))) out.push(full);
  }
  return out;
}

const lineOf = (text, pos) => text.slice(0, pos).split('\n').length;

/** Індекс символу «>», що закриває тег: рядки й вирази у фігурних дужках пропускаємо. */
function tagEnd(src, from) {
  let depth = 0;
  let quote = '';
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\' && depth && quote !== '"') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || (c === '`' && depth)) quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return i;
  }
  return -1;
}

/** Відкривні теги шаблону .astro (без frontmatter і без вмісту <script>/<style>). */
function* templateTags(src) {
  let i = 0;
  if (src.startsWith('---')) {
    const close = src.indexOf('\n---', 3);
    if (close !== -1) i = close + 4;
  }
  const start = /<([A-Za-z][\w.:-]*)/g;
  for (;;) {
    start.lastIndex = i;
    const m = start.exec(src);
    if (!m) return;
    const end = tagEnd(src, start.lastIndex);
    if (end === -1) return;
    yield { name: m[1], pos: m.index, text: src.slice(m.index, end + 1) };
    i = end + 1;
    if (m[1] === 'script' || m[1] === 'style') {
      const close = src.indexOf(`</${m[1]}`, i);
      if (close === -1) return;
      i = close;
    }
  }
}

// 6: рядки класів, які вже мають компонент у src/components/ui/
const UI_DIR = path.join(SRC, 'components', 'ui') + path.sep;
const classSet = (tagText) => {
  const m = /\sclass="([^"]*)"/.exec(tagText);
  return new Set(m ? m[1].split(/\s+/).filter(Boolean) : []);
};
const all = (set, ...names) => names.every((n) => set.has(n));
const SECTION_OWN = ['py-8', 'md:py-14', 'border-t', 'border-b', 'border-border/70', 'bg-surface/30', 'scroll-mt-20'];
const UI_RULES = [
  ['Section', (tag, set) => tag.name === 'section' && all(set, 'py-8', 'md:py-14') && [...set].every((c) => SECTION_OWN.includes(c))],
  ['Eyebrow', (_tag, set) => set.size === 6 && all(set, 'text-ink', 'font-display', 'font-semibold', 'text-sm', 'uppercase', 'tracking-wide')],
  ['Badge', (_tag, set) => all(set, 'inline-flex', 'items-center', 'rounded-full', 'border', 'border-border', 'bg-surface', 'px-3', 'py-1', 'text-xs', 'text-muted')],
  ['Badge variant="tag"', (_tag, set) => all(set, 'inline-flex', 'items-center', 'rounded-full', 'font-medium', 'py-1') && (set.has('px-2.5') || set.has('px-3'))],
  ['IconTile', (_tag, set, next) => next === 'Icon' && all(set, 'inline-grid', 'place-items-center') && (all(set, 'bg-raised', 'text-ink') || all(set, 'bg-success/10', 'text-success'))],
  ['TextLink', (tag, set) => tag.name === 'a' && (all(set, 'text-accent', 'underline', 'underline-offset-4') || all(set, 'text-accent', 'underline', 'underline-offset-2', 'decoration-accent/40') || (set.size === 2 && all(set, 'text-accent', 'underline')))],
  ['ArrowLink', (tag, set) => tag.name === 'a' && all(set, 'inline-flex', 'items-center', 'text-accent', 'transition-all') && (set.has('hover:gap-2') || set.has('hover:gap-3'))],
  ['FieldLabel', (tag, set) => tag.name === 'label' && all(set, 'block', 'text-sm', 'font-medium', 'mb-1.5')],
  ['Checkbox', (tag, set) => tag.name === 'input' && all(set, 'w-4', 'h-4', 'accent-accent')],
];
// Місця, де компонент поки не підходить. Кожне з причиною.
const UI_RAW_OK = {
  // три контейнери в одному блоці, а Section дає один
  [path.join(SRC, 'pages', 'granty', '[slug].astro')]: ['Section'],
  // плашка 40 px у меню має кут 8 px, IconTile того ж розміру дає 12 px
  [path.join(SRC, 'components', 'SiteHeader.astro')]: ['IconTile'],
  // позначка ролі з рамкою, якої немає в жодному тоні Badge
  [path.join(SRC, 'components', 'Team.astro')]: ['Badge variant="tag"'],
  // стрілка 14 px, ArrowLink дає 15 px
  [path.join(SRC, 'pages', 'prychyny-vidmov.astro')]: ['ArrowLink'],
};

const problems = [];
const report = (file, line, message) => problems.push(`${file}:${line}  ${message}`);
const has = (pattern, text) => {
  pattern.lastIndex = 0;
  return pattern.test(text);
};

const sources = walk(SRC, ['.astro', '.ts', '.js', '.mjs']);
for (const file of sources) {
  const src = fs.readFileSync(file, 'utf8');

  // 2, 3: у будь-якому місці файлу, зокрема в рядках скриптів і даних
  for (const [pattern, message] of EVERYWHERE) {
    pattern.lastIndex = 0;
    for (let m; (m = pattern.exec(src)); ) report(file, lineOf(src, m.index), `${m[0]}: ${message}`);
  }

  if (!file.endsWith('.astro')) continue;
  const tags = [...templateTags(src)];
  const inUi = file.startsWith(UI_DIR);
  for (const [index, tag] of tags.entries()) {
    if (tag.name === 'script' || tag.name === 'style') continue;
    const line = lineOf(src, tag.pos);

    // 6: повторюваний елемент має брати вигляд із компонента
    if (!inUi) {
      const set = classSet(tag.text);
      const after = tags[index + 1];
      const next = after && !src.slice(tag.pos + tag.text.length, after.pos).trim() ? after.name : '';
      for (const [component, matches] of UI_RULES) {
        if (set.size && matches(tag, set, next) && !UI_RAW_OK[file]?.includes(component)) {
          report(file, line, `<${tag.name}> повторює класи компонента: візьміть ${component} із src/components/ui/`);
        }
      }
    }

    // 1: акцентний текст лише в посиланні
    if (tag.name !== 'a' && has(TEXT_ACCENT, tag.text) && !has(EXEMPT, tag.text)) {
      report(file, line, `<${tag.name}> text-accent: акцентний текст лише в <a> і .btn-text, тут візьміть text-ink або text-muted`);
    }

    // 4: заголовки беруть розмір із бази
    if (tag.name === 'h1') {
      H1_UTILS.lastIndex = 0;
      const found = tag.text.match(H1_UTILS);
      if (found) report(file, line, `<h1> ${found.join(' ')}: розмір і накреслення заголовка сторінки задає база в global.css`);
    }
    if (tag.name === 'h2') {
      H2_SIZES.lastIndex = 0;
      const found = tag.text.match(H2_SIZES);
      if (found) report(file, line, `<h2> ${found.join(' ')}: заголовок блоку бере розмір із бази; для заголовка картки є text-xl або text-lg`);
    }
  }
}

// 5: правила поза шарами в global.css
const ALLOWED_TOP = [
  /^@import\b/,
  /^@theme\b/,
  /^@layer\b/,
  /^@(?:font-face|utility|custom-variant|source|plugin|config)\b/,
  /^:root\[data-theme='dark'\]$/,
  /^@media \(prefers-reduced-motion: reduce\)$/,
  /^\[data-hidden='true'\]$/,
];
{
  const raw = fs.readFileSync(CSS, 'utf8');
  // Коментарі замінюємо пробілами тієї ж довжини, щоб номери рядків не зсунулись
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  let depth = 0;
  let from = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '{') {
      if (depth === 0) {
        const prelude = css.slice(from, i).trim().replace(/\s+/g, ' ');
        if (!ALLOWED_TOP.some((p) => p.test(prelude))) {
          report(CSS, lineOf(css, i), `правило «${prelude}» стоїть поза @layer і перекриває утиліти: перенесіть його в @layer base або components`);
        }
      }
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0) from = i + 1;
    } else if (c === ';' && depth === 0) {
      from = i + 1;
    }
  }
}

if (problems.length) {
  console.error(`✗ Стиль: ${problems.length} порушень домовленостей дизайн-системи (docs/design-system.md)\n`);
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log(`✓ Стиль: ${sources.length} файлів і global.css, порушень немає`);
