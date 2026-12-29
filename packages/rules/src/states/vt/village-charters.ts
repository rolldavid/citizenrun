// The incorporated villages of Vermont whose charter in 24 V.S.A. Appendix names the day of the annual
// meeting: the day, and the offices the charter elects at that meeting every year. An office the charter
// fills another way (a treasurer the trustees appoint), or whose vote it does not put into every year, is
// not in `elects`. Not here, as the village may choose another day than the one its charter names:
// Alburgh (ch. 203), Derby Center (ch. 215), Derby Line (ch. 217), Jacksonville (ch. 227) and North Troy
// (ch. 253). Enosburg Falls (ch. 219) names no day: its trustees set it.
import { MONDAY, TUESDAY, WEDNESDAY } from '../../dates.ts';
import type { Weekday } from '../../dates.ts';

const APPENDIX = 'https://legislature.vermont.gov/statutes/section/24APPENDIX';

export type VillageCharter = {
  /** The section with the day, then the one with the offices. */
  readonly citation: string;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly month: number;
  readonly weekday: Weekday;
  readonly nth: 1 | 2 | 3 | 4;
  /** The template keys of the offices elected at every annual meeting, a part of the board included. */
  readonly elects: readonly string[];
};

export const VT_VILLAGE_CHARTERS: Readonly<Partial<Record<string, VillageCharter>>> = {
  'census:176562': {
    // Bellows Falls
    citation: '24 V.S.A. App. ch. 207, §§ 4, 5',
    sourceUrl: `${APPENDIX}/207/00004`,
    quote:
      'The annual meeting of said corporation shall be held within said Village on the third Tuesday in May of each year at the time and place designated by the Board of Trustees in its bylaws, for the election of officers and the transaction of other business',
    month: 5,
    weekday: TUESDAY,
    nth: 3,
    elects: ['village-trustees', 'village-presiding-officer', 'village-clerk', 'village-treasurer'],
  },
  'census:176552': {
    // Cambridge
    citation: '24 V.S.A. App. ch. 213, §§ 51, 21',
    sourceUrl: `${APPENDIX}/213/00051`,
    quote:
      'The annual meeting of the corporation for the choice of officers and for the transaction of any business specified in the warning of such meeting shall be held in the Village of Cambridge on the first Wednesday in May.',
    month: 5,
    weekday: WEDNESDAY,
    nth: 1,
    elects: [
      'village-trustees',
      'village-clerk',
      'village-treasurer',
      'village-collector-of-taxes',
    ],
  },
  'census:135933': {
    // Hyde Park
    citation: '24 V.S.A. App. ch. 225, §§ 2, 55',
    sourceUrl: `${APPENDIX}/225/00002`,
    quote:
      'An annual Village meeting for the consideration of the budget and other Village business shall be held on the first Tuesday of May',
    month: 5,
    weekday: TUESDAY,
    nth: 1,
    elects: ['village-presiding-officer'],
  },
  'census:176565': {
    // Ludlow
    citation: '24 V.S.A. App. ch. 235, §§ 111, 21',
    sourceUrl: `${APPENDIX}/235/00111`,
    quote:
      'The annual meeting of said corporation for the choice of officers and for the transaction of any business specified in the warning of such meeting shall be holden in the Village of Ludlow on the fourth Tuesday in March.',
    month: 3,
    weekday: TUESDAY,
    nth: 4,
    elects: ['village-clerk', 'village-treasurer', 'village-collector-of-taxes'],
  },
  'census:211881': {
    // Manchester
    citation: '24 V.S.A. App. ch. 239, §§ 5, 6',
    sourceUrl: `${APPENDIX}/239/00005`,
    quote:
      'The annual meetings of the Village shall be on the second Monday of July in each year at the place within the Village and at the hour as may be named in the warning therefor for the purpose of electing the officers hereinafter named',
    month: 7,
    weekday: MONDAY,
    nth: 2,
    elects: [
      'village-trustees',
      'village-presiding-officer',
      'village-clerk',
      'village-treasurer',
      'village-collector-of-taxes',
    ],
  },
  'census:191734': {
    // Morrisville
    citation: '24 V.S.A. App. ch. 245, §§ 13, 6',
    sourceUrl: `${APPENDIX}/245/00013`,
    quote:
      'The annual meeting of the Village for the election of officers and transaction of any other business specified in the warning of the meeting shall be held on the second Monday in April of each year',
    month: 4,
    weekday: MONDAY,
    nth: 2,
    elects: ['village-trustees', 'village-presiding-officer', 'village-clerk', 'village-treasurer'],
  },
  'census:135934': {
    // Newbury
    citation: '24 V.S.A. App. ch. 247, §§ 701, 401',
    sourceUrl: `${APPENDIX}/247/00701`,
    quote:
      'The annual meeting of said corporation for the election of officers and transaction of any other business specified in the warning of said meeting shall be held within the corporate limits on the fourth Tuesday of May of each year',
    month: 5,
    weekday: TUESDAY,
    nth: 4,
    elects: ['village-trustees', 'village-presiding-officer', 'village-clerk', 'village-treasurer'],
  },
  'census:176563': {
    // Newfane
    citation: '24 V.S.A. App. ch. 249, §§ 601, 201',
    sourceUrl: `${APPENDIX}/249/00601`,
    quote:
      'The annual meeting of said corporation for the choice of officers and for the transaction of any business specified in the warning of such meeting, shall be held in the Village of Newfane on the first Wednesday in May.',
    month: 5,
    weekday: WEDNESDAY,
    nth: 1,
    elects: [
      'village-trustees',
      'village-clerk',
      'village-treasurer',
      'village-collector-of-taxes',
    ],
  },
  'census:176541': {
    // North Bennington
    citation: '24 V.S.A. App. ch. 251, §§ 202, 203',
    sourceUrl: `${APPENDIX}/251/00202`,
    quote:
      'The annual meeting of the legal voters of the Village shall be held therein on the third Tuesday of March of each year',
    month: 3,
    weekday: TUESDAY,
    nth: 3,
    elects: ['village-trustees', 'village-presiding-officer', 'village-clerk', 'village-treasurer'],
  },
  'census:176558': {
    // Orleans
    citation: '24 V.S.A. App. ch. 261, §§ 4, 8',
    sourceUrl: `${APPENDIX}/261/00004`,
    quote:
      'The annual meeting of said Village shall be holden on the third Tuesday of March each year at such place within said Village and at such house as may be named and fixed in the warning thereof for the purpose of electing the officers of said Village',
    month: 3,
    weekday: TUESDAY,
    nth: 3,
    elects: [
      'village-trustees',
      'village-presiding-officer',
      'village-clerk',
      'village-treasurer',
      'village-collector-of-taxes',
    ],
  },
  'census:176559': {
    // Poultney
    citation: '24 V.S.A. App. ch. 269, §§ 1105, 302',
    sourceUrl: `${APPENDIX}/269/01105`,
    quote:
      'The annual meeting of the Village for the consideration of all matters to be voted upon shall be held on the second Tuesday in May',
    month: 5,
    weekday: TUESDAY,
    nth: 2,
    elects: ['village-trustees', 'village-presiding-officer', 'village-clerk', 'village-treasurer'],
  },
  'census:212985': {
    // Swanton
    citation: '24 V.S.A. App. ch. 279, §§ 3 to 6',
    sourceUrl: `${APPENDIX}/279/00003`,
    quote:
      'The annual meeting of the Village shall occur on the first Tuesday of March in each year.',
    month: 3,
    weekday: TUESDAY,
    nth: 1,
    elects: ['village-trustees', 'village-presiding-officer', 'village-clerk'],
  },
  'census:176555': {
    // Wells River
    citation: '24 V.S.A. App. ch. 285, §§ 5, 6',
    sourceUrl: `${APPENDIX}/285/00005`,
    quote: 'The annual meeting of the Village shall be held on the third Tuesday in March',
    month: 3,
    weekday: TUESDAY,
    nth: 3,
    elects: [
      'village-trustees',
      'village-presiding-officer',
      'village-clerk',
      'village-treasurer',
      'village-collector-of-taxes',
    ],
  },
  'census:176564': {
    // Westminster
    citation: '24 V.S.A. App. ch. 289, §§ 12, 4',
    sourceUrl: `${APPENDIX}/289/00012`,
    quote:
      'The annual meeting of the corporation for the selection of officers and for the transaction of any business specified in the warning of the meeting shall be held in the Village of Westminster on the first Tuesday in April in each year.',
    month: 4,
    weekday: TUESDAY,
    nth: 1,
    elects: ['village-clerk', 'village-treasurer', 'village-collector-of-taxes'],
  },
  'census:205556': {
    // Woodstock
    citation: '24 V.S.A. App. ch. 291, § 3',
    sourceUrl: `${APPENDIX}/291/00003`,
    quote:
      'A meeting of the inhabitants shall be held annually on the third Tuesday in March for the purpose of electing a Clerk, five trustees, a Treasurer, and a Collector of Taxes',
    month: 3,
    weekday: TUESDAY,
    nth: 3,
    elects: [
      'village-trustees',
      'village-clerk',
      'village-treasurer',
      'village-collector-of-taxes',
    ],
  },
};
