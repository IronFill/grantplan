// Адреса картинки для соцмереж, яку збірка малює для сторінки (integrations/og-images.mjs).
// Окремий файл без залежностей: його імпортують Layout, інтеграція збірки й перевірка SEO.

/** Папка з намальованими картинками в готовому сайті. */
export const OG_CARD_DIR = '/og/';
export const OG_CARD_WIDTH = 1200;
export const OG_CARD_HEIGHT = 630;

/**
 * Шлях сторінки → адреса її картинки: «/» → /og/index.png, «/granty/x/» → /og/granty/x.png.
 * @param {string} pagePath
 */
export function ogCardPath(pagePath) {
  const clean = pagePath.replace(/^\/+|\/+$/g, '');
  return `${OG_CARD_DIR}${clean || 'index'}.png`;
}

/** @param {string} imagePath шлях без домену */
export function isOgCardPath(imagePath) {
  return imagePath.startsWith(OG_CARD_DIR) && imagePath.endsWith('.png');
}
