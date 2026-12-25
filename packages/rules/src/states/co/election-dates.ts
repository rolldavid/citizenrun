// Verified regular election dates for 271 of 273 Colorado municipalities from the
// Colorado Municipal League 2026 Municipal Directory (printed May 7, 2026, pp. 7-9),
// including charter/home-rule schedules and statutory towns that opted into November elections.
import { MONDAY, TUESDAY, addDays, nthWeekdayOfMonth } from '../../dates.ts';
import type { IsoDate } from '../../types.ts';

export type CoElectionDayRule =
  'first_tuesday' | 'tuesday_after_first_monday' | 'first_monday' | 'last_tuesday';

export type CoElectionYears = 'even' | 'odd' | 'each' | 'quadrennial_odd';

export type CoMunicipalElectionRule = {
  readonly municipality: string;
  readonly month: 1 | 3 | 4 | 5 | 6 | 11;
  readonly years: CoElectionYears;
  readonly dayRule: CoElectionDayRule;
  readonly municipalityClass: 'ST' | 'SC' | 'HRT' | 'HRC' | 'TC' | null;
  readonly effectiveFromYear?: number;
  readonly priorRule?: {
    readonly month: 4;
    readonly years: 'even';
    readonly dayRule: 'first_tuesday';
  };
  readonly noNovember2026Turnover?: true;
};

export const CML_DIRECTORY_URL =
  'https://www.cml.org/docs/default-source/municipal-directory/2026-municipal-directory.pdf';

/** Normalizes a Colorado municipality name for schedule lookup across directories and rosters. */
export function normalizeCoMunicipalityName(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[!.'’]/gu, '')
    .replace(/^(?:city\s+and\s+county\s+of|town\s+of\s+city\s+of|city\s+of|town\s+of)\s+/u, '')
    .replace(/\s+(?:city\s+and\s+county|city|town|municipality)$/u, '')
    .replace(/\bmt\b/u, 'mount')
    .replace(/\s+/gu, ' ')
    .trim();
}

function tuesdayAfterFirstMonday(year: number, month: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, month, MONDAY, 1), 1);
}

function lastTuesdayOfMonth(year: number, month: number): IsoDate {
  const nextMonthFirst =
    month === 12
      ? `${String(year + 1)}-01-01`
      : `${String(year)}-${String(month + 1).padStart(2, '0')}-01`;
  const lastDay = addDays(nextMonthFirst, -1);
  const [y, m, d] = lastDay.split('-').map(Number);
  const weekday = new Date(Date.UTC(y ?? year, (m ?? month) - 1, d ?? 1)).getUTCDay();
  const delta = (weekday - TUESDAY + 7) % 7;
  return addDays(lastDay, -delta);
}

function matchesYearCadence(years: CoElectionYears, year: number): boolean {
  if (years === 'each') return true;
  if (years === 'even') return year % 2 === 0;
  if (years === 'odd') return year % 2 === 1;
  // Denver holds quadrennial municipal general elections in 2019, 2023, 2027, 2031.
  return year % 4 === 3;
}

function computeDay(year: number, month: number, dayRule: CoElectionDayRule): IsoDate {
  switch (dayRule) {
    case 'first_tuesday':
      return nthWeekdayOfMonth(year, month, TUESDAY, 1);
    case 'tuesday_after_first_monday':
      return tuesdayAfterFirstMonday(year, month);
    case 'first_monday':
      return nthWeekdayOfMonth(year, month, MONDAY, 1);
    case 'last_tuesday':
      return lastTuesdayOfMonth(year, month);
  }
}

/** Computes the regular municipal election date for `rule` in `year`, or `null` if off-cycle. */
export function computeCoMunicipalElectionDate(
  rule: CoMunicipalElectionRule,
  year: number,
): IsoDate | null {
  if (rule.effectiveFromYear !== undefined && year < rule.effectiveFromYear) {
    if (rule.priorRule === undefined) return null;
    if (!matchesYearCadence(rule.priorRule.years, year)) return null;
    return computeDay(year, rule.priorRule.month, rule.priorRule.dayRule);
  }
  if (!matchesYearCadence(rule.years, year)) return null;
  return computeDay(year, rule.month, rule.dayRule);
}

const RAW_ENTRIES: readonly (readonly [string, CoMunicipalElectionRule])[] = [
  [
    'census:101369',
    {
      municipality: 'Brighton',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:101371',
    {
      municipality: 'Hooper',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101376',
    {
      municipality: 'Bow Mar',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101378',
    {
      municipality: 'Springfield',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101385',
    {
      municipality: 'Buena Vista',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101388',
    {
      municipality: 'Romeo',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101389',
    {
      municipality: 'Ordway',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101391',
    {
      municipality: 'Crawford',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101394',
    {
      municipality: 'Lone Tree',
      month: 5,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:101395',
    {
      municipality: 'Kiowa',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:101397',
    {
      municipality: 'Rockvale',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101398',
    {
      municipality: 'New Castle',
      month: 4,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:101399',
    {
      municipality: 'Central City',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:101400',
    {
      municipality: 'Crested Butte',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:101401',
    {
      municipality: 'Lake City',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101405',
    {
      municipality: 'Wheat Ridge',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:101406',
    {
      municipality: 'Seibert',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101409',
    {
      municipality: 'Fort Collins',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:101410',
    {
      municipality: 'Cokedale',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101411',
    {
      municipality: 'Genoa',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101413',
    {
      municipality: 'Fruita',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:101415',
    {
      municipality: 'Grand Junction',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:101416',
    {
      municipality: 'Dolores',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101419',
    {
      municipality: 'Nucla',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101421',
    {
      municipality: 'Log Lane Village',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101424',
    {
      municipality: 'Swink',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101430',
    {
      municipality: 'Julesburg',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101431',
    {
      municipality: 'Dillon',
      month: 4,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:101434',
    {
      municipality: 'Garden City',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101435',
    {
      municipality: 'Johnstown',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:101436',
    {
      municipality: 'Mead',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:101437',
    {
      municipality: 'Raymer',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123721',
    {
      municipality: 'Cherry Hills Village',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:123722',
    {
      municipality: 'Columbine Valley',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123723',
    {
      municipality: 'Walsh',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123724',
    {
      municipality: 'Lafayette',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:123725',
    {
      municipality: 'Salida',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:123726',
    {
      municipality: 'Georgetown',
      month: 4,
      years: 'odd',
      dayRule: 'first_monday',
      municipalityClass: 'TC',
    },
  ],
  [
    'census:123727',
    {
      municipality: 'La Jara',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123728',
    {
      municipality: 'Sanford',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:123729',
    {
      municipality: 'Orchard City',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123730',
    {
      municipality: 'Rico',
      month: 11,
      years: 'each',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:123731',
    {
      municipality: 'Larkspur',
      month: 4,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:123732',
    {
      municipality: 'Red Cliff',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123733',
    {
      municipality: 'Green Mountain Falls',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123734',
    {
      municipality: 'Palmer Lake',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123735',
    {
      municipality: 'Florence',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:123736',
    {
      municipality: 'Brookside',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123737',
    {
      municipality: 'Parachute',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:123738',
    {
      municipality: 'Granby',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123739',
    {
      municipality: 'Winter Park',
      month: 4,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:123740',
    {
      municipality: 'Marble',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123741',
    {
      municipality: 'La Veta',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123742',
    {
      municipality: 'Edgewater',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:123743',
    {
      municipality: 'Mountain View',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:123744',
    {
      municipality: 'Burlington',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:123745',
    {
      municipality: 'Stratton',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123746',
    {
      municipality: 'Berthoud',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123747',
    {
      municipality: 'Branson',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123748',
    {
      municipality: 'Hugo',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123749',
    {
      municipality: 'Iliff',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123750',
    {
      municipality: 'Creede',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123751',
    {
      municipality: 'Mancos',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123752',
    {
      municipality: 'Fowler',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123753',
    {
      municipality: 'Rocky Ford',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:123754',
    {
      municipality: 'Paoli',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123755',
    {
      municipality: 'Granada',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123756',
    {
      municipality: 'Bonanza City',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: null,
    },
  ],
  [
    'census:123757',
    {
      municipality: 'Center',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123758',
    {
      municipality: 'Mountain Village',
      month: 6,
      years: 'odd',
      dayRule: 'last_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:123759',
    {
      municipality: 'Silverthorne',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:123760',
    {
      municipality: 'Akron',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
      effectiveFromYear: 2028,
      priorRule: { month: 4, years: 'even', dayRule: 'first_tuesday' },
      noNovember2026Turnover: true,
    },
  ],
  [
    'census:123761',
    {
      municipality: 'Gilcrest',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123762',
    {
      municipality: 'La Salle',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123763',
    {
      municipality: 'Pierce',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:123764',
    {
      municipality: 'Severance',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:123765',
    {
      municipality: 'Wray',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:137625',
    {
      municipality: 'Foxfield',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161327',
    {
      municipality: 'Federal Heights',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161328',
    {
      municipality: 'Thornton',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161329',
    {
      municipality: 'Northglenn',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161330',
    {
      municipality: 'Alamosa',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161331',
    {
      municipality: 'Deer Trail',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161332',
    {
      municipality: 'Greenwood Village',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161333',
    {
      municipality: 'Littleton',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161334',
    {
      municipality: 'Campo',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161335',
    {
      municipality: 'Two Buttes',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161336',
    {
      municipality: 'Las Animas',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:161337',
    {
      municipality: 'Boulder',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161338',
    {
      municipality: 'Louisville',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161339',
    {
      municipality: 'Ward',
      month: 4,
      years: 'each',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161341',
    {
      municipality: 'Kit Carson',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161342',
    {
      municipality: 'Empire',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161343',
    {
      municipality: 'Silver Plume',
      month: 4,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161344',
    {
      municipality: 'Antonito',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161345',
    {
      municipality: 'Manassa',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161346',
    {
      municipality: 'Blanca',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161347',
    {
      municipality: 'San Luis',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161348',
    {
      municipality: 'Crowley',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161349',
    {
      municipality: 'Olney Springs',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161350',
    {
      municipality: 'Silver Cliff',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161351',
    {
      municipality: 'Westcliffe',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161352',
    {
      municipality: 'Delta',
      month: 4,
      years: 'each',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161353',
    {
      municipality: 'Hotchkiss',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161354',
    {
      municipality: 'Dove Creek',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161355',
    {
      municipality: 'Castle Rock',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161356',
    {
      municipality: 'Parker',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161357',
    {
      municipality: 'Gypsum',
      month: 4,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161358',
    {
      municipality: 'Minturn',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161359',
    {
      municipality: 'Avon',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161360',
    {
      municipality: 'Vail',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161361',
    {
      municipality: 'Simla',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161362',
    {
      municipality: 'Colorado Springs',
      month: 4,
      years: 'odd',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161363',
    {
      municipality: 'Manitou Springs',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161364',
    {
      municipality: 'Coal Creek',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161365',
    {
      municipality: 'Williamsburg',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161366',
    {
      municipality: 'Carbondale',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161367',
    {
      municipality: 'Glenwood Springs',
      month: 4,
      years: 'odd',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161368',
    {
      municipality: 'Silt',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161369',
    {
      municipality: 'Hot Sulphur Springs',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161370',
    {
      municipality: 'Kremmling',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161371',
    {
      municipality: 'Gunnison',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161372',
    {
      municipality: 'Mt. Crested Butte',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161373',
    {
      municipality: 'Walsenburg',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:161374',
    {
      municipality: 'Arvada',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161375',
    {
      municipality: 'Lakeside',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161376',
    {
      municipality: 'Lakewood',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161377',
    {
      municipality: 'Haswell',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161378',
    {
      municipality: 'Sheridan Lake',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161379',
    {
      municipality: 'Bethune',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161380',
    {
      municipality: 'Flagler',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161381',
    {
      municipality: 'Vona',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161382',
    {
      municipality: 'Leadville',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:161383',
    {
      municipality: 'Durango',
      month: 4,
      years: 'odd',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161384',
    {
      municipality: 'Ignacio',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161385',
    {
      municipality: 'Timnath',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
      effectiveFromYear: 2028,
      priorRule: { month: 4, years: 'even', dayRule: 'first_tuesday' },
      noNovember2026Turnover: true,
    },
  ],
  [
    'census:161386',
    {
      municipality: 'Wellington',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161387',
    {
      municipality: 'Aguilar',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161388',
    {
      municipality: 'Starkville',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161389',
    {
      municipality: 'Trinidad',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161390',
    {
      municipality: 'Arriba',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161391',
    {
      municipality: 'Limon',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161392',
    {
      municipality: 'Crook',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161393',
    {
      municipality: 'Merino',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161394',
    {
      municipality: 'Peetz',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161395',
    {
      municipality: 'Collbran',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161396',
    {
      municipality: 'De Beque',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161397',
    {
      municipality: 'Craig',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161398',
    {
      municipality: 'Montrose',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161399',
    {
      municipality: 'Fort Morgan',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161400',
    {
      municipality: 'Manzanola',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161401',
    {
      municipality: 'Ouray',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161402',
    {
      municipality: 'Haxtun',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161403',
    {
      municipality: 'Aspen',
      month: 3,
      years: 'odd',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161404',
    {
      municipality: 'Holly',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161405',
    {
      municipality: 'Lamar',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161406',
    {
      municipality: 'Rye',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161407',
    {
      municipality: 'Rangely',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161408',
    {
      municipality: 'South Fork',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161409',
    {
      municipality: 'Hayden',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161410',
    {
      municipality: 'Oak Creek',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161411',
    {
      municipality: 'Crestone',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161412',
    {
      municipality: 'Moffat',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161413',
    {
      municipality: 'Saguache',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161414',
    {
      municipality: 'Sawpit',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161415',
    {
      municipality: 'Telluride',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161416',
    {
      municipality: 'Ophir',
      month: 1,
      years: 'each',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161417',
    {
      municipality: 'Sedgwick',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161418',
    {
      municipality: 'Breckenridge',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161419',
    {
      municipality: 'Montezuma',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161420',
    {
      municipality: 'Blue River',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161421',
    {
      municipality: 'Cripple Creek',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:161422',
    {
      municipality: 'Victor',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:161423',
    {
      municipality: 'Otis',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161424',
    {
      municipality: 'Ault',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161425',
    {
      municipality: 'Erie',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:161426',
    {
      municipality: 'Evans',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:161427',
    {
      municipality: 'Fort Lupton',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:161428',
    {
      municipality: 'Grover',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161429',
    {
      municipality: 'Keenesburg',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161431',
    {
      municipality: 'Kersey',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:161433',
    {
      municipality: 'Windsor',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:184578',
    {
      municipality: 'Jamestown',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:184579',
    {
      municipality: 'Nederland',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:184580',
    {
      municipality: 'Idaho Springs',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:184581',
    {
      municipality: 'Paonia',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:184584',
    {
      municipality: 'Ramah',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:184587',
    {
      municipality: 'Golden',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:184588',
    {
      municipality: 'Bayfield',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:184590',
    {
      municipality: 'Fleming',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:184595',
    {
      municipality: 'Fairplay',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:184599',
    {
      municipality: 'Norwood',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:184600',
    {
      municipality: 'Dacono',
      month: 11,
      years: 'each',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:189728',
    {
      municipality: 'Lyons',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:189729',
    {
      municipality: 'Sugar City',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:189730',
    {
      municipality: 'Black Hawk',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:189731',
    {
      municipality: 'Eads',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:189732',
    {
      municipality: 'Kim',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:189733',
    {
      municipality: 'Boone',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:189734',
    {
      municipality: 'Ovid',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:193121',
    {
      municipality: 'Bennett',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:193123',
    {
      municipality: 'Fraser',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:193124',
    {
      municipality: 'Cheraw',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:193125',
    {
      municipality: 'Holyoke',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:193126',
    {
      municipality: 'Meeker',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:193127',
    {
      municipality: 'Frederick',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
      noNovember2026Turnover: true,
    },
  ],
  [
    'census:193128',
    {
      municipality: 'Nunn',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:193129',
    {
      municipality: 'Yuma',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:194466',
    {
      municipality: 'La Junta',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:194644',
    {
      municipality: 'Aurora',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:194645',
    {
      municipality: 'Basalt',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:194647',
    {
      municipality: 'Denver',
      month: 4,
      years: 'quadrennial_odd',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:194648',
    {
      municipality: 'Estes Park',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:194649',
    {
      municipality: 'Fountain',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:194650',
    {
      municipality: 'Glendale',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:194651',
    {
      municipality: 'Longmont',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:194652',
    {
      municipality: 'Loveland',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:194653',
    {
      municipality: 'Morrison',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:194654',
    {
      municipality: 'Pueblo',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:194655',
    {
      municipality: 'Silverton',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:194656',
    {
      municipality: 'Steamboat Springs',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:196483',
    {
      municipality: 'Broomfield',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:201502',
    {
      municipality: 'Eagle',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:201503',
    {
      municipality: 'Del Norte',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:201504',
    {
      municipality: 'Yampa',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:201505',
    {
      municipality: 'Woodland Park',
      month: 4,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:201506',
    {
      municipality: 'Eckley',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:204113',
    {
      municipality: 'Commerce City',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:204114',
    {
      municipality: 'Sheridan',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:204115',
    {
      municipality: 'Pritchett',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:204116',
    {
      municipality: 'Poncha Springs',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:204117',
    {
      municipality: 'Cedaredge',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:204118',
    {
      municipality: 'Sterling',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:204119',
    {
      municipality: 'Dinosaur',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:204120',
    {
      municipality: 'Olathe',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:204121',
    {
      municipality: 'Hillrose',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:204122',
    {
      municipality: 'Alma',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:204123',
    {
      municipality: 'Wiley',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:204124',
    {
      municipality: 'Monte Vista',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:204125',
    {
      municipality: 'Frisco',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:204126',
    {
      municipality: 'Eaton',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
      noNovember2026Turnover: true,
    },
  ],
  [
    'census:204127',
    {
      municipality: 'Hudson',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:207617',
    {
      municipality: 'Englewood',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:207618',
    {
      municipality: 'Pagosa Springs',
      month: 4,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:207619',
    {
      municipality: 'Vilas',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207620',
    {
      municipality: 'Superior',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:207621',
    {
      municipality: 'Cheyenne Wells',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207622',
    {
      municipality: 'Monument',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:207623',
    {
      municipality: 'Cañon City',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:207624',
    {
      municipality: 'Rifle',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:207625',
    {
      municipality: 'Grand Lake',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207626',
    {
      municipality: 'Pitkin',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207627',
    {
      municipality: 'Walden',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207628',
    {
      municipality: 'Palisade',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207629',
    {
      municipality: 'Cortez',
      month: 4,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:207630',
    {
      municipality: 'Naturita',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207631',
    {
      municipality: 'Brush',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'SC',
    },
  ],
  [
    'census:207632',
    {
      municipality: 'Wiggins',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207633',
    {
      municipality: 'Ridgway',
      month: 4,
      years: 'each',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:207634',
    {
      municipality: 'Snowmass Village',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRT',
    },
  ],
  [
    'census:207635',
    {
      municipality: 'Greeley',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:207636',
    {
      municipality: 'Milliken',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207637',
    {
      municipality: 'Platteville',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:207638',
    {
      municipality: 'Lochbuie',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:211654',
    {
      municipality: 'Westminster',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:211655',
    {
      municipality: 'Elizabeth',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:211656',
    {
      municipality: 'Firestone',
      month: 11,
      years: 'even',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:211985',
    {
      municipality: 'Calhan',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'ST',
    },
  ],
  [
    'census:212209',
    {
      municipality: 'Centennial',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:225518',
    {
      municipality: 'Castle Pines',
      month: 11,
      years: 'odd',
      dayRule: 'tuesday_after_first_monday',
      municipalityClass: 'HRC',
    },
  ],
  [
    'census:252743',
    {
      municipality: 'Keystone',
      month: 4,
      years: 'even',
      dayRule: 'first_tuesday',
      municipalityClass: 'HRT',
    },
  ],
];

/** Regular election schedule rules for 271 Colorado municipalities, keyed by `census:<pid6>`. */
export const CO_MUNICIPAL_ELECTION_DATES: ReadonlyMap<string, CoMunicipalElectionRule> = new Map(
  RAW_ENTRIES,
);

/** Regular election schedule rules for 271 Colorado municipalities, keyed by normalized name. */
export const CO_MUNICIPAL_ELECTION_DATES_BY_NAME: ReadonlyMap<string, CoMunicipalElectionRule> =
  new Map(RAW_ENTRIES.map(([, rule]) => [normalizeCoMunicipalityName(rule.municipality), rule]));
