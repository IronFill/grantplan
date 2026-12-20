// Validate emitted HTML, not source templates. Run after the static build.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TITLE_MAX, DESCRIPTION_MAX, DESCRIPTION_MIN, declaredModifiedDate } from '../src/lib/seo.js';
import { OG_CARD_WIDTH, OG_CARD_HEIGHT, isOgCardPath } from '../src/lib/og-path.js';

const dist = process.argv[2] || fileURLToPath(new URL('../dist/', import.meta.url));
const origin = 'https://grantplan.com.ua';
const errors = [];
const titles = new Map();
const descriptionsSeen = new Map();
const routes = new Map();
const sitemapUrls = new Set();
const lastmods = new Map();
const socialImages = new Map();
// Messengers drop the preview of a heavy image. The strictest limit commonly reported
// is about 300 KB (WhatsApp), so every image the site serves for previews stays under it.
const SOCIAL_IMAGE_MAX_KB = 300;
// Pages hidden from search are not shown in results, so only a sanity cap applies to them.
const HIDDEN_TITLE_MAX = 120;
const HIDDEN_DESCRIPTION_MAX = 320;
// A page built late in the evening may carry tomorrow's date in another time zone.
const latestDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const decode = value => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [m[1], decode(m[2])]));
function* files(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else yield full;
  }
}
/** Pixel size written in a PNG header, or null when the file is not a PNG. */
function pngSize(file) {
  const head = Buffer.alloc(24);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 24, 0); } finally { fs.closeSync(fd); }
  if (head.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n' || head.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}
if (!fs.existsSync(dist)) throw new Error('Missing build directory; run npm run build first.');
for (const file of files(dist)) {
  const relative = path.relative(dist, file).split(path.sep).join('/');
  if (/^sitemap.*\.xml$/.test(relative)) {
    const xml = fs.readFileSync(file, 'utf8');
    for (const m of xml.matchAll(/<loc>(.*?)<\/loc>/g)) {
      const url = decode(m[1]);
      if (!url.endsWith('.xml')) sitemapUrls.add(url);
    }
    for (const m of xml.matchAll(/<url>(.*?)<\/url>/gs)) {
      const loc = m[1].match(/<loc>(.*?)<\/loc>/)?.[1];
      const lastmod = m[1].match(/<lastmod>(.*?)<\/lastmod>/)?.[1];
      if (loc && lastmod !== undefined) lastmods.set(decode(loc), lastmod.trim());
    }
  }
  if (!file.endsWith('.html')) continue;
  const route = '/' + relative.replace(/index\.html$/, '').replace(/\.html$/, '').replace(/\/$/, '');
  const html = fs.readFileSync(file, 'utf8');
  const metas = [...html.matchAll(/<meta\b[^>]*>/g)].map(m => attrs(m[0]));
  const canonicalTags = [...html.matchAll(/<link\b[^>]*>/g)].map(m => attrs(m[0])).filter(a => a.rel === 'canonical');
  const canonical = canonicalTags[0]?.href;
  const noindex = metas.some(a => a.name === 'robots' && /\bnoindex\b/.test(a.content || ''));
  routes.set(route || '/', { html, file, canonical, noindex, declared: declaredModifiedDate(html) });
  const fail = message => errors.push(`${relative}: ${message}`);
  const missingAsset = value => {
    try {
      const url = new URL(value);
      return url.origin === origin && !fs.existsSync(path.join(dist, decodeURIComponent(url.pathname)));
    } catch { return true; }
  };
  if (html.includes('\uFFFD')) fail('damaged UTF-8 text');
  if (!/<html\b[^>]*\blang="uk"/.test(html)) fail('missing Ukrainian document language');
  const pageTitles = [...html.matchAll(/<title>(.*?)<\/title>/gs)];
  const title = decode(pageTitles[0]?.[1] || '').trim();
  if (pageTitles.length !== 1 || !title) fail('expected one non-empty title');
  if (!noindex && title) {
    if (titles.has(title)) fail(`duplicate title also used by ${titles.get(title)}`);
    titles.set(title, relative);
  }
  if ([...html.matchAll(/<h1\b/g)].length !== 1) fail('expected exactly one H1');
  const descriptions = metas.filter(a => a.name === 'description');
  if (descriptions.length !== 1 || !descriptions[0].content?.trim()) fail('expected one non-empty description');
  const description = descriptions[0]?.content?.trim() || '';
  const titleMax = noindex ? HIDDEN_TITLE_MAX : TITLE_MAX;
  if (title.length > titleMax) fail(`title is ${title.length} characters; the limit is ${titleMax}, search results cut longer titles`);
  const descriptionMax = noindex ? HIDDEN_DESCRIPTION_MAX : DESCRIPTION_MAX;
  if (description && (description.length < DESCRIPTION_MIN || description.length > descriptionMax)) fail(`description is ${description.length} characters; expected a real summary between ${DESCRIPTION_MIN} and ${descriptionMax}`);
  if (!noindex && description) {
    if (descriptionsSeen.has(description)) fail(`duplicate description also used by ${descriptionsSeen.get(description)}`);
    descriptionsSeen.set(description, relative);
  }
  if (!noindex) {
    for (const property of ['og:title', 'og:description', 'og:image']) {
      if (!metas.some(a => a.property === property && a.content?.trim())) fail(`missing ${property}`);
    }
  }
  const expected = new URL((route || '/') + (route && !route.endsWith('/') ? '/' : ''), origin).href;
  if (canonicalTags.length !== 1 || canonical !== expected) fail(`canonical must be ${expected}`);
  for (const m of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)) {
    let data;
    try { data = JSON.parse(m[1]); } catch { fail('invalid JSON-LD'); continue; }
    for (const item of [].concat(data)) {
      if (item?.['@type'] === 'ProfessionalService') {
        // Without a logo and an image the business markup is incomplete for search engines.
        for (const [key, value] of [['logo', item.logo?.url ?? item.logo], ['image', item.image]]) {
          if (typeof value !== 'string' || !value) fail(`ProfessionalService needs ${key}`);
          else if (missingAsset(value)) fail(`ProfessionalService ${key} points to a missing file`);
        }
      }
      if (item?.['@type'] === 'Article' && item.image !== undefined && (typeof item.image !== 'string' || missingAsset(item.image))) fail('Article image points to a missing file');
      if (item?.['@type'] === 'Article') {
        // On money and law topics search engines weigh who wrote the text: a named person
        // with a bio page, and the same name visible under the headline (ArticleByline).
        const author = item.author;
        if (author?.['@type'] !== 'Person' || !author.name || !author.url) fail('Article author must be a Person with name and url');
        else if (!/<p\b[^>]*data-article-byline/.test(html) || !html.includes(`>${author.name}</a>`)) fail('Article page must show the author byline');
      }
      if (item?.['@type'] !== 'BreadcrumbList') continue;
      const list = item.itemListElement;
      if (!Array.isArray(list) || list.length < 2 || list.some(entry => !entry?.name || !entry?.item)) fail('BreadcrumbList needs at least two items with name and item');
    }
  }
  const metaContent = (key, value) => metas.find(a => a[key] === value)?.content;
  const declaredSize = [metaContent('property', 'og:image:width'), metaContent('property', 'og:image:height')];
  for (const meta of metas.filter(a => a.property === 'og:image')) {
    let url;
    try { url = new URL(meta.content); } catch { fail('invalid Open Graph image URL'); continue; }
    if (missingAsset(meta.content)) { fail('missing Open Graph image asset'); continue; }
    if (url.origin !== origin) continue;
    const imageFile = path.join(dist, decodeURIComponent(url.pathname));
    const kilobytes = Math.ceil(fs.statSync(imageFile).size / 1024);
    if (kilobytes > SOCIAL_IMAGE_MAX_KB) fail(`social image ${url.pathname} is ${kilobytes} KB; the limit is ${SOCIAL_IMAGE_MAX_KB} KB, messengers skip heavier previews`);
    const size = pngSize(imageFile);
    // A card drawn by the build (integrations/og-images.mjs) has one fixed format.
    if (isOgCardPath(url.pathname)) {
      if (!size) fail(`social card ${url.pathname} is not a PNG file`);
      else if (size.width !== OG_CARD_WIDTH || size.height !== OG_CARD_HEIGHT) fail(`social card ${url.pathname} is ${size.width}×${size.height}; expected ${OG_CARD_WIDTH}×${OG_CARD_HEIGHT}`);
      if (!declaredSize[0] || !declaredSize[1]) fail('a social card needs og:image:width and og:image:height');
    }
    // A declared size that differs from the file makes networks crop or stretch the preview.
    if (size && (declaredSize[0] || declaredSize[1]) && (declaredSize[0] !== String(size.width) || declaredSize[1] !== String(size.height))) {
      fail(`og:image:width/height say ${declaredSize[0] ?? '?'}×${declaredSize[1] ?? '?'} but ${url.pathname} is ${size.width}×${size.height}`);
    }
  }
  const socialImage = metaContent('property', 'og:image');
  const twitterImage = metaContent('name', 'twitter:image');
  if (twitterImage !== undefined && twitterImage !== socialImage) fail('twitter:image differs from og:image');
  // One shared picture makes every link to the site look the same in a feed or a chat.
  if (!noindex && socialImage) {
    if (socialImages.has(socialImage)) fail(`og:image is also used by ${socialImages.get(socialImage)}; every page open to search needs its own image`);
    else socialImages.set(socialImage, relative);
  }
}
for (const [route, page] of routes) {
  const label = path.relative(dist, page.file);
  if (page.noindex && sitemapUrls.has(page.canonical)) errors.push(`${label}: noindex page included in sitemap`);
  if (!page.noindex && !sitemapUrls.has(page.canonical)) errors.push(`${label}: indexable page missing from sitemap`);
  // The sitemap date must be the date the page itself declares: a date nobody can
  // trace back to the page teaches search engines to ignore every date in the file.
  const lastmod = lastmods.get(page.canonical);
  if (page.declared && page.declared > latestDate) errors.push(`${label}: dateModified ${page.declared} is in the future`);
  if (lastmod !== undefined && !/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/.test(lastmod)) errors.push(`${label}: sitemap lastmod is not a date: ${lastmod}`);
  else if (!page.noindex) {
    if (page.declared && lastmod === undefined) errors.push(`${label}: page declares dateModified ${page.declared} but its sitemap entry has no lastmod`);
    if (!page.declared && lastmod !== undefined) errors.push(`${label}: sitemap lastmod ${lastmod} is not backed by dateModified on the page`);
    if (page.declared && lastmod !== undefined && lastmod.slice(0, 10) !== page.declared) errors.push(`${label}: sitemap lastmod ${lastmod.slice(0, 10)} differs from dateModified ${page.declared} on the page`);
  }
  for (const m of page.html.matchAll(/href="([^"]+)"/g)) {
    let url;
    try { url = new URL(decode(m[1]), new URL(route.endsWith('/') ? route : route + '/', origin)); } catch { continue; }
    if (url.origin !== origin || !url.hash) continue;
    const target = routes.get(url.pathname.replace(/\/$/, '') || '/');
    if (!target) continue; // File/route existence is checked by check-links.
    let id;
    try { id = decodeURIComponent(url.hash.slice(1)); } catch { errors.push(`${label}: malformed fragment ${m[1]}`); continue; }
    if (!id) continue;
    const ids = [...target.html.matchAll(/\bid="([^"]+)"/g)].map(match => decode(match[1]));
    if (!ids.includes(id)) { errors.push(`${label}: missing fragment target ${m[1]}`); continue; }
    // A fixed header hides targets that have no scroll margin. #main is the skip-link target.
    const tag = [...target.html.matchAll(/<\w+\b[^>]*>/g)].map(t => t[0]).find(t => attrs(t).id === id);
    if (id !== 'main' && !/\bscroll-mt-/.test(attrs(tag || '').class || '')) errors.push(`${label}: fragment target ${m[1]} needs a scroll-mt-* class`);
  }
}
for (const url of sitemapUrls) {
  const page = [...routes.values()].find(p => p.canonical === url);
  if (!page) errors.push(`sitemap: URL has no built page: ${url}`);
}
const robotsFile = path.join(dist, 'robots.txt');
if (!fs.existsSync(robotsFile)) errors.push('robots.txt is missing');
else {
  const robots = fs.readFileSync(robotsFile, 'utf8');
  if (/^\s*Disallow:\s*\/\s*$/im.test(robots)) errors.push('robots.txt blocks the whole site');
  const robotsSitemaps = [...robots.matchAll(/^\s*Sitemap:\s*(\S+)/gim)].map(m => m[1]);
  for (const url of robotsSitemaps) {
    let parsed;
    try { parsed = new URL(url); } catch { errors.push(`robots.txt: invalid Sitemap URL ${url}`); continue; }
    if (parsed.origin !== origin) errors.push(`robots.txt: Sitemap must use ${origin}: ${url}`);
    else if (!fs.existsSync(path.join(dist, decodeURIComponent(parsed.pathname)))) errors.push(`robots.txt: Sitemap file is missing from the build: ${url}`);
  }
}
for (const file of files(dist)) {
  if (!/(^|[\\/])sitemap-index\.xml$/.test(file)) continue;
  for (const m of fs.readFileSync(file, 'utf8').matchAll(/<loc>(.*?)<\/loc>/g)) {
    const url = new URL(decode(m[1]));
    if (!fs.existsSync(path.join(dist, decodeURIComponent(url.pathname)))) errors.push(`sitemap-index: referenced file is missing: ${url.href}`);
  }
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`SEO checks passed: ${routes.size} HTML pages, ${sitemapUrls.size} sitemap URLs (${lastmods.size} with a date), ${socialImages.size} social images, metadata and fragment targets.`);
