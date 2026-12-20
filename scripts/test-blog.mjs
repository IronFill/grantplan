// Blog articles: the Markdown subset the article template can show, price inserts, and every
// real article in src/content/blog. Needs no build. The header schema is checked by the build
// itself (src/content.config.ts), the inserts against src/data/pricing.ts by src/lib/blog.ts.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { DOWNLOAD_MARK, fillInserts, parseArticleBody } from '../src/lib/article-body.js';

// --- Every supported block ---------------------------------------------------------------
const sample = [
  '',
  'Перший рядок абзацу',
  'і другий рядок; ціна {{tiers.plan.label}}, слово з_підкресленням і знак =.',
  '',
  '## 1. Розділ з номером',
  '',
  '- пункт один',
  '- пункт два',
  '',
  '> Чесно: виноска',
  '> на два рядки.',
  '',
  '| Що | Скільки |',
  '| --- | --- |',
  '| План | 7 000 ₴ |',
  '| Порожня клітинка | |',
  '',
  DOWNLOAD_MARK,
  '',
  'Абзац між блоками.',
  '',
  '- [Умови програми](/umovy-prohramy/)',
  '- [Розділ нижче](#rozdil)',
  '- [Дія](https://diia.gov.ua/)',
  '',
].join('\n');
const expected = [
  { type: 'p', text: 'Перший рядок абзацу і другий рядок; ціна {{tiers.plan.label}}, слово з_підкресленням і знак =.' },
  { type: 'h2', text: '1. Розділ з номером' },
  { type: 'ul', items: ['пункт один', 'пункт два'] },
  { type: 'callout', text: 'Чесно: виноска на два рядки.' },
  { type: 'table', headers: ['Що', 'Скільки'], rows: [['План', '7 000 ₴'], ['Порожня клітинка', '']] },
  { type: 'download' },
  { type: 'p', text: 'Абзац між блоками.' },
  {
    type: 'links',
    items: [
      { href: '/umovy-prohramy/', label: 'Умови програми' },
      { href: '#rozdil', label: 'Розділ нижче' },
      { href: 'https://diia.gov.ua/', label: 'Дія' },
    ],
  },
];
assert.deepEqual(parseArticleBody(sample), expected);
assert.deepEqual(parseArticleBody(sample.replaceAll('\n', '\r\n')), expected, 'Windows line endings give the same blocks');
assert.deepEqual(parseArticleBody(''), [], 'an empty body has no blocks; blog.ts stops the build for it');

// --- What stops the build, with the reason shown to the author ---------------------------
const failures = [
  ['**Жирний** текст', /знак «\*»/, 'bold'],
  ['Текст з [посиланням](/a/) усередині', /знак «\[»/, 'a link inside a paragraph'],
  ['Код `npm test` у тексті', /знак «`»/, 'inline code'],
  ['Тег <b>жирний</b>', /знак «<»/, 'HTML'],
  ['Ціна&nbsp;тут', /код символу/, 'an HTML entity'],
  ['_Курсив_ тут', /знак «_» поза словом/, 'underscore emphasis'],
  ['Табуляція\tвсередині', /табуляція/, 'a tab'],
  ['# Заголовок статті', /лише заголовки розділів/, 'a first-level heading'],
  ['### Підрозділ', /лише заголовки розділів/, 'a third-level heading'],
  ['## Розділ ##', /не має закінчуватись знаками «#»/, 'a closed heading'],
  ['## Розділ\nтекст одразу', /після заголовка потрібен порожній рядок/, 'text glued to a heading'],
  ['  відступ', /відступ на початку рядка/, 'indentation'],
  ['Абзац\n    код', /відступ на початку рядка/, 'an indented code line'],
  ['текст ', /пробіл у кінці рядка/, 'a trailing space'],
  ['Абзац\n   \nще абзац', /рядок із самих пробілів/, 'a line of spaces'],
  ['Абзац\n===', /починається як інший блок/, 'a heading underline'],
  ['Абзац\n---', /починається як інший блок/, 'a heading underline with dashes'],
  ['1. Нумерований пункт', /абзац починається як інший блок/, 'a numbered list'],
  ['- * вкладений пункт', /пункт списку починається як інший блок/, 'a nested bullet'],
  ['- пункт\nпродовження', /кожен рядок списку починається з «- »/, 'a list item over two lines'],
  ['- пункт\n- [посилання](/a/)', /кожен пункт має бути одним посиланням/, 'a mixed list'],
  ['- [Пошта](mailto:info@example.com)', /адреса посилання має починатися/, 'an unsupported link address'],
  ['- [Ціни](/{{tiers.plan.label}}/)', /в адресі посилання вставки не підтримуються/, 'an insert in a link address'],
  ['- один\n\n- два', /два списки поспіль/, 'two lists in a row'],
  ['> виноска\nбез знака', /кожен рядок виноски починається з «> »/, 'a callout line without the sign'],
  ['| a | b |\n| c | d |', /другий рядок таблиці складається з рисок/, 'a table without the dash row'],
  ['| a | b |\n| --- | --- |\n| c |', /у рядку таблиці 1 клітинок, а в заголовку 2/, 'a short table row'],
  ['| a | |\n| --- | --- |', /заголовок стовпця таблиці не може бути порожнім/, 'an empty column title'],
  ['| a | b |\n| --- | --- |\n| *c* | d |', /клітинка таблиці: знак «\*»/, 'markup in a cell'],
  [`${DOWNLOAD_MARK}\nтекст`, /після \{\{download\}\} потрібен порожній рядок/, 'text glued to the download mark'],
  [`Текст ${DOWNLOAD_MARK} всередині`, /має стояти окремим рядком/, 'the download mark inside a paragraph'],
  [`${DOWNLOAD_MARK}\n\nАбзац\n\n${DOWNLOAD_MARK}`, /може стояти у статті лише раз/, 'two download marks'],
];
for (const [body, message, what] of failures) {
  assert.throws(() => parseArticleBody(body, 'proba.md'), message, what);
  assert.throws(() => parseArticleBody(body, 'proba.md'), /^Error: proba\.md: /, `${what}: the message names the file`);
}

// --- Inserts ------------------------------------------------------------------------------
const values = { 'tiers.plan.label': '7 000 ₴', 'tiers.plan.term': '5 робочих днів' };
assert.equal(fillInserts('План {{tiers.plan.label}} за {{tiers.plan.term}}', values), 'План 7 000 ₴ за 5 робочих днів');
assert.equal(fillInserts('Без вставок', values), 'Без вставок');
assert.throws(() => fillInserts('Ціна {{tiers.plan.price}}', values, 'x.md'), /x\.md: невідома вставка \{\{tiers\.plan\.price\}\}; є такі: \{\{tiers\.plan\.label\}\}/);
assert.throws(() => fillInserts('{{toString}}', values), /невідома вставка/, 'names of object methods are not inserts');
assert.throws(() => fillInserts('Ціна {{tiers.plan.label', values), /незакрита вставка/);
assert.throws(() => fillInserts('Ціна tiers.plan.label}}', values), /незакрита вставка/);

// --- The real articles --------------------------------------------------------------------
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const folder = path.join(root, 'src/content/blog');
const names = fs.readdirSync(folder).sort();
assert.ok(names.length > 0, 'the blog has articles');
const insertNames = new Set();
for (const name of names) {
  // The collection reads only *.md: a file with another ending would silently miss the site.
  assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*\.md$/, `${name}: the file name becomes the address, so lowercase Latin letters, digits and hyphens, ending in .md`);
  const source = fs.readFileSync(path.join(folder, name), 'utf8');
  const parts = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  assert.ok(parts, `${name}: the header sits between two lines of ---`);
  const [, head, body] = parts;
  const blocks = parseArticleBody(body, name);
  assert.ok(blocks.length > 0, `${name}: the article has text`);
  assert.equal(blocks.some((block) => block.type === 'download'), /^download:/m.test(head), `${name}: ${DOWNLOAD_MARK} in the text and download in the header go together`);
  for (const [, insert] of source.matchAll(/\{\{([^{}]*)\}\}/g)) {
    if (insert === 'download') continue;
    assert.match(insert, /^(tiers\.[a-z]+\.(label|term)|rework\.label|support\.label)$/, `${name}: unknown insert {{${insert}}}`);
    insertNames.add(insert);
  }
}

console.log(`Blog: ${failures.length} refused cases, inserts and ${names.length} articles (inserts used: ${[...insertNames].sort().join(', ') || 'none'}) passed.`);
