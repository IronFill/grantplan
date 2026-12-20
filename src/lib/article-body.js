// Тіло статті блогу: текст Markdown-файлу → блоки, які показує шаблон src/pages/blog/[slug].astro.
// Окремий файл без залежностей: його імпортують src/lib/blog.ts і scripts/test-blog.mjs.
//
// Стаття пишеться звичайним Markdown, але лише тим, що вміє показати шаблон:
//   абзац
//   ## Заголовок розділу
//   - пункт списку
//   - [назва посилання](/adresa/)      список, де кожен пункт це одне посилання, стає блоком посилань
//   > виноска                          блок «Чесно: …»
//   | таблиця | з рисками |
//   {{download}}                       блок завантаження; його дані записані в шапці файлу
// Блоки розділяє порожній рядок. Усе інше (жирний шрифт, посилання всередині абзацу, вкладені
// списки, заголовки іншого рівня) зупиняє збірку з назвою файлу й самим рядком: краще помилка
// під час збірки, ніж зірочки чи поламана таблиця на живій сторінці.

/**
 * @typedef {{ type: 'p', text: string }
 *   | { type: 'h2', text: string }
 *   | { type: 'ul', items: string[] }
 *   | { type: 'callout', text: string }
 *   | { type: 'links', items: { href: string, label: string }[] }
 *   | { type: 'table', headers: string[], rows: string[][] }
 *   | { type: 'download' }} ArticleBlock
 */

/** Рядок, який ставить у тіло статті блок завантаження. */
export const DOWNLOAD_MARK = '{{download}}';

/** Вставка значення з даних сайту: {{tiers.plan.label}}. */
const INSERT = /\{\{([^{}]*)\}\}/g;

/** Пункт списку, який цілком є посиланням. */
const LINK_ITEM = /^\[([^\[\]]+)\]\(([^()\s]+)\)$/;

/** Початок рядка, з якого Markdown починає інший блок: заголовок, список, цитату, код, таблицю. */
const BLOCK_START = /^(#{1,6}(\s|$)|[-+*](\s|$)|\d{1,9}[.)](\s|$)|>|```|~~~|\|)/;

/**
 * Чому текст не можна показати як є. Шаблон виводить текст буквально, тому розмітка всередині
 * рядка вийшла б на сторінку знаками. Порожній рядок у відповіді означає, що все гаразд.
 * @param {string} text
 */
function inlineProblem(text) {
  if (text === '') return 'порожній текст';
  if (text !== text.trim()) return 'пробіл на початку або в кінці';
  if (/\t/.test(text)) return 'табуляція';
  const sign = text.match(/[*`\\<>\[\]~]/);
  if (sign) return `знак «${sign[0]}»: розмітка всередині рядка не підтримується`;
  if (/(^|[^\p{L}\p{N}])_|_([^\p{L}\p{N}]|$)/u.test(text)) return 'знак «_» поза словом: розмітка всередині рядка не підтримується';
  if (/&#?[\p{L}\p{N}]+;/u.test(text)) return 'код символу на кшталт &nbsp;: вставте сам символ';
  if (text.includes(DOWNLOAD_MARK)) return `${DOWNLOAD_MARK} має стояти окремим рядком між порожніми рядками`;
  return '';
}

/**
 * @param {string} source тіло статті без шапки
 * @param {string} [file] назва файлу для повідомлень про помилку
 * @returns {ArticleBlock[]}
 */
export function parseArticleBody(source, file = 'стаття') {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  /** @type {ArticleBlock[]} */
  const blocks = [];

  /** @type {(line: string, message: string) => never} */
  const fail = (line, message) => {
    throw new Error(`${file}: ${message}\n  рядок: «${line.length > 90 ? `${line.slice(0, 90)}…` : line}»`);
  };
  /** Текст, який піде на сторінку буквально. @type {(text: string, line: string, what: string) => string} */
  const plain = (text, line, what) => {
    const problem = inlineProblem(text);
    if (problem) fail(line, `${what}: ${problem}`);
    return text;
  };
  /** Те саме для тексту, що стоїть на початку блоку Markdown: абзац, пункт списку, виноска. */
  const plainStart = (/** @type {string} */ text, /** @type {string} */ line, /** @type {string} */ what) => {
    if (BLOCK_START.test(text) || /^[-=|: ]+$/.test(text)) {
      fail(line, `${what} починається як інший блок Markdown; перефразуйте початок або відділіть блок порожнім рядком`);
    }
    return plain(text, line, what);
  };

  let at = 0;
  while (at < lines.length) {
    if (lines[at].trim() === '') {
      if (lines[at] !== '') fail(lines[at], 'рядок із самих пробілів; залиште його порожнім');
      at += 1;
      continue;
    }
    let end = at;
    while (end < lines.length && lines[end].trim() !== '') end += 1;
    const group = lines.slice(at, end);
    const first = group[0];
    at = end;

    for (const line of group) {
      if (/^\s/.test(line)) fail(line, 'відступ на початку рядка не підтримується (вкладені списки й блоки коду теж)');
      if (/\s$/.test(line)) fail(line, 'пробіл у кінці рядка');
    }

    if (first === DOWNLOAD_MARK) {
      if (group.length > 1) fail(group[1], `після ${DOWNLOAD_MARK} потрібен порожній рядок`);
      blocks.push({ type: 'download' });
    } else if (first.startsWith('#')) {
      if (!first.startsWith('## ')) fail(first, 'у статті є лише заголовки розділів: «## Назва»');
      if (group.length > 1) fail(group[1], 'після заголовка потрібен порожній рядок');
      if (/\s#+$/.test(first)) fail(first, 'заголовок не має закінчуватись знаками «#»');
      blocks.push({ type: 'h2', text: plain(first.slice(3).trim(), first, 'заголовок') });
    } else if (first.startsWith('- ')) {
      const items = group.map((line) => {
        if (!line.startsWith('- ')) fail(line, 'кожен рядок списку починається з «- »; після списку потрібен порожній рядок');
        return [line.slice(2).trim(), line];
      });
      const linked = items.filter(([text]) => LINK_ITEM.test(text));
      if (linked.length === items.length) {
        blocks.push({
          type: 'links',
          items: items.map(([text, line]) => {
            const [, label, href] = /** @type {RegExpMatchArray} */ (text.match(LINK_ITEM));
            if (!/^(\/|#|https:\/\/)/.test(href)) fail(line, 'адреса посилання має починатися з «/», «#» або «https://»');
            if (href.includes('{{')) fail(line, 'в адресі посилання вставки не підтримуються');
            return { href, label: plain(label, line, 'назва посилання') };
          }),
        });
      } else if (linked.length > 0) {
        fail(items.find(([text]) => !LINK_ITEM.test(text))?.[1] ?? first, 'у списку посилань кожен пункт має бути одним посиланням «[назва](адреса)»; звичайний список пишіть без посилань');
      } else {
        blocks.push({ type: 'ul', items: items.map(([text, line]) => plainStart(text, line, 'пункт списку')) });
      }
    } else if (first.startsWith('>')) {
      const parts = group.map((line) => {
        if (!line.startsWith('> ')) fail(line, 'кожен рядок виноски починається з «> »; після виноски потрібен порожній рядок');
        return plainStart(line.slice(2).trim(), line, 'виноска');
      });
      blocks.push({ type: 'callout', text: parts.join(' ') });
    } else if (first.startsWith('|')) {
      const table = group.map((line) => {
        if (!line.startsWith('|') || !line.endsWith('|') || line.length < 2) fail(line, 'рядок таблиці починається і закінчується рискою «|»; після таблиці потрібен порожній рядок');
        return line.slice(1, -1).split('|').map((cell) => cell.trim());
      });
      if (table.length < 2 || !table[1].every((cell) => /^-{3,}$/.test(cell))) {
        fail(group[1] ?? first, 'другий рядок таблиці складається з рисок: «| --- | --- |»');
      }
      const [headers, , ...rows] = table;
      table.forEach((cells, index) => {
        if (cells.length !== headers.length) fail(group[index], `у рядку таблиці ${cells.length} клітинок, а в заголовку ${headers.length}`);
        if (index !== 1) cells.forEach((cell) => cell !== '' && plain(cell, group[index], 'клітинка таблиці'));
      });
      if (headers.some((cell) => cell === '')) fail(first, 'заголовок стовпця таблиці не може бути порожнім');
      blocks.push({ type: 'table', headers, rows });
    } else {
      blocks.push({ type: 'p', text: group.map((line) => plainStart(line, line, 'абзац')).join(' ') });
    }
  }

  // Два списки поспіль Markdown склеїв би в один «рідкий» список, а тут вийшло б два блоки.
  blocks.forEach((block, index) => {
    const next = blocks[index + 1];
    if (next && (block.type === 'ul' || block.type === 'links') && (next.type === 'ul' || next.type === 'links')) {
      throw new Error(`${file}: два списки поспіль; приберіть порожній рядок між пунктами або розділіть списки абзацом`);
    }
  });
  if (blocks.filter((block) => block.type === 'download').length > 1) {
    throw new Error(`${file}: ${DOWNLOAD_MARK} може стояти у статті лише раз`);
  }
  return blocks;
}

/**
 * Підставляє значення на місце вставок {{назва}}. Невідома назва зупиняє збірку: інакше на
 * сторінку вийшли б фігурні дужки замість ціни.
 * @param {string} text
 * @param {Record<string, string>} values
 * @param {string} [where] де стоїть текст, для повідомлення про помилку
 */
export function fillInserts(text, values, where = 'текст') {
  const filled = text.replace(INSERT, (whole, name) => {
    if (!Object.hasOwn(values, name)) {
      throw new Error(`${where}: невідома вставка ${whole}; є такі: ${Object.keys(values).map((key) => `{{${key}}}`).join(', ')}`);
    }
    return values[name];
  });
  if (filled.includes('{{') || filled.includes('}}')) {
    throw new Error(`${where}: незакрита вставка у «${text.length > 90 ? `${text.slice(0, 90)}…` : text}»`);
  }
  return filled;
}
