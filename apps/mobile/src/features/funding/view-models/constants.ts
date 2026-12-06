export const SHOW_ALL_PAGE_SIZE = 25; // E-FND-02
export const FUNDING_GROUPS = ['campaign', 'earmarked', 'others', 'leadership', 'jfc'] as const; // L-money-channels
export const METHOD_HREF = '/how-we-count#money'; // SCR-how-we-count
export const NOT_SHOWN_HREF = '/how-we-count#not-shown'; // SCR-how-we-count
/** The FEC committee id a committee page is read by (E-FND-03). */
export const FEC_COMMITTEE_ID = /^C\d{8}$/;
/** The periods E-FND-01 accepts as `cycle` (E-FND-01). */
export const CYCLE_MIN = 2000;
export const CYCLE_MAX = 2100;
