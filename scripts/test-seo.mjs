// Prove that the publication guard rejects regressions, using temporary HTML only.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  TITLE_MAX, DESCRIPTION_MAX, titleWithBrand, clip, fitDescription, declaredModifiedDate,
} from '../src/lib/seo.js';

// --- Text helpers that keep generated pages inside the limits ---------------------------
{
  const brand = ' | ГрантПлан';
  const fits = 'я'.repeat(TITLE_MAX - brand.length);
  assert.equal(titleWithBrand(fits), fits + brand, 'a title that fits keeps the brand');
  assert.equal(titleWithBrand(fits + 'я'), fits + 'я', 'one character over: the brand goes, the wording stays');
  assert.equal(titleWithBrand('Назва', [' | Гранти ГрантПлан', brand]), 'Назва | Гранти ГрантПлан', 'the longest tail that fits wins');
  assert.equal(titleWithBrand('я'.repeat(45), [' | Гранти ГрантПлан', brand]), 'я'.repeat(45) + brand, 'falls back to the shorter tail');

  assert.equal(clip('Короткий текст', 60), 'Короткий текст', 'short text is returned unchanged');
  const long = 'Компенсація роботодавцю: єдиний внесок за безробітних окремих категорій';
  assert.equal(clip(long, 60), 'Компенсація роботодавцю: єдиний внесок за безробітних…');
  assert.ok(clip(long, 60).length <= 60);
  assert.equal(clip('Гранти для жінок і ветеранів у громадах', 20), 'Гранти для жінок…', 'no dangling conjunction before the ellipsis');
  assert.equal(clip('Гранти для бізнесу', 14), 'Гранти…', 'a cut that lands exactly on a word boundary drops the dangling preposition too');
  assert.equal(clip('Одинадцятикласниця', 10), 'Одинадцят…', 'a single over-long word is cut rather than lost');
  for (let max = 5; max <= 80; max++) assert.ok(clip(long, max).length <= max, `clip respects max=${max}`);

  const two = 'Державна програма здешевлення кредитів для малого й середнього бізнесу через 48 банків. Окремі напрями: енергокредити під 0% до 10 млн грн і кредити на відновлення майна під 0,1% перші два роки.';
  assert.equal(fitDescription(two), 'Державна програма здешевлення кредитів для малого й середнього бізнесу через 48 банків.', 'whole first sentence');
  assert.equal(fitDescription('Короткий опис сторінки.'), 'Короткий опис сторінки.', 'short text is returned unchanged');
  const abbr = 'Суспільно важливі молодіжні проєкти для розвитку відповідних громад до 10 тис. жителів. Фізособи від 14 років на дату подання та до 35 років включно до 01.08.2027; потрібна реєстрація у відповідній громаді.';
  assert.equal(fitDescription(abbr), 'Суспільно важливі молодіжні проєкти для розвитку відповідних громад до 10 тис. жителів.', '«тис.» does not end a sentence');
  const abbrCapital = 'Навчальний центр ім. Шевченка приймає заявки на навчання підприємців з усіх областей протягом року. ' + 'Далі йде ще одне довге речення, яке вже не вміщається в межу опису для пошукової видачі зовсім ніяк.';
  assert.equal(fitDescription(abbrCapital), 'Навчальний центр ім. Шевченка приймає заявки на навчання підприємців з усіх областей протягом року.', 'an abbreviation before a capital letter is not a sentence end');
  const oneSentence = 'Роботодавець отримує компенсацію за працевлаштування за направленням центру зайнятості: половину зарплати за людей перед пенсією, з інвалідністю й УБД, або половину мінімальної зарплати за молодь.';
  assert.equal(fitDescription(oneSentence), 'Роботодавець отримує компенсацію за працевлаштування за направленням центру зайнятості: половину зарплати за людей перед пенсією, з інвалідністю й УБД…', 'one long sentence is cut at the last comma');
  const shortFirst = 'Програму закрито. ' + 'Далі йде довге пояснення про те, що саме сталося з програмою, чому її закрили, куди тепер подаватися тим, хто не встиг, і які документи для цього треба зібрати заздалегідь.';
  assert.ok(fitDescription(shortFirst).length > 100 && fitDescription(shortFirst).endsWith('…'), 'a first sentence that is too short is not used alone');
  for (const text of [two, abbr, abbrCapital, oneSentence, shortFirst, 'я'.repeat(400), ('слово '.repeat(80)).trim()]) {
    assert.ok(fitDescription(text).length <= DESCRIPTION_MAX, 'fitDescription never exceeds the limit');
  }

  const ld = (json) => `<script type="application/ld+json">${JSON.stringify(json)}</script>`;
  assert.equal(declaredModifiedDate(ld([{ '@type': 'ProfessionalService' }, { '@type': 'Article', dateModified: '2026-09-11' }])), '2026-09-11');
  assert.equal(declaredModifiedDate(ld({ '@type': 'WebPage', dateModified: '2026-11-24T10:00:00+02:00' })), '2026-11-24', 'a timestamp is reduced to its date');
  assert.equal(declaredModifiedDate(ld({ '@type': 'Article', datePublished: '2026-09-11' })), null, 'datePublished alone is not a modification date');
  assert.equal(declaredModifiedDate(ld({ '@type': 'Article', dateModified: '11.09.2026' })), null, 'a date in another format is ignored');
  assert.equal(declaredModifiedDate('<script type="application/ld+json">{broken</script>' + ld({ dateModified: '2026-01-02' })), '2026-01-02', 'broken markup does not hide a valid block');
  assert.equal(declaredModifiedDate('<p>no markup</p>'), null);
}

const checker = fileURLToPath(new URL('./check-seo.mjs', import.meta.url));
const tempRoot = path.dirname(checker);
const dir = fs.mkdtempSync(path.join(tempRoot, '.grantplan-seo-'));
const valid = '<html lang="uk"><head><title>Example</title><meta name="description" content="A real description that is long enough for search results"><meta property="og:title" content="Example"><meta property="og:description" content="A real description"><meta property="og:image" content="https://example.com/image.png"><link rel="canonical" href="https://grantplan.com.ua/"><script type="application/ld+json">{"name":"Example"}</script></head><body><h1>Example</h1><a href="#lead">Audit</a><section id="lead" class="scroll-mt-24"></section></body></html>';
const robots = 'User-agent: *\nAllow: /\nSitemap: https://grantplan.com.ua/sitemap-0.xml\n';
const sitemap = '<urlset><url><loc>https://grantplan.com.ua/</loc></url></urlset>';
// A page with Article markup needs a named person as author and the same name in a visible byline.
const author = '"author":{"@type":"Person","name":"Олександр","url":"https://grantplan.com.ua/pro-nas/"}';
const byline = '<p class="text-sm" data-article-byline>Автор: <a href="/pro-nas/">Олександр</a>, грантовий консультант ГрантПлан</p>';
const articlePage = (fields = '') => valid.replace('{"name":"Example"}', `{"@type":"Article",${author}${fields && ',' + fields}}`).replace('<h1>Example</h1>', '<h1>Example</h1>' + byline);
function run(html, xml = sitemap, robotsText = robots) {
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  fs.writeFileSync(path.join(dir, 'sitemap-0.xml'), xml);
  if (robotsText === null) fs.rmSync(path.join(dir, 'robots.txt'), { force: true });
  else fs.writeFileSync(path.join(dir, 'robots.txt'), robotsText);
  const result = spawnSync(process.execPath, [checker, dir], { encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}
try {
  assert.equal(run(valid).status, 0, 'valid page must pass');
  const cases = [
    ['UTF-8 damage', valid.replace('<h1>Example', '<h1>\uFFFD'), /damaged UTF-8/],
    ['incorrect canonical', valid.replace('href="https://grantplan.com.ua/"', 'href="https://grantplan.com.ua/wrong/"'), /canonical must be/],
    ['hidden page in sitemap', valid.replace('</head>', '<meta name="robots" content="noindex"></head>'), /noindex page included/],
    ['broken anchor', valid.replace('id="lead"', 'id="other"'), /missing fragment target/],
    ['missing description', valid.replace('content="A real description that is long enough for search results"', 'content=""'), /non-empty description/],
    ['invalid structured data', valid.replace('{"name":"Example"}', '{invalid}'), /invalid JSON-LD/],
    ['missing Open Graph image', valid.replace(/<meta property="og:image"[^>]*>/, ''), /missing og:image/],
    ['missing Open Graph title', valid.replace(/<meta property="og:title"[^>]*>/, ''), /missing og:title/],
    ['too short description', valid.replace('A real description that is long enough for search results', 'abc'), /description is 3 characters/],
    ['too long title', valid.replace('<title>Example</title>', `<title>${'x'.repeat(130)}</title>`), /title is 130 characters/],
    ['title one character over the limit', valid.replace('<title>Example</title>', `<title>${'x'.repeat(TITLE_MAX + 1)}</title>`), /title is 61 characters; the limit is 60/],
    ['description one character over the limit', valid.replace('A real description that is long enough for search results', 'd'.repeat(DESCRIPTION_MAX + 1)), /description is 161 characters; expected a real summary between 30 and 160/],
    ['organisation without a logo', valid.replace('{"name":"Example"}', '{"@type":"ProfessionalService","image":"https://example.com/i.png"}'), /ProfessionalService needs logo/],
    ['organisation without an image', valid.replace('{"name":"Example"}', '{"@type":"ProfessionalService","logo":{"url":"https://example.com/l.png"}}'), /ProfessionalService needs image/],
    ['organisation logo file missing', valid.replace('{"name":"Example"}', '{"@type":"ProfessionalService","logo":{"url":"https://grantplan.com.ua/no-such-logo.png"},"image":"https://example.com/i.png"}'), /ProfessionalService logo points to a missing file/],
    ['anchor without scroll margin', valid.replace(' class="scroll-mt-24"', ''), /needs a scroll-mt/],
    ['empty breadcrumb list', valid.replace('{"name":"Example"}', '{"@type":"BreadcrumbList","itemListElement":[]}'), /BreadcrumbList needs/],
  ];
  for (const [name, html, message] of cases) {
    const result = run(html);
    assert.equal(result.status, 1, `${name} must fail`);
    assert.match(result.stderr, message, name);
  }
  assert.equal(run(valid, '<urlset></urlset>').status, 1, 'omitted public page must fail');

  // Length limits sit exactly at the boundary.
  assert.equal(run(valid.replace('<title>Example</title>', `<title>${'x'.repeat(TITLE_MAX)}</title>`)).status, 0, 'a 60-character title must pass');
  assert.equal(run(valid.replace('A real description that is long enough for search results', 'd'.repeat(DESCRIPTION_MAX))).status, 0, 'a 160-character description must pass');
  // A page hidden from search is not shown in results, so the search limits do not apply to it.
  const hidden = valid.replace('</head>', '<meta name="robots" content="noindex"></head>').replace('<title>Example</title>', `<title>${'x'.repeat(100)}</title>`);
  assert.equal(run(hidden, '<urlset></urlset>').status, 0, 'a hidden page may have a longer title');
  assert.equal(run(valid.replace('{"name":"Example"}', '{"@type":"ProfessionalService","logo":{"url":"https://example.com/l.png"},"image":"https://example.com/i.png"}')).status, 0, 'an organisation with logo and image must pass');
  assert.equal(run(articlePage()).status, 0, 'an article by a named person with a byline must pass');
  const authorCases = [
    ['article by the organisation', run(articlePage().replace(author, '"author":{"@type":"Organization","name":"ГрантПлан"}')), /Article author must be a Person with name and url/],
    ['article without an author', run(articlePage().replace(author, '"name":"x"')), /Article author must be a Person with name and url/],
    ['person without a bio page', run(articlePage().replace(',"url":"https://grantplan.com.ua/pro-nas/"', '')), /Article author must be a Person with name and url/],
    ['article without a byline', run(articlePage().replace(byline, '')), /Article page must show the author byline/],
    ['byline names someone else', run(articlePage().replace('>Олександр</a>', '>Світлана</a>')), /Article page must show the author byline/],
  ];
  for (const [name, result, message] of authorCases) {
    assert.equal(result.status, 1, `${name} must fail`);
    assert.match(result.stderr, message, name);
  }

  // Sitemap dates must be the dates the pages declare themselves.
  const dated = articlePage('"dateModified":"2026-09-11"');
  const withLastmod = (value) => `<urlset><url><loc>https://grantplan.com.ua/</loc><lastmod>${value}</lastmod></url></urlset>`;
  assert.equal(run(dated, withLastmod('2026-09-11T00:00:00.000Z')).status, 0, 'matching lastmod must pass');
  assert.equal(run(dated, withLastmod('2026-09-11')).status, 0, 'a date-only lastmod must pass');
  const dateCases = [
    ['dated page without lastmod', run(dated), /declares dateModified 2026-09-11 but its sitemap entry has no lastmod/],
    ['lastmod differs from the page', run(dated, withLastmod('2026-09-12T00:00:00.000Z')), /lastmod 2026-09-12 differs from dateModified 2026-09-11/],
    ['lastmod without a date on the page', run(valid, withLastmod('2026-09-11T00:00:00.000Z')), /is not backed by dateModified/],
    ['lastmod is not a date', run(dated, withLastmod('yesterday')), /lastmod is not a date/],
    ['date in the future', run(articlePage('"dateModified":"2999-01-01"'), withLastmod('2999-01-01')), /dateModified 2999-01-01 is in the future/],
  ];
  for (const [name, result, message] of dateCases) {
    assert.equal(result.status, 1, `${name} must fail`);
    assert.match(result.stderr, message, name);
  }
  const blocked = run(valid, sitemap, 'User-agent: *\nDisallow: /\nSitemap: https://grantplan.com.ua/sitemap-0.xml\n');
  assert.equal(blocked.status, 1, 'robots.txt blocking the site must fail');
  assert.match(blocked.stderr, /blocks the whole site/);
  assert.equal(run(valid, sitemap, 'User-agent: *\nAllow: /\n').status, 0, 'a direct sitemap submitted elsewhere is allowed');
  assert.equal(run(valid, sitemap, null).status, 1, 'missing robots.txt must fail');
  const wrongHost = run(valid, sitemap, 'User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap-0.xml\n');
  assert.equal(wrongHost.status, 1, 'Sitemap on another origin must fail');
  fs.writeFileSync(path.join(dir, 'sitemap-index.xml'), '<sitemapindex><sitemap><loc>https://grantplan.com.ua/sitemap-9.xml</loc></sitemap></sitemapindex>');
  assert.equal(run(valid).status, 1, 'sitemap index pointing to a missing file must fail');
  assert.match(run(valid).stderr, /referenced file is missing/);
  fs.rmSync(path.join(dir, 'sitemap-index.xml'));

  // Images for social networks: every page open to search has its own card of a fixed format.
  // The checker reads only the PNG header and the file size, so a header is enough here.
  const pngStub = (width, height, bytes = 64) => {
    const file = Buffer.alloc(bytes);
    file.write('\x89PNG\r\n\x1a\n', 0, 'latin1');
    file.writeUInt32BE(13, 8);
    file.write('IHDR', 12, 'latin1');
    file.writeUInt32BE(width, 16);
    file.writeUInt32BE(height, 20);
    return file;
  };
  const cardUrl = 'https://grantplan.com.ua/og/index.png';
  const carded = valid.replace('<meta property="og:image" content="https://example.com/image.png">', `<meta property="og:image" content="${cardUrl}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:image" content="${cardUrl}">`);
  assert.notEqual(carded, valid, 'the fixture must carry the card');
  const cardFile = path.join(dir, 'og', 'index.png');
  fs.mkdirSync(path.dirname(cardFile));
  const withCard = (file, html = carded) => {
    if (file) fs.writeFileSync(cardFile, file);
    else fs.rmSync(cardFile, { force: true });
    return run(html);
  };
  assert.equal(withCard(pngStub(1200, 630)).status, 0, 'a page with its own 1200×630 card must pass');
  assert.equal(withCard(pngStub(1200, 630, 300 * 1024)).status, 0, 'a card of exactly 300 KB must pass');
  const imageCases = [
    ['card file missing', withCard(null), /missing Open Graph image asset/],
    ['card of another size', withCard(pngStub(800, 418)), /social card \/og\/index\.png is 800×418; expected 1200×630/],
    ['card that is not a PNG', withCard(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), /social card \/og\/index\.png is not a PNG file/],
    ['card heavier than the limit', withCard(pngStub(1200, 630, 300 * 1024 + 1)), /is 301 KB; the limit is 300 KB/],
    ['card without a declared size', withCard(pngStub(1200, 630), carded.replace(/<meta property="og:image:(?:width|height)"[^>]*>/g, '')), /needs og:image:width and og:image:height/],
    ['declared size differs from the file', withCard(pngStub(1200, 630), carded.replace('content="1200"', 'content="1000"')), /say 1000×630 but \/og\/index\.png is 1200×630/],
    ['twitter:image differs from og:image', withCard(pngStub(1200, 630), carded.replace(`<meta name="twitter:image" content="${cardUrl}">`, '<meta name="twitter:image" content="https://example.com/other.png">')), /twitter:image differs from og:image/],
    ['article image file missing', run(articlePage('"image":"https://grantplan.com.ua/og/nowhere.png"')), /Article image points to a missing file/],
  ];
  // Two pages open to search must not share one picture; a hidden page may borrow it.
  fs.writeFileSync(cardFile, pngStub(1200, 630));
  const secondFile = path.join(dir, 'second', 'index.html');
  fs.mkdirSync(path.dirname(secondFile));
  const second = carded.replace('<title>Example</title>', '<title>Second</title>').replace('A real description that is long enough for search results', 'Another real description that is long enough for search results').replace('href="https://grantplan.com.ua/"', 'href="https://grantplan.com.ua/second/"');
  const bothInSitemap = '<urlset><url><loc>https://grantplan.com.ua/</loc></url><url><loc>https://grantplan.com.ua/second/</loc></url></urlset>';
  fs.writeFileSync(secondFile, second);
  imageCases.push(['two pages share one image', run(carded, bothInSitemap), /second\/index\.html: og:image is also used by index\.html; every page open to search needs its own image/]);
  fs.writeFileSync(secondFile, second.replace('</head>', '<meta name="robots" content="noindex"></head>'));
  assert.equal(run(carded).status, 0, 'a page hidden from search may show the card of another page');
  fs.rmSync(path.dirname(secondFile), { recursive: true });
  for (const [name, result, message] of imageCases) {
    assert.equal(result.status, 1, `${name} must fail`);
    assert.match(result.stderr, message, name);
  }
  console.log(`SEO guard: text helpers, valid fixture, ${cases.length} page regressions, ${authorCases.length} article author regressions, ${dateCases.length} sitemap date regressions, ${imageCases.length} social image regressions and robots/sitemap regressions passed.`);
} finally {
  // Remove only the exact directory created by mkdtemp above.
  assert.equal(path.dirname(path.resolve(dir)), path.resolve(tempRoot));
  assert.ok(path.basename(dir).startsWith('.grantplan-seo-'));
  fs.rmSync(dir, { recursive: true, force: true });
}
