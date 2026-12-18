import { bpla } from './bpla';
import { salonKrasy } from './salon-krasy';
import { ripak } from './ripak';
import { sto } from './sto';

// Усі кейси сайту. Порядок тут: порядок карток на головній і на /keisy/.
// Сторінки /case-…/ створює src/pages/[caseSlug].astro.
export const casePages = [bpla, salonKrasy, ripak, sto];
