// Louisiana governor special-election proclamations (`gov.louisiana.gov/assets/<year>-Proclamations/<n>-JML-<year>-Proclamation.pdf`).
//
// Parses numbered proclamation text (skipping non-election holiday proclamations and isolating
// dates after the primary clause so historical vacancy dates are never mistaken for election days)
// and carries the 27 verified 2026 gubernatorial special-election proclamations (31 seats) called
// for 17 April 2027 (qualifying 13–15 January 2027) and 9 October 2027 (qualifying 3–5 August 2027).
import { SpecialElectionEntrySchema } from '../lib/data-files.ts';
import type { SpecialElectionEntry } from '../lib/data-files.ts';

export type LaSpecialProclamation = {
  readonly number: number;
  readonly proclamationYear: number;
  readonly officeAndPlace: string;
  readonly officeTypeId:
    'trial-judge' | 'city-council' | 'mayor' | 'city-officer' | 'county-row-other';
  readonly jurisdictionName: string;
  readonly jurisdictionKind: 'county' | 'city';
  readonly seatLabel: string | null;
  readonly seats: number;
  readonly qualifyingOpens: string;
  readonly qualifyingCloses: string;
  readonly primaryDate: string;
  readonly generalDate: string | null;
  readonly sourceUrl: string;
};

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

const MONTH_DATE_RE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(202\d)\b/giu;

function extractDates(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of text.matchAll(MONTH_DATE_RE)) {
    const month = MONTHS[(match[1] ?? '').toLowerCase()];
    const day = (match[2] ?? '').padStart(2, '0');
    const year = match[3] ?? '';
    if (month !== undefined) {
      const iso = `${year}-${month}-${day}`;
      if (!seen.has(iso)) {
        seen.add(iso);
        out.push(iso);
      }
    }
  }
  return out;
}

/** Counts seats named in a proclamation heading (e.g. `TWO ALDERMEN`, `2 COUNCILMEMBERS`, `DISTRICTS 4, 5, & 6`). */
export function parseLaProclamationSeats(heading: string): number {
  const numeric = /^\s*(\d+)\s+(?:ALDERM[AE]N|COUNCILMEMBERS?)\b/iu.exec(heading);
  if (numeric?.[1] !== undefined) {
    return Number(numeric[1]);
  }
  if (/^\s*TWO\s+(?:ALDERM[AE]N|COUNCILMEMBERS?)\b/iu.test(heading)) {
    return 2;
  }
  if (/^\s*THREE\s+(?:ALDERM[AE]N|COUNCILMEMBERS?)\b/iu.test(heading)) {
    return 3;
  }
  const multiDist = /\bDISTRICTS\s+(\d+(?:\s*,\s*\d+)*(?:\s*,?\s*(?:&|AND)\s*\d+))/iu.exec(heading);
  if (multiDist?.[1] !== undefined) {
    const nums = multiDist[1].match(/\d+/gu);
    if (nums !== null && nums.length > 1) {
      return nums.length;
    }
  }
  return 1;
}

export type ParsedLaProclamation = {
  readonly number: number;
  readonly proclamationYear: number;
  readonly officeAndPlace: string;
  readonly seats: number;
  readonly qualifyingOpens: string;
  readonly qualifyingCloses: string;
  readonly primaryDate: string;
  readonly generalDate: string | null;
  readonly sourceUrl: string;
};

/**
 * Parses extracted text from one Louisiana gubernatorial proclamation PDF.
 * Returns `null` for non-election proclamations (e.g. state holidays) or incomplete text.
 * Isolates election dates from the primary/general clauses so prior vacancy dates (such as
 * Clinton's July 2026 vacancy notice) are never read as the election date.
 */
export function parseLaProclamationText(
  rawText: string,
  sourceUrl: string,
): ParsedLaProclamation | null {
  const text = rawText.replace(/\s+/gu, ' ').trim();
  const numMatch = /\bNUMBER\s+(\d+)\s+JML\s+(\d{4})\b/iu.exec(text);
  if (!numMatch?.[1] || !numMatch[2]) {
    return null;
  }
  const headingMatch = /\bSPECIAL\s+ELECTION\s*[-–—]?\s*(.+?)\s+WHEREAS\b/iu.exec(text);
  if (!headingMatch?.[1]) {
    return null;
  }
  const officeAndPlace = headingMatch[1].trim();
  const qualClause = /\bqualify(?:ing)?\b[^.]*?\b(?:from|on|beginning)\b([^.]*)/iu.exec(text);
  const qualDates = qualClause ? extractDates(qualClause[0]) : [];
  const primaryIdx = text.search(/\bprimary\s+election\b/iu);
  const electionDates = primaryIdx >= 0 ? extractDates(text.slice(primaryIdx)) : [];
  const allDates = extractDates(text);

  const primaryDate = electionDates[0] ?? null;
  const generalDate = electionDates[1] ?? null;
  let qualifyingOpens = qualDates[0] ?? null;
  let qualifyingCloses = qualDates[1] ?? null;

  if ((qualifyingOpens === null || qualifyingCloses === null) && primaryDate !== null) {
    const beforePrimary = allDates.filter((d) => d < primaryDate);
    if (beforePrimary.length >= 2) {
      qualifyingOpens = beforePrimary[beforePrimary.length - 2] ?? null;
      qualifyingCloses = beforePrimary[beforePrimary.length - 1] ?? null;
    }
  }

  if (primaryDate === null || qualifyingOpens === null || qualifyingCloses === null) {
    return null;
  }
  return {
    number: Number(numMatch[1]),
    proclamationYear: Number(numMatch[2]),
    officeAndPlace,
    seats: parseLaProclamationSeats(officeAndPlace),
    qualifyingOpens,
    qualifyingCloses,
    primaryDate,
    generalDate,
    sourceUrl,
  };
}

function procUrl(number: number, year: number = 2026): string {
  return `https://gov.louisiana.gov/assets/${String(year)}-Proclamations/${String(number)}-JML-${String(year)}-Proclamation.pdf`;
}

/**
 * The 27 verified 2026 Louisiana governor special-election proclamations (orders 12 through 38,
 * 31 seats total): 13 voting on 17 April 2027 (qualifying 13–15 January 2027) and 14 voting on
 * 9 October 2027 (qualifying 3–5 August 2027).
 */
export const LA_2026_SPECIAL_PROCLAMATIONS: readonly LaSpecialProclamation[] = [
  {
    number: 12,
    proclamationYear: 2026,
    officeAndPlace: 'ALDERMAN, TOWN OF CLINTON, PARISH OF EAST FELICIANA',
    officeTypeId: 'city-council',
    jurisdictionName: 'Clinton town',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(12),
  },
  {
    number: 13,
    proclamationYear: 2026,
    officeAndPlace: 'JUSTICE OF THE PEACE, PARISH OF ALLEN',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Allen Parish',
    jurisdictionKind: 'county',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(13),
  },
  {
    number: 14,
    proclamationYear: 2026,
    officeAndPlace:
      'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE WARD 2, OIL CITY DIST., PARISH OF CADDO',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Caddo Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 2 Oil City Dist',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(14),
  },
  {
    number: 15,
    proclamationYear: 2026,
    officeAndPlace: 'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE WARD 5, PARISH OF CAMERON',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Cameron Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 5',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(15),
  },
  {
    number: 16,
    proclamationYear: 2026,
    officeAndPlace: 'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE WARD 5, PARISH OF JEFFERSON DAVIS',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Jefferson Davis Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 5',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(16),
  },
  {
    number: 17,
    proclamationYear: 2026,
    officeAndPlace: 'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE WARD 6, PARISH OF JEFFERSON DAVIS',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Jefferson Davis Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 6',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(17),
  },
  {
    number: 18,
    proclamationYear: 2026,
    officeAndPlace: 'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE WARD 7, PARISH OF PLAQUEMINES',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Plaquemines Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 7',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(18),
  },
  {
    number: 19,
    proclamationYear: 2026,
    officeAndPlace:
      'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE WARD 3, 2ND JUST. COURT, PARISH OF RAPIDES',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Rapides Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 3 2nd Justice Court',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(19),
  },
  {
    number: 20,
    proclamationYear: 2026,
    officeAndPlace: 'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE WARD 1, PARISH OF RICHLAND',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Richland Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 1',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(20),
  },
  {
    number: 21,
    proclamationYear: 2026,
    officeAndPlace: 'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE DISTRICT 1, PARISH OF WEBSTER',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Webster Parish',
    jurisdictionKind: 'county',
    seatLabel: 'District 1',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(21),
  },
  {
    number: 22,
    proclamationYear: 2026,
    officeAndPlace: 'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE DISTRICT 5, PARISH OF WEST CARROLL',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'West Carroll Parish',
    jurisdictionKind: 'county',
    seatLabel: 'District 5',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(22),
  },
  {
    number: 23,
    proclamationYear: 2026,
    officeAndPlace: 'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE WARD 6, PARISH OF WINN',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Winn Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 6',
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(23),
  },
  {
    number: 24,
    proclamationYear: 2026,
    officeAndPlace: 'CITY JUDGE, CITY COURT, CITY OF JEANERETTE, PARISH OF IBERIA',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Jeanerette city',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: null,
    sourceUrl: procUrl(24),
  },
  {
    number: 25,
    proclamationYear: 2026,
    officeAndPlace: 'CHIEF OF POLICE, VILLAGE OF LUCKY, PARISH OF BIENVILLE',
    officeTypeId: 'city-officer',
    jurisdictionName: 'Lucky village',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(25),
  },
  {
    number: 26,
    proclamationYear: 2026,
    officeAndPlace: 'TWO ALDERMEN, VILLAGE OF LUCKY, PARISH OF BIENVILLE',
    officeTypeId: 'city-council',
    jurisdictionName: 'Lucky village',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 2,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(26),
  },
  {
    number: 27,
    proclamationYear: 2026,
    officeAndPlace:
      'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE DISTRICTS 4, 5, & 6, PARISH OF MADISON',
    officeTypeId: 'trial-judge',
    jurisdictionName: 'Madison Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Districts 4 5 and 6',
    seats: 3,
    qualifyingOpens: '2027-01-13',
    qualifyingCloses: '2027-01-15',
    primaryDate: '2027-04-17',
    generalDate: '2027-05-29',
    sourceUrl: procUrl(27),
  },
  {
    number: 28,
    proclamationYear: 2026,
    officeAndPlace: 'CONSTABLE, JUSTICE OF THE PEACE DISTRICT 1, PARISH OF WEBSTER',
    officeTypeId: 'county-row-other',
    jurisdictionName: 'Webster Parish',
    jurisdictionKind: 'county',
    seatLabel: 'District 1',
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(28),
  },
  {
    number: 29,
    proclamationYear: 2026,
    officeAndPlace: 'ALDERMAN, TOWN OF MERRYVILLE, PARISH OF BEAUREGARD',
    officeTypeId: 'city-council',
    jurisdictionName: 'Merryville town',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(29),
  },
  {
    number: 30,
    proclamationYear: 2026,
    officeAndPlace: 'CONSTABLE, JUSTICE OF THE PEACE WARD 3, PARISH OF AVOYELLES',
    officeTypeId: 'county-row-other',
    jurisdictionName: 'Avoyelles Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 3',
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(30),
  },
  {
    number: 31,
    proclamationYear: 2026,
    officeAndPlace: 'CONSTABLE, JUSTICE OF THE PEACE DISTRICT 6, PARISH OF FRANKLIN',
    officeTypeId: 'county-row-other',
    jurisdictionName: 'Franklin Parish',
    jurisdictionKind: 'county',
    seatLabel: 'District 6',
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(31),
  },
  {
    number: 32,
    proclamationYear: 2026,
    officeAndPlace: 'CONSTABLE, JUSTICE OF THE PEACE WARD 3, PARISH OF JEFFERSON DAVIS',
    officeTypeId: 'county-row-other',
    jurisdictionName: 'Jefferson Davis Parish',
    jurisdictionKind: 'county',
    seatLabel: 'Ward 3',
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(32),
  },
  {
    number: 33,
    proclamationYear: 2026,
    officeAndPlace: 'ALDERMAN, VILLAGE OF LILLIE, PARISH OF UNION',
    officeTypeId: 'city-council',
    jurisdictionName: 'Lillie village',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(33),
  },
  {
    number: 34,
    proclamationYear: 2026,
    officeAndPlace: 'MAYOR, TOWN OF CULLEN, PARISH OF WEBSTER',
    officeTypeId: 'mayor',
    jurisdictionName: 'Cullen town',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(34),
  },
  {
    number: 35,
    proclamationYear: 2026,
    officeAndPlace: 'MAYOR, VILLAGE OF SHONGALOO, PARISH OF WEBSTER',
    officeTypeId: 'mayor',
    jurisdictionName: 'Shongaloo village',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(35),
  },
  {
    number: 36,
    proclamationYear: 2026,
    officeAndPlace: 'ALDERMAN, VILLAGE OF ATLANTA, PARISH OF WINN',
    officeTypeId: 'city-council',
    jurisdictionName: 'Atlanta village',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(36),
  },
  {
    number: 37,
    proclamationYear: 2026,
    officeAndPlace: 'ALDERMAN, VILLAGE OF GILLIAM, PARISH OF CADDO',
    officeTypeId: 'city-council',
    jurisdictionName: 'Gilliam village',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 1,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(37),
  },
  {
    number: 38,
    proclamationYear: 2026,
    officeAndPlace: '2 COUNCILMEMBERS, TOWN OF ELTON, PARISH OF JEFFERSON DAVIS',
    officeTypeId: 'city-council',
    jurisdictionName: 'Elton town',
    jurisdictionKind: 'city',
    seatLabel: null,
    seats: 2,
    qualifyingOpens: '2027-08-03',
    qualifyingCloses: '2027-08-05',
    primaryDate: '2027-10-09',
    generalDate: '2027-11-20',
    sourceUrl: procUrl(38),
  },
];

/**
 * Converts verified Louisiana special-election proclamations into `SpecialElectionEntry` records
 * validated by `SpecialElectionEntrySchema`. In Louisiana's open primary system the primary comes
 * first and elects outright on a majority, so `election_date` is `order.primaryDate`.
 */
export function laProclamationsToSpecialEntries(
  proclamations: readonly LaSpecialProclamation[] = LA_2026_SPECIAL_PROCLAMATIONS,
  verifiedOn: string = '2026-12-24',
): readonly SpecialElectionEntry[] {
  return proclamations.map((order) =>
    SpecialElectionEntrySchema.parse({
      id: `la-2027-proclamation-${String(order.number)}-jml-${String(order.proclamationYear)}`,
      state: 'LA',
      election_date: order.primaryDate,
      primary_date: null,
      party: null,
      elects_outright: true,
      term_end: null,
      seats: order.seats,
      target: {
        office_type_id: order.officeTypeId,
        jurisdiction_name: order.jurisdictionName,
        jurisdiction_kind: order.jurisdictionKind,
        ...(order.seatLabel !== null ? { seat_label: order.seatLabel } : {}),
      },
      filing: [
        {
          track: 'nonpartisan',
          opens_on: order.qualifyingOpens,
          closes_on: order.qualifyingCloses,
          closes_time: '16:30',
          where_to_file:
            'the clerk of court for the parish in which the candidate is registered to vote',
          basis: 'scraped',
          rule_citation: `Proclamation No. ${String(order.number)} JML ${String(order.proclamationYear)}; La. R.S. 18:467`,
        },
      ],
      source_url: order.sourceUrl,
      quote: `SPECIAL ELECTION - ${order.officeAndPlace}`,
      rule_citation: `Proclamation No. ${String(order.number)} JML ${String(order.proclamationYear)}`,
      verified_on: verifiedOn,
      notes: null,
    }),
  );
}

/**
 * Joins Louisiana's typed special-election proclamations onto the entries loaded from
 * `data/special-elections.yaml` when expanding or computing deadlines for Louisiana, skipping any
 * proclamation id already present in the YAML entries.
 */
export function mergeLaSpecialEntries(
  entries: readonly SpecialElectionEntry[],
  state: string,
): readonly SpecialElectionEntry[] {
  if (state !== 'LA') {
    return entries;
  }
  const existingIds = new Set(entries.map((entry) => entry.id));
  const extra = laProclamationsToSpecialEntries().filter((entry) => !existingIds.has(entry.id));
  return extra.length === 0 ? entries : [...entries, ...extra];
}
