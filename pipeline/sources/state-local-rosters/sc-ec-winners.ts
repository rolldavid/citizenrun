// South Carolina State Election Commission elected county council, county row-office, school
// trustee, watershed conservation district, and special purpose district winners from Candidate
// Tracking (`vrems.scvotes.sc.gov/Candidate/CandidateSearch/`).
//
// Reads the public HTML search table (`#gridCandidateSearch`) for the statewide general elections
// (2026, 2024, 2022) and verified off-cycle local school and water district elections (2023–2026)
// — never the Export control (which carries filing contact data). Keeps rows whose `Candidate
// Status` is `Elected` (including unopposed winners declared elected), applies statutory term
// start dates (S.C. Code §§ 4-9-610, 4-11-10, 12-45-20, 48-11-100, 59-19-315), and discards any
// row carrying contact data.
import { nameKey } from '@citizenrun/shared';
import { SC_EC_HOST, SC_EC_SEARCH_URL, scSearchBody } from '../../collect/recipes/sc/sc-ec.ts';
import {
  SC_EC_LIST_URL,
  scCountyOf,
  scSearchRecords,
} from '../../filings/adapters/sc-ec/adapter.ts';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import { SC_EC_LOCAL_WINNER_ELECTIONS, parseScSchoolOfficeLabel } from './sc-school-labels.ts';
import { parseScSpdOffice, parseScWatershedOffice } from './sc-water-districts.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SC_EC_WINNERS: DirectorySource = {
  key: 'sc-ec-winners',
  state: 'SC',
  name: 'South Carolina State Election Commission Candidate Tracking (Elected Local Officials)',
  publisher: 'South Carolina State Election Commission',
  url: SC_EC_LIST_URL,
  hosts: [SC_EC_HOST],
  form: 'html',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: SC_EC_LIST_URL,
    sentence:
      'Public Candidate Tracking search results table on vrems.scvotes.sc.gov; the Export control carrying contact data is never requested.',
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'termStart', 'termEnd'],
  notes:
    'Reads the Candidate Tracking HTML grid for statewide general elections (2026, 2024, 2022) and local school/water district elections (2023–2026), retaining rows with status Elected for county councils, county row officers, school board trustees, watershed conservation district directors, and elected special purpose district commissioners.',
};

export type ScEcWinnerElection = {
  readonly id: string;
  readonly year: number;
  readonly date: string;
  readonly label: string;
};

/** Verified South Carolina statewide general election IDs in Candidate Tracking (newest first). */
export const SC_EC_WINNER_ELECTIONS: readonly ScEcWinnerElection[] = [
  { id: '22596', year: 2026, date: '2026-11-03', label: '2026 Statewide General Election' },
  { id: '22114', year: 2024, date: '2024-11-05', label: '2024 Statewide General Election' },
  { id: '21643', year: 2022, date: '2022-11-08', label: '2022 Statewide General Election' },
];

/** All verified SC Candidate Tracking elections (statewide generals + off-cycle local school/water). */
export const SC_EC_ALL_WINNER_ELECTIONS: readonly ScEcWinnerElection[] = [
  ...SC_EC_WINNER_ELECTIONS,
  ...SC_EC_LOCAL_WINNER_ELECTIONS,
];

const TABLE_MAX_BYTES = 20_000_000;

/** Column indexes of `SC_EC_TABLE_COLUMNS` returned by `scSearchRecords`. */
const COL = {
  office: 0,
  counties: 1,
  name: 2,
  party: 4,
  status: 6,
} as const;

type ParsedScOffice =
  | {
      readonly family: 'council';
      readonly officeTitle: string;
      readonly bodyName: string;
      readonly seat: string;
      readonly dedupKey: string;
    }
  | {
      readonly family: 'row_office';
      readonly roleKey:
        | 'probate_judge'
        | 'auditor'
        | 'treasurer'
        | 'sheriff'
        | 'coroner'
        | 'clerk_of_court'
        | 'register_of_deeds';
      readonly officeTitle: string;
      readonly dedupKey: string;
    };

const COUNCIL_DISTRICT_RE =
  /^county\s+council(?:\s+member)?(?:,\s*|\s+-\s+|\s+)(?:(?:district|dist\.?),?\s+)?(?:district|dist\.?|seat)\s+0*(\d{1,3})$/iu;
const COUNCIL_CHAIR_RE = /^county\s+council\s+chair(?:man|person)?$/iu;
const COUNCIL_AT_LARGE_RE = /^county\s+council\s+at[- ]large$/iu;
const COUNTY_SUPERVISOR_RE = /^county\s+supervisor$/iu;

/**
 * Parses an SC Candidate Tracking `Office` cell into either a county council seat (with normalized
 * district label) or a county row office. Returns `null` for offices outside these two families.
 * Preserves exact printed district numbers (including Greenville County's Districts 17–28).
 */
export function parseScWinnerOffice(rawOffice: string): ParsedScOffice | null {
  const cleaned = words(rawOffice);
  if (cleaned === '') return null;

  const councilDist = COUNCIL_DISTRICT_RE.exec(cleaned);
  if (councilDist?.[1] !== undefined) {
    const num = String(Number(councilDist[1]));
    return {
      family: 'council',
      officeTitle: 'County Council',
      bodyName: 'County Council',
      seat: `District ${num}`,
      dedupKey: `council|district-${num}`,
    };
  }
  if (COUNCIL_CHAIR_RE.test(cleaned)) {
    return {
      family: 'council',
      officeTitle: 'County Council Chair',
      bodyName: 'County Council',
      seat: 'Chair',
      dedupKey: 'council|chair',
    };
  }
  if (COUNCIL_AT_LARGE_RE.test(cleaned)) {
    return {
      family: 'council',
      officeTitle: 'County Council',
      bodyName: 'County Council',
      seat: 'At Large',
      dedupKey: 'council|at-large',
    };
  }
  if (COUNTY_SUPERVISOR_RE.test(cleaned)) {
    return {
      family: 'council',
      officeTitle: 'County Supervisor',
      bodyName: 'County Council',
      seat: 'Supervisor',
      dedupKey: 'council|supervisor',
    };
  }

  const lower = cleaned.toLowerCase();
  if (lower === 'probate judge' || lower === 'judge of probate') {
    return {
      family: 'row_office',
      roleKey: 'probate_judge',
      officeTitle: 'Probate Judge',
      dedupKey: 'row|probate_judge',
    };
  }
  if (lower === 'auditor' || lower === 'county auditor') {
    return {
      family: 'row_office',
      roleKey: 'auditor',
      officeTitle: 'Auditor',
      dedupKey: 'row|auditor',
    };
  }
  if (lower === 'treasurer' || lower === 'county treasurer') {
    return {
      family: 'row_office',
      roleKey: 'treasurer',
      officeTitle: 'Treasurer',
      dedupKey: 'row|treasurer',
    };
  }
  if (lower === 'sheriff' || lower === 'county sheriff') {
    return {
      family: 'row_office',
      roleKey: 'sheriff',
      officeTitle: 'Sheriff',
      dedupKey: 'row|sheriff',
    };
  }
  if (lower === 'coroner' || lower === 'county coroner') {
    return {
      family: 'row_office',
      roleKey: 'coroner',
      officeTitle: 'Coroner',
      dedupKey: 'row|coroner',
    };
  }
  if (lower === 'clerk of court' || lower === 'county clerk of court') {
    return {
      family: 'row_office',
      roleKey: 'clerk_of_court',
      officeTitle: 'Clerk of Court',
      dedupKey: 'row|clerk_of_court',
    };
  }
  if (lower === 'register of deeds' || lower === 'county register of deeds') {
    return {
      family: 'row_office',
      roleKey: 'register_of_deeds',
      officeTitle: 'Register of Deeds',
      dedupKey: 'row|register_of_deeds',
    };
  }
  return null;
}

/** First Tuesday in January of `year` (S.C. Code § 4-11-10). */
export function firstTuesdayInJanuary(year: number): string {
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const offset = (2 - jan1.getUTCDay() + 7) % 7;
  return `${String(year)}-01-${String(1 + offset).padStart(2, '0')}`;
}

/**
 * Statutory term start date for a South Carolina county office elected in `electionYear`:
 * - County Council: January 1 next following election (S.C. Code § 4-9-610).
 * - County Auditor & Treasurer: July 1 next following election (S.C. Code §§ 4-11-10, 12-45-20).
 * - Probate Judge, Sheriff, Coroner, Clerk of Court, Register of Deeds: first Tuesday in January
 *   next following election (S.C. Code § 4-11-10).
 */
export function scStatutoryTermStart(office: ParsedScOffice, electionYear: number): string {
  const nextYear = electionYear + 1;
  if (office.family === 'council') {
    return `${String(nextYear)}-01-01`;
  }
  if (office.roleKey === 'auditor' || office.roleKey === 'treasurer') {
    return `${String(nextYear)}-07-01`;
  }
  return firstTuesdayInJanuary(nextYear);
}

/** Statutory 4-year term end date for row offices whose statute fixes a 4-year term. */
function scStatutoryTermEnd(office: ParsedScOffice, electionYear: number): string | null {
  if (office.family === 'council') {
    // S.C. Code § 4-9-610 allows either 2-year or 4-year council terms depending on county ordinance.
    return null;
  }
  if (office.roleKey === 'auditor' || office.roleKey === 'treasurer') {
    return `${String(electionYear + 5)}-06-30`;
  }
  // Sheriff, coroner, clerk of court, probate judge: 4-year term ending the day before the next
  // first Tuesday in January.
  const nextStart = firstTuesdayInJanuary(electionYear + 5);
  const prevMs = Date.parse(`${nextStart}T00:00:00.000Z`) - 86_400_000;
  return new Date(prevMs).toISOString().slice(0, 10);
}

function normalizeScWinnerParty(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || /^nonpartisan$/iu.test(cleaned)) return null;
  if (/^democratic$/iu.test(cleaned)) return 'Democratic';
  if (/^republican$/iu.test(cleaned)) return 'Republican';
  if (/^libertarian$/iu.test(cleaned)) return 'Libertarian';
  if (/^green$/iu.test(cleaned)) return 'Green';
  if (/^constitution$/iu.test(cleaned)) return 'Constitution';
  if (/^petition$/iu.test(cleaned) || /^independent$/iu.test(cleaned)) return 'Independent';
  if (/^other\b/iu.test(cleaned)) return null;
  return cleaned;
}

/**
 * Cross-checks a Candidate Tracking winner name against a county association directory name by
 * requiring matching surname and first initial (preventing false joins while tolerating nicknames
 * such as "Bill" vs "William" only when initials agree, or holding mismatches for review).
 */
export function scWinnerMatchesAssociation(winnerFull: string, associationFull: string): boolean {
  const a = holderName(winnerFull);
  const b = holderName(associationFull);
  if (!a?.first || !a.last || !b?.first || !b.last) return false;
  const keyA = nameKey(a.first, a.last);
  const keyB = nameKey(b.first, b.last);
  if (keyA === null || keyB === null) return false;
  const lastA = a.last.toLowerCase().replace(/[^a-z]/gu, '');
  const lastB = b.last.toLowerCase().replace(/[^a-z]/gu, '');
  const firstInitialA = a.first.toLowerCase().replace(/[^a-z]/gu, '')[0];
  const firstInitialB = b.first.toLowerCase().replace(/[^a-z]/gu, '')[0];
  return (
    lastA !== '' &&
    lastA === lastB &&
    firstInitialA !== undefined &&
    firstInitialA === firstInitialB
  );
}

export type ScEcElectionHtml = {
  readonly election: ScEcWinnerElection;
  readonly html: string;
};

/**
 * Parses one or more South Carolina Candidate Tracking HTML search responses and emits sitting or
 * incoming `DirectoryRow` records for Elected county council members, 2026 county row officers,
 * school board trustees (via `sc-school-labels.ts`), watershed conservation district directors
 * (S.C. Code § 48-11-100), and elected special purpose district commissioners.
 */
export function parseScEcWinners(
  answers: readonly ScEcElectionHtml[],
  today: string,
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
  readonly heldOverflow: number;
} | null {
  if (answers.length === 0) return null;

  // Process newest election first so the newest winner per single-seat position wins.
  const ordered = [...answers].sort((a, b) =>
    a.election.date < b.election.date ? 1 : a.election.date > b.election.date ? -1 : 0,
  );
  const winnersBySeat = new Map<string, { readonly date: string; readonly row: DirectoryRow }>();
  type MultiWinnerBucket = {
    readonly cap: number | null;
    readonly dates: Set<string>;
    readonly byHolder: Map<string, { readonly date: string; readonly row: DirectoryRow }>;
  };
  const multiSeatBuckets = new Map<string, MultiWinnerBucket>();
  let unread = 0;

  const addMultiWinner = (
    bucketKey: string,
    cap: number | null,
    electionDate: string,
    personKey: string,
    row: DirectoryRow,
  ): void => {
    let bucket = multiSeatBuckets.get(bucketKey);
    if (bucket === undefined) {
      bucket = { cap, dates: new Set(), byHolder: new Map() };
      multiSeatBuckets.set(bucketKey, bucket);
    }
    // Keep winners from the last two election dates for staggered at-large boards.
    if (!bucket.dates.has(electionDate) && bucket.dates.size >= 2) return;
    bucket.dates.add(electionDate);
    if (!bucket.byHolder.has(personKey)) {
      bucket.byHolder.set(personKey, { date: electionDate, row });
    }
  };

  for (const { election, html } of ordered) {
    let records: string[][];
    try {
      records = scSearchRecords(html);
    } catch {
      return null;
    }

    for (const cells of records) {
      const status = words(cells[COL.status] ?? '');
      if (!/^elected$/iu.test(status)) continue;

      const officeRaw = words(cells[COL.office] ?? '');
      const countiesRaw = words(cells[COL.counties] ?? '');
      const nameRaw = words(cells[COL.name] ?? '');
      const partyRaw = words(cells[COL.party] ?? '');

      const parsedOffice = parseScWinnerOffice(officeRaw);
      if (parsedOffice !== null) {
        // Row officers are emitted only for 2026 winners (older row-office terms are covered by the
        // sitting county directory and many end on 2026-12-31).
        if (parsedOffice.family === 'row_office' && election.year < 2026) {
          continue;
        }
        // Council terms are at most 4 years: 2022 winners end by 2026-12-31 and must not carry into
        // 2027 if no newer election record exists.
        if (parsedOffice.family === 'council' && election.year <= 2022 && today >= '2027-01-01') {
          continue;
        }

        const county = scCountyOf(countiesRaw);
        if (county === null) {
          unread += 1;
          continue;
        }

        const holder = holderName(nameRaw);
        if (!holder?.first || !holder.last) {
          unread += 1;
          continue;
        }

        const termStart = scStatutoryTermStart(parsedOffice, election.year);
        const termEnd = scStatutoryTermEnd(parsedOffice, election.year);
        const quoteParts = [
          election.label,
          officeRaw,
          county,
          holder.full,
          partyRaw,
          'Elected',
        ].filter(Boolean);

        const row = directoryRow({
          directory: SC_EC_WINNERS.key,
          unit: { state: 'SC', name: county, kind: 'county', county: null },
          officeTitle: parsedOffice.officeTitle,
          bodyName: parsedOffice.family === 'council' ? parsedOffice.bodyName : null,
          seat: parsedOffice.family === 'council' ? parsedOffice.seat : null,
          holder,
          party: normalizeScWinnerParty(partyRaw),
          termStart,
          termEnd,
          selection: 'elected',
          sourceUrl: SC_EC_LIST_URL,
          quote: quoteParts.join(' … '),
          readOn: today,
          asOf: election.date,
        });

        if (parsedOffice.family === 'council' && parsedOffice.seat === 'At Large') {
          const pKey = nameKey(holder.first, holder.last);
          if (pKey) {
            addMultiWinner(
              `council-at-large|${county.toLowerCase()}`,
              null,
              election.date,
              pKey,
              row,
            );
          }
          continue;
        }

        const seatKey = `${county.toLowerCase()}|${parsedOffice.dedupKey}`;
        const existing = winnersBySeat.get(seatKey);
        if (existing !== undefined && existing.date >= election.date) {
          continue;
        }
        winnersBySeat.set(seatKey, { date: election.date, row });
        continue;
      }

      // School board trustees (S.C. Code § 59-19-315: term commences one week after certification;
      // Candidate Tracking omits certification dates, so termStart stays null and regular 4-year
      // terms carry month-precision termEnd so expired cycles such as 2023 drop after Nov 2027).
      const parsedSchool = parseScSchoolOfficeLabel(officeRaw, countiesRaw);
      if (parsedSchool !== null) {
        // 4-year school trustee terms from 2022 expire after the November 2026 election.
        if (election.year <= 2022 && today >= '2026-11-24') continue;
        // Drop older unexpired-term rows from prior cycles when newer general cycles exist.
        if (parsedSchool.isUnexpired && election.year <= 2024 && today >= '2026-11-24') continue;

        const termEnd = parsedSchool.isUnexpired
          ? null
          : `${String(election.year + 4)}-${election.date.slice(5, 7)}`;
        if (isTermEndBeyondReaderFloor(termEnd, today)) continue;

        const holder = holderName(nameRaw);
        if (!holder?.first || !holder.last) {
          unread += 1;
          continue;
        }
        const pKey = nameKey(holder.first, holder.last);
        if (!pKey) {
          unread += 1;
          continue;
        }

        const quoteParts = [
          election.label,
          officeRaw,
          parsedSchool.districtName,
          parsedSchool.seat,
          holder.full,
          parsedSchool.partisan ? partyRaw : '',
          'Elected',
        ].filter(Boolean);

        const row = directoryRow({
          directory: SC_EC_WINNERS.key,
          unit: {
            state: 'SC',
            name: parsedSchool.districtName,
            kind: parsedSchool.unitKind,
            county: parsedSchool.unitKind === 'county' ? null : parsedSchool.county,
          },
          officeTitle: parsedSchool.officeTitle,
          bodyName: parsedSchool.bodyName,
          seat: parsedSchool.seat,
          holder,
          party: parsedSchool.partisan ? normalizeScWinnerParty(partyRaw) : null,
          termStart: null,
          termEnd,
          selection: 'elected',
          sourceUrl: SC_EC_LIST_URL,
          quote: quoteParts.join(' … '),
          readOn: today,
          asOf: election.date,
        });

        if (parsedSchool.isMultiMember) {
          addMultiWinner(
            `school|${parsedSchool.districtKey}|${parsedSchool.seat.toLowerCase()}`,
            parsedSchool.seatCapacity,
            election.date,
            pKey,
            row,
          );
        } else {
          const seatKey = `school|${parsedSchool.districtKey}|${parsedSchool.seat.toLowerCase()}`;
          const existing = winnersBySeat.get(seatKey);
          if (existing === undefined || existing.date < election.date) {
            winnersBySeat.set(seatKey, { date: election.date, row });
          }
        }
        continue;
      }

      // Watershed Conservation District directors (S.C. Code § 48-11-100: 5 directors, nonpartisan,
      // 4-year staggered terms).
      const parsedWatershed = parseScWatershedOffice(officeRaw, countiesRaw);
      if (parsedWatershed !== null) {
        if (election.year <= 2022 && today >= '2027-01-01') continue;
        if (parsedWatershed.isUnexpired && election.year <= 2024 && today >= '2027-01-01') {
          continue;
        }
        const holder = holderName(nameRaw);
        if (!holder?.first || !holder.last) {
          unread += 1;
          continue;
        }
        const pKey = nameKey(holder.first, holder.last);
        if (!pKey) {
          unread += 1;
          continue;
        }
        const row = directoryRow({
          directory: SC_EC_WINNERS.key,
          unit: {
            state: 'SC',
            name: parsedWatershed.unitName,
            kind: 'special_district',
            county: parsedWatershed.primaryCounty,
          },
          officeTitle: parsedWatershed.officeTitle,
          bodyName: parsedWatershed.bodyName,
          seat: parsedWatershed.seat,
          holder,
          party: null,
          termStart: `${String(election.year + 1)}-01-01`,
          termEnd: `${String(election.year + 4)}-12-31`,
          selection: 'elected',
          sourceUrl: SC_EC_LIST_URL,
          quote: [election.label, officeRaw, parsedWatershed.unitName, holder.full, 'Elected'].join(
            ' … ',
          ),
          readOn: today,
          asOf: election.date,
        });
        addMultiWinner(
          `watershed|${parsedWatershed.watershedKey}`,
          parsedWatershed.boardSize,
          election.date,
          pKey,
          row,
        );
        continue;
      }

      // Elected Special Purpose District commissioners (fire, water, sewer, public service).
      const parsedSpd = parseScSpdOffice(officeRaw, countiesRaw);
      if (parsedSpd !== null) {
        if (election.year <= 2022 && today >= '2027-01-01') continue;
        // 2024 unexpired-term winners filled remainders ending in 2026 (e.g. Dunklin, Jonesville).
        if (parsedSpd.isUnexpired && election.year <= 2024 && today >= '2026-11-03') continue;
        const holder = holderName(nameRaw);
        if (!holder?.first || !holder.last) {
          unread += 1;
          continue;
        }
        const pKey = nameKey(holder.first, holder.last);
        if (!pKey) {
          unread += 1;
          continue;
        }
        const row = directoryRow({
          directory: SC_EC_WINNERS.key,
          unit: {
            state: 'SC',
            name: parsedSpd.unitName,
            kind: 'special_district',
            county: parsedSpd.primaryCounty,
          },
          officeTitle: parsedSpd.officeTitle,
          bodyName: parsedSpd.bodyName,
          seat: parsedSpd.seat,
          holder,
          party: null,
          termStart: `${String(election.year + 1)}-01-01`,
          termEnd: null,
          selection: 'elected',
          sourceUrl: SC_EC_LIST_URL,
          quote: [
            election.label,
            officeRaw,
            parsedSpd.unitName,
            parsedSpd.seat,
            holder.full,
            'Elected',
          ].join(' … '),
          readOn: today,
          asOf: election.date,
        });
        if (parsedSpd.isAtLarge) {
          addMultiWinner(
            `spd|${parsedSpd.spdKey}|at-large`,
            parsedSpd.boardSize,
            election.date,
            pKey,
            row,
          );
        } else {
          const seatKey = `spd|${parsedSpd.spdKey}|${parsedSpd.seat.toLowerCase()}`;
          const existing = winnersBySeat.get(seatKey);
          if (existing === undefined || existing.date < election.date) {
            winnersBySeat.set(seatKey, { date: election.date, row });
          }
        }
      }
    }
  }

  const emitted: DirectoryRow[] = [...winnersBySeat.values()].map((entry) => entry.row);
  let heldOverflow = 0;
  for (const bucket of multiSeatBuckets.values()) {
    const sorted = [...bucket.byHolder.values()].sort((a, b) =>
      a.date < b.date ? 1 : a.date > b.date ? -1 : 0,
    );
    if (bucket.cap === null || sorted.length <= bucket.cap) {
      emitted.push(...sorted.map((entry) => entry.row));
      continue;
    }
    // More winners than seats (e.g. a short-term election overlapping a prior cycle): keep only
    // whole newer election dates that fit within capacity and hold older election dates back
    // rather than arbitrarily cutting names in page order.
    const byDate = new Map<string, DirectoryRow[]>();
    for (const entry of sorted) {
      const list = byDate.get(entry.date) ?? [];
      list.push(entry.row);
      byDate.set(entry.date, list);
    }
    let kept = 0;
    let holdingOlder = false;
    for (const dateRows of byDate.values()) {
      if (!holdingOlder && kept + dateRows.length <= bucket.cap) {
        emitted.push(...dateRows);
        kept += dateRows.length;
      } else {
        holdingOlder = true;
        heldOverflow += dateRows.length;
      }
    }
  }

  const cleaned = cleanRows(emitted);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unread,
    heldOverflow,
  };
}

/**
 * Fetches the statewide general (2026, 2024, 2022) and local school/water (2023–2026) SC
 * Candidate Tracking tables in memory and emits Elected rows.
 */
export async function readScEcWinners(
  ctx: RunContext,
  elections: readonly ScEcWinnerElection[] = SC_EC_ALL_WINNER_ELECTIONS,
): Promise<DirectoryRead> {
  const directory = SC_EC_WINNERS.key;
  const answers: ScEcElectionHtml[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const failedOutcomes: {
    readonly election: ScEcWinnerElection;
    readonly outcome: DirectoryRead;
  }[] = [];

  for (const election of elections) {
    const answer = await readInMemory(
      ctx.fetcher,
      {
        url: SC_EC_SEARCH_URL,
        class: 'adapter',
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: scSearchBody(election.id),
        state: 'SC',
        transientStream: true,
        purpose: `directory:${directory}:${election.id}`,
      },
      TABLE_MAX_BYTES,
    );
    if (answer.kind !== 'read') {
      const outcome = readFailure(directory, failureOf(SC_EC_SEARCH_URL, answer));
      if (outcome.kind === 'deferred' && answers.length === 0) return outcome;
      if (outcome.kind === 'refused') refused.push(`${SC_EC_SEARCH_URL}#${election.id}`);
      else failed.push(`${SC_EC_SEARCH_URL}#${election.id}`);
      failedOutcomes.push({ election, outcome });
      continue;
    }
    answers.push({
      election,
      html: Buffer.from(answer.bytes).toString('utf8'),
    });
  }

  if (answers.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory,
        url: SC_EC_SEARCH_URL,
        status: null,
      };
    }
    return {
      kind: 'fetch_error',
      directory,
      url: SC_EC_SEARCH_URL,
    };
  }

  // Refuse to publish older election winners as current when a newer statewide general or any
  // past local election table (`date <= today`) failed to load, so last-good rows stay preserved.
  const statewideIds = new Set(SC_EC_WINNER_ELECTIONS.map((e) => e.id));
  const newestYear = SC_EC_WINNER_ELECTIONS[0]?.year ?? 0;
  const missingNewer = failedOutcomes.find(
    ({ election }) =>
      election.date <= ctx.today &&
      (statewideIds.has(election.id)
        ? election.year === newestYear || answers.some((a) => election.year > a.election.year)
        : true),
  );
  if (missingNewer !== undefined) {
    return missingNewer.outcome;
  }

  const parsed = parseScEcWinners(answers, ctx.today);
  if (parsed === null) {
    return { kind: 'format', directory, url: SC_EC_SEARCH_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, answers.length, parsed.droppedContact, parsed.unread),
    refused,
    failed,
    unreadLines: [],
  };
}
