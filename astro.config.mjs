// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';

// Замените на реальный домен перед деплоем (см. README).
const SITE = process.env.SITE_URL || 'https://grantplan.com.ua';

export default defineConfig({
  site: SITE,
  output: 'static',
  integrations: [
    sitemap({
      // Закриті від пошуку сторінки: службові та сторінки результату заявки.
      filter: (page) => !['/privacy', '/granty/kabinet', '/moderatsiia', '/diakuiemo', '/zaiavka-ne-nadislana']
        .some((hidden) => page.includes(hidden)),
    }),
  ],
  vite: {
    // cast: @tailwindcss/vite типізовано під власний екземпляр Vite,
    // Astro бандлить свій — конфлікт лише на рівні типів, збірка коректна.
    plugins: [/** @type {any} */ (tailwindcss())],
  },
});
