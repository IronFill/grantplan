// Тексти для пошукової видачі: межі довжини й правила, за якими сторінки, зібрані
// з даних, вкладаються в ці межі самі. Чиста логіка без залежностей від Astro:
// її імпортують сторінки, перевірка збірки (scripts/check-seo.mjs) і тести.

/** Довший <title> пошуковик обріже посеред слова. */
export const TITLE_MAX = 60;
/** Довший опис у видачі обривається трикрапкою. */
export const DESCRIPTION_MAX = 160;
/** Коротший опис пошуковик замінить уривком зі сторінки на власний розсуд. */
export const DESCRIPTION_MIN = 30;

const BRAND_TAILS = [' | ГрантПлан'];

/**
 * Додає до назви хвіст із брендом, якщо разом вони вміщаються в межу. Хвости
 * пробуємо по черзі, від довшого до коротшого; коли не вміщається жоден, назва
 * лишається без хвоста. Сама назва не скорочується: для цього є clip().
 * @param {string} base
 * @param {string[]} [tails]
 * @param {number} [max]
 */
export function titleWithBrand(base, tails = BRAND_TAILS, max = TITLE_MAX) {
  for (const tail of tails) {
    if ((base + tail).length <= max) return base + tail;
  }
  return base;
}

// Слова, на яких текст не обривають: «…для жінок і…» читається як помилка.
const DANGLING = /\s+(?:і|й|та|або|чи|а|але|що|як|для|без|від|до|на|в|у|з|із|зі|за|по|при|про|під|над|між|не|це)$/iu;

/**
 * Обрізає текст до max знаків по межі слова й ставить «…». Короткий текст
 * повертає як є. Розділові знаки й службові слова перед трикрапкою прибирає.
 * @param {string} text
 * @param {number} max
 */
export function clip(text, max) {
  const clean = text.trim().replace(/\s+/gu, ' ');
  if (clean.length <= max) return clean;
  let cut = clean.slice(0, max - 1);
  // Наступний знак не пробіл: зріз пройшов посеред слова, відступаємо до його початку.
  if (!/\s/u.test(clean[max - 1])) cut = cut.replace(/\s*\S*$/u, '');
  let previous;
  do {
    previous = cut;
    cut = cut.replace(/[\s,;:([«„–—-]+$/u, '').replace(DANGLING, '');
  } while (cut !== previous);
  // Одне слово, довше за межу: краще обірвати його, ніж повернути порожній рядок.
  if (!cut) cut = clean.slice(0, max - 1);
  return `${cut}…`;
}

// Скорочення з крапкою, після яких речення не закінчується.
const ABBREVIATION = /(?:^|[\s(«„])(?:тис|млн|млрд|грн|коп|ст|п|пп|ч|ім|вул|просп|пл|м|с|смт|обл|р|рр|див|напр|т|д|ін|та ін|н\.\s?е|№)\.$/iu;

/**
 * Опис для пошуку з довшого тексту: цілі речення з початку, скільки вміщається
 * в межу. Якщо й перше речення задовге або те, що вмістилось, надто куце,
 * текст обрізається по межі слова з «…».
 * @param {string} text
 * @param {number} [max]
 */
export function fitDescription(text, max = DESCRIPTION_MAX) {
  const clean = text.trim().replace(/\s+/gu, ' ');
  if (clean.length <= max) return clean;
  // Кінець речення: крапка, знак питання чи оклику, далі пробіл і велика літера або лапки.
  const ends = [...clean.matchAll(/[.!?…]+(?=\s+[«„"“A-ZА-ЯІЇЄҐ])/gu)]
    .map((m) => m.index + m[0].length)
    .filter((end) => !ABBREVIATION.test(clean.slice(0, end)));
  const fitting = ends.filter((end) => end <= max);
  const whole = fitting.length ? clean.slice(0, fitting[fitting.length - 1]) : '';
  // 70 знаків: приблизно один рядок видачі. Коротше речення не пояснює сторінку.
  if (whole.length >= 70) return whole;
  // Цілого речення немає: обриваємо на останній комі, якщо до неї набирається
  // більша частина тексту. Так трикрапка не розрізає назву чи зворот навпіл.
  const clause = clean.slice(0, max - 1).lastIndexOf(', ');
  return clause >= max * 0.6 ? `${clean.slice(0, clause)}…` : clip(clean, max);
}

/**
 * Дата останньої зміни, яку сторінка сама оголошує в JSON-LD (dateModified),
 * у вигляді РРРР-ММ-ДД, або null. З неї береться <lastmod> у sitemap, а
 * перевірка збірки звіряє, що вони збігаються.
 * @param {string} html
 */
export function declaredModifiedDate(html) {
  for (const m of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)) {
    let data;
    try {
      data = JSON.parse(m[1]);
    } catch {
      continue; // зламану розмітку ловить check-seo окремим правилом
    }
    for (const item of [].concat(data)) {
      const value = item?.dateModified;
      if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return value.slice(0, 10);
    }
  }
  return null;
}
