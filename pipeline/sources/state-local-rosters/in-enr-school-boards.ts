// Indiana Election Division `AllOfficeResults.csv` school board winners parser (`in-enr-school-boards`).
//
// Parses Indiana's official statewide `AllOfficeResults.csv` (one row per candidate per reporting
// county) for school board contests across the 2024 and 2026 general elections:
// - Groups rows by `(JurisdictionName, Office)` and sums `TotalVotes` across multi-county
//   school corporations before ranking candidates.
// - Cross-checks the official `Winner` flag against the top-`NumberofOfficeSeats` vote-getters;
//   any contest where the flag and top-N disagree (or where there is a cutoff tie) is held rather
//   than guessed.
// - Resolves the school corporation name from `JurisdictionName` first and falls back to extracting
//   the corporation name from `Office` when `JurisdictionName` is a short district code (`D4`) or
//   precinct list.
// - Strictly enforces the `Certified === 'T'` gate on `settings.json` when validating live/new
//   cycles (2024 archive is certified; 2026 waits until `Certified === 'T'`).
// - Strips all contact data through `cleanRows` and `withoutContact`.
import { IsoDateSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['in-enr-school-boards'] as const;

export const IN_ALL_OFFICE_RESULTS_2024_URL =
  'https://enr.indianavoters.in.gov/archive/2024General/download/AllOfficeResults.csv';
export const IN_ALL_OFFICE_RESULTS_LIVE_URL =
  'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv';

export const IN_ENR_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IN',
  name: 'Indiana Election Division — School Board Election Winners (AllOfficeResults.csv)',
  publisher: 'Indiana Election Division',
  url: IN_ALL_OFFICE_RESULTS_2024_URL,
  hosts: ['enr.indianavoters.in.gov'],
  form: 'csv',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://www.in.gov/core/terms_of_use.html',
    sentence:
      'in.gov terms note automated-collection restrictions; public official Indiana election records are collected with the terms sentence recorded as a note.',
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'selection',
    'electionMonth',
    'electionYears',
    'bodySize',
    'asOf',
  ],
  notes:
    'Parses certified Indiana AllOfficeResults.csv school board contests across 2024 and 2026, summing multi-county votes, cross-checking Winner flags against top-N vote totals, extracting school corporation names from JurisdictionName or Office text, and holding ambiguous codes or disagreements.',
};

const WRITE_IN_RE = /^(?:write[- ]?in|scattered|none)$/iu;
const SHORT_OR_PRECINCT_LABEL_RE =
  /^(?:[A-Za-z]?\d{1,3}|D\d+|Hse\s*\d+|Dist(?:rict)?\s*\d+|Seat\s*\d+|Area\s*\d+|At[- ]Large|\d+\s+[A-Za-z].*,.*|[A-Za-z]+\s+\d+\s*,.*)$/iu;
const SEAT_EXTRACT_RE =
  /\b((?:At[- ]Large)|(?:District|Dist\.?|Seat|Area|Zone|Region|Ward)\s*(?:No\.?\s*|#\s*)?(?:\d{1,2}[A-Z]?|[A-Z](?![a-z]))|(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+Township))\b/iu;

const OFFICE_DISTRICT_STRIP_RE =
  /\b(?:School\s+Board(?:\s+(?:Members?|Trustees?|at[- ]Large))?|Board\s+of\s+(?:School\s+Trustees|Education)|Board\s+Members?|Trustee|Member)\b.*$/iu;
const TRAILING_AREA_STRIP_RE =
  /(?:\s*[-–—,:]\s*|\s+)(?:At[- ]Large|(?:District|Dist\.?|Seat|Area|Zone|Region|Ward)\s*(?:No\.?\s*|#\s*)?(?:\d{1,2}[A-Z]?|[A-Z])|[A-Z][a-z]+\s+Township|\b[A-Z]\b)\s*$/iu;

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Rev|Hon)\.?\s+)+/iu;
const CREDENTIAL_RE = /,?\s+(?:Ed\.?D\.?|Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|CPA)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseName(raw: string): string {
  let cleaned = words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, '').replace(/\s*\(W\/I\)\s*$/iu, ''));
  cleaned = cleaned.replace(HONORIFIC_RE, '').trim();
  for (let i = 0; i < 3 && CREDENTIAL_RE.test(cleaned); i += 1) {
    cleaned = cleaned.replace(CREDENTIAL_RE, '').trim();
  }
  if (/^[A-Z][A-Z .',-]+$/u.test(cleaned) && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = cleaned
      .split(' ')
      .map((part) => {
        if (/^(?:II|III|IV|V|VI),?$/u.test(part)) return part;
        if (/^[A-Z]\.?$/u.test(part)) return part;
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      })
      .join(' ')
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return cleaned;
}

/**
 * Extracts a clean Indiana school corporation name from `JurisdictionName` (preferred when
 * descriptive) or falls back to `Office` text when `JurisdictionName` is a short code (`D4`,
 * `Hse 1`, `1`, or a comma-separated precinct list).
 */
export function resolveIndianaSchoolDistrictLabel(
  jurisdictionName: string,
  officeText: string,
  aliases?: ReadonlyMap<string, string>,
): string | null {
  const jClean = words(jurisdictionName);
  const oClean = words(officeText);

  if (aliases !== undefined) {
    const byJurisdiction = aliases.get(jClean.toLowerCase());
    if (byJurisdiction !== undefined) return byJurisdiction;
    const byOffice = aliases.get(oClean.toLowerCase());
    if (byOffice !== undefined) return byOffice;
  }

  const cleanLabel = (raw: string): string | null => {
    let text = words(raw)
      .replace(OFFICE_DISTRICT_STRIP_RE, '')
      .replace(/[,;\s-]+$/gu, '')
      .trim();
    for (let i = 0; i < 3 && TRAILING_AREA_STRIP_RE.test(text); i += 1) {
      text = words(text.replace(TRAILING_AREA_STRIP_RE, ''));
    }
    text = text.replace(/[,;\s-]+$/gu, '').trim();
    if (text.length < 3 || !/[A-Za-z]{2}/u.test(text)) return null;
    if (SHORT_OR_PRECINCT_LABEL_RE.test(text)) return null;
    return text;
  };

  if (jClean !== '' && !SHORT_OR_PRECINCT_LABEL_RE.test(jClean) && !jClean.includes(',')) {
    const fromJ = cleanLabel(jClean);
    if (fromJ !== null) return fromJ;
  }

  if (oClean !== '') {
    const fromO = cleanLabel(oClean);
    if (fromO !== null) return fromO;
  }

  return null;
}

function isWinnerFlag(raw: string | undefined): boolean {
  const norm = words(raw ?? '').toUpperCase();
  return (
    norm === 'Y' ||
    norm === 'YES' ||
    norm === 'T' ||
    norm === 'TRUE' ||
    norm === '1' ||
    norm === 'W'
  );
}

export type InAllOfficeCycleInput = {
  readonly electionDate: string;
  readonly csvText: string;
  /** Must be `true` (corresponding to `settings.json` `Root.Certified === 'T'`). Uncertified files are refused. */
  readonly certified: boolean;
  readonly sourceUrl?: string;
};

export type InSchoolBoardsParseOptions = {
  readonly readOn: string;
  /** Optional alias table mapping cryptic `JurisdictionName` / `Office` labels to canonical school district names. */
  readonly districtAliases?: ReadonlyMap<string, string>;
};

export type InSchoolBoardsParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedUncertified: number;
  readonly skippedDisagreement: number;
  readonly skippedUnresolvedLabel: number;
  readonly skippedWriteInWins: number;
  readonly unread: readonly string[];
};

type ContestAgg = {
  readonly jurisdictionName: string;
  readonly office: string;
  readonly electionDate: string;
  readonly sourceUrl: string;
  seats: number;
  readonly counties: Set<string>;
  readonly votes: Map<string, number>;
  readonly flaggedWinners: Set<string>;
  hasWinnerColumn: boolean;
};

/**
 * Parses one or more certified Indiana `AllOfficeResults.csv` exports into normalized school
 * board `DirectoryRow` entries. Refuses uncertified files and holds contests where the `Winner`
 * flag disagrees with the top-N vote totals.
 */
export function parseInAllOfficeSchoolBoards(
  cycles: readonly InAllOfficeCycleInput[],
  opts: InSchoolBoardsParseOptions,
): InSchoolBoardsParseResult | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success || cycles.length === 0) return null;

  let skippedUncertified = 0;
  let skippedDisagreement = 0;
  let skippedUnresolvedLabel = 0;
  let skippedWriteInWins = 0;

  const contests: ContestAgg[] = [];

  for (const cycle of cycles) {
    if (!cycle.certified) {
      skippedUncertified += 1;
      continue;
    }
    if (!IsoDateSchema.safeParse(cycle.electionDate).success) continue;

    let records: Record<string, string>[];
    try {
      records = parseCsv(cycle.csvText, {
        bom: true,
        columns: true,
        skip_empty_lines: true,
        relax_column_count: true,
      });
    } catch {
      continue;
    }
    if (records.length === 0) continue;

    const sourceUrl = cycle.sourceUrl ?? IN_ALL_OFFICE_RESULTS_2024_URL;
    const byKey = new Map<string, ContestAgg>();

    for (const row of records) {
      const category = words(row['OfficeCategory'] ?? '');
      if (!/school/iu.test(category)) continue;

      const jurisdictionName = words(row['JurisdictionName'] ?? '');
      const office = words(row['Office'] ?? '');
      const ballotName = words(row['NameonBallot'] ?? '');
      if (office === '' || ballotName === '') continue;

      const rawVotes = words(row['TotalVotes'] ?? '0').replaceAll(',', '');
      if (!/^\d+$/u.test(rawVotes)) continue;
      const voteCount = Number(rawVotes);

      const rawSeats = words(row['NumberofOfficeSeats'] ?? '1');
      const seatCount = /^\d+$/u.test(rawSeats) && Number(rawSeats) > 0 ? Number(rawSeats) : 1;

      const key = `${jurisdictionName}\u0000${office}`;
      let agg = byKey.get(key);
      if (agg === undefined) {
        agg = {
          jurisdictionName,
          office,
          electionDate: cycle.electionDate,
          sourceUrl,
          seats: seatCount,
          counties: new Set<string>(),
          votes: new Map<string, number>(),
          flaggedWinners: new Set<string>(),
          hasWinnerColumn: Object.prototype.hasOwnProperty.call(row, 'Winner'),
        };
        byKey.set(key, agg);
      }

      const county = words(row['ReportingCountyName'] ?? row['CountyName'] ?? '');
      if (county !== '') agg.counties.add(county);

      agg.votes.set(ballotName, (agg.votes.get(ballotName) ?? 0) + voteCount);
      if (agg.hasWinnerColumn && isWinnerFlag(row['Winner'])) {
        agg.flaggedWinners.add(ballotName);
      }
    }

    contests.push(...byKey.values());
  }

  if (contests.length === 0) {
    return {
      rows: [],
      droppedContact: 0,
      skippedUncertified,
      skippedDisagreement,
      skippedUnresolvedLabel,
      skippedWriteInWins,
      unread: [],
    };
  }

  // Group resolved contests by school corporation to derive board sizes across 2024 + 2026 cycles.
  const seatsByDistrict = new Map<string, Map<string, number>>();
  const resolvedContests: { readonly agg: ContestAgg; readonly districtName: string }[] = [];

  for (const agg of contests) {
    const districtName = resolveIndianaSchoolDistrictLabel(
      agg.jurisdictionName,
      agg.office,
      opts.districtAliases,
    );
    if (districtName === null) {
      skippedUnresolvedLabel += 1;
      continue;
    }
    resolvedContests.push({ agg, districtName });

    const yearMap = seatsByDistrict.get(districtName.toLowerCase()) ?? new Map<string, number>();
    yearMap.set(agg.electionDate, (yearMap.get(agg.electionDate) ?? 0) + agg.seats);
    seatsByDistrict.set(districtName.toLowerCase(), yearMap);
  }

  // Sort newest election first so a later cycle takes precedence on person deduplication.
  resolvedContests.sort(
    (a, b) =>
      byteOrder(b.agg.electionDate, a.agg.electionDate) ||
      byteOrder(a.districtName, b.districtName) ||
      byteOrder(a.agg.office, b.agg.office),
  );

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const { agg, districtName } of resolvedContests) {
    const ranked = [...agg.votes.entries()].sort((a, b) => b[1] - a[1] || byteOrder(a[0], b[0]));
    if (ranked.length === 0) continue;

    // Hold cutoff ties.
    if (ranked.length > agg.seats) {
      const lastIn = ranked[agg.seats - 1];
      const firstOut = ranked[agg.seats];
      if (lastIn !== undefined && firstOut !== undefined && lastIn[1] === firstOut[1]) {
        skippedDisagreement += 1;
        continue;
      }
    }

    const topN = ranked.slice(0, agg.seats);
    const topNSet = new Set(topN.map(([name]) => name));

    // When the CSV includes a Winner column, require exact agreement with top-N vote totals.
    if (agg.hasWinnerColumn && agg.flaggedWinners.size > 0) {
      const matches =
        agg.flaggedWinners.size === topNSet.size &&
        [...agg.flaggedWinners].every((name) => topNSet.has(name));
      if (!matches) {
        skippedDisagreement += 1;
        continue;
      }
    }

    const yearMap = seatsByDistrict.get(districtName.toLowerCase());
    const cycleYears = yearMap ? [...yearMap.keys()].sort(byteOrder).slice(-2) : [];
    const totalSeats = cycleYears.reduce((sum, y) => sum + (yearMap?.get(y) ?? 0), 0);
    const bodySize =
      cycleYears.length >= 2 && totalSeats >= 3 && totalSeats <= 11 ? totalSeats : null;
    const electionYears = cycleYears.map((d) => Number(d.slice(0, 4)));

    const seatMatch = SEAT_EXTRACT_RE.exec(agg.office);
    const seat = seatMatch?.[1] !== undefined ? words(seatMatch[1]) : null;
    const singleCounty = agg.counties.size === 1 ? ([...agg.counties][0] ?? null) : null;
    const county =
      singleCounty === null
        ? null
        : singleCounty.toLowerCase().endsWith('county')
          ? singleCounty
          : `${singleCounty} County`;

    const startYear = Number(agg.electionDate.slice(0, 4)) + 1;
    const termStart = `${String(startYear)}-01-01`;
    const termEnd = `${String(startYear + 4)}-01-01`;

    for (const [candidate, votes] of topN) {
      if (votes <= 0) continue;
      if (WRITE_IN_RE.test(candidate)) {
        skippedWriteInWins += 1;
        continue;
      }

      const cleanedName = titleCaseName(candidate);
      const holder = holderName(cleanedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedName, holder)
      ) {
        unread.push(`${districtName} | ${agg.office} | ${candidate}`);
        continue;
      }

      const dedupKey = `${districtName.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      rawRows.push(
        directoryRow({
          directory: IN_ENR_SCHOOL_BOARDS.key,
          unit: {
            state: 'IN',
            name: districtName,
            kind: 'school_district',
            county,
          },
          officeTitle: 'School Board Member',
          bodyName: `${districtName} School Board`,
          seat,
          holder,
          termStart,
          termEnd,
          selection: 'elected',
          electionMonth: 11,
          electionYears,
          bodySize,
          sourceUrl: agg.sourceUrl,
          quote: words(
            `${districtName} | ${agg.office} | ${agg.electionDate} | ${holder.full} (${String(votes)} votes)`,
          ),
          readOn: opts.readOn,
          asOf: agg.electionDate,
        }),
      );
    }
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    droppedContact: clean.droppedContact,
    skippedUncertified,
    skippedDisagreement,
    skippedUnresolvedLabel,
    skippedWriteInWins,
    unread: withoutContact(unread),
  };
}

export const IN_ENR_SCHOOL_BOARDS_SAVE_PREFIX = 'owner-saves/in-enr-school-boards/';

function isCertifiedSettingsJson(raw: Uint8Array): boolean {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw).toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return false;
    const obj = parsed as Record<string, unknown>;
    if (obj['Certified'] === 'T') return true;
    const root = obj['Root'];
    return (
      typeof root === 'object' &&
      root !== null &&
      (root as Record<string, unknown>)['Certified'] === 'T'
    );
  } catch {
    return false;
  }
}

/**
 * Reads owner-saved certified Indiana `AllOfficeResults.csv` files from `ctx.bucket` without
 * issuing automated HTTP requests to `enr.indianavoters.in.gov` (`terms.decision: 'refuse'`).
 * Returns `kind: 'refused'` when no verified saved CSV package is present in the bucket.
 */
export async function readInEnrSchoolBoardsSave(
  ctx: RunContext,
  opts: {
    readonly prefix?: string;
    readonly districtAliases?: ReadonlyMap<string, string>;
  } = {},
): Promise<DirectoryRead> {
  const prefix = opts.prefix ?? IN_ENR_SCHOOL_BOARDS_SAVE_PREFIX;
  const csvKey2024 = `${prefix}2024-AllOfficeResults.csv`;
  const csvKey2026 = `${prefix}2026-AllOfficeResults.csv`;
  const settingsKey2026 = `${prefix}2026-settings.json`;

  const cycles: InAllOfficeCycleInput[] = [];
  const bytes2024 = await ctx.bucket.getBytes(csvKey2024);
  if (bytes2024 !== null) {
    cycles.push({
      electionDate: '2024-11-05',
      csvText: Buffer.from(bytes2024).toString('utf8'),
      certified: true,
      sourceUrl: IN_ALL_OFFICE_RESULTS_2024_URL,
    });
  }

  const bytes2026 = await ctx.bucket.getBytes(csvKey2026);
  if (bytes2026 !== null) {
    const settingsBytes = await ctx.bucket.getBytes(settingsKey2026);
    cycles.push({
      electionDate: '2026-11-03',
      csvText: Buffer.from(bytes2026).toString('utf8'),
      certified: settingsBytes !== null && isCertifiedSettingsJson(settingsBytes),
      sourceUrl: IN_ALL_OFFICE_RESULTS_LIVE_URL,
    });
  }

  if (cycles.length === 0) {
    return {
      kind: 'refused',
      directory: IN_ENR_SCHOOL_BOARDS.key,
      url: IN_ENR_SCHOOL_BOARDS.url,
      status: null,
    };
  }

  const parsed = parseInAllOfficeSchoolBoards(cycles, {
    readOn: ctx.today,
    ...(opts.districtAliases !== undefined ? { districtAliases: opts.districtAliases } : {}),
  });
  if (parsed === null) {
    return {
      kind: 'format',
      directory: IN_ENR_SCHOOL_BOARDS.key,
      url: IN_ENR_SCHOOL_BOARDS.url,
    };
  }

  return {
    kind: 'ok',
    directory: IN_ENR_SCHOOL_BOARDS.key,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, cycles.length, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
