// Автор статей блогу й сторінок-довідників (причини відмов, співбесіда,
// після гранту, умови програми). Підпис під заголовком (ArticleByline.astro)
// і поле author у розмітці Article беруть дані звідси, тож вони не розходяться.
// Прізвища й фото поки немає: коли власник їх дасть, вони додаються тут.
import { site } from './site';

export const author = {
  name: 'Олександр',
  jobTitle: 'грантовий консультант',
  /** Сторінка з біографією автора: його картка на «Про нас». */
  href: '/pro-nas/',
} as const;

/** Значення поля author у розмітці schema.org Article. */
export const authorSchema = {
  '@type': 'Person',
  name: author.name,
  jobTitle: author.jobTitle,
  url: new URL(author.href, site.url).href,
  worksFor: { '@type': 'Organization', name: site.brand, url: site.url },
} as const;
