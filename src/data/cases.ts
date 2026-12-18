// Картки кейсів: вітрина на головній (CasesTeaser), перший екран (Hero)
// і список на /keisy/. Дані беруться з повних розборів у case-pages/,
// тож картка і сторінка кейсу не розходяться.
import { casePages } from './case-pages';

export const cases = casePages.map((page) => ({ slug: page.slug, ...page.card }));
