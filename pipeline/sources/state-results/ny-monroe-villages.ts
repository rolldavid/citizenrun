// Monroe County, New York Board of Elections village election results reader
// (`ny-monroe-villages`).
//
// Follows village election certification links published on Monroe County's election results page
// (`https://www.monroecounty.gov/elections-results`) for March and June village elections back to
// 2012, tolerating varying filenames across years and known BOE typos (including `Trustree` ->
// `Trustee`). Parses office, seat count (`Vote for N`), candidate name, party line (major and
// local independent village lines), and votes — summing New York fusion party lines per candidate
// — and emits `ContestTally` rows scoped to `Monroe County`.
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { FetcherUnavailableError } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { evaluateCanvassCertification } from './county-canvass-pdf.ts';
import { parseNyContestMeta } from './contest-maps/ny.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  fetchPage,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'ny-monroe-villages' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const MONROE_RESULTS_INDEX_URL = 'https://www.monroecounty.gov/elections-results';
const ALLOWED_HOSTS: ReadonlySet<string> = new Set(['www.monroecounty.gov', 'monroecounty.gov']);
const COUNTY_NAME = 'Monroe County';

export const MONROE_VILLAGES = [
  'Brockport',
  'Churchville',
  'East Rochester',
  'Fairport',
  'Hilton',
  'Honeoye Falls',
  'Pittsford',
  'Scottsville',
  'Spencerport',
  'Webster',
] as const;

export type MonroeVillage = (typeof MONROE_VILLAGES)[number];

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

const UNOFFICIAL_RE =
  /\b(?:unofficial|preliminary|election\s+night|draft|sample\s+ballot|polling\s+place|candidate\s+list|petition|calendar|notice\s+of)\b/iu;
const CERTIFIED_LINK_RE = /\b(?:certif\w*|official|canvass|results?|abstract)\b/iu;
const VILLAGE_LINK_RE =
  /\b(?:villages?|vlg\.?|brockport|churchville|east\s+rochester|fairport|hilton|honeoye\s+falls|pittsford|scottsville|spencerport|webster)\b/iu;

const MONTHS: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

const PARTY_CODE_MAP: Readonly<Record<string, string>> = Object.freeze({
  DEM: 'DEM',
  DEMOCRATIC: 'DEM',
  DEMOCRAT: 'DEM',
  D: 'DEM',
  REP: 'REP',
  REPUBLICAN: 'REP',
  R: 'REP',
  CON: 'CON',
  CONSERVATIVE: 'CON',
  C: 'CON',
  WFP: 'WFP',
  WOR: 'WFP',
  WF: 'WFP',
  'WORKING FAMILIES': 'WFP',
  IND: 'IND',
  INDEPENDENCE: 'IND',
  INDEPENDENT: 'IND',
  I: 'IND',
  LIB: 'LIB',
  LIBERTARIAN: 'LIB',
  L: 'LIB',
  GRN: 'GRN',
  GREEN: 'GRN',
  G: 'GRN',
  SAM: 'SAM',
  WEP: 'WEP',
  "WOMEN'S EQUALITY": 'WEP',
  REF: 'REF',
  REFORM: 'REF',
});

const MAJOR_PARTIES: ReadonlySet<string> = new Set(['DEM', 'REP']);

const VILLAGE_MATCHERS: readonly { readonly village: MonroeVillage; readonly re: RegExp }[] = [
  // Ordered longest-first so multi-word names match before shorter substrings.
  { village: 'East Rochester', re: /\b(?:e\.?\s*rochester|east\s+rochester)\b/iu },
  { village: 'Honeoye Falls', re: /\bhoneoye\s+falls\b/iu },
  { village: 'Spencerport', re: /\bspencerport\b/iu },
  { village: 'Churchville', re: /\bchurchville\b/iu },
  { village: 'Scottsville', re: /\bscottsville\b/iu },
  { village: 'Brockport', re: /\bbrockport\b/iu },
  { village: 'Pittsford', re: /\bpittsford\b/iu },
  { village: 'Fairport', re: /\bfairport\b/iu },
  { village: 'Webster', re: /\bwebster\b/iu },
  { village: 'Hilton', re: /\bhilton\b/iu },
];

const OFFICE_KEYWORD_RE =
  /\b(?:mayor|trustee(?:s)?|village\s+justice|justice|judge|clerk|treasurer|assessor|board\s+of\s+trustees)\b/iu;

const BALLOT_QUESTION_RE =
  /\b(?:proposal|proposition|amendment|referendum|ballot\s+(?:question|measure)|local\s+law)\b/iu;

const SKIP_LINE_RE =
  /^(?:monroe\s+county\b|board\s+of\s+elections|official\s+(?:results|canvass|certification|village)|certified\s+(?:results|canvass|official|village)|certification\s+of\b|village\s+election(?:s)?\s+(?:certification|results|official)?$|registered\s+voters|ballots\s+cast|voter\s+turnout|precincts\s+reporting|election\s+districts|total\s+votes(?:\s+cast)?|total\s+ballots|cast\s+votes|contest\s+totals?|overvotes?|undervotes?|blank(?:s|\s+votes)?|void(?:s|\s+votes)?|page\s+\d+|run\s+date|run\s+time|candidate\s+party|choice\s+party|march\s+\d{1,2},?\s+\d{4}|june\s+\d{1,2},?\s+\d{4}|september\s+\d{1,2},?\s+\d{4}|state\s+of\s+new\s+york|county\s+of\s+monroe|we,?\s+the\s+undersigned|commissioners?\s+of\s+elections|dated\s*:)/iu;

const NON_CANDIDATE_VOTE_LABEL_RE =
  /^(?:total(?:\s+(?:votes|ballots|cast|for\s+office))?|contest\s+totals?|overvotes?|undervotes?|blank(?:s|\s+votes)?|void(?:s|\s+votes)?|registered(?:\s+voters)?|ballots(?:\s+cast)?|times\s+counted|whole\s+number(?:\s+of\s+votes)?)$/iu;

const VOTE_LINE_RE =
  /^(?<label>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?(?:\s+(?:\d{1,3}(?:,\d{3})*|\d+))*$/u;

const KNOWN_PARTY_TOKEN =
  '(?:DEM|REP|CON|WFP|WOR|WF|IND|LIB|GRN|SAM|WEP|REF|Democratic|Democrat|Republican|Conservative|Working\\s+Families|Independence|Independent|Libertarian|Green|Reform)';

const CANDIDATE_PARTY_PREFIX_RE = new RegExp(
  `^(?<party>${KNOWN_PARTY_TOKEN})\\s+(?<name>.+)$`,
  'iu',
);

const CANDIDATE_PARTY_PAREN_SUFFIX_RE = /^(?<name>.+?)\s*\((?<party>[^()]{1,40})\)$/u;

const CANDIDATE_PARTY_DASH_SUFFIX_RE = new RegExp(
  `^(?<name>.+?)\\s*[-–—]\\s*(?<party>${KNOWN_PARTY_TOKEN}|[A-Za-z][A-Za-z .'-]{1,35}\\s+Party)$`,
  'iu',
);

const CANDIDATE_PARTY_SPACE_SUFFIX_RE = new RegExp(
  `^(?<name>.+?)\\s+(?<party>${KNOWN_PARTY_TOKEN})$`,
  'u',
);

const PURE_PARTY_LINE_RE = new RegExp(
  `^(?:${KNOWN_PARTY_TOKEN}|[A-Za-z][A-Za-z .'-]{1,35}\\s+(?:Party|Line|First|Coalition|Citizens|Neighbors))$`,
  'iu',
);

function isPdfBytes(raw: Uint8Array): boolean {
  return raw.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => raw[i] === b);
}

function toValidIso(year: number, month: number, day: number): string | null {
  if (year < 2012 || year > 2050 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return null;
  }
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Returns the ISO date (`YYYY-MM-DD`) of the `n`-th Tuesday of a 1-based month.
 * NY village elections under Election Law § 15-104 occur on the 3rd Tuesday of March or June.
 */
export function nthTuesdayOfMonth(year: number, month1Based: number, n: number): string {
  const firstDow = new Date(Date.UTC(year, month1Based - 1, 1)).getUTCDay();
  const firstTuesday = 1 + ((2 - firstDow + 7) % 7);
  const day = firstTuesday + (n - 1) * 7;
  return `${String(year)}-${String(month1Based).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Normalizes known Monroe County BOE village ballot typos (including `Trustree` -> `Trustee`,
 * `Trustrees` -> `Trustees`, `Trusstee`, `Vilage`, `Mayro`).
 */
export function normalizeMonroeVillageOfficeText(raw: string): string {
  return cleanCell(raw)
    .replace(/\btrustree(s?)\b/giu, (_, plural: string) => (plural ? 'Trustees' : 'Trustee'))
    .replace(/\btrusstee(s?)\b/giu, (_, plural: string) => (plural ? 'Trustees' : 'Trustee'))
    .replace(/\btrusete(s?)\b/giu, (_, plural: string) => (plural ? 'Trustees' : 'Trustee'))
    .replace(/\btruste\b/giu, 'Trustee')
    .replace(/\bvilage\b/giu, 'Village')
    .replace(/\bmayro\b/giu, 'Mayor')
    .replace(/\btrreasurer\b/giu, 'Treasurer')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Matches any of the 10 Monroe County villages in a heading, link, or filename. */
export function matchMonroeVillageName(raw: string): MonroeVillage | null {
  for (const entry of VILLAGE_MATCHERS) {
    if (entry.re.test(raw)) return entry.village;
  }
  return null;
}

function extractVillageElectionDate(combined: string): string | null {
  // 1. Explicit ISO YYYY-MM-DD or YYYY_MM_DD
  const isoMatch = /\b(20\d{2})[-_/](\d{1,2})[-_/](\d{1,2})\b/u.exec(combined);
  if (isoMatch?.[1] && isoMatch[2] && isoMatch[3]) {
    const iso = toValidIso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (iso !== null) return iso;
  }

  // 2. Explicit MM-DD-YYYY or MM/DD/YYYY
  const mdyMatch = /\b(\d{1,2})[-_/](\d{1,2})[-_/](20\d{2})\b/u.exec(combined);
  if (mdyMatch?.[1] && mdyMatch[2] && mdyMatch[3]) {
    const iso = toValidIso(Number(mdyMatch[3]), Number(mdyMatch[1]), Number(mdyMatch[2]));
    if (iso !== null) return iso;
  }

  // 3. Explicit Month DD, YYYY
  const monthDayYear =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      combined,
    );
  if (monthDayYear?.[1] && monthDayYear[2] && monthDayYear[3]) {
    const m = MONTHS[monthDayYear[1].toLowerCase()];
    if (m !== undefined) {
      const iso = toValidIso(Number(monthDayYear[3]), m, Number(monthDayYear[2]));
      if (iso !== null) return iso;
    }
  }

  // 4. Year + Month (March or June village elections back to 2012)
  const yearMatch = /\b(20(?:1[2-9]|[2-4]\d|50))\b/u.exec(combined);
  if (yearMatch?.[1] === undefined) return null;
  const year = Number(yearMatch[1]);
  if (year < 2012 || year > 2050) return null;

  if (/\b(?:june|jun)\b/iu.test(combined)) {
    return nthTuesdayOfMonth(year, 6, 3);
  }
  if (/\b(?:march|mar)\b/iu.test(combined)) {
    return nthTuesdayOfMonth(year, 3, 3);
  }
  // 2020 NY village elections were rescheduled statewide to September 15, 2020.
  if (year === 2020 && /\b(?:september|sept?)\b/iu.test(combined)) {
    return '2020-09-15';
  }
  // Compact MMYYYY token such as 032018 or 062019 in filenames.
  const mmYyyy = /\b(03|06)(20(?:1[2-9]|[2-4]\d|50))\b/u.exec(combined);
  if (mmYyyy?.[1] && mmYyyy[2]) {
    return nthTuesdayOfMonth(Number(mmYyyy[2]), Number(mmYyyy[1]), 3);
  }
  // Default when a village certification link specifies only a year (regular NY village day: 3rd Tuesday of March).
  if (/\bvillage\b/iu.test(combined)) {
    return nthTuesdayOfMonth(year, 3, 3);
  }
  return null;
}

/**
 * Extracts Monroe County village election certification links from `monroecounty.gov/elections-results`,
 * keyed by ISO election date (`YYYY-MM-DD`). Supports March and June village elections back to 2012,
 * tolerates varying filenames across years, ignores unofficial/preliminary/primary/general-only links,
 * and prefers certified/official PDFs when multiple links exist for the same date.
 */
export function parseMonroeVillageLinks(
  html: string,
  pageUrl: string = MONROE_RESULTS_INDEX_URL,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const byDate = new Map<string, { readonly url: string; readonly priority: number }>();

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || !ALLOWED_HOSTS.has(resolved.hostname.toLowerCase())) {
      return;
    }
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    let pathText = resolved.pathname;
    try {
      pathText = decodeURIComponent(resolved.pathname);
    } catch {
      // Keep raw pathname when percent-encoding is malformed.
    }
    const normalizedPath = pathText.replace(/[_-]+/gu, ' ');
    const headingText = $(anchor)
      .closest('section, div, li, tr, article')
      .find('h1, h2, h3, h4, strong')
      .first()
      .text()
      .replace(/\s+/gu, ' ')
      .trim();

    const linkCombined = `${text} ${normalizedPath}`;
    if (UNOFFICIAL_RE.test(linkCombined)) return;
    if (/\b(?:primary|presidential|school\s+board|fire\s+district)\b/iu.test(linkCombined)) return;
    if (!VILLAGE_LINK_RE.test(linkCombined)) return;

    const date =
      extractVillageElectionDate(linkCombined) ??
      extractVillageElectionDate(`${linkCombined} ${headingText}`);
    if (date === null) return;

    const isPdf = /\.pdf$/iu.test(resolved.pathname);
    const isCertified = CERTIFIED_LINK_RE.test(linkCombined);
    const isMarchOrJune = /\b(?:march|mar|june|jun)\b/iu.test(linkCombined);
    const priority = (isCertified ? 4 : 0) + (isPdf ? 2 : 0) + (isMarchOrJune ? 1 : 0);
    const prev = byDate.get(date);
    if (prev === undefined || priority > prev.priority) {
      byDate.set(date, { url: resolved.toString(), priority });
    }
  });

  return new Map([...byDate.entries()].map(([date, item]) => [date, item.url]));
}

function normalizeParty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = cleanCell(raw).replace(/[().]/gu, '').replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return null;
  const mapped = PARTY_CODE_MAP[cleaned.toUpperCase()];
  if (mapped !== undefined) return mapped;
  // Preserve village-specific independent ballot lines (e.g. "Citizens Party", "Brockport First").
  if (cleaned.length <= 40 && !/\d/u.test(cleaned)) {
    return cleaned;
  }
  return null;
}

type FusionRow = {
  readonly name: string;
  votes: number;
  readonly partyVotes: Map<string, number>;
  readonly partyOrder: string[];
};

function canonicalCandidateKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[.,'’"-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function mergeFusionCandidate(
  map: Map<string, FusionRow>,
  name: string,
  party: string | null,
  votes: number,
): void {
  const key = canonicalCandidateKey(name);
  let entry = map.get(key);
  if (entry === undefined) {
    entry = { name, votes: 0, partyVotes: new Map(), partyOrder: [] };
    map.set(key, entry);
  }
  entry.votes += votes;
  if (party !== null) {
    if (!entry.partyVotes.has(party)) entry.partyOrder.push(party);
    entry.partyVotes.set(party, (entry.partyVotes.get(party) ?? 0) + votes);
  }
}

function pickFusionParty(entry: FusionRow): string | null {
  if (entry.partyOrder.length === 0) return null;
  const majors = entry.partyOrder.filter((p) => MAJOR_PARTIES.has(p));
  const pool = majors.length > 0 ? majors : entry.partyOrder;
  let best = pool[0] ?? null;
  let bestVotes = best === null ? -1 : (entry.partyVotes.get(best) ?? 0);
  for (const p of pool.slice(1)) {
    const v = entry.partyVotes.get(p) ?? 0;
    if (v > bestVotes) {
      best = p;
      bestVotes = v;
    }
  }
  return best;
}

function parseCandidateLabel(raw: string): {
  readonly name: string;
  readonly party: string | null;
  readonly writeIn: boolean;
} {
  const cleaned = cleanCell(raw).replace(/\s+/gu, ' ').trim();
  if (/^(?:write[- ]?ins?(?:\s+totals?)?|scattering|scattered)$/iu.test(cleaned)) {
    return { name: 'Write-In', party: null, writeIn: true };
  }
  const wiNamed = /^(?:write[- ]?in\s*[:–—-]\s*(?<a1>.+)|(?<a2>.+?)\s*\(write[- ]?in\))$/iu.exec(
    cleaned,
  );
  if (wiNamed !== null) {
    const inner = cleanCell(wiNamed.groups?.['a1'] ?? wiNamed.groups?.['a2'] ?? '');
    return { name: inner === '' ? 'Write-In' : inner, party: null, writeIn: true };
  }

  const paren = CANDIDATE_PARTY_PAREN_SUFFIX_RE.exec(cleaned);
  if (paren?.groups?.['name'] !== undefined && paren.groups['party'] !== undefined) {
    const party = normalizeParty(paren.groups['party']);
    if (party !== null) {
      return { name: cleanCell(paren.groups['name']), party, writeIn: false };
    }
  }

  const dash = CANDIDATE_PARTY_DASH_SUFFIX_RE.exec(cleaned);
  if (dash?.groups?.['name'] !== undefined && dash.groups['party'] !== undefined) {
    const party = normalizeParty(dash.groups['party']);
    if (party !== null) {
      return { name: cleanCell(dash.groups['name']), party, writeIn: false };
    }
  }

  const prefix = CANDIDATE_PARTY_PREFIX_RE.exec(cleaned);
  if (prefix?.groups?.['name'] !== undefined && prefix.groups['party'] !== undefined) {
    const party = normalizeParty(prefix.groups['party']);
    if (party !== null) {
      return { name: cleanCell(prefix.groups['name']), party, writeIn: false };
    }
  }

  const spaceSuffix = CANDIDATE_PARTY_SPACE_SUFFIX_RE.exec(cleaned);
  if (spaceSuffix?.groups?.['name'] !== undefined && spaceSuffix.groups['party'] !== undefined) {
    const party = normalizeParty(spaceSuffix.groups['party']);
    if (party !== null) {
      return { name: cleanCell(spaceSuffix.groups['name']), party, writeIn: false };
    }
  }

  return { name: cleaned, party: null, writeIn: false };
}

function isPureVillageSectionHeading(line: string): MonroeVillage | null {
  const normalized = normalizeMonroeVillageOfficeText(line);
  const village = matchMonroeVillageName(normalized);
  if (village === null) return null;
  if (OFFICE_KEYWORD_RE.test(normalized) || /\b(?:vote\s+for|elect)\b/iu.test(normalized)) {
    return null;
  }
  const stripped = normalized
    .replace(
      /\b(?:village\s+of|vlg\.?\s+of|vil\.?\s+of|village|election|results?|official)\b/giu,
      '',
    )
    .replace(/[-–—:|]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return matchMonroeVillageName(stripped) === village && stripped.length <= village.length + 6
    ? village
    : null;
}

function formatVillageContestTitle(rawTitle: string, activeVillage: MonroeVillage | null): string {
  const normalized = normalizeMonroeVillageOfficeText(rawTitle)
    .replace(/\(\s*(?:vote\s+for|elect)\b[^)]*\)/giu, '')
    .replace(/\s*[-–—]\s*(?:vote\s+for|elect)\b.*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (normalized === '') return '';
  const inlineVillage = matchMonroeVillageName(normalized);
  if (inlineVillage !== null) {
    // Normalize `Fairport Village Mayor` / `Village of Fairport - Trustee` cleanly without duplication.
    return normalized
      .replace(/\s*[-–—]\s*/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
  }
  if (activeVillage !== null) {
    return `Village of ${activeVillage} ${normalized}`;
  }
  return normalized;
}

export type MonroeVillageParseResult = {
  readonly official: boolean;
  readonly tallies: readonly ContestTally[];
};

function isCertifiedMonroeText(text: string): boolean {
  const cert = evaluateCanvassCertification(text, { requireExplicitCertification: false });
  if (!cert.accepted) return false;
  if (cert.certified) return true;
  const sample = text.slice(0, 6000);
  return /\b(?:certification|certified|official|canvass)\b/iu.test(sample);
}

/**
 * Pure parser for extracted text lines of a Monroe County village election certification report.
 * Rejects unofficial/preliminary/draft files, normalizes known typos (`Trustree` -> `Trustee`),
 * attaches village section headers to bare offices, parses seat counts (`Vote for N`), and sums
 * New York fusion party lines per candidate.
 */
export function parseMonroeVillageLines(
  rawLines: readonly string[],
  options?: { readonly date?: string | undefined; readonly electionLabel?: string | undefined },
): MonroeVillageParseResult {
  const lines = rawLines
    .map((line) => cleanCell(line).replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '');
  const fullText = lines.join('\n');

  if (!isCertifiedMonroeText(fullText)) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'Monroe County village results rejected: report is unofficial or lacks certification header',
    );
  }

  const date = options?.date;
  const yearMatch = /\b(20(?:1[2-9]|[2-4]\d|50))\b/u.exec(fullText.slice(0, 2000));
  const electionLabel =
    options?.electionLabel ??
    (date !== undefined
      ? `${date.slice(0, 4)} Village Election`
      : yearMatch?.[1] !== undefined
        ? `${yearMatch[1]} Village Election`
        : 'Village Election');

  type OpenRace = {
    readonly title: string;
    readonly village: MonroeVillage | null;
    magnitude: number | null;
    readonly fusion: Map<string, FusionRow>;
    readonly namedWriteIns: Map<string, number>;
    writeInTotal: number;
  };

  const races: OpenRace[] = [];
  let activeVillage: MonroeVillage | null = null;
  let current: OpenRace | null = null;
  let pendingHeading: string | null = null;
  let pendingCandidate: string | null = null;

  const openRace = (titleRaw: string, mag: number | null): OpenRace | null => {
    const normalizedRaw = normalizeMonroeVillageOfficeText(titleRaw);
    if (BALLOT_QUESTION_RE.test(normalizedRaw)) {
      return null;
    }
    const inlineVillage = matchMonroeVillageName(normalizedRaw);
    if (inlineVillage !== null) activeVillage = inlineVillage;
    const title = formatVillageContestTitle(normalizedRaw, activeVillage);
    if (title === '') return null;
    const meta = parseNyContestMeta(normalizedRaw, date ?? null);
    const created: OpenRace = {
      title,
      village: inlineVillage ?? activeVillage,
      magnitude: mag ?? meta.voteFor ?? parseSeatCountFromTitle(normalizedRaw),
      fusion: new Map(),
      namedWriteIns: new Map(),
      writeInTotal: 0,
    };
    races.push(created);
    pendingCandidate = null;
    return created;
  };

  for (const line of lines) {
    if (SKIP_LINE_RE.test(line)) {
      pendingHeading = null;
      pendingCandidate = null;
      continue;
    }

    const sectionVillage = isPureVillageSectionHeading(line);
    if (sectionVillage !== null) {
      activeVillage = sectionVillage;
      current = null;
      pendingHeading = null;
      pendingCandidate = null;
      continue;
    }

    if (/^(?:\(?\s*)?(?:vote\s+for|elect)\b/iu.test(line)) {
      const mag = parseVoteForInstruction(line) ?? parseSeatCountFromTitle(line);
      if (pendingHeading !== null) {
        current = openRace(pendingHeading, mag);
        pendingHeading = null;
      } else if (current !== null && mag !== null) {
        current.magnitude = mag;
      }
      continue;
    }

    // Inline `Vote for N` / `Elect N` contest heading and ballot questions (checked before
    // VOTE_LINE_RE so trailing digits like "Village of Fairport Trustree - Vote for 2" or
    // "Village of Pittsford Proposition 1" are never mistaken for candidate vote counts).
    const normalizedPre = normalizeMonroeVillageOfficeText(line);
    if (BALLOT_QUESTION_RE.test(normalizedPre)) {
      current = null;
      pendingHeading = null;
      pendingCandidate = null;
      continue;
    }
    const inlineMag = parseSeatCountFromTitle(normalizedPre);
    if (
      inlineMag !== null &&
      /\b(?:vote\s+for|elect)\b/iu.test(normalizedPre) &&
      (OFFICE_KEYWORD_RE.test(normalizedPre) || matchMonroeVillageName(normalizedPre) !== null)
    ) {
      current = openRace(normalizedPre, inlineMag);
      pendingHeading = null;
      continue;
    }

    const voteMatch = VOTE_LINE_RE.exec(line);
    if (voteMatch?.groups?.['label'] !== undefined && voteMatch.groups['votes'] !== undefined) {
      const label = cleanCell(voteMatch.groups['label']);
      const votes = Number(voteMatch.groups['votes'].replaceAll(',', ''));

      if (NON_CANDIDATE_VOTE_LABEL_RE.test(label)) {
        pendingCandidate = null;
        continue;
      }

      // Guard against contest headings that end with a number (e.g. "Village of Fairport Ward 2").
      const normalizedLabel = normalizeMonroeVillageOfficeText(label);
      if (
        OFFICE_KEYWORD_RE.test(normalizedLabel) &&
        /\b(?:ward|district|dist\.?|seat|term|year)\s*$/iu.test(normalizedLabel)
      ) {
        pendingHeading = line;
        continue;
      }

      if (current === null && pendingHeading !== null) {
        current = openRace(pendingHeading, null);
        pendingHeading = null;
      }
      if (current === null) continue;

      // Sub-row party line under a preceding candidate name (e.g. "Democratic 310" after "Avery Hollow").
      if (pendingCandidate !== null && PURE_PARTY_LINE_RE.test(label)) {
        const party = normalizeParty(label);
        mergeFusionCandidate(current.fusion, pendingCandidate, party, votes);
        continue;
      }

      const parsed = parseCandidateLabel(label);
      pendingCandidate = null;
      if (parsed.writeIn) {
        if (/^write[- ]?in$/iu.test(parsed.name)) {
          current.writeInTotal += votes;
        } else {
          current.namedWriteIns.set(
            parsed.name,
            (current.namedWriteIns.get(parsed.name) ?? 0) + votes,
          );
        }
      } else if (parsed.name !== '') {
        if (/^(?:yes|no|for|against)$/iu.test(parsed.name)) continue;
        mergeFusionCandidate(current.fusion, parsed.name, parsed.party, votes);
      }
      continue;
    }

    const normalizedLine = normalizedPre;

    // Explicit office heading line (with or without village name).
    if (
      OFFICE_KEYWORD_RE.test(normalizedLine) ||
      BALLOT_QUESTION_RE.test(normalizedLine) ||
      matchMonroeVillageName(normalizedLine) !== null
    ) {
      if (BALLOT_QUESTION_RE.test(normalizedLine)) {
        current = null;
        pendingHeading = null;
        pendingCandidate = null;
      } else {
        current = openRace(normalizedLine, null);
        pendingHeading = null;
      }
      continue;
    }

    // Candidate name line preceding indented per-party sub-rows (e.g. "Avery Hollow" -> "Democratic 310").
    if (
      current !== null &&
      !/\d/u.test(line) &&
      line.length <= 80 &&
      /^[A-Z][A-Za-z.'’"-]+(?:\s+[A-Za-z.'’"-]+){1,4}$/u.test(line)
    ) {
      pendingCandidate = line;
      continue;
    }

    if (line.length <= 160 && !/^\d/u.test(line)) {
      pendingHeading = line;
    } else {
      pendingHeading = null;
    }
  }

  const tallies: ContestTally[] = [];
  for (const race of races) {
    const acc = new ContestAccumulator(race.title, {
      districtText: race.village !== null ? `Village of ${race.village}` : null,
      partyText: null,
      electionLabel,
    });
    for (const entry of race.fusion.values()) {
      acc.add({
        choice: entry.name,
        namedWriteIn: null,
        partyText: pickFusionParty(entry),
        votes: entry.votes,
        place: COUNTY_NAME,
        magnitude: race.magnitude,
      });
    }
    for (const [name, votes] of race.namedWriteIns.entries()) {
      acc.add({
        choice: name,
        namedWriteIn: name,
        partyText: null,
        votes,
        place: COUNTY_NAME,
        magnitude: race.magnitude,
      });
    }
    acc.writeInTotal += race.writeInTotal;
    const built = acc.tally(SOURCE_ID, COUNTY_NAME);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'no certified Monroe County village contests were parsed from report',
    );
  }
  return { official: true, tallies: sortTallies(tallies) };
}

async function extractPdfLines(raw: Uint8Array): Promise<string[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'Monroe village export is not a readable PDF');
  }
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows: { y: number; items: { x: number; str: string }[] }[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const str = cleanCell(item.str);
      if (str === '') continue;
      const row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (row === undefined) rows.push({ y, items: [{ x, str }] });
      else row.items.push({ x, str });
    }
    for (const row of rows.sort((a, b) => b.y - a.y)) {
      const line = row.items
        .sort((a, b) => a.x - b.x)
        .map((it) => it.str)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim();
      if (line !== '') lines.push(line);
    }
  }
  return lines;
}

function extractHtmlLines(html: string): string[] {
  const $ = load(html);
  const lines: string[] = [];
  $('h1, h2, h3, h4, p, pre, tr').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'pre') {
      lines.push(...$(el).text().split(/\r?\n/u));
      return;
    }
    if (tag === 'tr') {
      const cells = $(el)
        .children('th, td')
        .toArray()
        .map((c) => $(c).text().replace(/\s+/gu, ' ').trim())
        .filter((t) => t !== '');
      if (cells.length > 0) lines.push(cells.join(' '));
      return;
    }
    if ($(el).find('tr, p, pre').length > 0) return;
    const text = $(el).text().replace(/\s+/gu, ' ').trim();
    if (text !== '') lines.push(text);
  });
  return lines;
}

/**
 * Parses a Monroe County village election certification export (PDF, HTML, or plain text) into
 * `ContestTally` rows scoped to `Monroe County`, summing New York fusion party lines per candidate.
 */
export async function parseMonroeVillageResults(
  raw: Uint8Array,
  date?: string,
): Promise<MonroeVillageParseResult> {
  if (isPdfBytes(raw)) {
    const lines = await extractPdfLines(raw);
    return parseMonroeVillageLines(lines, { date });
  }
  const decoded = decodeText(raw);
  const lines = /<\s*(?:html|body|table|tr|div|p|pre)\b/iu.test(decoded)
    ? extractHtmlLines(decoded)
    : decoded.split(/\r?\n/u);
  return parseMonroeVillageLines(lines, { date });
}

export const nyMonroeVillagesResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const page = await fetchPage(ctx, nyMonroeVillagesResults, MONROE_RESULTS_INDEX_URL);
      if (page === null) return null;
      const links = parseMonroeVillageLinks(decodeText(page.bytes), page.finalUrl);
      return links.size === 0 ? null : [...links.keys()].sort();
    } catch (error) {
      if (error instanceof FetcherUnavailableError) return null;
      if (error instanceof ResultsFetchError) {
        ctx.log.warn('results_export.listing_failed', {
          state: 'NY',
          source: SOURCE_ID,
          error: error.name,
        });
        return null;
      }
      throw error;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const page = await fetchPage(ctx, nyMonroeVillagesResults, MONROE_RESULTS_INDEX_URL);
    if (page === null) return null;
    const url = parseMonroeVillageLinks(decodeText(page.bytes), page.finalUrl).get(date);
    if (url === undefined) {
      throw new ResultsFetchError(SOURCE_ID, 'no_certified_file_for_date');
    }
    const fileName = decodeURIComponent(
      new URL(url).pathname.split('/').at(-1) ?? `monroe-villages-${date}.pdf`,
    );
    return downloadExport(ctx, nyMonroeVillagesResults, { date, url, fileName, previous });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseMonroeVillageResults(raw, date)).tallies;
  },

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      return (await parseMonroeVillageResults(raw)).official;
    } catch {
      return false;
    }
  },
};
