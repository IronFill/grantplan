// Заголовок і опис сторінки програми для пошукової видачі. Окремо від granty.js,
// бо той файл потрапляє в браузер (фільтр каталогу), а ці тексти потрібні лише збірці.
import { TITLE_MAX, clip, fitDescription, titleWithBrand } from './seo.js';

/**
 * Коротші назви для <title>: повна назва цих програм довша за 60 знаків, і
 * пошуковик обрізав би її сам. На сторінці (h1, картка каталогу) лишається повна
 * назва з бази. Файл granty.json перезаписується експортом, тому короткі назви
 * живуть тут, а не в ньому.
 *
 * Програма з довгою назвою без запису тут збірку не зупиняє: її назву обрізає
 * clip(). Тест test-granty.mjs у такому разі підкаже дописати коротку назву.
 */
export const SHORT_TITLES = {
  'giz-rukh-vpered': 'Рух вперед: гранти GIZ для жінок, ветеранів і ВПО',
  'kompensatsiia-esv-bezrobitni': 'Компенсація роботодавцю: єдиний внесок за безробітних',
  'kompensatsiia-molod-ta-pilhovi': 'Компенсація 50% зарплати за молодь і окремі категорії',
  'mom-zhyttiezdatnist-plus': 'МОМ: гранти до 20 тис. євро для малого бізнесу',
  'nur-kryvyi-rih-liuksemburh': 'Гранти бізнесу Криворізького району від НУР і Люксембургу',
  'rozpodilena-heneratsiia-kredyt': 'Кредити на розподілену генерацію: середній і великий бізнес',
};

// Від довшого хвоста до коротшого; якщо не вміщається жоден, назва йде без хвоста.
const TAILS = [' | Гранти ГрантПлан', ' | ГрантПлан'];

/** @param {{ id: string, title: string }} p */
export function grantMetaTitle(p) {
  const base = p.title.length <= TITLE_MAX ? p.title : SHORT_TITLES[p.id] ?? clip(p.title, TITLE_MAX);
  return titleWithBrand(base, TAILS);
}

/** @param {{ short: string }} p */
export function grantMetaDescription(p) {
  return fitDescription(p.short);
}
