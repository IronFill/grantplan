// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { declaredModifiedDate } from './src/lib/seo.js';
import ogImages from './integrations/og-images.mjs';

// Замените на реальный домен перед деплоем (см. README).
const SITE = process.env.SITE_URL || 'https://grantplan.com.ua';

// Дати для sitemap. Сторінка, яка знає дату своєї останньої зміни, оголошує її
// в JSON-LD (dateModified): стаття блогу, програма в каталозі, умови програми.
// Після збірки збираємо ці дати з готових файлів, і sitemap ставить їх у <lastmod>.
// Сторінкам без дати lastmod не пишемо: дата збірки була б неправдою, а пошуковик,
// який помітив неправдиві дати, перестає зважати на всі. Збіг дат на сторінці й
// у sitemap перевіряє scripts/check-seo.mjs.
/** @type {Map<string, string>} шлях сторінки → РРРР-ММ-ДД */
const pageDates = new Map();

/** @type {import('astro').AstroIntegration} */
const collectPageDates = {
  name: 'grantplan:page-dates',
  hooks: {
    'astro:build:done': ({ dir }) => {
      const root = fileURLToPath(dir);
      /** @param {string} folder */
      const walk = (folder) => {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          const full = path.join(folder, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name === 'index.html') {
            const date = declaredModifiedDate(fs.readFileSync(full, 'utf8'));
            const route = `/${path.relative(root, folder).split(path.sep).join('/')}/`.replace('//', '/');
            if (date) pageDates.set(route, date);
          }
        }
      };
      walk(root);
    },
  },
};

export default defineConfig({
  site: SITE,
  output: 'static',
  integrations: [
    // Має стояти перед sitemap: хуки виконуються в порядку списку.
    collectPageDates,
    // Картинки для соцмереж: по одній на сторінку, малюються з готових сторінок після збірки.
    ogImages(),
    sitemap({
      // Закриті від пошуку сторінки: службові та сторінки результату заявки.
      filter: (page) => !['/privacy', '/granty/kabinet', '/moderatsiia', '/diakuiemo', '/zaiavka-ne-nadislana']
        .some((hidden) => page.includes(hidden)),
      serialize(item) {
        const date = pageDates.get(new URL(item.url).pathname);
        if (date) item.lastmod = date;
        return item;
      },
    }),
  ],
  vite: {
    // cast: @tailwindcss/vite типізовано під власний екземпляр Vite,
    // Astro бандлить свій — конфлікт лише на рівні типів, збірка коректна.
    plugins: [/** @type {any} */ (tailwindcss())],
  },
});
