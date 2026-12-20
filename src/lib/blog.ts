// Статті блогу для сторінок. Тексти лежать у колекції src/content/blog, по файлу на статтю
// (схема шапки в src/content.config.ts, розбір тексту в article-body.js). Тут вони стають
// готовими даними: блоки тексту, підставлені ціни, сталий порядок.
//
// Дати й цифри в статтях ті самі, що звірені для /umovy-prohramy і src/data/rejections.ts:
// нових фактів чи вигаданих кейсів у блозі немає.
import { getCollection } from 'astro:content';
import { DOWNLOAD_MARK, fillInserts, parseArticleBody } from './article-body.js';
import { rework, support, tiers } from '../data/pricing';

export type BlogBlock =
  | { type: 'p'; text: string }
  | { type: 'h2'; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'callout'; text: string }
  | { type: 'links'; items: { href: string; label: string }[] }
  | { type: 'download'; href: string; label: string; text: string; title?: string; analytics?: string }
  | { type: 'table'; headers: string[]; rows: string[][] };

export interface BlogPost {
  /** Назва файлу статті без «.md»; вона ж адреса: /blog/<slug>/. */
  slug: string;
  category: 'news' | 'guide';
  categoryLabel: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  excerpt: string;
  /** РРРР-ММ-ДД, для впорядкування й показу. */
  date: string;
  /** Дата суттєвого оновлення тексту, якщо статтю правили після публікації. */
  updatedDate?: string;
  readMin: number;
  body: BlogBlock[];
  relatedHref?: string;
  relatedLabel?: string;
  /** Стаття про подію, яка вже минула: плашка зверху й позначка в переліку. */
  outdated?: { note: string; href: string; label: string };
}

/**
 * Значення, які стаття вставляє записом {{назва}} замість власної копії. Ціна чи строк у
 * статті міняються разом із src/data/pricing.ts, а не розходяться з рештою сайту.
 */
const inserts: Record<string, string> = {
  ...Object.fromEntries(
    Object.values(tiers).flatMap((tier) => [
      [`tiers.${tier.id}.label`, tier.label],
      [`tiers.${tier.id}.term`, tier.term],
    ]),
  ),
  'rework.label': rework.label,
  'support.label': support.label,
};

/** Підставляє вставки в кожен рядок статті: і в шапці, і в тексті. */
function fill<T>(value: T, where: string): T {
  if (typeof value === 'string') return fillInserts(value, inserts, where) as T;
  if (Array.isArray(value)) return value.map((item) => fill(item, where)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item, where)])) as T;
  }
  return value;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Усі статті, найновіші першими; статті з однією датою йдуть за абеткою адрес.
 * Порядок файлів у колекції Astro не гарантує, тому він заданий тут один раз для всіх сторінок.
 */
export async function getBlogPosts(): Promise<BlogPost[]> {
  const entries = await getCollection('blog');
  const posts = entries.map((entry): BlogPost => {
    const file = entry.filePath ?? `src/content/blog/${entry.id}.md`;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(entry.id)) {
      throw new Error(`${file}: назва файлу стає адресою статті, тому в ній лише малі латинські літери, цифри й дефіс`);
    }
    const { download, ...head } = entry.data;
    const blocks = parseArticleBody(entry.body ?? '', file);
    if (blocks.length === 0) throw new Error(`${file}: у статті немає тексту`);
    const marked = blocks.some((block) => block.type === 'download');
    if (download && !marked) throw new Error(`${file}: у шапці є download, а рядка ${DOWNLOAD_MARK} у тексті немає`);
    if (!download && marked) throw new Error(`${file}: у тексті є ${DOWNLOAD_MARK}, а в шапці немає даних download`);
    const body = blocks.map((block): BlogBlock => (block.type === 'download' ? { ...block, ...download! } : block));
    return fill({ slug: entry.id, ...head, body }, file);
  });
  return posts.sort((a, b) => byText(b.date, a.date) || byText(a.slug, b.slug));
}
