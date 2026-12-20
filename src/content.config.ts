// Колекції вмісту Astro. Блог: одна стаття це один файл src/content/blog/<адреса>.md.
// Назва файлу стає адресою статті (/blog/<адреса>/), шапку файлу перевіряє схема нижче,
// а текст розбирає src/lib/article-body.js. Сторінки беруть статті через src/lib/blog.ts.
// Як додати статтю, описано в README, розділ «Блог».
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const text = z.string().min(1);
const href = z.string().regex(/^(\/|#|https:\/\/)\S*$/, 'адреса починається з «/», «#» або «https://» і не має пробілів');

// Дату без лапок (2026-10-16) YAML читає як дату, в лапках як рядок. Приймаємо обидва записи,
// а далі сторінки працюють з рядком РРРР-ММ-ДД.
const day = z
  .union([z.date(), z.string()])
  .transform((value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value))
  .refine((value) => {
    const parsed = new Date(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
  }, 'дата у вигляді РРРР-ММ-ДД, наприклад 2026-10-16');

const blog = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/blog' }),
  // strictObject: поле з помилкою в назві зупиняє збірку, а не зникає мовчки.
  schema: z
    .strictObject({
      /** Заголовок на сторінці статті й у переліках. */
      title: text,
      category: z.enum(['news', 'guide']),
      /** Мітка над заголовком: «Новини програми», «Практичні поради», «Практичний посібник». */
      categoryLabel: text,
      /** Заголовок і опис для пошуку; довжину перевіряє npm run check:seo на готових сторінках. */
      metaTitle: text,
      metaDescription: text,
      /** Короткий опис у переліку статей. */
      excerpt: text,
      /** Дата публікації: за нею статті впорядковано. */
      date: day,
      /** Дата суттєвого оновлення тексту, якщо статтю правили після публікації. */
      updatedDate: day.optional(),
      readMin: z.number().int().positive(),
      /** Блок «Дивіться також» під статтею: або обидва поля, або жодного. */
      relatedHref: href.optional(),
      relatedLabel: text.optional(),
      /**
       * Стаття про подію, яка вже минула. Новини програми старіють: «встигніть до 1 серпня»
       * після 1 серпня радить неможливе. Статтю не видаляємо (зникли б адреса й позиції в
       * пошуку), а показуємо плашку зверху й позначку в переліку. Тут написано, що читати замість неї.
       */
      outdated: z.strictObject({ note: text, href, label: text }).optional(),
      /** Дані блоку завантаження; у тексті статті його місце позначає рядок {{download}}. */
      download: z
        .strictObject({ href, title: text.optional(), text, label: text, analytics: text.optional() })
        .optional(),
    })
    .refine((post) => (post.relatedHref === undefined) === (post.relatedLabel === undefined), {
      message: 'relatedHref і relatedLabel пишуться разом',
      path: ['relatedLabel'],
    })
    .refine((post) => post.updatedDate === undefined || post.updatedDate >= post.date, {
      message: 'updatedDate не може бути раніше за date',
      path: ['updatedDate'],
    }),
});

export const collections = { blog };
