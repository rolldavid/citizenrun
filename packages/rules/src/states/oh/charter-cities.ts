// The election years of the councils of Ohio's charter cities, by template key (D-894, D-923). A
// charter city's own charter sets its council in place of R.C. 731.01, so the template writes the
// council of each city of 145,000 or more people from its charter, and the schedule oh_city_charter
// gives each entry's contests only in the years a cited text names: Columbus's districts and its
// at-large seats as its charter's transition sections set them, and Cleveland's wards from the
// council's own statement of the 2025 election. A key the table does not list gets no contest, so
// its elections read "not known yet". The track set oh_city_charter gives no filing track: each
// charter sets its own petition and deadline, which no fixture of this module reproduces yet.
import type { Citation, IsoDate } from '../../types.ts';

export const OH_CITY_CHARTER = 'oh_city_charter';

const COLUMBUS_CHARTER_2026 =
  'https://vote.franklincountyohio.gov/getmedia/6ea104b7-9ca4-4f85-8712-40ca51d2d4e9/9-Full-Charter-Amendment-No-2';
const CLEVELAND_WARDS = 'https://www.clevelandcitycouncil.gov/ward-redistricting-information';

function cite(citation: string, sourceUrl: string, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

/** The Columbus charter as amended at the general election of 3 November 2026. */
const COLUMBUS_AMENDED: IsoDate = '2026-11-03';

const COLUMBUS_DISTRICTS_2027 = cite(
  'Columbus City Charter sec. 4-2',
  COLUMBUS_CHARTER_2026,
  'In addition to contests for districts 2, 5, 6, 8, and 9, at the primary election in 2027, candidates for council shall be nominated to represent two at-large council seats.',
  COLUMBUS_AMENDED,
);
const COLUMBUS_DISTRICTS_2029 = cite(
  'Columbus City Charter sec. 4-2',
  COLUMBUS_CHARTER_2026,
  'In addition to contests for districts 1, 3, 4, and 7, at the primary election in 2029, candidates for council shall be nominated to represent two additional at-large council seats.',
  COLUMBUS_AMENDED,
);
const CLEVELAND_2025 = cite(
  'Cleveland City Council, ward redistricting information',
  CLEVELAND_WARDS,
  'All Council seats will be up for election in the 2025 General Election.',
  '2025-11-04',
);

/** A text that names the first year a key is elected; the key is elected every `every` years after. */
export type CharterCycle = {
  readonly first: number;
  readonly every: number;
  /** True when the charter nominates at a nonpartisan primary on the regular primary day. */
  readonly primary: boolean;
  readonly citation: Citation;
};

function districts(
  prefix: string,
  numbers: readonly number[],
  cycle: CharterCycle,
): readonly (readonly [string, readonly CharterCycle[]])[] {
  return numbers.map((n) => [`${prefix}-${String(n)}`, [cycle]] as const);
}

/**
 * Template key to its cycles. Columbus's members serve four years (charter sec. 4) and are
 * nominated at a nonpartisan primary (sec. 41-3); its at-large seats are added two in 2027 and two
 * in 2029 (sec. 4-2), each pair then every four years. Cleveland's members serve four years and
 * were all elected in 2025; its charter's primary is not read, so none is given.
 */
export const CHARTER_KEY_CYCLES: ReadonlyMap<string, readonly CharterCycle[]> = new Map<
  string,
  readonly CharterCycle[]
>([
  ...districts('columbus-council-district', [2, 5, 6, 8, 9], {
    first: 2027,
    every: 4,
    primary: true,
    citation: COLUMBUS_DISTRICTS_2027,
  }),
  ...districts('columbus-council-district', [1, 3, 4, 7], {
    first: 2029,
    every: 4,
    primary: true,
    citation: COLUMBUS_DISTRICTS_2029,
  }),
  [
    'columbus-council-at-large',
    [
      { first: 2027, every: 4, primary: true, citation: COLUMBUS_DISTRICTS_2027 },
      { first: 2029, every: 4, primary: true, citation: COLUMBUS_DISTRICTS_2029 },
    ],
  ],
  ['cleveland-council-ward', [{ first: 2025, every: 4, primary: false, citation: CLEVELAND_2025 }]],
]);

/** The cycle that elects `templateKey` in `year`, or null when no cited text names that year. */
export function charterCycle(templateKey: string, year: number): CharterCycle | null {
  const cycles = CHARTER_KEY_CYCLES.get(templateKey) ?? [];
  return cycles.find((c) => year >= c.first && (year - c.first) % c.every === 0) ?? null;
}
