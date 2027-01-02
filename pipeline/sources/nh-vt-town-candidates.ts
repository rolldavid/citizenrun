// New Hampshire (Jan 20–29) and Vermont (closes Jan 25) March 2027 town ballot & candidate reader
// (`DN-49`).
//
// Extracts municipal & school town-meeting ballot candidates from verified town pages and sample
// ballots:
// - Captures office title, term length (1/2/3+ years as DISTINCT contests so e.g. a 1-year
//   unexpired seat and a 3-year full-term seat of the same office NEVER collide), `vote for`
//   seat count, and printed candidate names.
// - Explicitly ignores floor-vote offices and offices with no printed candidate names (tracked in
//   diagnostics rather than emitted as bogus candidates).
// - Strictly strips contact details (email, phone, street address) before emitting any row.
import { load } from 'cheerio';
import { EMAIL, PHONE, STREET_ADDRESS } from '@citizenrun/shared';
import { extractCandidatePdfText } from '../filings/adapters/table/parse.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './state-local-rosters/types.ts';

export const SOURCE_IDS = [
  'nh-march-town-candidates-2027',
  'vt-march-town-candidates-2027',
] as const;

export interface NhVtTownWatchTarget {
  readonly state: 'NH' | 'VT';
  readonly registryKey: string;
  readonly townName: string;
  readonly url: string;
  readonly kind: 'html' | 'pdf';
  readonly filingOpens: string | null;
  readonly filingCloses: string;
  readonly electionDate: string;
}

/**
 * Verified New Hampshire March 2027 town & school candidate watch pages (filing window Jan 20–29,
 * election March 9, 2027). Matches entries in `data/crawl-registries/election-authorities.yaml`.
 */
export const NH_MARCH_TOWN_WATCH_PAGES: readonly NhVtTownWatchTarget[] = [
  {
    state: 'NH',
    registryKey: 'nh-derry-town-clerk',
    townName: 'Derry town',
    url: 'https://derrynh.gov/858/Candidates-for-the-2027-Town-Election',
    kind: 'html',
    filingOpens: '2027-01-20',
    filingCloses: '2027-01-29',
    electionDate: '2027-03-09',
  },
  {
    state: 'NH',
    registryKey: 'nh-windham-town-clerk',
    townName: 'Windham town',
    url: 'https://www.windhamnh.gov/226/Voter-Information',
    kind: 'html',
    filingOpens: '2027-01-20',
    filingCloses: '2027-01-29',
    electionDate: '2027-03-09',
  },
  {
    state: 'NH',
    registryKey: 'nh-strafford-town-clerk',
    townName: 'Strafford town',
    url: 'https://strafford.nh.gov/election-results-reports/',
    kind: 'html',
    filingOpens: '2027-01-20',
    filingCloses: '2027-01-29',
    electionDate: '2027-03-09',
  },
  {
    state: 'NH',
    registryKey: 'nh-rollinsford-town-clerk',
    townName: 'Rollinsford town',
    url: 'https://rollinsfordnh.gov/candidates-for-2026-election/',
    kind: 'html',
    filingOpens: '2027-01-20',
    filingCloses: '2027-01-29',
    electionDate: '2027-03-09',
  },
  {
    state: 'NH',
    registryKey: 'nh-newmarket-town-clerk',
    townName: 'Newmarket town',
    url: 'https://www.newmarketnh.gov/574/2027-Town-Filing-Period',
    kind: 'html',
    filingOpens: '2027-01-20',
    filingCloses: '2027-01-29',
    electionDate: '2027-03-09',
  },
  {
    state: 'NH',
    registryKey: 'nh-hampstead-town-clerk',
    townName: 'Hampstead town',
    url: 'https://www.hampsteadnh.us/243/Voting-Elections',
    kind: 'html',
    filingOpens: '2027-01-20',
    filingCloses: '2027-01-29',
    electionDate: '2027-03-09',
  },
  {
    state: 'NH',
    registryKey: 'nh-bradford-town-clerk',
    townName: 'Bradford town',
    url: 'https://bradfordnh.gov/news/sign-up-begins-1-20-2027-for-any-open-town-positions',
    kind: 'html',
    filingOpens: '2027-01-20',
    filingCloses: '2027-01-29',
    electionDate: '2027-03-09',
  },
  {
    state: 'NH',
    registryKey: 'nh-greenfield-town-clerk',
    townName: 'Greenfield town',
    url: 'https://www.greenfield-nh.gov/1602/2027-Declaration-of-Candidacy',
    kind: 'html',
    filingOpens: '2027-01-20',
    filingCloses: '2027-01-29',
    electionDate: '2027-03-09',
  },
  {
    state: 'NH',
    registryKey: 'nh-middleton-town-clerk',
    townName: 'Middleton town',
    url: 'https://middletonnh.gov/news/candidates-for-open-town-positions',
    kind: 'html',
    filingOpens: '2027-01-20',
    filingCloses: '2027-01-29',
    electionDate: '2027-03-09',
  },
];

/**
 * Verified Vermont March 2027 town & school sample-ballot watch pages (filing closes Jan 25,
 * Town Meeting Day March 2, 2027). Excludes Stowe (refuses our tool) and Brandon's retired site.
 */
export const VT_MARCH_TOWN_WATCH_PAGES: readonly NhVtTownWatchTarget[] = [
  {
    state: 'VT',
    registryKey: 'vt-hardwick-town-clerk',
    townName: 'Hardwick town',
    url: 'https://hardwickvt.gov/government/town-clerk/elections/',
    kind: 'html',
    filingOpens: null,
    filingCloses: '2027-01-25',
    electionDate: '2027-03-02',
  },
  {
    state: 'VT',
    registryKey: 'vt-fair-haven-town-clerk',
    townName: 'Fair Haven town',
    url: 'https://fairhavenvt.gov/fair-haven-vermont/elections-fair-haven-vermont/',
    kind: 'html',
    filingOpens: null,
    filingCloses: '2027-01-25',
    electionDate: '2027-03-02',
  },
  {
    state: 'VT',
    registryKey: 'vt-moretown-town-clerk',
    townName: 'Moretown town',
    url: 'https://www.moretownvt.org/town-meeting-day/',
    kind: 'html',
    filingOpens: null,
    filingCloses: '2027-01-25',
    electionDate: '2027-03-02',
  },
  {
    state: 'VT',
    registryKey: 'vt-brattleboro-town-clerk',
    townName: 'Brattleboro town',
    url: 'https://brattleboro.gov/sample-ballots',
    kind: 'html',
    filingOpens: null,
    filingCloses: '2027-01-25',
    electionDate: '2027-03-02',
  },
];

export const NH_TOWN_CANDIDATES: DirectorySource = {
  key: 'nh-march-town-candidates-2027',
  state: 'NH',
  name: 'New Hampshire March 2027 Town & School Candidate Watch',
  publisher: 'New Hampshire Municipal Town Clerks',
  url: 'https://derrynh.gov/858/Candidates-for-the-2027-Town-Election',
  hosts: [
    'derrynh.gov',
    'www.windhamnh.gov',
    'strafford.nh.gov',
    'rollinsfordnh.gov',
    'www.newmarketnh.gov',
    'www.hampsteadnh.us',
    'bradfordnh.gov',
    'www.greenfield-nh.gov',
    'middletonnh.gov',
  ],
  form: 'html',
  cadence: 'daily',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'termYears', 'bodySize', 'holder', 'bodyName'],
  notes:
    'Reads NH March 2027 town & school candidate lists (filing window Jan 20–29). Preserves 1/2/3-year terms as distinct contests, tracks vote-for seat count, ignores floor-vote offices without printed candidate names, and strips contact PII.',
};

export const VT_TOWN_CANDIDATES: DirectorySource = {
  key: 'vt-march-town-candidates-2027',
  state: 'VT',
  name: 'Vermont March 2027 Town Meeting Day Candidate & Sample Ballot Watch',
  publisher: 'Vermont Municipal Town Clerks',
  url: 'https://hardwickvt.gov/government/town-clerk/elections/',
  hosts: ['hardwickvt.gov', 'fairhavenvt.gov', 'www.moretownvt.org', 'brattleboro.gov'],
  form: 'html',
  cadence: 'daily',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'termYears', 'bodySize', 'holder', 'bodyName'],
  notes:
    'Reads VT March 2027 Town Meeting Day ballots & candidate lists (filing closes Jan 25). Preserves 1/2/3-year terms as distinct contests, tracks vote-for seat count, ignores floor-vote offices without printed candidate names, and strips contact PII.',
};

const MAX_BYTES = 5_000_000;

export interface NhVtTownContest {
  readonly contestKey: string;
  readonly officeTitle: string;
  readonly termYears: number | null;
  readonly voteFor: number | null;
  readonly candidates: readonly string[];
}

export interface NhVtTownParseResult {
  readonly contests: readonly NhVtTownContest[];
  readonly skippedFloorVoteOffices: readonly string[];
  readonly emptyOffices: readonly string[];
}

const FLOOR_VOTE_RE =
  /\b(?:elected\s+(?:from|on)\s+the\s+floor|floor\s+vote|nominated\s+from\s+the\s+floor|from\s+the\s+floor|voice\s+vote|town\s+meeting\s+floor)\b/iu;

const OFFICE_TITLE_RE =
  /^(?:for\s+)?((?:board\s+of\s+)?select\s*(?:board|men|man|person|persons)|town\s+council(?:or|ors|member|members)?|city\s+council(?:or|ors|member|members)?|school\s+(?:board|district\s+(?:board|moderator|clerk|treasurer))|library\s+trustee(?:s)?|trustee(?:s)?\s+of\s+(?:the\s+)?(?:trust\s+funds?|public\s+library|cemeteries?)|budget\s+committee|planning\s+board|zoning\s+board(?:\s+of\s+adjustment)?|supervisor\s+of\s+(?:the\s+)?checklist|checklist\s+supervisor|town\s+moderator|school\s+moderator|moderator|town\s+clerk(?:\s*[-/&]\s*tax\s+collector)?|town\s+treasurer|tax\s+collector|lister(?:s)?|auditor(?:s)?|constable|first\s+constable|second\s+constable|cemetery\s+commissioner(?:s)?|cemetery\s+trustee(?:s)?|road\s+agent|delinquent\s+tax\s+collector|collector\s+of\s+delinquent\s+taxes|justice\s+of\s+the\s+peace|municipal\s+budget\s+committee|water\s+(?:and\s+sewer\s+)?commissioner(?:s)?|fire\s+ward(?:s)?|town\s+meeting\s+member(?:s)?)(?:\b|$)/iu;

const TERM_YEARS_RE =
  /\b(?:(1|2|3|4|5|6)\s*[-\s]?\s*(?:year|yr)s?(?:\s+(?:unexpired\s+)?term)?|(one|two|three|four|five|six)\s*[-\s]?\s*(?:year|yr)s?)\b/iu;

const VOTE_FOR_RE =
  /\b(?:vote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+|at\s+most\s+)?(\d+|one|two|three|four|five|six)|(\d+|one|two|three|four|five|six)\s+(?:openings?|positions?|seats?))\b/iu;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

const BLOCKED_CANDIDATE_LINE_RE =
  /\b(?:write[\s-]?in|no\s+candidates?|none\s+filed|none\s+declared|none|vacant|vacancy|tbd|open|blank|declared|filings?|official\s+ballot|sample\s+ballot|annual\s+town|town\s+election|school\s+district\s+election|filing\s+period|declaration\s+of\s+candidacy|positions?\s+open|vote\s+for|polls?\s+open|instructions?\s+to\s+voters|town\s+clerk|city\s+clerk|telephone|phone|email|fax)\b/iu;

function parseCountToken(raw: string | undefined): number | null {
  if (!raw) return null;
  if (/^\d+$/u.test(raw)) return Number.parseInt(raw, 10);
  return NUMBER_WORDS[raw.toLowerCase()] ?? null;
}

/** Builds a collision-free contest key combining normalized office title and term length. */
export function nhVtContestKey(officeTitle: string, termYears: number | null): string {
  const norm = officeTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return termYears !== null ? `${norm}|term:${String(termYears)}y` : `${norm}|term:unspecified`;
}

function extractTermYears(line: string): number | null {
  const m = TERM_YEARS_RE.exec(line);
  if (!m) return null;
  return parseCountToken(m[1] ?? m[2]);
}

function extractVoteFor(line: string): number | null {
  const m = VOTE_FOR_RE.exec(line);
  if (!m) return null;
  return parseCountToken(m[1] ?? m[2]);
}

function cleanCandidateName(raw: string): string | null {
  if (EMAIL.test(raw) || PHONE.test(raw) || STREET_ADDRESS.test(raw)) return null;
  const cleaned = raw
    .replace(/^[•\-–—*[\]()☐☑✓○●\d.)\s]+/u, '')
    .replace(/\s*\((?:incumbent|declared|filed|nonpartisan|i)\)\s*$/giu, '')
    .replace(/\s*[-–—]\s*(?:incumbent|declared|filed)\s*$/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || cleaned.length > 70) return null;
  if (BLOCKED_CANDIDATE_LINE_RE.test(cleaned)) return null;
  if (FLOOR_VOTE_RE.test(cleaned)) return null;
  if (/\d/u.test(cleaned)) return null;
  const tokens = cleaned.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 5) return null;
  if (tokens.some((t) => !/^[A-Za-z][A-Za-z'.-]*$/u.test(t))) return null;
  const parsed = holderName(cleaned);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed.full;
}

/**
 * Parses NH/VT March town ballot or candidate list text into distinct contests keyed by
 * `(officeTitle, termYears)`. Ignores floor-vote offices and offices with no printed candidate
 * names, and strips contact PII.
 */
export function parseNhVtTownCandidatesText(rawText: string): NhVtTownParseResult {
  interface MutableContest {
    officeTitle: string;
    termYears: number | null;
    voteFor: number | null;
    floorVote: boolean;
    candidates: string[];
    seenCandidates: Set<string>;
  }

  const sections: MutableContest[] = [];
  let current: MutableContest | null = null;

  for (const rawLine of rawText.split(/\r?\n/u)) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    if (EMAIL.test(line) || PHONE.test(line) || STREET_ADDRESS.test(line)) continue;

    // Check whether this line starts a new office section.
    const officeMatch = OFFICE_TITLE_RE.exec(line);
    if (officeMatch?.[1]) {
      const officeTitle = words(officeMatch[1]);
      const termYears = extractTermYears(line);
      const voteFor = extractVoteFor(line);
      const floorVote = FLOOR_VOTE_RE.test(line);
      current = {
        officeTitle,
        termYears,
        voteFor,
        floorVote,
        candidates: [],
        seenCandidates: new Set<string>(),
      };
      sections.push(current);

      // Handle inline "Office (3 Year Term) - Vote for 1: Alex Sample, Jordan Example" or table cells.
      const colonIdx = line.indexOf(':');
      if (colonIdx !== -1 && !floorVote) {
        const tail = line.slice(colonIdx + 1).trim();
        for (const piece of tail.split(/[;,]/u)) {
          const cand = cleanCandidateName(piece);
          if (cand !== null && !current.seenCandidates.has(cand.toLowerCase())) {
            current.seenCandidates.add(cand.toLowerCase());
            current.candidates.push(cand);
          }
        }
      }
      continue;
    }

    if (current === null) continue;

    if (FLOOR_VOTE_RE.test(line)) {
      if (current.candidates.length > 0) {
        // Previous office already has printed candidates; this is a separate floor-vote office.
        sections.push({
          officeTitle: line.replace(/\s*(?:\([^)]*\)|[-–—].*)$/u, '').trim() || line,
          termYears: extractTermYears(line),
          voteFor: null,
          floorVote: true,
          candidates: [],
          seenCandidates: new Set<string>(),
        });
        current = null;
      } else {
        current.floorVote = true;
      }
      continue;
    }

    const term = extractTermYears(line);
    if (term !== null && current.termYears === null && current.candidates.length === 0) {
      current.termYears = term;
    }
    const vf = extractVoteFor(line);
    if (vf !== null && current.voteFor === null) {
      current.voteFor = vf;
    }
    if (term !== null || vf !== null) {
      if (
        BLOCKED_CANDIDATE_LINE_RE.test(line) ||
        /\b(?:term|year|yr|vote\s+for|opening|position|seat)\b/iu.test(line)
      ) {
        continue;
      }
    }

    if (current.floorVote) continue;

    const cand = cleanCandidateName(line);
    if (cand !== null && !current.seenCandidates.has(cand.toLowerCase())) {
      current.seenCandidates.add(cand.toLowerCase());
      current.candidates.push(cand);
    }
  }

  // Merge sections that have the exact same `(officeTitle, termYears)` contestKey while keeping
  // different term lengths (e.g., 1-year vs 3-year) strictly separate.
  const byKey = new Map<string, NhVtTownContest>();
  const skippedFloorVoteOffices: string[] = [];
  const emptyOffices: string[] = [];

  for (const sec of sections) {
    const label =
      sec.termYears !== null
        ? `${sec.officeTitle} (${String(sec.termYears)}-Year Term)`
        : sec.officeTitle;
    if (sec.floorVote) {
      skippedFloorVoteOffices.push(label);
      continue;
    }
    if (sec.candidates.length === 0) {
      emptyOffices.push(label);
      continue;
    }
    const key = nhVtContestKey(sec.officeTitle, sec.termYears);
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, {
        contestKey: key,
        officeTitle: sec.officeTitle,
        termYears: sec.termYears,
        voteFor: sec.voteFor,
        candidates: [...sec.candidates],
      });
    } else {
      const merged = new Set(existing.candidates.map((c) => c.toLowerCase()));
      const extra = sec.candidates.filter((c) => !merged.has(c.toLowerCase()));
      byKey.set(key, {
        ...existing,
        voteFor: existing.voteFor ?? sec.voteFor,
        candidates: [...existing.candidates, ...extra],
      });
    }
  }

  return {
    contests: [...byKey.values()],
    skippedFloorVoteOffices,
    emptyOffices,
  };
}

/**
 * Parses an NH or VT town candidate HTML page (tables or heading+list layouts) into distinct
 * contests keyed by `(officeTitle, termYears)`.
 */
export function parseNhVtTownCandidatesHtml(html: string): NhVtTownParseResult {
  const $ = load(html);
  $('script, style, nav, footer, header, a[href^="mailto:"], a[href^="tel:"]').remove();

  const lines: string[] = [];

  // Structured tables: e.g., Office | Term | Seats/Openings | Filings/Candidates (Newmarket/Derry style).
  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .toArray()
      .map((td) => words($(td).text()))
      .filter((t) => t !== '');
    if (cells.length === 0) return;
    const first = cells[0];
    const last = cells[cells.length - 1];
    if (
      cells.length >= 2 &&
      first !== undefined &&
      last !== undefined &&
      OFFICE_TITLE_RE.test(first)
    ) {
      const head = cells.slice(0, cells.length - 1).join(' ');
      if (TERM_YEARS_RE.test(last) || VOTE_FOR_RE.test(last) || /^\d+$/u.test(last)) {
        lines.push(cells.join(' '));
      } else {
        lines.push(`${head}: ${last}`);
      }
      return;
    }
    lines.push(cells.join(' '));
  });

  // Also walk headings, paragraphs, and list items outside tables.
  $('table').remove();
  $('h1, h2, h3, h4, h5, h6, p, li, dt, dd, div').each((_, el) => {
    if ($(el).children('h1, h2, h3, h4, h5, h6, p, li, div').length > 0) return;
    const text = words($(el).text());
    if (text !== '') lines.push(text);
  });

  return parseNhVtTownCandidatesText(lines.join('\n'));
}

async function readTownWatchList(
  ctx: RunContext,
  source: DirectorySource,
  targets: readonly NhVtTownWatchTarget[],
): Promise<DirectoryRead> {
  const readOn = ctx.today;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let documents = 0;

  for (const target of targets) {
    const fetched = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: target.state,
    });
    if (fetched.kind !== 'ok') {
      unread.push(target.registryKey);
      continue;
    }
    documents += 1;
    const parsed =
      target.kind === 'pdf'
        ? parseNhVtTownCandidatesText(await extractCandidatePdfText(fetched.bytes))
        : parseNhVtTownCandidatesHtml(Buffer.from(fetched.bytes).toString('utf8'));

    for (const contest of parsed.contests) {
      const officeLabel =
        contest.termYears !== null
          ? `${contest.officeTitle} (${String(contest.termYears)}-Year Term)`
          : contest.officeTitle;
      for (const candidateName of contest.candidates) {
        const holder = holderName(candidateName);
        if (holder === null) continue;
        const row = directoryRow({
          directory: source.key,
          sourceUrl: fetched.finalUrl,
          readOn,
          unit: {
            state: target.state,
            name: target.townName,
            kind: 'township',
            county: null,
          },
          officeTitle: officeLabel,
          bodyName: `${target.townName} ${officeLabel}`,
          bodySize: contest.voteFor,
          termYears: contest.termYears,
          holder,
          selection: 'elected',
          quote: `${target.townName} — ${officeLabel}: ${candidateName}`,
        });
        if (!rowCarriesContact(row)) {
          rows.push(row);
        }
      }
    }
  }

  if (documents === 0 && targets.length > 0) {
    return readFailure(source.key, { kind: 'fetch_error', url: source.url });
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory: source.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}

/** Live reader for NH March 2027 town & school candidates (wired into `readers/nh.ts`). */
export async function readNhTownCandidates(
  ctx: RunContext,
  targets: readonly NhVtTownWatchTarget[] = NH_MARCH_TOWN_WATCH_PAGES,
): Promise<DirectoryRead> {
  return readTownWatchList(ctx, NH_TOWN_CANDIDATES, targets);
}

/** Live reader for VT March 2027 Town Meeting Day candidates (wired into `readers/vt.ts`). */
export async function readVtTownCandidates(
  ctx: RunContext,
  targets: readonly NhVtTownWatchTarget[] = VT_MARCH_TOWN_WATCH_PAGES,
): Promise<DirectoryRead> {
  return readTownWatchList(ctx, VT_TOWN_CANDIDATES, targets);
}
