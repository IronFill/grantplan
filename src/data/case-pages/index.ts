import type { CasePage, CaseSlidesData } from './types';
import { bpla } from './bpla';
import { salonKrasy } from './salon-krasy';
import { ripak } from './ripak';
import { sto } from './sto';

// Усі кейси сайту. Порядок тут: порядок карток на головній і на /keisy/.
// Сторінки /case-…/ створює src/pages/[caseSlug].astro.
export const casePages = [bpla, salonKrasy, ripak, sto];

/** Слайди кейсу (обкладинка, кошторис, фінансовий план), якщо вони є на його
    сторінці. Їх показує сторінка кейсу, а кошторис і фінплан одного з кейсів
    ще й перший екран головної. */
export function slidesOf(page: CasePage): CaseSlidesData | undefined {
  for (const block of page.blocks) {
    if (block.type === 'slides') return block;
  }
  return undefined;
}
