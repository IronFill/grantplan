// Дані сторінки кейсу. Сторінку з них збирає один шаблон:
// src/components/case/CasePage.astro (секції: CaseBlock.astro).
// Новий кейс: файл із даними в цій теці та рядок у index.ts.

export interface CaseStat {
  value: string;
  label: string;
}

export interface CasePhoto {
  src: string;
  alt: string;
  caption: string;
}

/** Рядок кошторису: сума числом, у гривні її форматує шаблон. */
export interface CaseMoneyRow {
  item: string;
  sum: number;
}

/** Слайди презентації (компонент CaseSlides). */
export interface CaseSlidesData {
  cover: { title: string; subtitle: string; stats: CaseStat[] };
  estimate: { eyebrow: string; totalLabel: string; rows: CaseMoneyRow[]; note: string };
  finance: {
    eyebrow: string;
    title: string;
    /** Що відкладено по стовпчиках, з одиницею: «Дохід за рік, ₴». */
    measure: string;
    /** value: число для висоти стовпчика, text: підпис, як у презентації. */
    bars: { label: string; value: number; text: string }[];
    stats: CaseStat[];
    note: string;
  };
}

interface BlockBase {
  /** Фон секції. Не задано: секції чергуються (сіра, біла, сіра…),
      рахуючи від попередньої. */
  alt?: boolean;
}

export type CaseBlock =
  /** Три слайди: обкладинка, кошторис, фінансовий план. */
  | ({ type: 'slides' } & CaseSlidesData)
  /** Дві картки: проблема і мета. */
  | (BlockBase & { type: 'problemGoal'; problem: string; goal: string })
  /** Картки «назва, опис, ціна»: продукти чи напрями роботи. */
  | (BlockBase & {
      type: 'offers';
      title: string;
      lead: string;
      items: { name: string; desc: string; price: string }[];
      footnote: string;
    })
  /** Таблиця кошторису з підсумком. Підсумок рахує шаблон. */
  | (BlockBase & {
      type: 'estimate';
      title: string;
      lead: string;
      /** Підпис таблиці для скринрідера. */
      tableLabel: string;
      columns: [string, string];
      rows: CaseMoneyRow[];
      totalLabel: string;
      note?: string;
      /** Примітка зі знаком уваги. */
      warning?: string;
    })
  /** Три картки із сумами: джерела фінансування. */
  | (BlockBase & {
      type: 'amounts';
      title: string;
      lead: string;
      items: { label: string; value: string; note: string }[];
      /** Рядок із галочкою під картками. */
      summary?: string;
      note?: string;
    })
  /** Три плитки фінансових показників. */
  | (BlockBase & {
      type: 'figures';
      title: string;
      lead?: string;
      /** Застереження під заголовком замість звичайного підзаголовка. */
      disclaimer?: string;
      items: CaseStat[];
      note?: string;
    })
  /** Порівняльна таблиця на три колонки, останній рядок підсумковий. */
  | (BlockBase & {
      type: 'compare';
      title: string;
      lead: string;
      tableLabel: string;
      columns: [string, string, string];
      rows: [string, string, string][];
      note: string;
    })
  /** Прайс: послуга, ціна тут, ціна в мережі. */
  | (BlockBase & {
      type: 'prices';
      title: string;
      lead: string;
      tableLabel: string;
      columns: [string, string, string];
      rows: { service: string; price: number; network: number }[];
      note: string;
    })
  /** Пронумеровані етапи запуску. */
  | (BlockBase & { type: 'steps'; title: string; items: { title: string; text: string }[] })
  /** Список із галочками. */
  | (BlockBase & { type: 'checks'; title: string; items: string[] })
  /** Картки ризиків. */
  | (BlockBase & { type: 'risks'; title: string; lead: string; items: { title: string; text: string }[] })
  /** Картки з іконкою: що знайшов аудит. */
  | (BlockBase & {
      type: 'findings';
      title: string;
      lead: string;
      items: { icon: string; title: string; text: string }[];
    })
  /** Позиції із сумою праворуч: чого бракувало. */
  | (BlockBase & {
      type: 'missing';
      title: string;
      lead: string;
      items: (CaseMoneyRow & { note: string })[];
      note: string;
    });

export interface CasePage {
  /** Адреса сторінки без скісних рисок: 'case-bpla' → /case-bpla/. */
  slug: string;
  seo: { title: string; description: string };
  /** Картка кейсу на головній і на /keisy/. */
  card: { title: string; pitch: string; stats: CaseStat[] };
  hero: {
    /** Заголовок із трьох частин: середня виділена кольором. */
    title: { before: string; accent: string; after?: string };
    lead: string;
  };
  facts: { label: string; value: string; icon: string }[];
  photos: {
    items: CasePhoto[];
    /** Вертикальні фото (3:4). За замовчуванням горизонтальні (4:3). */
    portrait?: boolean;
    note: string;
  };
  blocks: CaseBlock[];
}
