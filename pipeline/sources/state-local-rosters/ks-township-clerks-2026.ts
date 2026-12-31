// Kansas November 3, 2026 township clerk winners from county canvass papers and weekly
// Insight Kansas Election Lab (IKE Lab) statewide discovery (K.S.A. 25-1601, K.S.A. 25-313(a)).
//
// Statutory handover gate:
// - Township clerks elected on November 3, 2026 take office on the second Monday in January
//   (`2027-01-11`) for a four-year term ending `2031-01-13`. ZERO 2026 clerks are emitted before
//   `2027-01-11`.
//
// County canvass edge cases enforced deterministically:
// - Multi-part / multi-precinct / multi-page townships (Atchison `Benton`, Cheyenne `Wano`,
//   Finney four-page contests) are summed by `(county, normalizedTownship)` before ranking.
// - Polling-place prefixes printed before the township name (Leavenworth) are stripped cleanly.
// - Joke, fictional, and invalid/fictitious candidate strings (Pawnee, Lyon, Finney) are
//   filtered out before ranking.
// - Unofficial or non-final county papers (Washington, Franklin, Leavenworth, Lyon, Montgomery,
//   Phillips, Pottawatomie) are marked `official: false` and held until certified.
// - Write-in winners carry an explicit `elected by write-in` marker because county canvass papers
//   do not confirm post-election acceptance.
// - Weekly check of `https://www.ike-lab.com/` (and `electionresults.html`) switches
//   automatically to statewide 2026 township coverage once IKE Lab publishes the statewide list.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { decodeKsIkeLabHtml } from './ks-ike-lab-county-officers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isIsoDate,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ks-township-clerks-2026'] as const;

export const KS_TOWNSHIP_CLERKS_2026_FILE = 'data/results/ks-township-clerks-2026.yaml';
export const KS_IKE_LAB_HOME_URL = 'https://www.ike-lab.com/';
export const KS_IKE_LAB_INDEX_URL = 'https://www.ike-lab.com/electionresults.html';

/** Statutory term start date for Kansas township clerks elected November 3, 2026 (K.S.A. 25-313(a)). */
export const KS_2026_CLERK_EFFECTIVE_DATE = '2027-01-11';
/** Statutory term end date (second Monday in January 2031) for clerks elected November 3, 2026. */
export const KS_2026_CLERK_TERM_END = '2031-01-13';
export const KS_2026_ELECTION_DATE = '2026-11-03';

export const KS_TOWNSHIP_CLERKS_2026: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'KS',
  name: 'Kansas November 2026 Township Clerks (County Canvass Papers & IKE Lab Weekly Check)',
  publisher: 'Kansas County Election Offices & Insight Kansas Election Lab (WSU)',
  url: KS_IKE_LAB_HOME_URL,
  hosts: ['www.ike-lab.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ike-lab.com/about_ike.html',
    sentence:
      'Public Kansas county canvass results and WSU Insight Kansas Election Lab (CC BY 4.0) township general election winners.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'holder', 'termStart', 'termEnd', 'termYears', 'selection', 'asOf'],
  notes:
    'Tracks all 49 verified November 3, 2026 Kansas county canvass papers (42 official, 7 non-final held) for township clerks taking office January 11, 2027, plus weekly discovery on ike-lab.com to switch automatically to statewide coverage once published.',
};

// --- Registry Schema & Loader --------------------------------------------------------------------

export const KsCountyPaperLayoutSchema = z.enum([
  'livevoterturnout',
  'pdf_text',
  'pdf_scan',
  'xlsx',
  'docx',
]);
export type KsCountyPaperLayout = z.infer<typeof KsCountyPaperLayoutSchema>;

export const KsCountyPaperParseRulesSchema = z
  .strictObject({
    split_township_parts: z.boolean(),
    strip_polling_place_prefix: z.boolean(),
    filter_joke_names: z.boolean(),
    min_votes_to_win: z.int().min(1).max(100),
    write_in_total_only: z.boolean(),
  })
  .strict();

export const KsCountyClerkPaperSchema = z
  .strictObject({
    county: z.string().trim().min(1).max(80),
    county_fips: z.string().regex(/^20\d{3}$/u),
    url: SafeUrlSchema,
    official: z.boolean(),
    status_label: z.string().trim().min(1).max(120),
    layout: KsCountyPaperLayoutSchema,
    townships_in_census: z.int().min(0),
    contests_on_paper: z.int().min(0),
    printed_candidate_won: z.int().min(0),
    named_write_in_leads: z.int().min(0),
    tie: z.int().min(0),
    no_name: z.int().min(0),
    missing_townships: z.int().min(0),
    new_named: z.int().min(0),
    parse_rules: KsCountyPaperParseRulesSchema,
    notes: z.string().trim().min(1).max(500),
  })
  .superRefine((paper, ctx) => {
    if (looksPersonal(paper.notes)) {
      ctx.addIssue({
        code: 'custom',
        path: ['notes'],
        message: 'personal contact text is forbidden in county paper notes',
      });
    }
  });

export type KsCountyClerkPaper = z.infer<typeof KsCountyClerkPaperSchema>;

export const KsCuratedClerkEntrySchema = z
  .strictObject({
    county: z.string().trim().min(1).max(80),
    township: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(200),
    votes: z.int().min(1),
    write_in: z.boolean(),
    official: z.boolean(),
    source_url: SafeUrlSchema,
    page: z.int().min(1).nullable(),
    note: z.string().trim().max(400).nullable().optional(),
  })
  .superRefine((entry, ctx) => {
    if (looksPersonal(entry.name) || (entry.note != null && looksPersonal(entry.note))) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: 'personal contact text is forbidden in clerk entries',
      });
    }
  });

export type KsCuratedClerkEntry = z.infer<typeof KsCuratedClerkEntrySchema>;

export const KsTownshipClerks2026RegistrySchema = z
  .strictObject({
    schema_version: z.literal(1),
    state: z.literal('KS'),
    election_date: IsoDateSchema,
    effective_date: IsoDateSchema,
    term_end: IsoDateSchema,
    ike_lab_discovery: z.strictObject({
      home_url: SafeUrlSchema,
      index_url: SafeUrlSchema,
      cadence: z.literal('weekly'),
    }),
    county_papers: z.array(KsCountyClerkPaperSchema).min(1),
    clerks: z.array(KsCuratedClerkEntrySchema),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.county_papers.forEach((paper, i) => {
      const key = paper.county.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['county_papers', i, 'county'],
          message: `duplicate Kansas county paper: ${paper.county}`,
        });
      }
      seen.add(key);
    });
  });

export type KsTownshipClerks2026Registry = z.infer<typeof KsTownshipClerks2026RegistrySchema>;

/** Loads and validates `data/results/ks-township-clerks-2026.yaml`. */
export async function loadKsTownshipClerks2026Registry(
  root: string = repoRoot(),
): Promise<KsTownshipClerks2026Registry> {
  const filePath = join(root, KS_TOWNSHIP_CLERKS_2026_FILE);
  const raw = await readFile(filePath, 'utf8');
  return parseYamlWith(raw, KS_TOWNSHIP_CLERKS_2026_FILE, KsTownshipClerks2026RegistrySchema);
}

// --- Name Normalization & Joke-Name Guard --------------------------------------------------------

const POLLING_PLACE_SEPARATORS_RE = /\s*(?:[-–—/:|]|@)\s*/u;
const POLLING_PLACE_HINT_RE =
  /\b(?:polling\s+place|precinct|pct\.?|community\s+(?:center|hall|building|library)|library|fire\s+(?:station|hall|dept|department)|vfw|american\s+legion|church|school|elem(?:entary)?|high\s+school|city\s+hall|courthouse|senior\s+center|fairgrounds|4-h|lodge|annex|gym|auditorium|civic\s+center|methodist|baptist|lutheran|catholic|christian|presbyterian|comm\.?\s+bldg)\b/iu;

const SPLIT_PART_SUFFIX_RE =
  /\s*(?:[-–—,:()]\s*|\s+)(?:part\s+[a-z0-9]+|precinct\s+[a-z0-9-]+|pct\.?\s*[a-z0-9-]+|ward\s+\d+|page\s+\d+(?:\s+of\s+\d+)?|section\s+[a-z0-9]+|north|south|east|west)\s*$/iu;

const CLERK_ROLE_PREFIX_RE = /^(?:township\s+clerk\s*[-–—:]\s*|clerk\s*[-–—:]\s*)/iu;
const CLERK_ROLE_SUFFIX_RE =
  /(?:\s*[-–—:,]\s*|\s+)(?:township\s+clerk|twp\.?\s+clerk|clerk)(?:\s*\([^)]*\))*\s*$/iu;
const TOWNSHIP_WORD_SUFFIX_RE = /\s+(?:township|twp\.?)\s*$/iu;

/**
 * Normalizes a Kansas township clerk contest heading into its canonical township stem:
 * - Strips polling-place prefixes printed ahead of the township name (e.g., Leavenworth
 *   `"Basehor Community Library - Fairmount Township Clerk"` -> `"Fairmount"`).
 * - Strips multi-part / precinct / page suffixes so split township contests (Atchison `Benton`,
 *   Cheyenne `Wano`, Finney four-page contests) combine into one key before ranking.
 */
export function normalizeKsTownshipContestName(
  rawHeading: string,
  opts: { readonly stripPollingPlacePrefix?: boolean } = {},
): string | null {
  let text = words(rawHeading).replace(/\s*\(vote\s+for\s+\d+\)\s*/giu, ' ');
  if (text === '') return null;

  // Strip Leavenworth-style polling-place prefixes when explicitly requested OR when a clear
  // polling-place / precinct prefix stands before a `... Township` segment.
  const segments = text
    .split(POLLING_PLACE_SEPARATORS_RE)
    .map((s) => words(s))
    .filter((s) => s !== '');

  if (segments.length >= 2) {
    const townshipIdx = segments.findIndex((seg) => /\b(?:township|twp\.?)\b/iu.test(seg));
    if (townshipIdx > 0) {
      const before = segments.slice(0, townshipIdx).join(' ');
      if (opts.stripPollingPlacePrefix === true || POLLING_PLACE_HINT_RE.test(before)) {
        text = segments.slice(townshipIdx).join(' - ');
      }
    } else if (opts.stripPollingPlacePrefix === true) {
      const last = segments.at(-1);
      if (last !== undefined) text = last;
    }
  }

  text = text.replace(CLERK_ROLE_PREFIX_RE, '');
  // Repeatedly peel trailing role and part/precinct labels (e.g., "Benton Township - Part 2 Clerk").
  for (let i = 0; i < 4; i += 1) {
    const next = words(
      text
        .replace(CLERK_ROLE_SUFFIX_RE, '')
        .replace(SPLIT_PART_SUFFIX_RE, '')
        .replace(/\(\s*(?:part|pct\.?|precinct|page|cont\.?|continued)[^)]*\)\s*$/iu, '')
        .replace(/[-–—,:]+$/u, ''),
    );
    if (next === text) break;
    text = next;
  }

  text = words(text.replace(TOWNSHIP_WORD_SUFFIX_RE, '').replace(/\(\s*\)\s*$/u, ''));
  if (text === '' || !/^[A-Za-z0-9][A-Za-z0-9.'’ -]{0,80}$/u.test(text)) {
    return null;
  }
  return text;
}

const JOKE_OR_INVALID_EXACT_RE =
  /^(?:mickey\s+mouse|minnie\s+mouse|donald\s+duck|daffy\s+duck|bugs\s+bunny|goofy|pluto|snoopy|charlie\s+brown|santa\s+claus|easter\s+bunny|tooth\s+fairy|batman|superman|spider[- ]?man|wonder\s+woman|darth\s+vader|yoda|luke\s+skywalker|spongebob(?:\s+squarepants)?|homer\s+simpson|bart\s+simpson|chuck\s+norris|elvis\s+presley|jesus\s+christ|god|satan|bigfoot|sasquatch|nobody|no\s+one|anyone\s+else|somebody\s+else|none\s+of\s+the\s+above|not\s+applicable|n\/a|none|open|vacant|vacancy|unfilled|no\s+candidate|no\s+votes?\s+cast|invalid(?:\s+or\s+fictitious)?|fictitious|fictional|unqualified(?:\s+write-?ins?)?|unassigned(?:\s+write-?ins?)?|scattered|scattering|miscellaneous|other(?:\s*\(?write-?in\)?)?|write-?ins?|over\s*votes?|under\s*votes?|blanks?|test\s+candidate|john\s+doe|jane\s+doe|me|myself|my\s+dog|my\s+cat|the\s+dog|the\s+cat)$/iu;

const INVALID_FRAGMENT_RE =
  /\b(?:invalid\s+or\s+fictitious|fictitious|unqualified|write-?in\s+total|none\s+of\s+the\s+above|no\s+candidate|undervote|overvote|scattered|scattering|nobody|no\s+one)\b/iu;

const OFFICE_ROLE_WORD_RE =
  /\b(?:township|clerk|trustee|treasurer|county|commissioner|vacant|vacancy|open|interim|acting|deceased|unfilled|pending)\b/iu;

/**
 * Returns `true` when a raw candidate string is a joke/fictional write-in (Pawnee, Lyon),
 * an explicit `"Invalid or Fictitious"` line (Finney), an aggregate write-in line, or otherwise
 * not a real candidate name.
 */
export function isJokeOrInvalidKsCandidateName(rawName: string): boolean {
  const cleaned = words(
    rawName
      .replace(/^write[- ]?in\s*[:-]\s*/iu, '')
      .replace(/\s*\(\s*write[- ]?in\s*\)\s*$/iu, '')
      .replace(/\s*\*+\s*$/u, ''),
  );
  if (cleaned === '' || /\d/u.test(cleaned) || looksPersonal(cleaned)) return true;
  if (JOKE_OR_INVALID_EXACT_RE.test(cleaned)) return true;
  if (INVALID_FRAGMENT_RE.test(cleaned)) return true;
  if (OFFICE_ROLE_WORD_RE.test(cleaned)) return true;
  const parsed = holderName(cleaned);
  if (parsed === null || parsed.first === null || parsed.last === null) return true;
  if (hasUnsafeComma(parsed.full, parsed)) return true;
  return false;
}

// --- Multi-Part Aggregation & Resolution ---------------------------------------------------------

export type KsTownshipClerkCandidateInput = {
  readonly name: string;
  readonly votes: number;
  readonly writeIn: boolean;
};

export type KsTownshipClerkContestFragment = {
  readonly county: string;
  readonly rawHeading: string;
  readonly sourceUrl: string;
  readonly official: boolean;
  readonly page?: number | null;
  readonly candidates: readonly KsTownshipClerkCandidateInput[];
  /** Aggregate write-in total printed on the contest when unnamed write-in votes exist. */
  readonly writeInTotal?: number;
  /** Optional tie-breaker winner when the county paper explicitly prints a coin-toss/draw winner. */
  readonly tieBreakerWinner?: string | null;
  readonly stripPollingPlacePrefix?: boolean;
  readonly minVotesToWin?: number;
};

export type KsHeldClerkRecord = {
  readonly county: string;
  readonly township: string;
  readonly reason:
    | 'before_handover'
    | 'unofficial_paper'
    | 'tie'
    | 'below_min_votes'
    | 'unnamed_write_in_leads'
    | 'no_valid_candidate';
  readonly sourceUrl: string;
  readonly leadingCandidate?: string | null;
  readonly votes?: number;
};

export type KsResolvedClerk = {
  readonly county: string;
  readonly township: string;
  readonly name: string;
  readonly votes: number;
  readonly writeIn: boolean;
  readonly official: true;
  readonly sourceUrl: string;
  readonly page: number | null;
  readonly partsMerged: number;
};

export type KsTownshipClerksResolution = {
  readonly rows: readonly DirectoryRow[];
  readonly resolved: readonly KsResolvedClerk[];
  readonly heldUnofficial: readonly KsHeldClerkRecord[];
  readonly heldBeforeHandover: readonly KsHeldClerkRecord[];
  readonly heldTies: readonly KsHeldClerkRecord[];
  readonly heldOther: readonly KsHeldClerkRecord[];
  readonly filteredJokeCandidates: number;
  readonly droppedContact: number;
};

function normalizeCountyTitle(county: string): string {
  const cleaned = words(county).replace(/\s+county$/iu, '');
  return `${cleaned} County`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Aggregates raw Kansas November 2026 township clerk contest fragments by `(county, township)`
 * (summing multi-part / multi-precinct / multi-page contests such as Atchison `Benton`, Cheyenne
 * `Wano`, and Finney), strips Leavenworth polling-place prefixes, filters joke/invalid names,
 * holds unofficial county papers, marks write-in winners explicitly, and enforces the statutory
 * `2027-01-11` term-start handover gate.
 */
export function aggregateAndResolveKsTownshipClerks(
  fragments: readonly KsTownshipClerkContestFragment[],
  opts: { readonly today: string; readonly defaultMinVotes?: number },
): KsTownshipClerksResolution {
  const today = opts.today;
  const defaultMinVotes = opts.defaultMinVotes ?? 1;

  type Group = {
    county: string;
    township: string;
    sourceUrl: string;
    official: boolean;
    page: number | null;
    partsMerged: number;
    minVotesToWin: number;
    tieBreakerWinner: string | null;
    writeInTotal: number;
    namedWriteInSum: number;
    candidates: Map<string, { name: string; votes: number; writeIn: boolean }>;
  };

  const groups = new Map<string, Group>();
  let filteredJokeCandidates = 0;

  for (const frag of fragments) {
    const countyName = words(frag.county).replace(/\s+county$/iu, '');
    const township = normalizeKsTownshipContestName(frag.rawHeading, {
      stripPollingPlacePrefix: frag.stripPollingPlacePrefix === true,
    });
    if (countyName === '' || township === null) continue;

    const groupKey = `${countyName.toLowerCase()}|${township.toLowerCase()}`;
    let group = groups.get(groupKey);
    if (group === undefined) {
      group = {
        county: countyName,
        township,
        sourceUrl: frag.sourceUrl,
        official: frag.official,
        page: frag.page ?? null,
        partsMerged: 0,
        minVotesToWin: frag.minVotesToWin ?? defaultMinVotes,
        tieBreakerWinner: frag.tieBreakerWinner ?? null,
        writeInTotal: 0,
        namedWriteInSum: 0,
        candidates: new Map(),
      };
      groups.set(groupKey, group);
    }

    group.partsMerged += 1;
    if (!frag.official) group.official = false;
    if (frag.minVotesToWin !== undefined && frag.minVotesToWin > group.minVotesToWin) {
      group.minVotesToWin = frag.minVotesToWin;
    }
    if (frag.tieBreakerWinner) {
      group.tieBreakerWinner = frag.tieBreakerWinner;
    }
    if (frag.writeInTotal !== undefined && frag.writeInTotal > 0) {
      group.writeInTotal += frag.writeInTotal;
    }

    for (const cand of frag.candidates) {
      if (!Number.isFinite(cand.votes) || cand.votes < 0) continue;
      if (isJokeOrInvalidKsCandidateName(cand.name)) {
        filteredJokeCandidates += 1;
        continue;
      }
      const cleanName = words(
        cand.name
          .replace(/^write[- ]?in\s*[:-]\s*/iu, '')
          .replace(/\s*\(\s*write[- ]?in\s*\)\s*$/iu, '')
          .replace(/\s*\*+\s*$/u, ''),
      );
      const parsed = holderName(cleanName);
      const pKey = parsed ? nameKey(parsed.first, parsed.last) : null;
      const key = pKey ?? cleanName.toLowerCase();
      const prev = group.candidates.get(key);
      if (prev === undefined) {
        group.candidates.set(key, {
          name: cleanName,
          votes: cand.votes,
          writeIn: cand.writeIn,
        });
      } else {
        prev.votes += cand.votes;
        // Preserve printed-candidate status if either part lists the candidate on the ballot.
        prev.writeIn = prev.writeIn && cand.writeIn;
      }
      if (cand.writeIn) {
        group.namedWriteInSum += cand.votes;
      }
    }
  }

  const resolved: KsResolvedClerk[] = [];
  const heldUnofficial: KsHeldClerkRecord[] = [];
  const heldBeforeHandover: KsHeldClerkRecord[] = [];
  const heldTies: KsHeldClerkRecord[] = [];
  const heldOther: KsHeldClerkRecord[] = [];
  const rawRows: DirectoryRow[] = [];

  const sortedGroups = [...groups.values()].sort(
    (a, b) => byteOrder(a.county, b.county) || byteOrder(a.township, b.township),
  );

  for (const group of sortedGroups) {
    const ranked = [...group.candidates.values()]
      .filter((c) => c.votes > 0)
      .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));

    const leader = ranked[0];
    if (leader === undefined) {
      heldOther.push({
        county: group.county,
        township: group.township,
        reason: 'no_valid_candidate',
        sourceUrl: group.sourceUrl,
      });
      continue;
    }

    if (!group.official) {
      heldUnofficial.push({
        county: group.county,
        township: group.township,
        reason: 'unofficial_paper',
        sourceUrl: group.sourceUrl,
        leadingCandidate: leader.name,
        votes: leader.votes,
      });
      continue;
    }

    // Check unnamed write-in remainder when the county printed an aggregate write-in line.
    const unnamedWriteInRemainder = Math.max(0, group.writeInTotal - group.namedWriteInSum);
    if (unnamedWriteInRemainder > 0 && leader.votes <= unnamedWriteInRemainder) {
      heldOther.push({
        county: group.county,
        township: group.township,
        reason: 'unnamed_write_in_leads',
        sourceUrl: group.sourceUrl,
        leadingCandidate: leader.name,
        votes: leader.votes,
      });
      continue;
    }

    // Check tie at top seat (resolved only if county paper explicitly printed a draw/coin-toss winner).
    let winner = leader;
    const second = ranked[1];
    if (second !== undefined && second.votes === leader.votes) {
      const tied = ranked.filter((c) => c.votes === leader.votes);
      const drawWinner = group.tieBreakerWinner
        ? tied.find((c) => {
            const a = holderName(c.name);
            const b = holderName(group.tieBreakerWinner ?? '');
            return (
              a !== null &&
              b !== null &&
              nameKey(a.first, a.last) !== null &&
              nameKey(a.first, a.last) === nameKey(b.first, b.last)
            );
          })
        : undefined;
      if (drawWinner === undefined) {
        heldTies.push({
          county: group.county,
          township: group.township,
          reason: 'tie',
          sourceUrl: group.sourceUrl,
          leadingCandidate: leader.name,
          votes: leader.votes,
        });
        continue;
      }
      winner = drawWinner;
    }

    if (winner.votes < group.minVotesToWin) {
      heldOther.push({
        county: group.county,
        township: group.township,
        reason: 'below_min_votes',
        sourceUrl: group.sourceUrl,
        leadingCandidate: winner.name,
        votes: winner.votes,
      });
      continue;
    }

    // Statutory handover gate: zero Nov 2026 township clerks show before 2027-01-11.
    if (!isIsoDate(today) || today < KS_2026_CLERK_EFFECTIVE_DATE) {
      heldBeforeHandover.push({
        county: group.county,
        township: group.township,
        reason: 'before_handover',
        sourceUrl: group.sourceUrl,
        leadingCandidate: winner.name,
        votes: winner.votes,
      });
      continue;
    }

    // Follow the 1-year reader term-end floor rule.
    if (isTermEndBeyondReaderFloor(KS_2026_CLERK_TERM_END, today)) {
      continue;
    }

    const holder = holderName(winner.name);
    if (holder === null) continue;

    resolved.push({
      county: group.county,
      township: group.township,
      name: winner.name,
      votes: winner.votes,
      writeIn: winner.writeIn,
      official: true,
      sourceUrl: group.sourceUrl,
      page: group.page,
      partsMerged: group.partsMerged,
    });

    const writeInNote = winner.writeIn ? ' | elected by write-in (acceptance unconfirmed)' : '';
    const partNote = group.partsMerged > 1 ? ` | ${String(group.partsMerged)} parts summed` : '';
    const pageNote = group.page !== null ? ` | p. ${String(group.page)}` : '';

    rawRows.push(
      directoryRow({
        directory: KS_TOWNSHIP_CLERKS_2026.key,
        unit: {
          state: 'KS',
          kind: 'township',
          name: `${group.township} township`,
          county: normalizeCountyTitle(group.county),
        },
        officeTitle: 'Clerk',
        bodyName: null,
        seat: null,
        holder,
        party: null,
        termStart: KS_2026_CLERK_EFFECTIVE_DATE,
        termEnd: KS_2026_CLERK_TERM_END,
        termYears: 4,
        selection: 'elected',
        electionMonth: 11,
        electionYears: [2026],
        sourceUrl: group.sourceUrl,
        quote: words(
          `${group.county} County, ${group.township} Township Clerk (Nov 3, 2026): ${holder.full} (${String(winner.votes)} votes)${writeInNote}${partNote}${pageNote}`,
        ),
        readOn: today,
        asOf: KS_2026_ELECTION_DATE,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    resolved,
    heldUnofficial,
    heldBeforeHandover,
    heldTies,
    heldOther,
    filteredJokeCandidates,
    droppedContact: cleaned.droppedContact,
  };
}

/**
 * Converts curated county-paper clerk entries from `data/results/ks-township-clerks-2026.yaml`
 * through the same statutory `2027-01-11` handover gate, unofficial hold, joke-name filter,
 * and write-in marking rules.
 */
export function rowsFromKsTownshipClerksRegistry(
  registry: KsTownshipClerks2026Registry,
  today: string,
): KsTownshipClerksResolution {
  const paperByCounty = new Map(
    registry.county_papers.map((p) => [p.county.toLowerCase(), p] as const),
  );
  const fragments: KsTownshipClerkContestFragment[] = registry.clerks.map((entry) => {
    const paper = paperByCounty.get(entry.county.toLowerCase());
    return {
      county: entry.county,
      rawHeading: `${entry.township} Township Clerk`,
      sourceUrl: entry.source_url,
      official: entry.official && (paper?.official ?? true),
      page: entry.page,
      stripPollingPlacePrefix: paper?.parse_rules.strip_polling_place_prefix ?? false,
      minVotesToWin: paper?.parse_rules.min_votes_to_win ?? 1,
      candidates: [
        {
          name: entry.name,
          votes: entry.votes,
          writeIn: entry.write_in,
        },
      ],
    };
  });
  return aggregateAndResolveKsTownshipClerks(fragments, { today });
}

// --- IKE Lab Weekly Statewide 2026 Township Discovery & Parser -----------------------------------

const IKE_LAB_2026_TOWNSHIP_HREF_RE =
  /(?:complete_elex_2026_gen_(?:cotwp|township|twp)[a-z0-9_-]*\.html|2026[_-]?(?:nov|general)[a-z0-9_-]*(?:township|cotwp)[a-z0-9_-]*\.html)/iu;
const IKE_LAB_2026_PRIMARY_RE = /(?:_pri_|primary)/iu;
const IKE_LAB_COUNTY_PAGE_2026_RE = /^complete_elex_2026_gen_cotwp_([A-Za-z]+)\.html$/u;

export type KsIkeLab2026Discovery = {
  readonly published: boolean;
  readonly listUrl: string | null;
  readonly checkedUrl: string;
};

/**
 * Inspects HTML from `https://www.ike-lab.com/` (or `electionresults.html`) for a published
 * November 2026 statewide county-and-township general election page. Strictly ignores 2026
 * primary links and 2024 archive links.
 */
export function discoverKsIkeLab2026TownshipsUrl(
  html: string,
  baseUrl: string = KS_IKE_LAB_HOME_URL,
): KsIkeLab2026Discovery {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const text = words($(el).text());
    if (href === '' || IKE_LAB_2026_PRIMARY_RE.test(href) || IKE_LAB_2026_PRIMARY_RE.test(text)) {
      continue;
    }
    const matchesHref = IKE_LAB_2026_TOWNSHIP_HREF_RE.test(href);
    const matchesText =
      /\b2026\b/u.test(text) &&
      /\b(?:general|november)\b/iu.test(text) &&
      /\b(?:township|county\s+and\s+township)\b/iu.test(text) &&
      /\.html?(?:$|[?#])/iu.test(href);
    if (!matchesHref && !matchesText) continue;
    try {
      const resolved = new URL(href, baseUrl).toString();
      if (resolved.startsWith('https://www.ike-lab.com/')) {
        return { published: true, listUrl: resolved, checkedUrl: baseUrl };
      }
    } catch {
      continue;
    }
  }
  return { published: false, listUrl: null, checkedUrl: baseUrl };
}

/** Extracts per-county 2026 general county-and-township URLs from an IKE Lab list page. */
export function parseKsIkeLab2026CountyLinks(
  listHtml: string,
  listUrl: string,
): readonly { readonly county: string; readonly url: string }[] {
  const $ = load(listHtml);
  const out: { readonly county: string; readonly url: string }[] = [];
  const seen = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const fileName = href.split('/').at(-1) ?? '';
    if (!IKE_LAB_COUNTY_PAGE_2026_RE.test(fileName)) continue;
    const countyLabel = words($(el).text()).replace(/\s+county$/iu, '');
    if (countyLabel === '') continue;
    try {
      const url = new URL(href, listUrl).toString();
      if (seen.has(url)) continue;
      seen.add(url);
      out.push({ county: countyLabel, url });
    } catch {
      continue;
    }
  }
  out.sort((a, b) => byteOrder(a.county, b.county));
  return out;
}

const IKE_CANDIDATE_LINE_RE = /^(.+?):\s*(-?[\d,]+)\s*(\*?)$/u;
const IKE_AGGREGATE_WI_RE = /^(?:other\s*\(write-?in\)|write-?ins?|scattered|no\s+votes\s+cast)$/iu;
const IKE_PARTY_OR_WI_TAG_RE = /\s*\((R|D|I|L|write-?in)\)\s*$/iu;

/**
 * Parses the `Township Races` section of a 2026 IKE Lab Kansas county page, extracting verified
 * November 2026 `Township Clerk` winners (holding `-2` hidden counts, ties, `< 3` votes, joke
 * names, and enforcing the `2027-01-11` statutory handover gate).
 */
export function parseKsIkeLab2026TownshipClerksHtml(
  html: string,
  county: string,
  sourceUrl: string,
  today: string,
): KsTownshipClerksResolution {
  const markerIdx = html.search(/Township\s+Races/iu);
  if (markerIdx < 0) {
    return aggregateAndResolveKsTownshipClerks([], { today });
  }
  const section = html.slice(markerIdx);
  const headings = [...section.matchAll(/<h[34]\b[^>]*>([\s\S]*?)<\/h[34]>/giu)];
  const fragments: KsTownshipClerkContestFragment[] = [];

  for (let i = 0; i < headings.length; i += 1) {
    const match = headings[i];
    if (match === undefined) continue;
    const rawHeading = words((match[1] ?? '').replace(/<[^>]+>/gu, ' ')).replace(/:+$/u, '');
    if (
      !/\bclerk\b/iu.test(rawHeading) ||
      /\b(?:county\s+clerk|trustee|treasurer)\b/iu.test(rawHeading)
    ) {
      continue;
    }

    const start = match.index + match[0].length;
    const end = headings[i + 1]?.index ?? section.length;
    const block = section.slice(start, end);
    const lines = block
      .split(/<br\s*\/?>|\r?\n/iu)
      .map((line) => words(line.replace(/<[^>]+>/gu, ' ')))
      .filter((line) => line !== '');

    const candidates: KsTownshipClerkCandidateInput[] = [];
    let writeInTotal = 0;
    let hasHiddenVotes = false;

    for (const line of lines) {
      const m = IKE_CANDIDATE_LINE_RE.exec(line);
      if (m === null) continue;
      const rawName = words(m[1] ?? '');
      const votes = Number((m[2] ?? '').replaceAll(',', ''));
      if (!Number.isFinite(votes)) continue;
      if (votes < 0) {
        hasHiddenVotes = true;
        break;
      }
      if (IKE_AGGREGATE_WI_RE.test(rawName)) {
        writeInTotal += votes;
        continue;
      }
      let isWriteIn = false;
      let cleanName = rawName;
      for (let strip = 0; strip < 3; strip += 1) {
        const tag = IKE_PARTY_OR_WI_TAG_RE.exec(cleanName);
        if (tag === null) break;
        if (/write-?in/iu.test(tag[1] ?? '')) isWriteIn = true;
        cleanName = words(cleanName.slice(0, tag.index));
      }
      candidates.push({ name: cleanName, votes, writeIn: isWriteIn });
    }

    if (hasHiddenVotes) continue;
    fragments.push({
      county,
      rawHeading,
      sourceUrl,
      official: true,
      candidates,
      writeInTotal,
      minVotesToWin: 3,
    });
  }

  return aggregateAndResolveKsTownshipClerks(fragments, { today, defaultMinVotes: 3 });
}

const MAX_IKE_HTML_BYTES = 2 * 1024 * 1024;

/**
 * Weekly Kansas 2026 township clerk reader:
 * 1. Enforces the `2027-01-11` handover gate (emits zero clerks before Jan 11, 2027).
 * 2. Checks `https://www.ike-lab.com/` (and `electionresults.html`) weekly for a published
 *    statewide November 2026 township page and automatically reads statewide clerks once live.
 * 3. Loads verified official curated clerk rows from `data/results/ks-township-clerks-2026.yaml`
 *    for counties not yet covered by IKE Lab.
 */
export async function readKs2026TownshipClerks(
  ctx: RunContext,
  opts: { readonly root?: string } = {},
): Promise<DirectoryRead> {
  const directory = KS_TOWNSHIP_CLERKS_2026.key;
  const registry = await loadKsTownshipClerks2026Registry(opts.root);

  // Before statutory handover (`2027-01-11`), zero Nov 2026 township clerks are seated.
  if (!isIsoDate(ctx.today) || ctx.today < KS_2026_CLERK_EFFECTIVE_DATE) {
    return {
      kind: 'ok',
      directory,
      rows: [],
      counts: countsOf([], 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }

  const rows: DirectoryRow[] = [];
  const coveredCounties = new Set<string>();
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  // Weekly discovery on ike-lab.com home page, then electionresults.html.
  let discoveredListUrl: string | null = null;
  for (const probeUrl of [
    registry.ike_lab_discovery.home_url,
    registry.ike_lab_discovery.index_url,
  ]) {
    const res = await fetchBody(ctx, probeUrl, {
      class: 'adapter',
      maxBytes: MAX_IKE_HTML_BYTES,
      state: 'KS',
    });
    if (res.kind === 'ok') {
      documents += 1;
      const html = decodeKsIkeLabHtml(res.bytes);
      const discovery = discoverKsIkeLab2026TownshipsUrl(html, res.finalUrl);
      if (discovery.published && discovery.listUrl !== null) {
        discoveredListUrl = discovery.listUrl;
        break;
      }
    } else if (res.kind === 'deferred') {
      return readFailure(directory, res);
    } else if (res.kind === 'refused') {
      refused.push(res.url);
    } else {
      failed.push(res.url);
    }
  }

  if (discoveredListUrl !== null) {
    const listRes = await fetchBody(ctx, discoveredListUrl, {
      class: 'adapter',
      maxBytes: MAX_IKE_HTML_BYTES,
      state: 'KS',
    });
    if (listRes.kind === 'ok') {
      documents += 1;
      const links = parseKsIkeLab2026CountyLinks(
        decodeKsIkeLabHtml(listRes.bytes),
        listRes.finalUrl,
      );
      for (const link of links) {
        const pageRes = await fetchBody(ctx, link.url, {
          class: 'adapter',
          maxBytes: MAX_IKE_HTML_BYTES,
          state: 'KS',
        });
        if (pageRes.kind !== 'ok') {
          if (pageRes.kind === 'refused') refused.push(pageRes.url);
          else if (pageRes.kind === 'fetch_error') failed.push(pageRes.url);
          continue;
        }
        documents += 1;
        const parsed = parseKsIkeLab2026TownshipClerksHtml(
          decodeKsIkeLabHtml(pageRes.bytes),
          link.county,
          pageRes.finalUrl,
          ctx.today,
        );
        rows.push(...parsed.rows);
        droppedContact += parsed.droppedContact;
        if (parsed.rows.length > 0) {
          coveredCounties.add(link.county.toLowerCase());
        }
      }
    }
  }

  // Merge official curated county-paper clerks for any county not yet covered by IKE Lab.
  const curated = rowsFromKsTownshipClerksRegistry(registry, ctx.today);
  for (const row of curated.rows) {
    const countyStem = (row.unit.county ?? '').replace(/\s+county$/iu, '').toLowerCase();
    if (coveredCounties.has(countyStem)) continue;
    rows.push(row);
  }
  droppedContact += curated.droppedContact;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, curated.heldUnofficial.length),
    refused,
    failed,
    unreadLines: withoutContact(
      curated.heldUnofficial.map((h) => `${h.county} | ${h.township} | unofficial`),
    ),
  };
}
