// Social cards (og:image): addresses, wrapping rules, title fitting and the image itself.
// Needs no build: pages are temporary HTML and cards are drawn into a temporary folder.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ogCardPath, isOgCardPath, OG_CARD_WIDTH, OG_CARD_HEIGHT } from '../src/lib/og-path.js';
import { cardLabel, cardTitle, tidy, titleLayout, renderCard, buildCards } from '../integrations/og-images.mjs';

// --- Addresses ---------------------------------------------------------------------------
assert.equal(ogCardPath('/'), '/og/index.png');
assert.equal(ogCardPath('/blog/yak-obraty-kved/'), '/og/blog/yak-obraty-kved.png');
assert.equal(ogCardPath('/blog/yak-obraty-kved'), '/og/blog/yak-obraty-kved.png', 'a path without the trailing slash gives the same card');
assert.ok(isOgCardPath('/og/keisy.png'));
assert.ok(!isOgCardPath('/og-default.png'), 'the old shared image is not a card');
assert.ok(!isOgCardPath('/videos/poster.jpg'));

// --- Section label -----------------------------------------------------------------------
assert.equal(cardLabel('/granty/pochatok-2/'), 'Каталог грантів');
assert.equal(cardLabel('/blog/yak-obraty-kved/'), 'Блог');
assert.equal(cardLabel('/video/spivbesida-bez-boiu/'), 'Відео');
for (const route of ['/', '/granty/', '/blog/', '/case-sto/', '/grant/molod/']) {
  assert.equal(cardLabel(route), '', `${route}: the title already says what the page is`);
}

// --- Places where a line must not break ---------------------------------------------------
// «~» stands for a no-break space, «^» for the invisible no-break mark after a hyphen or dash.
const show = (text) => text.replaceAll('\u00A0', '~').replaceAll('\u2060', '^');
const wraps = [
  ['Кейс: грант 500 000 ₴ на СТО у власному гаражі', 'Кейс: грант 500~000~₴ на~СТО у~власному гаражі', 'a sum with its sign, short prepositions'],
  ['МОМ: гранти до 20 тис. євро для малого бізнесу', 'МОМ: гранти до~20~тис. євро для~малого бізнесу', 'a number with its unit, a three-letter preposition'],
  ['Гранти до 7,5 млн грн', 'Гранти до~7,5~млн грн', 'a decimal number with its unit'],
  ['Нові умови «Власна справа» з 1 вересня 2026', 'Нові умови «Власна~справа» з~1~вересня 2026', 'a short name in quotes, a date'],
  ['Як перевірити кошторис на грант — приклад', 'Як~перевірити кошторис на~грант~— приклад', 'a dash stays with the word before it'],
  ['Про нас: хто готує ваш бізнес-план', 'Про~нас: хто готує ваш бізнес-^план', 'a hyphenated word'],
  ['Доступні кредити 5-7-9%', 'Доступні кредити 5-^7-^9%', 'numbers joined by hyphens'],
  ['Менторська підтримка молодих підприємців 18–25', 'Менторська підтримка молодих підприємців 18–^25', 'a range'],
  ['у 2026 році 1 500 000 грн', 'у~2026 році 1~500~000~грн', 'groups of three digits are a sum, a year is not'],
  ['«Державна програма підтримки підприємців»', '«Державна програма підтримки підприємців»', 'a long phrase in quotes may wrap'],
  ['«Рух уперед для всіх»', '«Рух уперед для~всіх»', 'a name of four words may wrap'],
];
for (const [title, expected, what] of wraps) assert.equal(show(tidy(title)), expected, what);

assert.equal(cardTitle('Кейси клієнтів | ГрантПлан'), 'Кейси клієнтів', 'the site name is already on the card');
assert.equal(show(cardTitle('Доступні кредити 5-7-9% | Гранти ГрантПлан')), 'Доступні кредити 5-^7-^9%');
assert.equal(cardTitle('Гранти | каталог'), 'Гранти | каталог', 'only the site name is cut off');

// --- How a title is laid out --------------------------------------------------------------
assert.deepEqual(await titleLayout(cardTitle('Кейси клієнтів')), { size: 80, lines: ['Кейси клієнтів'] }, 'a short title stands large');
assert.deepEqual(
  await titleLayout(cardTitle('Грант «Власна справа» молоді 18–25 від 100 000 ₴')),
  { size: 58, lines: ['Грант «Власна справа»', 'молоді 18–25 від 100 000 ₴'] },
  'the range and the sum stay whole, lines are of similar length',
);
assert.deepEqual(
  await titleLayout(cardTitle('Про нас: хто готує ваш бізнес-план')),
  { size: 68, lines: ['Про нас: хто готує', 'ваш бізнес-план'] },
  'no single word on the last line, no break at the hyphen',
);
assert.deepEqual(
  await titleLayout(cardTitle('Співбесіда на грант: очікування та реальність'), { narrow: true }),
  { size: 48, lines: ['Співбесіда на грант:', 'очікування та реальність'] },
  'the column next to a video frame is narrower and uses smaller sizes',
);
{
  // A word wider than the column is never cut and never sticks out: the size goes down instead.
  const { size, lines } = await titleLayout(cardTitle('Енергонезалежність-підприємництво'));
  assert.deepEqual(lines, ['Енергонезалежність-підприємництво']);
  assert.ok(size < 68, `a 33-character title starts at 68, got ${size}`);
}
const titles = [
  'Бізнес-план для гранту по всій Україні',
  'Кейс: грант на агробізнес — ріпак на 30 га',
  'Початок 2: навчання й бізнес-ваучери для жінок в агросекторі',
  'Енергопідтримка для ФОП: допомога від 7,5 до 15 тис. грн',
  'Питання і відповіді про грант і бізнес-план',
  'Умови співпраці «Під ключ»',
  'ЄБРР і ЄС: Ukraine SME Recovery Programme та Star Venture',
];
for (const title of titles) {
  const { lines } = await titleLayout(cardTitle(title));
  assert.equal(lines.join(' '), title, `«${title}»: lines break only at spaces`);
  assert.ok(lines.length <= 3, `«${title}»: at most three lines, got ${lines.length}`);
  for (const line of lines.slice(0, -1)) {
    assert.doesNotMatch(line, /(?:^|[\s«(])(?:\p{L}{1,2}|для|про|від|під|без|при|над|між)$/iu, `«${title}»: a line ends with a short word: «${line}»`);
    assert.doesNotMatch(line, /\d$/, `«${title}»: a line ends with a number torn from its unit: «${line}»`);
  }
}

// --- The image ----------------------------------------------------------------------------
const isCard = async (png, what) => {
  const { format, width, height } = await sharp(png).metadata();
  assert.deepEqual({ format, width, height }, { format: 'png', width: OG_CARD_WIDTH, height: OG_CARD_HEIGHT }, what);
  assert.ok(png.length < 300 * 1024, `${what}: ${Math.round(png.length / 1024)} KB, messengers skip previews above 300 KB`);
};
const plain = await renderCard({ title: 'Кейси клієнтів' });
await isCard(plain, 'a card without a label');
assert.ok(plain.equals(await renderCard({ title: 'Кейси клієнтів' })), 'the same card is drawn byte for byte the same');
assert.ok(!plain.equals(await renderCard({ title: 'Кейси клієнтів', label: 'Блог' })), 'the label is drawn');
{
  // The no-break mark is not in the fonts and must draw nothing, least of all a «missing
  // glyph» box. It shifts the next letter by a fraction of a pixel, so the two cards are not
  // byte-identical: light pixels are counted instead. One digit of this size is about 1200.
  const ink = async (png) => (await sharp(png).greyscale().raw().toBuffer()).reduce((count, value) => count + (value > 160 ? 1 : 0), 0);
  const marked = await ink(await renderCard({ title: 'Молодь 18–\u206025' }));
  const unmarked = await ink(await renderCard({ title: 'Молодь 18–25' }));
  assert.ok(unmarked > 10000, `the title is drawn: ${unmarked} light pixels`);
  assert.ok(Math.abs(marked - unmarked) < 100, `the no-break mark draws nothing: ${marked} light pixels with it, ${unmarked} without`);
}
await assert.rejects(renderCard({ title: 'Грант 漢' }), /у шрифтах немає знаків «漢»/, 'a character missing from the fonts stops the build');
const frame = await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#335577' } }).jpeg().toBuffer();
const videoCard = await renderCard({ title: cardTitle('Співбесіда на грант: очікування та реальність'), label: 'Відео', photo: frame });
await isCard(videoCard, 'a card with a video frame');

// --- Cards for a built site ---------------------------------------------------------------
const scripts = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(scripts, '.grantplan-og-'));
const write = (relative, content) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const page = (title, image, body = '') => `<html lang="uk"><head>${title ? `<meta property="og:title" content="${title}">` : ''}<meta property="og:image" content="https://grantplan.com.ua${image}"></head><body>${body}</body></html>`;
const read = (relative) => fs.readFileSync(path.join(root, relative));
try {
  write('index.html', page('Бізнес-план для гранту по всій Україні | ГрантПлан', '/og/index.png'));
  write('blog/kved/index.html', page('Як обрати КВЕД під грант &quot;Власна справа&quot; | ГрантПлан', '/og/blog/kved.png'));
  write('video/rozmova/index.html', page('Розмова про грант', '/og/video/rozmova.png', '<video controls poster="/videos/frame.jpg"></video>'));
  write('videos/frame.jpg', frame);
  write('dyakuiemo/index.html', page('Дякуємо', '/og/index.png')); // a hidden page borrows the home card
  write('custom/index.html', page('Своя картинка', '/images/ready.jpg')); // a page with a ready image gets no card
  const cards = await buildCards(root);
  assert.deepEqual(cards.map((card) => card.file).sort(), ['/og/blog/kved.png', '/og/index.png', '/og/video/rozmova.png'], 'one card per page that owns its address');
  for (const { file, bytes } of cards) {
    await isCard(read(file), file);
    assert.equal(bytes, read(file).length);
  }
  assert.ok(read('og/index.png').equals(await renderCard({ title: cardTitle('Бізнес-план для гранту по всій Україні') })), 'the home card carries the home title, not the title of the page that borrows it');
  assert.ok(read('og/blog/kved.png').equals(await renderCard({ title: cardTitle('Як обрати КВЕД під грант "Власна справа"'), label: 'Блог' })), 'HTML entities in the title are decoded, a blog post gets its label');
  assert.ok(read('og/video/rozmova.png').equals(await renderCard({ title: cardTitle('Розмова про грант'), label: 'Відео', photo: frame })), 'a video page gets its frame');
  assert.ok(read('og-default.png').equals(read('og/index.png')), 'the old shared address keeps answering with the home card');
  assert.ok(!fs.existsSync(path.join(root, 'images')), 'nothing is drawn for a page with a ready image');

  write('lost/index.html', page('Загублена', '/og/nowhere.png'));
  await assert.rejects(buildCards(root), /\/og\/nowhere\.png \(сторінка \/lost\/\)/, 'a card address that no page owns stops the build');
  fs.rmSync(path.join(root, 'lost'), { recursive: true });
  write('untitled/index.html', page('', '/og/untitled.png'));
  await assert.rejects(buildCards(root), /Сторінка \/untitled\/: немає og:title/, 'a page without a title stops the build');
  console.log(`Social cards: addresses, labels, ${wraps.length} no-break rules, title fitting over ${titles.length + 5} titles, rendering and a build over temporary pages passed.`);
} finally {
  // Remove only the exact directory created by mkdtemp above.
  assert.equal(path.dirname(path.resolve(root)), path.resolve(scripts));
  assert.ok(path.basename(root).startsWith('.grantplan-og-'));
  fs.rmSync(root, { recursive: true, force: true });
}
