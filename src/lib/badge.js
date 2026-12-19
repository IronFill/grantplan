// Класи позначки (ui/Badge.astro, variant="tag"). Тримаємо їх окремим модулем, бо
// статус грантової програми оновлює ще й скрипт у браузері (granty-status.js):
// вигляд позначки має одне джерело і в розмітці, і в скрипті.

const BASE = 'inline-flex items-center rounded-full font-medium';

// sm бере розмір тексту з рядка, у якому стоїть; md задає його сама.
const SIZE = {
  sm: 'px-2.5 py-1',
  md: 'px-3 py-1 text-xs',
};

// Колір несе лише позитивний статус. neutral і muted нейтральні.
const TONE = {
  neutral: 'bg-raised text-ink',
  success: 'bg-success/10 text-success',
  muted: 'border border-border text-muted',
};

/** @typedef {'neutral' | 'success' | 'muted'} TagTone */
/** @typedef {'sm' | 'md'} TagSize */

/**
 * @param {TagTone} [tone]
 * @param {TagSize} [size]
 */
export function tagClass(tone = 'neutral', size = 'sm') {
  return `${BASE} ${SIZE[size]} ${TONE[tone]}`;
}
