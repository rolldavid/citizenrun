// Pennsylvania Department of State certified bulk precinct election returns reader.
// The Department publishes post-certification precinct returns as comma-delimited text files
// on www.pa.gov, indexed from the Election Data page. Each row records one candidate's votes
// in one precinct; rows are summed per contest and mapped to official office titles.
import { TUESDAY, novemberElectionDay, nthWeekdayOfMonth } from '@citizenrun/rules';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { ContestAccumulator, cleanCell, decodeText, fetchPage, sortTallies } from './read.ts';
import {
  applyPaWriteInAwardsToTallies,
  applyTieLotGuard,
  mergePaContestSupplement,
} from './pa-writein-supplements.ts';
import type {
  PaLotOutcome,
  PaTieLotContest,
  PaWriteInAwardRecord,
} from './pa-writein-supplements.ts';
import { PA_COUNTY_NAMES, parsePaPrecinctText, type PaPrecinct } from '../pa-precincts.ts';
import {
  joinPaWriteInAcceptanceStatus,
  parsePaAcceptanceStatusCsv,
} from './pa-writein-acceptance.ts';
import type {
  PaAcceptanceStatusRow,
  PaWriteInAcceptanceJoinResult,
  PaWriteInAwardInput,
} from './pa-writein-acceptance.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['pa-dos-results'] as const;

const SOURCE_ID = 'pa-dos-results';
const PA_HOST = 'https://www.pa.gov';
export const PA_ELECTION_DATA_URL =
  'https://www.pa.gov/agencies/dos/resources/voting-and-elections-resources/voting-and-election-statistics/election-data';
const PA_BULK_DATA_PREFIX =
  '/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/';
const HISTORY_FROM = '2018-01-01';

/** Official Pennsylvania county names indexed by the Department of State 1-67 county code. */
const PA_COUNTIES: Readonly<Record<number, string>> = {
  1: 'Adams',
  2: 'Allegheny',
  3: 'Armstrong',
  4: 'Beaver',
  5: 'Bedford',
  6: 'Berks',
  7: 'Blair',
  8: 'Bradford',
  9: 'Bucks',
  10: 'Butler',
  11: 'Cambria',
  12: 'Cameron',
  13: 'Carbon',
  14: 'Centre',
  15: 'Chester',
  16: 'Clarion',
  17: 'Clearfield',
  18: 'Clinton',
  19: 'Columbia',
  20: 'Crawford',
  21: 'Cumberland',
  22: 'Dauphin',
  23: 'Delaware',
  24: 'Elk',
  25: 'Erie',
  26: 'Fayette',
  27: 'Forest',
  28: 'Franklin',
  29: 'Fulton',
  30: 'Greene',
  31: 'Huntingdon',
  32: 'Indiana',
  33: 'Jefferson',
  34: 'Juniata',
  35: 'Lackawanna',
  36: 'Lancaster',
  37: 'Lawrence',
  38: 'Lebanon',
  39: 'Lehigh',
  40: 'Luzerne',
  41: 'Lycoming',
  42: 'McKean',
  43: 'Mercer',
  44: 'Mifflin',
  45: 'Monroe',
  46: 'Montgomery',
  47: 'Montour',
  48: 'Northampton',
  49: 'Northumberland',
  50: 'Perry',
  51: 'Philadelphia',
  52: 'Pike',
  53: 'Potter',
  54: 'Schuylkill',
  55: 'Snyder',
  56: 'Somerset',
  57: 'Sullivan',
  58: 'Susquehanna',
  59: 'Tioga',
  60: 'Union',
  61: 'Venango',
  62: 'Warren',
  63: 'Washington',
  64: 'Wayne',
  65: 'Westmoreland',
  66: 'Wyoming',
  67: 'York',
};

/** Official Pennsylvania Department of State office codes mapped to contest titles. */
const PA_OFFICES: Readonly<
  Record<string, { readonly title: string; readonly districted: boolean }>
> = {
  USP: { title: 'President of the United States', districted: false },
  USS: { title: 'United States Senator', districted: false },
  USC: { title: 'Representative in Congress', districted: true },
  GOV: { title: 'Governor', districted: false },
  LTG: { title: 'Lieutenant Governor', districted: false },
  ATT: { title: 'Attorney General', districted: false },
  AUD: { title: 'Auditor General', districted: false },
  TRE: { title: 'State Treasurer', districted: false },
  STS: { title: 'Senator in the General Assembly', districted: true },
  STH: { title: 'Representative in the General Assembly', districted: true },
  SPM: { title: 'Justice of the Supreme Court', districted: false },
  SPR: { title: 'Judge of the Superior Court', districted: false },
  CCJ: { title: 'Judge of the Commonwealth Court', districted: false },
  CPJ: { title: 'Judge of the Court of Common Pleas', districted: true },
  CPJA: { title: 'Judge of the Court of Common Pleas', districted: true },
  CPJP: { title: 'Judge of the Court of Common Pleas', districted: true },
  MCJ: { title: 'Judge of the Philadelphia Municipal Court', districted: false },
  DED: { title: 'Delegate to the Democratic National Convention', districted: true },
  DER: { title: 'Delegate to the Republican National Convention', districted: true },
  ADD: { title: 'Alternate Delegate to the Democratic National Convention', districted: true },
  ADR: { title: 'Alternate Delegate to the Republican National Convention', districted: true },
};

const PA_PARTIES: Readonly<Record<string, string>> = {
  DEM: 'Democratic',
  REP: 'Republican',
  LIB: 'Libertarian',
  LBR: 'Libertarian',
  GRN: 'Green',
  CST: 'Constitution',
  FWD: 'Forward',
  ASP: 'American Solidarity',
  KEY: 'Keystone',
  IND: 'Independent',
  SWP: 'Socialist Workers',
  'D/R': 'Democratic / Republican',
};

const ELECTION_LABELS: Readonly<Record<string, string>> = {
  P: 'Primary Election',
  G: 'General Election',
  M: 'Municipal Election',
  S: 'Special Election',
};

export type PaElection = {
  readonly date: string;
  readonly kind: 'primary' | 'general' | 'municipal';
  readonly url: string;
};

export type PaPrecinctStatsFile = {
  readonly date: string;
  readonly kind: 'primary' | 'general' | 'municipal';
  readonly url: string;
};

/**
 * Extracts robots-allowed bulk precinct voter registration statistics links (`/bulk-data/.../vr/`)
 * from the PA Election Data page. Paths under `/voting-and-election-statistics/` are disallowed
 * by www.pa.gov/robots.txt and are never returned.
 */
export function paPrecinctStatsLinks(html: string): readonly PaPrecinctStatsFile[] {
  const $ = load(html);
  const byDate = new Map<string, PaPrecinctStatsFile>();
  $('a[href]').each((_, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    const cleanHref = rawHref.split(/[?#]/u)[0] ?? '';
    if (!cleanHref.includes(PA_BULK_DATA_PREFIX) || !/\.(?:txt|csv)$/iu.test(cleanHref)) return;
    const fileName = cleanHref.slice(cleanHref.lastIndexOf('/') + 1);
    if (/readme/iu.test(fileName)) return;

    let yearStr: string | undefined;
    let kind: PaPrecinctStatsFile['kind'] | null = null;
    const vrNamed =
      /^voterregistration_(?<year>\d{4})_(?<kind>primary|general|municipal)(?:_precinct)?\.(?:txt|csv)$/iu.exec(
        fileName,
      );
    if (vrNamed?.groups !== undefined) {
      yearStr = vrNamed.groups['year'];
      const rawKind = (vrNamed.groups['kind'] ?? '').toLowerCase();
      kind = rawKind === 'primary' ? 'primary' : rawKind === 'municipal' ? 'municipal' : 'general';
    } else {
      const vrStat = /^vrstat(?<year>\d{4})_(?<codeChar>[pgm])(?:[^/.]*)\.(?:txt|csv)$/iu.exec(
        fileName,
      );
      if (vrStat?.groups !== undefined) {
        yearStr = vrStat.groups['year'];
        const codeChar = (vrStat.groups['codeChar'] ?? '').toLowerCase();
        kind = codeChar === 'p' ? 'primary' : codeChar === 'm' ? 'municipal' : 'general';
      }
    }
    if (yearStr === undefined || kind === null) return;
    const year = Number(yearStr);
    if (!Number.isInteger(year) || year < 2018) return;
    const date = paElectionDate(year, kind);
    if (date < HISTORY_FROM) return;
    const url = rawHref.startsWith('http') ? rawHref : `${PA_HOST}${rawHref}`;
    if (!byDate.has(date)) {
      byDate.set(date, { date, kind, url });
    }
  });
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * Extracts collapsed Pennsylvania precinct units (reading the voting district field, padding county
 * FIPS and 6-character VTD codes, and collapsing district-suffix split rows) from a PA DOS bulk
 * precinct returns or voter registration statistics export.
 */
export function parsePaReturnsPrecincts(text: string): readonly PaPrecinct[] {
  return parsePaPrecinctText(text).precincts;
}

export { PA_COUNTY_NAMES };

/** Pennsylvania election date for a given year and election kind. */
export function paElectionDate(year: number, kind: 'primary' | 'general' | 'municipal'): string {
  if (kind === 'general' || kind === 'municipal') {
    return novemberElectionDay(year);
  }
  if (year === 2020) return '2020-06-02';
  return year % 4 === 0
    ? nthWeekdayOfMonth(year, 4, TUESDAY, 4)
    : nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

/** Extracts post-certification precinct election returns links from the PA Election Data page. */
export function paElections(html: string): readonly PaElection[] {
  const $ = load(html);
  const byDate = new Map<string, PaElection>();
  $('a[href]').each((_, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    const cleanHref = rawHref.split(/[?#]/u)[0] ?? '';
    if (!cleanHref.includes(PA_BULK_DATA_PREFIX) || !/\.(?:txt|csv)$/iu.test(cleanHref)) return;
    const fileName = cleanHref.slice(cleanHref.lastIndexOf('/') + 1);
    if (/readme/iu.test(fileName)) return;

    let yearStr: string | undefined;
    let kind: PaElection['kind'] | null = null;

    const standard =
      /^electionreturns_(?<year>\d{4})_(?<kind>(?:general|municipal)[_-]primary|(?:general|municipal|primary)[_-]election|primary|general|municipal)[_-]precinct[_-]?returns?(?:[_-][^/.]+)?\.(?:txt|csv)$/iu.exec(
        fileName,
      );
    if (standard?.groups !== undefined) {
      yearStr = standard.groups['year'];
      const rawKind = (standard.groups['kind'] ?? '').toLowerCase().replace(/-/gu, '_');
      if (rawKind.includes('primary')) {
        kind = 'primary';
      } else if (rawKind.startsWith('municipal')) {
        kind = 'municipal';
      } else if (rawKind.startsWith('general')) {
        kind = 'general';
      }
    } else {
      const erstat = /^erstat_(?<year>\d{4})_(?<codeChar>[pgm])(?:_[^/]+)?\.(?:txt|csv)$/iu.exec(
        fileName,
      );
      if (erstat?.groups !== undefined) {
        yearStr = erstat.groups['year'];
        const codeChar = (erstat.groups['codeChar'] ?? '').toLowerCase();
        kind = codeChar === 'p' ? 'primary' : codeChar === 'm' ? 'municipal' : 'general';
      }
    }

    if (yearStr === undefined || kind === null) return;
    const year = Number(yearStr);
    if (!Number.isInteger(year) || year < 2018) return;
    const date = paElectionDate(year, kind);
    if (date < HISTORY_FROM) return;
    const url = rawHref.startsWith('http') ? rawHref : `${PA_HOST}${rawHref}`;
    if (!byDate.has(date)) {
      byDate.set(date, { date, kind, url });
    }
  });
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Splits one RFC-4180 CSV line into trimmed fields without allocating intermediate arrays per char. */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  const len = line.length;
  let i = 0;
  while (i <= len) {
    if (i < len && line[i] === '"') {
      i += 1;
      let field = '';
      while (i < len) {
        const ch = line[i];
        if (ch === '"') {
          if (i + 1 < len && line[i + 1] === '"') {
            field += '"';
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          field += ch ?? '';
          i += 1;
        }
      }
      fields.push(field);
      if (i < len && line[i] === ',') {
        i += 1;
      } else {
        break;
      }
    } else {
      const next = line.indexOf(',', i);
      if (next === -1) {
        fields.push(line.slice(i));
        break;
      }
      fields.push(line.slice(i, next));
      i = next + 1;
    }
  }
  return fields;
}

/** Parses an integer cell, tolerating trailing `.0` emitted by spreadsheet exports. */
function parsePaInt(raw: string | undefined): number | null {
  const cleaned = cleanCell(raw).replace(/\.0+$/u, '');
  if (cleaned === '') return null;
  if (!/^\d{1,10}$/u.test(cleaned)) return null;
  return Number(cleaned);
}

function partyNameOf(code: string): string | null {
  const upper = code.trim().toUpperCase();
  if (upper === '') return null;
  return PA_PARTIES[upper] ?? upper;
}

function formatCandidateName(first: string, middle: string, last: string, suffix: string): string {
  return [first, middle, last, suffix]
    .map((part) => cleanCell(part))
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/gu, ' ');
}

function isValidFirstRow(fields: readonly string[], expectedYear: string | null): boolean {
  if (fields.length < 37) return false;
  const year = parsePaInt(fields[0]);
  const type = cleanCell(fields[1]).toUpperCase();
  const county = parsePaInt(fields[2]);
  const office = cleanCell(fields[8]).toUpperCase();
  if (year === null || year < 2000 || year > 2100) return false;
  if (expectedYear !== null && String(year) !== expectedYear) return false;
  if (type !== 'P' && type !== 'G' && type !== 'M' && type !== 'S') return false;
  if (county === null || !(county in PA_COUNTIES)) return false;
  if (!/^[A-Z0-9]{2,6}$/u.test(office)) return false;
  return parsePaInt(fields[15]) !== null;
}

/**
 * Parses a Pennsylvania Department of State headerless bulk precinct election returns CSV
 * into statewide contest tallies. Retention questions and ballot questions are excluded.
 */
export type ParsePaTextOptions = {
  readonly supplementTallies?: readonly ContestTally[];
  readonly declaredScope?: readonly string[];
  readonly writeInAwards?: readonly PaWriteInAwardRecord[];
  readonly tieNotices?: readonly PaTieLotContest[];
  readonly lotOutcomes?: readonly PaLotOutcome[];
};

export function parsePaText(
  text: string,
  date: string,
  options?: ParsePaTextOptions,
): readonly ContestTally[] {
  const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const expectedYear = /^\d{4}-\d{2}-\d{2}$/u.test(date) ? date.slice(0, 4) : null;
  const contests = new Map<string, ContestAccumulator>();
  const retentionByContest = new Map<string, Set<string>>();
  let checkedFirst = false;

  const lines = stripped.split(/\r?\n/u);
  for (const line of lines) {
    if (line.trim() === '') continue;
    const fields = splitCsvLine(line);
    if (!checkedFirst) {
      checkedFirst = true;
      if (!isValidFirstRow(fields, expectedYear)) {
        throw new ResultsFormatError(
          SOURCE_ID,
          'the file is not a Pennsylvania bulk precinct returns export',
        );
      }
    }
    if (fields.length < 37) {
      throw new ResultsFormatError(SOURCE_ID, 'a row has fewer than 37 columns');
    }

    const recordType = cleanCell(fields[fields.length - 5]).toUpperCase();
    const ballotQuestion = cleanCell(fields[fields.length - 6]);
    if (ballotQuestion !== '') continue;

    const electionType = cleanCell(fields[1]).toUpperCase();
    const countyCode = parsePaInt(fields[2]);
    const districtNum = parsePaInt(fields[5]) ?? 0;
    const officeCode = cleanCell(fields[8]).toUpperCase();
    const partyCode = cleanCell(fields[9]).toUpperCase();
    const last = fields[11] ?? '';
    const first = fields[12] ?? '';
    const middle = fields[13] ?? '';
    const suffix = fields[14] ?? '';
    const votes = parsePaInt(fields[15]);
    const yesVotes = parsePaInt(fields[16]) ?? 0;
    const noVotes = parsePaInt(fields[17]) ?? 0;

    if (countyCode === null || votes === null || officeCode === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row has an invalid county, office, or vote count');
    }

    const mappedOffice = PA_OFFICES[officeCode];
    const contestTitle = mappedOffice?.title ?? officeCode;
    const districtText =
      (mappedOffice?.districted ?? districtNum > 0) && districtNum > 0 ? String(districtNum) : null;
    const isPrimary = electionType === 'P';
    const candidateParty = partyNameOf(partyCode);
    const contestParty = isPrimary ? candidateParty : null;
    const electionLabel = ELECTION_LABELS[electionType] ?? null;
    const candidateName = formatCandidateName(first, middle, last, suffix);
    if (candidateName === '') continue;

    const key = `${officeCode}\u0000${districtText ?? ''}\u0000${contestParty ?? ''}`;
    if (recordType === 'RET' || (votes === 0 && (yesVotes > 0 || noVotes > 0))) {
      let retSet = retentionByContest.get(key);
      if (retSet === undefined) {
        retSet = new Set<string>();
        retentionByContest.set(key, retSet);
      }
      retSet.add(candidateName);
      continue;
    }

    let contest = contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(contestTitle, {
        districtText,
        partyText: contestParty,
        electionLabel,
      });
      contests.set(key, contest);
    }

    contest.add({
      choice: candidateName,
      namedWriteIn: null,
      partyText: candidateParty,
      votes,
      place: PA_COUNTIES[countyCode] ?? null,
      magnitude: null,
    });
  }

  if (!checkedFirst) {
    throw new ResultsFormatError(SOURCE_ID, 'the export is empty');
  }

  const tallies: ContestTally[] = [];
  for (const [key, contest] of contests) {
    const retentionNames = retentionByContest.get(key);
    if (retentionNames !== undefined) {
      for (const name of retentionNames) {
        contest.candidates.delete(name);
      }
    }
    if (contest.candidates.size === 0 && contest.writeInTotal === 0) continue;
    tallies.push(contest.tally(SOURCE_ID));
  }
  let resolved: readonly ContestTally[] = tallies;
  if (options?.supplementTallies !== undefined && options.supplementTallies.length > 0) {
    resolved = mergePaContestSupplement(
      resolved,
      options.supplementTallies,
      options.declaredScope !== undefined ? { declaredScope: options.declaredScope } : undefined,
    ).tallies;
  }
  if (options?.writeInAwards !== undefined && options.writeInAwards.length > 0) {
    resolved = applyPaWriteInAwardsToTallies(resolved, options.writeInAwards);
  }
  const tieGuarded = applyTieLotGuard(
    resolved,
    options?.tieNotices ?? [],
    options?.lotOutcomes ?? [],
  );
  return sortTallies(tieGuarded.tallies);
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly PaElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly PaElection[] | null> {
  let elections = electionsByRun.get(ctx);
  if (elections === undefined) {
    elections = fetchPage(ctx, SOURCE, PA_ELECTION_DATA_URL).then((page) =>
      page === null ? null : paElections(decodeText(page.bytes)),
    );
    electionsByRun.set(ctx, elections);
  }
  return elections;
}

function isCertifiedBulkUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'www.pa.gov' && parsed.pathname.startsWith(PA_BULK_DATA_PREFIX);
  } catch {
    return false;
  }
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'PA',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await runElections(ctx);
    if (elections === null) return null;
    return elections.map((e) => e.date);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    if (elections === null) throw new ResultsFetchError(SOURCE_ID, 'election_data_page_not_found');
    const election = elections.find((e) => e.date === date);
    if (election === undefined) return null;
    const fileName = election.url.slice(election.url.lastIndexOf('/') + 1);
    return downloadExport(ctx, SOURCE, { date, url: election.url, fileName, previous });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parsePaText(decodeText(raw), date));
  },

  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    if (!isCertifiedBulkUrl(stored.url)) return Promise.resolve(false);
    const head = decodeText(raw.subarray(0, 4096));
    const firstLine = head.split(/\r?\n/u).find((line) => line.trim() !== '');
    if (firstLine === undefined) return Promise.resolve(false);
    return Promise.resolve(isValidFirstRow(splitCsvLine(firstLine), stored.date.slice(0, 4)));
  },
};

/**
 * Gates Pennsylvania county election-board write-in awards (e.g. Judge/Inspector of Elections)
 * against an independent county acceptance/declination status table so declined, unverified, or
 * duplicate-role conflicted write-ins are never seated as serving officeholders.
 */
export function applyPaWriteInAcceptanceGate(input: {
  readonly awards: readonly PaWriteInAwardInput[];
  readonly statusCsv?: string | undefined;
  readonly statusRows?: readonly PaAcceptanceStatusRow[] | undefined;
  readonly allowPlusOneLineOffset?: boolean | undefined;
}): PaWriteInAcceptanceJoinResult {
  const statusRows =
    input.statusRows ??
    (input.statusCsv !== undefined ? parsePaAcceptanceStatusCsv(input.statusCsv) : []);
  return joinPaWriteInAcceptanceStatus({
    awards: input.awards,
    statusRows,
    ...(input.allowPlusOneLineOffset === undefined
      ? {}
      : { allowPlusOneLineOffset: input.allowPlusOneLineOffset }),
  });
}

export const paResults: StateResultsSource = SOURCE;

export {
  applyPaWriteInAwardsToTallies,
  applyTieLotGuard,
  diffBucksWriteInEditions,
  hasUnresolvedVoteTie,
  isZeroVoteTemplateShell,
  mergePaContestSupplement,
  normalizeBeaverPrecinct,
  normalizeBucksPrecinct,
  normalizeDauphinPrecinct,
  normalizeNorthumberlandPrecinct,
  normalizePaBoardRole,
  parseBeaverTieLotNotice,
  parseBucksWriteInAwards,
  parseDauphinWriteInAwards,
  parseNorthumberlandWriteInAwards,
  reconcilePaWriteInAwards,
} from './pa-writein-supplements.ts';
export type {
  PaBaseContestContender,
  PaEditionDelta,
  PaElectionBoardRole,
  PaLotOutcome,
  PaSupplementMergeResult,
  PaTieLotContest,
  PaWriteInAwardRecord,
  PaWriteInAwardStatus,
} from './pa-writein-supplements.ts';
