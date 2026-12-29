// Arizona Justices of the Peace and Constables across seven counties (Apache, Graham, Pima,
// Pinal, Santa Cruz, Yavapai, and Yuma) from pinned OpenElections county precinct CSVs for the
// November 2024 and November 2026 general elections (`openelections/openelections-data-az`),
// plus a strict magnitude-gated contested board parser.
//
// In Arizona, partisan nominees running unopposed remain on the general election ballot, so
// precinct CSVs capture both contested and sole-nominee winners for all 52 precinct judicial and
// constable seats across these seven counties:
// - Apache (5), Graham (1), Pima (18), Pinal (11), Santa Cruz (2), Yavapai (10), Yuma (5).
//
// Rules enforced:
// - Sums candidate votes across all precincts and voting modes; requires votes > 0, no first-place
//   tie, and top named candidate strictly ahead of any write-in total.
// - Rejects all write-in, overvote, undervote, blank, total, and scattered lines so no row ever
//   emits "Write in" / "Write-In" as a person name.
// - Normalizes precinct labels across 2024 and 2026 formats so overlapping races (Pima Precinct 6,
//   Pinal Precinct 4, Yavapai Bagdad/Yarnell Constable, Santa Cruz Justice of the Peace) merge on
//   one seat key where the later election (2026) wins.
// - Rows without a precinct name stand for the whole county (`seat: null`).
// - Applies statutory four-year terms under A.R.S. §§ 22-102 and 22-111: 2024 winners run
//   2025-01-01 through 2028-12-31; 2026 winners start 2027-01-01 and run through 2030-12-31.
// - Strips all personal contact data and runs `cleanRows` on every emitted row.
import { looksPersonal } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
  isTermEndBeyondReaderFloor,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const SOURCE_IDS = ['az-precinct-officers'] as const;

export const AZ_OPENELECTIONS_REPO = 'openelections-data-az';
export const AZ_OPENELECTIONS_HEAD_URL = `https://api.github.com/repos/openelections/${AZ_OPENELECTIONS_REPO}/commits/HEAD`;
export const AZ_PRECINCT_OFFICERS_URL =
  'https://github.com/openelections/openelections-data-az/tree/master/2026/counties';

export const AZ_PRECINCT_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'Arizona County Precinct Election Results — Justices of the Peace and Constables (7 Counties)',
  publisher: 'OpenElections (Arizona County Election Offices)',
  url: AZ_PRECINCT_OFFICERS_URL,
  hosts: ['api.github.com', 'raw.githubusercontent.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://openelections.net/about/',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'seat',
    'holder',
    'party',
    'termStart',
    'termEnd',
    'termYears',
    'selection',
  ],
  notes:
    'Extracts the 52 Justice of the Peace and Constable winners across Apache, Graham, Pima, Pinal, Santa Cruz, Yavapai, and Yuma counties from pinned 2024 and 2026 OpenElections county CSVs. Later election supersedes overlapping seats, blank precincts represent countywide seats, terms follow A.R.S. §§ 22-102 and 22-111 (2025-2028 and 2027-2030), and write-ins and contact data are rejected.',
};

export type AzCountyCsvTarget = {
  readonly county: string;
  readonly slug: string;
  readonly electionDate: string;
  readonly filePath: string;
};

/** The seven Arizona counties whose 2024 and 2026 precinct CSVs carry the 52 JP and Constable seats. */
export const AZ_SEVEN_PRECINCT_COUNTIES = [
  { county: 'Apache', slug: 'apache' },
  { county: 'Graham', slug: 'graham' },
  { county: 'Pima', slug: 'pima' },
  { county: 'Pinal', slug: 'pinal' },
  { county: 'Santa Cruz', slug: 'santa_cruz' },
  { county: 'Yavapai', slug: 'yavapai' },
  { county: 'Yuma', slug: 'yuma' },
] as const;

export const AZ_PRECINCT_CSV_TARGETS: readonly AzCountyCsvTarget[] = [
  ...AZ_SEVEN_PRECINCT_COUNTIES.map(({ county, slug }) => ({
    county,
    slug,
    electionDate: '2024-11-05',
    filePath: `2024/General/20241105__az__general__${slug}__precinct.csv`,
  })),
  ...AZ_SEVEN_PRECINCT_COUNTIES.map(({ county, slug }) => ({
    county,
    slug,
    electionDate: '2026-11-03',
    filePath: `2026/counties/20261103__az__general__${slug}__precinct.csv`,
  })),
];

const MAX_CSV_BYTES = 35_000_000;
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/u;
const SNAPSHOT_KEY = 'state-local-rosters/az-precinct-officers/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

const NON_CANDIDATE_RE =
  /^(?:write[\s-]*ins?(?:\s+(?:votes?|totals?|candidate))?|unqualified\s+write[\s-]*in|over\s*votes?|under\s*votes?|blanks?(?:\s+votes?)?|totals?(?:\s+votes?)?|ballots?(?:\s+cast)?|registered(?:\s+voters)?|not\s+assigned|scatter(?:ed|ing)?|none|no\s+candidate(?:\s+filed)?)$|\(\s*write[\s-]*in\s*\)\s*$/iu;

const WRITE_IN_RE = /\bwrite[\s-]*ins?\b/iu;

const VOTE_MODE_COLUMNS = [
  'early_voting',
  'election_day',
  'provisional',
  'early',
  'late_early',
  'absentee',
  'mail',
] as const;

const SUFFIX_SET = new Set(['JR', 'JR.', 'SR', 'SR.', 'II', 'III', 'IV', 'V']);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normColKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/u, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/gu, '');
}

function readCol(row: Readonly<Record<string, string>>, names: readonly string[]): string {
  const lowered = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    lowered.set(normColKey(k), v);
  }
  for (const name of names) {
    const val = lowered.get(name);
    if (val !== undefined) return words(val);
  }
  return '';
}

function parseVotesCell(raw: string): number {
  const cleaned = raw.replaceAll(',', '').trim();
  if (cleaned === '') return 0;
  if (/^\d+(?:\.0)?$/u.test(cleaned)) return Math.trunc(Number(cleaned));
  return 0;
}

function extractRowVotes(row: Readonly<Record<string, string>>): number {
  const direct = parseVotesCell(readCol(row, ['votes', 'total_votes', 'totalvotes']));
  if (direct > 0) return direct;
  let sum = 0;
  for (const col of VOTE_MODE_COLUMNS) {
    sum += parseVotesCell(readCol(row, [col]));
  }
  return sum;
}

function titleCaseNamePart(token: string): string {
  if (token === '') return token;
  if (/^[A-Z]\.?$/u.test(token)) return token;
  const upper = token.toUpperCase();
  if (SUFFIX_SET.has(upper)) {
    if (upper === 'JR' || upper === 'JR.') return 'Jr.';
    if (upper === 'SR' || upper === 'SR.') return 'Sr.';
    return upper;
  }
  return token
    .split('-')
    .map((part) => {
      if (part === '') return part;
      const lower = part.toLowerCase();
      if (lower.startsWith('mc') && lower.length > 2) {
        return `Mc${lower.charAt(2).toUpperCase()}${lower.slice(3)}`;
      }
      if (lower.startsWith("o'") && lower.length > 2) {
        return `O'${lower.charAt(2).toUpperCase()}${lower.slice(3)}`;
      }
      return `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
    })
    .join('-');
}

/**
 * Normalizes OpenElections AZ candidate strings (`FORMAN, ROBERT J.`, `John CAMMARANO`,
 * `Thomas SCHENEK JR.`, `Miguel A. López`) into clean `First [Middle] Last [Suffix]` names.
 */
export function normalizeAzResultName(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || NON_CANDIDATE_RE.test(cleaned) || WRITE_IN_RE.test(cleaned)) {
    return null;
  }
  if (looksPersonal(cleaned)) return null;

  // Handle `LAST, FIRST [MIDDLE] [SUFFIX]`
  const commaParts = cleaned.split(',').map((p) => words(p));
  if (
    commaParts.length === 2 &&
    commaParts[0] !== undefined &&
    commaParts[1] !== undefined &&
    commaParts[0] !== '' &&
    commaParts[1] !== '' &&
    !SUFFIX_SET.has(commaParts[1].toUpperCase())
  ) {
    const lastPart = commaParts[0];
    const firstTokens = commaParts[1].split(' ').filter((t) => t !== '');
    let suffix: string | null = null;
    const lastTok = firstTokens.at(-1);
    if (lastTok !== undefined && SUFFIX_SET.has(lastTok.toUpperCase())) {
      suffix = firstTokens.pop() ?? null;
    }
    const fmt = (s: string) =>
      s
        .split(' ')
        .map((t) => (t === t.toUpperCase() && t.length > 1 ? titleCaseNamePart(t) : t))
        .join(' ');
    return [
      fmt(firstTokens.join(' ')),
      fmt(lastPart),
      ...(suffix === null ? [] : [titleCaseNamePart(suffix)]),
    ]
      .filter((p) => p !== '')
      .join(' ');
  }

  // Handle `First LAST [SUFFIX]` (e.g. `John CAMMARANO`, `Tracy ETHRIDGE-NIELSEN`, `Thomas SCHENEK JR.`)
  return cleaned
    .split(' ')
    .map((tok) => {
      if (SUFFIX_SET.has(tok.toUpperCase())) return titleCaseNamePart(tok);
      if (tok === tok.toUpperCase() && tok.length > 1 && /[A-Z]/u.test(tok)) {
        return titleCaseNamePart(tok);
      }
      return tok;
    })
    .join(' ');
}

function normalizePartyCode(raw: string): string | null {
  const clean = words(raw).toUpperCase();
  if (clean === '' || clean === 'NP' || clean === 'NONPARTISAN' || clean === 'N/A') return null;
  if (clean === 'REP' || clean === 'R' || clean === 'REPUBLICAN') return 'REP';
  if (clean === 'DEM' || clean === 'D' || clean === 'DEMOCRAT' || clean === 'DEMOCRATIC') {
    return 'DEM';
  }
  if (clean === 'LIB' || clean === 'LBT' || clean === 'LIBERTARIAN') return 'LIB';
  if (clean === 'GRN' || clean === 'GREEN') return 'GRN';
  if (clean === 'IND' || clean === 'INDEPENDENT') return 'IND';
  return clean;
}

export type AzPrecinctRole = 'justice_of_the_peace' | 'constable';

/**
 * Normalizes a Justice of the Peace or Constable precinct label across 2024 and 2026 CSV formats
 * so overlapping contests (Pima Precinct 6, Pinal Precinct 4, Yavapai Bagdad/Yarnell, Santa Cruz)
 * map to identical keys. Returns `null` for countywide seats with no precinct name.
 */
export function normalizeAzPrecinctLabel(
  rawOffice: string,
  rawDistrict: string,
): { readonly key: string; readonly label: string | null } {
  const dist = words(rawDistrict);
  let extracted = dist;

  if (extracted === '') {
    // Check inline precinct suffix inside `office` (e.g., `Justice of the Peace Precinct 10`,
    // `Constable Precinct 4`, `CONSTABLE: BAGDAD/YARNELL`)
    const inlinePrec =
      /\b(?:justice\s+)?(?:precinct|prec\.?|pct\.?)\s*#?\s*([A-Za-z0-9/ -]+)$/iu.exec(rawOffice);
    if (inlinePrec?.[1] !== undefined) {
      extracted = `Precinct ${words(inlinePrec[1])}`;
    } else {
      const colonName = /^(?:justice\s+of\s+the\s+peace|constable)\s*[:–—-]\s*(.+)$/iu.exec(
        words(rawOffice),
      );
      if (colonName?.[1] !== undefined) {
        extracted = words(colonName[1]);
      }
    }
  }

  if (extracted === '') {
    return { key: 'countywide', label: null };
  }

  // Pure numeric or `PCT N` / `Prec. N` / `Justice Prec. N` / `Precinct N`
  const numPrec = /^(?:justice\s+)?(?:precinct|prec\.?|pct\.?)?\s*#?\s*(\d{1,2})$/iu.exec(
    extracted,
  );
  if (numPrec?.[1] !== undefined) {
    const n = String(Number(numPrec[1]));
    return { key: `precinct-${n}`, label: `Precinct ${n}` };
  }

  // Named precinct with trailing number (`Round Valley Prec 1`, `St. Johns Prec 2`, `North Star Prec 3`)
  const namedNum = /^(.+?)\s+(?:precinct|prec\.?|pct\.?)\s*#?\s*(\d{1,2})$/iu.exec(extracted);
  if (namedNum?.[1] !== undefined && namedNum[2] !== undefined) {
    const place = words(namedNum[1]);
    const n = String(Number(namedNum[2]));
    return {
      key: `${place.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}-${n}`,
      label: `${place} Precinct ${n}`,
    };
  }

  // Named precinct (`Prescott`, `Bagdad/Yarnell`, `Mayer`, `Verde Valley`, `Seligman`)
  const stripped = words(extracted.replace(/\s+precinct$/iu, ''));
  const formatted =
    stripped === stripped.toUpperCase() && /[A-Z]/u.test(stripped)
      ? stripped
          .split('/')
          .map((seg) =>
            seg
              .split(' ')
              .map((w) => titleCaseNamePart(w))
              .join(' '),
          )
          .join('/')
      : stripped;
  return {
    key: formatted.toLowerCase().replace(/[^a-z0-9]+/gu, '-'),
    label: `${formatted} Precinct`,
  };
}

export type AzPrecinctOfficerWinner = {
  readonly county: string;
  readonly role: AzPrecinctRole;
  readonly precinctKey: string;
  readonly precinctLabel: string | null;
  readonly electionDate: string;
  readonly candidateName: string;
  readonly party: string | null;
  readonly votes: number;
  readonly sourceUrl: string;
};

/**
 * Parses one Arizona OpenElections county precinct CSV for Justice of the Peace and Constable
 * winners, summing votes across all precincts and rejecting write-ins, ties, and PII.
 */
export function parseAzPrecinctOfficersCsv(
  csvText: string,
  opts: {
    readonly county: string;
    readonly electionDate: string;
    readonly sourceUrl: string;
  },
): {
  readonly winners: readonly AzPrecinctOfficerWinner[];
  readonly droppedWriteIns: number;
  readonly tiedContests: number;
} {
  const cleaned = csvText.replace(/^\uFEFF/u, '').trim();
  if (cleaned === '') return { winners: [], droppedWriteIns: 0, tiedContests: 0 };

  const records = parseCsv<Record<string, string>>(cleaned, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
  });

  type CandAgg = { displayName: string; party: string | null; votes: number };
  type ContestAgg = {
    readonly role: AzPrecinctRole;
    readonly precinctKey: string;
    readonly precinctLabel: string | null;
    readonly candidates: Map<string, CandAgg>;
    writeInVotes: number;
  };

  const contests = new Map<string, ContestAgg>();
  let droppedWriteIns = 0;

  for (const row of records) {
    const rawOffice = readCol(row, ['office', 'contest', 'race']);
    let role: AzPrecinctRole | null = null;
    if (/\bjustice\s+of\s+the\s+peace\b/iu.test(rawOffice)) {
      role = 'justice_of_the_peace';
    } else if (/\bconstable\b/iu.test(rawOffice)) {
      role = 'constable';
    }
    if (role === null) continue;

    const rawDistrict = readCol(row, ['district', 'seat']);
    const rawCand = readCol(row, ['candidate', 'candidate_name', 'choice']);
    if (rawCand === '') continue;

    const precinct = normalizeAzPrecinctLabel(rawOffice, rawDistrict);
    const contestKey = `${role}|${precinct.key}`;
    let agg = contests.get(contestKey);
    if (agg === undefined) {
      agg = {
        role,
        precinctKey: precinct.key,
        precinctLabel: precinct.label,
        candidates: new Map<string, CandAgg>(),
        writeInVotes: 0,
      };
      contests.set(contestKey, agg);
    }

    const votes = extractRowVotes(row);
    if (WRITE_IN_RE.test(rawCand)) {
      droppedWriteIns += 1;
      agg.writeInVotes += votes;
      continue;
    }
    if (NON_CANDIDATE_RE.test(rawCand)) continue;

    const name = normalizeAzResultName(rawCand);
    if (name === null) continue;

    const party = normalizePartyCode(readCol(row, ['party', 'party_name']));
    const candKey = name.toLowerCase();
    const existing = agg.candidates.get(candKey);
    if (existing !== undefined) {
      existing.votes += votes;
      if (existing.party === null && party !== null) existing.party = party;
    } else {
      agg.candidates.set(candKey, { displayName: name, party, votes });
    }
  }

  const winners: AzPrecinctOfficerWinner[] = [];
  let tiedContests = 0;

  for (const contest of contests.values()) {
    const ranked = [...contest.candidates.values()]
      .filter((c) => c.votes > 0)
      .sort((a, b) => b.votes - a.votes || byteOrder(a.displayName, b.displayName));
    const top = ranked[0];
    if (top === undefined) continue;
    const runnerUp = ranked[1];
    if (runnerUp !== undefined && top.votes === runnerUp.votes) {
      tiedContests += 1;
      continue;
    }
    if (contest.writeInVotes > 0 && top.votes <= contest.writeInVotes) {
      continue;
    }
    winners.push({
      county: opts.county,
      role: contest.role,
      precinctKey: contest.precinctKey,
      precinctLabel: contest.precinctLabel,
      electionDate: opts.electionDate,
      candidateName: top.displayName,
      party: top.party,
      votes: top.votes,
      sourceUrl: opts.sourceUrl,
    });
  }

  return { winners, droppedWriteIns, tiedContests };
}

/**
 * Merges multi-cycle (2024 + 2026) Justice of the Peace and Constable winners by
 * `(county, role, precinctKey)`, ensuring the later election wins when a seat appears in both
 * cycles (e.g. Pima Precinct 6, Pinal Precinct 4, Yavapai Bagdad/Yarnell, Santa Cruz).
 */
export function mergeAzPrecinctOfficerWinners(
  cycles: readonly (readonly AzPrecinctOfficerWinner[])[],
): readonly AzPrecinctOfficerWinner[] {
  const bySeat = new Map<string, AzPrecinctOfficerWinner>();
  for (const cycle of cycles) {
    for (const winner of cycle) {
      const seatKey = `${winner.county.toLowerCase()}|${winner.role}|${winner.precinctKey}`;
      const existing = bySeat.get(seatKey);
      if (existing === undefined || winner.electionDate > existing.electionDate) {
        bySeat.set(seatKey, winner);
      }
    }
  }
  return [...bySeat.values()].sort((a, b) =>
    byteOrder(
      `${a.county.toLowerCase()}|${a.role}|${a.precinctKey}`,
      `${b.county.toLowerCase()}|${b.role}|${b.precinctKey}`,
    ),
  );
}

/** Converts merged Justice of the Peace and Constable winners into active `DirectoryRow` entries. */
export function azPrecinctOfficerRows(
  winners: readonly AzPrecinctOfficerWinner[],
  readOn: string,
): readonly DirectoryRow[] {
  if (!IsoDateSchema.safeParse(readOn).success) return [];
  const rows: DirectoryRow[] = [];

  for (const winner of winners) {
    const holder = holderName(winner.candidateName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(winner.candidateName, holder)
    ) {
      continue;
    }

    const electionYear = Number(winner.electionDate.slice(0, 4));
    const termStart = `${String(electionYear + 1)}-01-01`;
    const termEnd = `${String(electionYear + 4)}-12-31`;
    if (termEnd < '2027-01-01' || isTermEndBeyondReaderFloor(termEnd, readOn)) continue;

    const baseRole = winner.role === 'justice_of_the_peace' ? 'Justice of the Peace' : 'Constable';
    const countyName = `${winner.county} County`;
    const quoteOfficeLabel =
      winner.precinctLabel === null
        ? `${baseRole}, ${countyName}`
        : `${baseRole}, ${countyName}, ${winner.precinctLabel}`;

    const quoteParts = [
      quoteOfficeLabel,
      holder.full,
      ...(winner.party === null ? [] : [`(${winner.party})`]),
      `${String(winner.votes)} votes (${winner.electionDate}, term ${termStart} to ${termEnd})`,
    ];

    rows.push(
      directoryRow({
        directory: AZ_PRECINCT_OFFICERS.key,
        unit: {
          state: 'AZ',
          name: countyName,
          kind: 'county',
          county: null,
        },
        officeTitle: baseRole,
        seat: winner.precinctLabel,
        holder,
        party: winner.party,
        termStart,
        termEnd,
        termYears: 4,
        selection: 'elected',
        sourceUrl: winner.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn,
      }),
    );
  }

  return rows;
}

export type AzContestedBoardWinner = {
  readonly county: string;
  readonly contestName: string;
  readonly electionDate: string;
  readonly candidateName: string;
  readonly votes: number;
  readonly seats: number;
  readonly sourceUrl: string;
};

const BOARD_CONTEST_RE =
  /\b(?:board\s+member|governing\s+board|school\s+board|board\s+of\s+governors|fire\s+district|water\s+district|d\.?w\.?i\.?d\.?|sanitary\s+district|hospital\s+dist|college\s+dist|u\.?s\.?d\.?|e\.?s\.?d\.?|h\.?s\.?d\.?)\b/iu;

function normalizeBoardContestKey(office: string, district: string): string {
  const combined = district !== '' ? `${office} ${district}` : office;
  return words(combined)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Magnitude-gated contested board results extractor for Arizona county OpenElections CSVs
 * (school, fire, water, sanitary, hospital, and college boards).
 *
 * Because OpenElections CSVs do not print how many seats each multi-member board race fills,
 * callers MUST supply authoritative seat counts (`seatCountsByContest`, keyed by normalized
 * contest name from the sample ballot or board size). Any contest without an explicit positive
 * seat count is reported under `skippedUnknownMagnitude` and NEVER guessed from candidate count.
 */
export function parseAzContestedBoardCsv(
  csvText: string,
  opts: {
    readonly county: string;
    readonly electionDate: string;
    readonly sourceUrl: string;
    /** Map from normalized contest title (`office` or `office + district`) to official open seats. */
    readonly seatCountsByContest: ReadonlyMap<string, number> | Readonly<Record<string, number>>;
  },
): {
  readonly winners: readonly AzContestedBoardWinner[];
  readonly skippedUnknownMagnitude: readonly string[];
  readonly tiedContests: readonly string[];
  readonly droppedWriteIns: number;
} {
  const cleaned = csvText.replace(/^\uFEFF/u, '').trim();
  if (cleaned === '') {
    return { winners: [], skippedUnknownMagnitude: [], tiedContests: [], droppedWriteIns: 0 };
  }

  const magnitudeLookup = new Map<string, number>();
  const entries: readonly (readonly [string, number])[] =
    opts.seatCountsByContest instanceof Map
      ? [...opts.seatCountsByContest.entries()]
      : Object.entries(opts.seatCountsByContest);
  for (const [k, v] of entries) {
    if (Number.isInteger(v) && v >= 1) {
      magnitudeLookup.set(
        words(k)
          .toLowerCase()
          .replace(/[^a-z0-9]+/gu, ' ')
          .trim(),
        v,
      );
    }
  }

  const records = parseCsv<Record<string, string>>(cleaned, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
  });

  type BoardContestAgg = {
    readonly displayName: string;
    readonly key: string;
    readonly districtKey: string;
    readonly candidates: Map<string, { displayName: string; votes: number }>;
    writeInVotes: number;
  };

  const contests = new Map<string, BoardContestAgg>();
  let droppedWriteIns = 0;

  for (const row of records) {
    const rawOffice = readCol(row, ['office', 'contest', 'race']);
    const rawDistrict = readCol(row, ['district', 'seat']);
    const combined = rawDistrict !== '' ? `${rawOffice} / ${rawDistrict}` : rawOffice;
    if (!BOARD_CONTEST_RE.test(combined)) continue;
    if (/\b(?:board\s+of\s+supervisors|justice\s+of\s+the\s+peace|constable)\b/iu.test(combined)) {
      continue;
    }

    const rawCand = readCol(row, ['candidate', 'candidate_name', 'choice']);
    if (rawCand === '') continue;

    const key = normalizeBoardContestKey(rawOffice, rawDistrict);
    const districtKey = normalizeBoardContestKey(rawDistrict, '');
    let agg = contests.get(key);
    if (agg === undefined) {
      agg = {
        displayName: combined,
        key,
        districtKey,
        candidates: new Map(),
        writeInVotes: 0,
      };
      contests.set(key, agg);
    }

    const votes = extractRowVotes(row);
    if (WRITE_IN_RE.test(rawCand)) {
      droppedWriteIns += 1;
      agg.writeInVotes += votes;
      continue;
    }
    if (NON_CANDIDATE_RE.test(rawCand)) continue;

    const name = normalizeAzResultName(rawCand);
    if (name === null) continue;
    const candKey = name.toLowerCase();
    const existing = agg.candidates.get(candKey);
    if (existing !== undefined) existing.votes += votes;
    else agg.candidates.set(candKey, { displayName: name, votes });
  }

  const winners: AzContestedBoardWinner[] = [];
  const skippedUnknownMagnitude: string[] = [];
  const tiedContests: string[] = [];

  for (const contest of contests.values()) {
    const seats =
      magnitudeLookup.get(contest.key) ??
      (contest.districtKey !== '' ? magnitudeLookup.get(contest.districtKey) : undefined);
    if (seats === undefined || seats < 1) {
      skippedUnknownMagnitude.push(contest.displayName);
      continue;
    }

    const ranked = [...contest.candidates.values()]
      .filter((c) => c.votes > 0)
      .sort((a, b) => b.votes - a.votes || byteOrder(a.displayName, b.displayName));
    if (ranked.length === 0) continue;

    // Reject tie at the cutoff seat so we never arbitrarily pick between tied candidates.
    const cutoffWinner = ranked[seats - 1];
    const firstLoser = ranked[seats];
    if (
      cutoffWinner !== undefined &&
      firstLoser !== undefined &&
      cutoffWinner.votes === firstLoser.votes
    ) {
      tiedContests.push(contest.displayName);
      continue;
    }

    const selected = ranked.slice(0, seats);
    for (const c of selected) {
      winners.push({
        county: opts.county,
        contestName: contest.displayName,
        electionDate: opts.electionDate,
        candidateName: c.displayName,
        votes: c.votes,
        seats,
        sourceUrl: opts.sourceUrl,
      });
    }
  }

  return { winners, skippedUnknownMagnitude, tiedContests, droppedWriteIns };
}

function pinnedAzRawUrl(commitSha: string, filePath: string): string | null {
  if (!COMMIT_SHA_RE.test(commitSha)) return null;
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  return `https://raw.githubusercontent.com/openelections/${AZ_OPENELECTIONS_REPO}/${commitSha}/${encoded}`;
}

async function resolveAzHeadCommit(ctx: RunContext): Promise<string | null> {
  const res = await fetchBody(ctx, AZ_OPENELECTIONS_HEAD_URL, {
    class: 'dataset',
    maxBytes: 250_000,
    state: 'AZ',
  });
  if (res.kind !== 'ok') return null;
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(res.bytes)) as Record<
      string,
      unknown
    >;
    const sha = parsed['sha'];
    return typeof sha === 'string' && COMMIT_SHA_RE.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

async function loadLastGoodRows(
  ctx: RunContext,
  explicit?: readonly DirectoryRow[],
): Promise<readonly DirectoryRow[] | null> {
  const raw =
    explicit !== undefined && explicit.length > 0
      ? explicit
      : await ctx.bucket
          .getJson(SNAPSHOT_KEY, SnapshotSchema)
          .then((saved) => (saved !== null && saved.rows.length > 0 ? saved.rows : null))
          .catch(() => null);
  if (raw === null) return null;
  const active = raw.filter(
    (row) =>
      row.termEnd !== null &&
      row.termEnd >= '2027-01-01' &&
      !isTermEndBeyondReaderFloor(row.termEnd, ctx.today),
  );
  return active.length > 0 ? active : null;
}

async function saveLastGoodRows(ctx: RunContext, rows: readonly DirectoryRow[]): Promise<void> {
  if (rows.length === 0) return;
  try {
    await ctx.bucket.putJson(
      SNAPSHOT_KEY,
      { version: 1, savedAt: ctx.now.toISOString(), rows: [...rows] },
      SnapshotSchema,
    );
  } catch {
    // Non-fatal: snapshot persistence should never fail an otherwise valid read.
  }
}

function preservedRead(
  directory: string,
  previousRows: readonly DirectoryRow[],
  failedUrls: readonly string[],
): DirectoryRead {
  const clean = cleanRows(previousRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
    refused: [],
    failed: [...failedUrls],
    unreadLines: [],
  };
}

/**
 * Fetches and parses the 52 Justice of the Peace and Constable winners across Apache, Graham,
 * Pima, Pinal, Santa Cruz, Yavapai, and Yuma counties from pinned 2024 and 2026 OpenElections
 * county precinct CSVs.
 */
export async function readAzPrecinctOfficers(
  ctx: RunContext,
  options: {
    readonly commitSha?: string;
    readonly targets?: readonly AzCountyCsvTarget[];
    readonly previousRows?: readonly DirectoryRow[];
  } = {},
): Promise<DirectoryRead> {
  const directory = AZ_PRECINCT_OFFICERS.key;
  const sha = options.commitSha ?? (await resolveAzHeadCommit(ctx));
  if (sha === null) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, [AZ_OPENELECTIONS_HEAD_URL]);
    return readFailure(directory, {
      kind: 'fetch_error',
      url: AZ_OPENELECTIONS_HEAD_URL,
    });
  }

  const targets = options.targets ?? AZ_PRECINCT_CSV_TARGETS;
  const cycles: AzPrecinctOfficerWinner[][] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  const unread: string[] = [];
  let firstFailure: FetchFailure | null = null;
  let firstRefusal: FetchFailure | null = null;
  let pagesFetched = 0;

  for (const target of targets) {
    const url = pinnedAzRawUrl(sha, target.filePath);
    if (url === null) continue;
    const fetched = await fetchBody(ctx, url, {
      class: 'dataset',
      maxBytes: MAX_CSV_BYTES,
      state: 'AZ',
    });
    if (fetched.kind !== 'ok') {
      if (fetched.kind === 'refused') {
        refused.push(url);
        firstRefusal ??= fetched;
      } else {
        failed.push(url);
        firstFailure ??= fetched;
      }
      continue;
    }
    pagesFetched += 1;
    const csvText = new TextDecoder('utf-8').decode(fetched.bytes);
    try {
      const parsed = parseAzPrecinctOfficersCsv(csvText, {
        county: target.county,
        electionDate: target.electionDate,
        sourceUrl: fetched.finalUrl,
      });
      if (parsed.tiedContests > 0) {
        unread.push(
          `${target.county} ${target.electionDate} | tied:${String(parsed.tiedContests)}`,
        );
      }
      cycles.push([...parsed.winners]);
    } catch {
      unread.push(`${target.county} ${target.electionDate} | csv_parse_failed`);
    }
  }

  const merged = mergeAzPrecinctOfficerWinners(cycles);
  const rows = azPrecinctOfficerRows(merged, ctx.today);
  const cleaned = cleanRows(rows);

  if (cleaned.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, failed);
    if (firstRefusal !== null) return readFailure(directory, firstRefusal);
    if (firstFailure !== null) return readFailure(directory, firstFailure);
    return { kind: 'format', directory, url: AZ_PRECINCT_OFFICERS_URL };
  }

  await saveLastGoodRows(ctx, cleaned.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesFetched, cleaned.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
