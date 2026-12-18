// ============================================================
//  ЦЕНТРАЛЬНИЙ КОНФІГ — замініть плейсхолдери перед деплоєм.
//  Пошук: [PHONE], [TG_LINK] тощо (див. README, розділ «Плейсхолдери»).
// ============================================================

export const site = {
  brand: 'ГрантПлан',
  city: 'Харків',
  // Телефон у форматі +380XXXXXXXXX (без пробілів для tel:)
  phone: '+380930963393',
  phoneDisplay: '+380 93 096 33 93',
  // Месенджери (WhatsApp і Viber — на цьому ж номері)
  telegram: 'https://t.me/grantplan_ua',
  viber: 'viber://chat?number=%2B380930963393',
  whatsapp: 'https://wa.me/380930963393',
  // Основний домен (для canonical / OG). Дублює astro.config.mjs site.
  url: 'https://grantplan.com.ua',
  email: 'grantplan@ukr.net',
} as const;

// Реквізити виконавця. Стаття 7 Закону «Про електронну комерцію» вимагає,
// щоб продавець послуг розкривав повне найменування та місцезнаходження.
// Поки поля порожні, сайт їх просто не показує (замість «[ПІБ]» у футері),
// але юридично їх треба заповнити до прийому оплат:
//   legalName — напр. 'ФОП Прізвище Ім’я По батькові'
//   taxId     — РНОКПП або ЄДРПОУ
//   address   — місцезнаходження (місто, вулиця, індекс)
export const legalEntity = {
  legalName: '',
  taxId: '',
  address: '',
} as const;

/** Чи заповнені реквізити виконавця — керує показом юридичного блоку. */
export const hasLegalEntity = Boolean(legalEntity.legalName);

// Навігація сайту: п'ять розділів. Той самий масив малює шапку (випадні списки
// від 1024px), мобільне меню та футер, тож карта сайту всюди однакова.
// Головній більше не треба бути змістом: з будь-якої сторінки видно весь сайт.
export interface NavLink { label: string; href: string }
export interface NavGroup { label: string; href: string; icon: string; links: NavLink[] }

export const navGroups: NavGroup[] = [
  {
    label: 'Послуги і ціни', href: '/poslugy/', icon: 'wallet',
    links: [
      { label: 'Тарифи і склад робіт', href: '/poslugy/' },
      { label: 'Умови співпраці: «Бізнес-план»', href: '/umovy-spivpratsi-biznes-plan/' },
      { label: 'Умови співпраці: «Під ключ»', href: '/umovy-spivpratsi-pid-kluch/' },
    ],
  },
  {
    label: 'Гранти', href: '/umovy-prohramy/', icon: 'landmark',
    links: [
      { label: 'Умови «Власної справи»', href: '/umovy-prohramy/' },
      { label: 'Каталог грантів і підтримки', href: '/granty/' },
      { label: 'Для агробізнесу', href: '/grant/agrobiznes/' },
      { label: 'Ветеранам', href: '/grant/veteranam/' },
      { label: 'Молоді 18–25', href: '/grant/molod/' },
      { label: 'Повторний грант', href: '/grant/povtorny/' },
    ],
  },
  {
    label: 'Кейси', href: '/keisy/', icon: 'file-text',
    links: [
      { label: 'Усі кейси', href: '/keisy/' },
      { label: 'Майстерня для БпЛА', href: '/case-bpla/' },
      { label: 'Салон краси', href: '/case-salon-krasy/' },
      { label: 'Озимий ріпак, 30 га', href: '/case-ripak/' },
      { label: 'СТО у власному гаражі', href: '/case-sto/' },
    ],
  },
  {
    label: 'Матеріали', href: '/instrumenty/', icon: 'target',
    links: [
      { label: 'Інструменти: тест, калькулятор, чек-лист', href: '/instrumenty/' },
      { label: 'Причини відмов', href: '/prychyny-vidmov/' },
      { label: 'Питання на співбесіді', href: '/spivbesida/' },
      { label: 'Що буде після гранту', href: '/pislya-hrantu/' },
      { label: 'Блог і відео', href: '/blog/' },
      { label: 'Питання і відповіді', href: '/pytannia/' },
    ],
  },
  {
    label: 'Про нас', href: '/pro-nas/', icon: 'users',
    links: [
      { label: 'Команда', href: '/pro-nas/' },
      { label: 'Відгуки', href: '/vidhuky/' },
    ],
  },
];
