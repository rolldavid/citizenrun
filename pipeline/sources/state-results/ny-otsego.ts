// Otsego County, New York Board of Elections certified results reader (`ny-otsego-results`).
//
// Reads certified election results linked from Otsego County's Board of Elections results page
// (`https://www.otsegocountyny.gov/departments/a-c/board_of_elections/election_results.php`),
// supporting both the county's UTF-16 cumulative HTML/text report and certified canvass PDFs.
// Strictly rejects unofficial or preliminary files, sums New York fusion party lines per candidate,
// and emits `ContestTally` rows scoped to `Otsego County` for resolution via `contest-maps/ny.ts`.
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { evaluateCanvassCertification, parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import {
  ContestAccumulator,
  cleanCanvassContestTitle,
  cleanCell,
  decodeText,
  fetchPage,
  isCanvassTitleNoiseLine,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'ny-otsego-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const OTSEGO_RESULTS_INDEX_URL =
  'https://www.otsegocountyny.gov/departments/a-c/board_of_elections/election_results.php';
const OTSEGO_HOST = 'www.otsegocountyny.gov';
const COUNTY_NAME = 'Otsego County';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

const UNOFFICIAL_RE = /\b(?:unofficial|preliminary|election\s+night|draft)\b/iu;
const CERTIFIED_RE = /\b(?:certified|official)\b/iu;
const PARTY_CODE_MAP: Readonly<Record<string, string | null>> = {
  DEM: 'DEM',
  DEMOCRATIC: 'DEM',
  D: 'DEM',
  REP: 'REP',
  REPUBLICAN: 'REP',
  R: 'REP',
  CON: 'Conservative',
  CONSERVATIVE: 'Conservative',
  CRV: 'Conservative',
  C: 'Conservative',
  WFP: 'WFP',
  WOR: 'WFP',
  WF: 'WFP',
  'WORKING FAMILIES': 'WFP',
  IND: 'Independence',
  INDEPENDENCE: 'Independence',
  IDP: 'Independence',
  INDEPENDENT: 'Independence',
  LIB: 'LIB',
  LIBERTARIAN: 'LIB',
  GRN: 'GRN',
  GREEN: 'GRN',
};
const MAJOR_PARTIES: ReadonlySet<string> = new Set(['DEM', 'REP']);

/** Decodes UTF-16LE, UTF-16BE (with or without BOM), or UTF-8 cumulative report bytes. */
export function decodeOtsegoText(raw: Uint8Array): string {
  if (raw.length >= 2) {
    if (raw[0] === 0xff && raw[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(raw.subarray(2));
    }
    if (raw[0] === 0xfe && raw[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(raw.subarray(2));
    }
    // Heuristic for BOM-less UTF-16LE ASCII HTML/text (every second byte is 0x00).
    let zeroOdd = 0;
    let zeroEven = 0;
    const sample = Math.min(raw.length, 200);
    for (let i = 0; i < sample; i += 1) {
      if (raw[i] === 0) {
        if (i % 2 === 1) zeroOdd += 1;
        else zeroEven += 1;
      }
    }
    if (zeroOdd > sample * 0.25 && zeroEven < sample * 0.05) {
      return new TextDecoder('utf-16le').decode(raw);
    }
    if (zeroEven > sample * 0.25 && zeroOdd < sample * 0.05) {
      return new TextDecoder('utf-16be').decode(raw);
    }
  }
  return decodeText(raw);
}

/**
 * Extracts certified General Election result links from Otsego County's results index page, keyed
 * by ISO election date. Links marked unofficial/preliminary are ignored; when both a certified PDF
 * and a certified cumulative HTML/text page exist for a date, the certified PDF is preferred.
 */
export function parseOtsegoResultsLinks(
  html: string,
  pageUrl: string,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const candidates = new Map<string, { readonly url: string; readonly priority: number }>();

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== OTSEGO_HOST) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const pathText = decodeURIComponent(resolved.pathname);
    const combined = `${text} ${pathText}`;
    if (UNOFFICIAL_RE.test(combined)) return;
    if (!/\bgeneral\b/iu.test(combined) || /\bprimary\b/iu.test(combined)) return;
    if (!CERTIFIED_RE.test(combined) && !/\bcumulative\b/iu.test(combined)) return;

    const yearMatch = /\b(20\d{2})\b/u.exec(combined);
    if (yearMatch?.[1] === undefined) return;
    const year = Number(yearMatch[1]);
    if (year < 2018 || year > 2050) return;

    const date = novemberElectionDay(year);
    const isPdf = /\.pdf$/iu.test(resolved.pathname);
    const isCertified = CERTIFIED_RE.test(combined);
    const priority = (isCertified ? 2 : 0) + (isPdf ? 1 : 0);
    const prev = candidates.get(date);
    if (prev === undefined || priority > prev.priority) {
      candidates.set(date, { url: resolved.toString(), priority });
    }
  });

  return new Map([...candidates.entries()].map(([date, item]) => [date, item.url]));
}

function normalizeParty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const key = raw.replace(/[().]/gu, '').replace(/\s+/gu, ' ').trim().toUpperCase();
  if (key === '') return null;
  return PARTY_CODE_MAP[key] ?? null;
}

type FusionRow = {
  readonly name: string;
  votes: number;
  readonly partyVotes: Map<string, number>;
  readonly partyOrder: string[];
};

function mergeFusionCandidate(
  map: Map<string, FusionRow>,
  name: string,
  party: string | null,
  votes: number,
): void {
  const key = name.toLowerCase();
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

const SKIP_CUMULATIVE_LINE =
  /^(?:registered\s+voters|ballots\s+cast|voter\s+turnout|precincts\s+reporting|election\s+districts|total\s+votes|cast\s+votes|overvotes?|undervotes?|blank(?:s|\s+votes)?|void(?:s|\s+votes)?|page\s+\d+|run\s+date|run\s+time|otsego\s+county\b|board\s+of\s+elections|official\s+(?:results|canvass|general)|certified\s+(?:results|canvass|official)|cumulative\s+results|november\s+\d{1,2},\s+\d{4}|candidate\s+party|choice\s+party)/iu;
const VOTE_LINE_RE =
  /^(?<label>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?(?:\s+(?:\d{1,3}(?:,\d{3})*|\d+))*$/u;
const CANDIDATE_PARTY_SUFFIX_RE =
  /^(?<name>.+?)\s*(?:\((?<p1>[^()]+)\)|-\s*(?<p2>DEM|REP|CON|WFP|WOR|IND|LIB|GRN|Democratic|Republican|Conservative|Working\s+Families))$/iu;
const CANDIDATE_PARTY_PREFIX_RE = /^(?<party>DEM|REP|CON|WFP|WOR|IND|LIB|GRN)\s+(?<name>.+)$/u;
const BALLOT_QUESTION_RE =
  /\b(?:proposal|proposition|amendment|referendum|ballot\s+(?:question|measure))\b/iu;

const HEADING_TRAILING_UNIT_RE =
  /\b(?:district|dist\.?|ward|seat|division|div\.?|circuit|position|pos\.?|zone|area|county|town|village|city|legislator|representative|council|trustee|supervisor|clerk|treasurer|sheriff|coroner|judge|justice|executive|attorney)$/iu;

function parseCandidateLabel(raw: string): {
  readonly name: string;
  readonly party: string | null;
  readonly writeIn: boolean;
} {
  const cleaned = cleanCell(raw);
  if (/^(?:write[- ]?ins?|scattering|scattered)$/iu.test(cleaned)) {
    return { name: 'Write-In', party: null, writeIn: true };
  }
  const wiNamed = /^(?:write[- ]?in\s*[:–—-]\s*(?<a1>.+)|(?<a2>.+?)\s*\(write[- ]?in\))$/iu.exec(
    cleaned,
  );
  if (wiNamed !== null) {
    const inner = cleanCell(wiNamed.groups?.['a1'] ?? wiNamed.groups?.['a2'] ?? '');
    return { name: inner === '' ? 'Write-In' : inner, party: null, writeIn: true };
  }
  const suffix = CANDIDATE_PARTY_SUFFIX_RE.exec(cleaned);
  if (suffix?.groups?.['name'] !== undefined) {
    const party = normalizeParty(suffix.groups['p1'] ?? suffix.groups['p2']);
    if (party !== null) {
      return { name: cleanCell(suffix.groups['name']), party, writeIn: false };
    }
  }
  const prefix = CANDIDATE_PARTY_PREFIX_RE.exec(cleaned);
  if (prefix?.groups?.['name'] !== undefined) {
    const party = normalizeParty(prefix.groups['party']);
    if (party !== null) {
      return { name: cleanCell(prefix.groups['name']), party, writeIn: false };
    }
  }
  return { name: cleaned, party: null, writeIn: false };
}

function isPdfBytes(raw: Uint8Array): boolean {
  return raw.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => raw[i] === b);
}

/**
 * Parses an Otsego County certified cumulative report (UTF-16/UTF-8 HTML or plain text) or
 * certified canvass PDF into `ContestTally` rows scoped to `Otsego County`.
 * Rejects unofficial/preliminary files and fuses NY multi-party lines per candidate.
 */
export async function parseOtsegoResults(
  raw: Uint8Array,
  date?: string,
): Promise<{ readonly official: boolean; readonly tallies: readonly ContestTally[] }> {
  if (isPdfBytes(raw)) {
    const parsed = await parseCountyCanvassPdf(raw, {
      sourceId: SOURCE_ID,
      jurisdictionText: COUNTY_NAME,
      requireExplicitCertification: true,
    });
    const fused = fuseOtsegoTallies(parsed.tallies);
    return { official: parsed.certification.certified, tallies: fused };
  }

  const decoded = decodeOtsegoText(raw);
  const text = /<\s*(?:html|body|table|tr|div|p|pre)\b/iu.test(decoded)
    ? extractHtmlLines(decoded)
    : decoded;

  const cert = evaluateCanvassCertification(text, { requireExplicitCertification: true });
  if (!cert.accepted || !cert.certified) {
    throw new ResultsFormatError(
      SOURCE_ID,
      `Otsego results file rejected by certification guard: ${cert.reason}`,
    );
  }

  const yearMatch = /\b(20\d{2})\b/u.exec(text.slice(0, 2000));
  const electionLabel =
    yearMatch?.[1] !== undefined
      ? `${yearMatch[1]} General Election`
      : date !== undefined
        ? `${date.slice(0, 4)} General Election`
        : 'General Election';

  const lines = text
    .split(/\r?\n/u)
    .map((line) => cleanCell(line).replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '');

  type OpenRace = {
    readonly title: string;
    magnitude: number | null;
    readonly fusion: Map<string, FusionRow>;
    readonly namedWriteIns: Map<string, number>;
    writeInTotal: number;
  };

  const races: OpenRace[] = [];
  let current: OpenRace | null = null;
  let pendingHeading: string | null = null;

  const openRace = (titleRaw: string, mag: number | null): OpenRace | null => {
    const stripped = titleRaw
      .replace(/\(\s*(?:vote\s+for|elect)\b[^)]*\)/giu, '')
      .replace(/\s*[-–]\s*(?:vote\s+for|elect)\b.*$/iu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    const cleaned = cleanCanvassContestTitle(stripped);
    if (cleaned === '' || BALLOT_QUESTION_RE.test(cleaned)) {
      return null;
    }
    const created: OpenRace = {
      title: cleaned,
      magnitude: mag ?? parseSeatCountFromTitle(titleRaw),
      fusion: new Map(),
      namedWriteIns: new Map(),
      writeInTotal: 0,
    };
    races.push(created);
    return created;
  };

  for (const line of lines) {
    if (SKIP_CUMULATIVE_LINE.test(line) || isCanvassTitleNoiseLine(line)) {
      pendingHeading = null;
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

    const voteMatch = VOTE_LINE_RE.exec(line);
    const voteLabel = voteMatch?.groups?.['label'] ? cleanCell(voteMatch.groups['label']) : null;
    if (
      voteMatch !== null &&
      voteLabel !== null &&
      voteMatch.groups?.['votes'] !== undefined &&
      !HEADING_TRAILING_UNIT_RE.test(voteLabel)
    ) {
      const label = voteLabel;
      const votes = Number(voteMatch.groups['votes'].replaceAll(',', ''));
      if (
        /^(?:total|contest\s+totals?|total\s+votes|overvotes?|undervotes?|blank|void|registered|ballots|times\s+counted)/iu.test(
          label,
        )
      ) {
        continue;
      }
      if (current === null && pendingHeading !== null) {
        current = openRace(pendingHeading, null);
        pendingHeading = null;
      }
      if (current === null) continue;

      const parsed = parseCandidateLabel(label);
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
        mergeFusionCandidate(current.fusion, parsed.name, parsed.party, votes);
      }
      continue;
    }

    // Inline `(Vote for N)` contest heading.
    const inlineMag = parseSeatCountFromTitle(line);
    if (inlineMag !== null && /\b(?:vote\s+for|elect)\b/iu.test(line)) {
      current = openRace(line, inlineMag);
      pendingHeading = null;
      continue;
    }

    // Potential contest heading.
    const cleanedHeading = cleanCanvassContestTitle(line);
    if (cleanedHeading !== '' && cleanedHeading.length <= 160 && !/^\d/u.test(cleanedHeading)) {
      pendingHeading = cleanedHeading;
    } else {
      pendingHeading = null;
    }
  }

  const tallies: ContestTally[] = [];
  for (const race of races) {
    const acc = new ContestAccumulator(race.title, {
      districtText: null,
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
    throw new ResultsFormatError(SOURCE_ID, 'no certified contests were parsed from Otsego report');
  }
  return { official: true, tallies: sortTallies(tallies) };
}

function extractHtmlLines(html: string): string {
  const $ = load(html);
  const lines: string[] = [];
  $('h1, h2, h3, h4, p, pre, tr').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'pre') {
      lines.push($(el).text());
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
  return lines.join('\n');
}

/** Merges NY fusion party lines for identical candidates inside PDF-parsed Otsego tallies. */
function fuseOtsegoTallies(tallies: readonly ContestTally[]): readonly ContestTally[] {
  return sortTallies(
    tallies.map((tally) => {
      const fusion = new Map<string, FusionRow>();
      const writeIns: ContestTally['candidates'][number][] = [];
      for (const cand of tally.candidates) {
        if (cand.writeIn) {
          writeIns.push(cand);
          continue;
        }
        mergeFusionCandidate(fusion, cand.name, normalizeParty(cand.partyText), cand.votes);
      }
      const candidates = [
        ...[...fusion.values()].map((entry) => ({
          name: entry.name,
          partyText: pickFusionParty(entry),
          votes: entry.votes,
          writeIn: false,
        })),
        ...writeIns,
      ].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return {
        ...tally,
        jurisdictionText: COUNTY_NAME,
        candidates,
      };
    }),
  );
}

export const nyOtsegoResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  countyScoped: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(ctx, nyOtsegoResults, OTSEGO_RESULTS_INDEX_URL);
    if (page === null) return null;
    const links = parseOtsegoResultsLinks(decodeText(page.bytes), page.finalUrl);
    return links.size === 0 ? null : [...links.keys()].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const page = await fetchPage(ctx, nyOtsegoResults, OTSEGO_RESULTS_INDEX_URL);
    if (page === null) return null;
    const url = parseOtsegoResultsLinks(decodeText(page.bytes), page.finalUrl).get(date);
    if (url === undefined) {
      throw new ResultsFetchError(SOURCE_ID, 'no_certified_file_for_date');
    }
    const fileName = decodeURIComponent(
      new URL(url).pathname.split('/').at(-1) ?? `otsego-${date}.html`,
    );
    return downloadExport(ctx, nyOtsegoResults, { date, url, fileName, previous });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseOtsegoResults(raw, date)).tallies;
  },

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      return (await parseOtsegoResults(raw)).official;
    } catch {
      return false;
    }
  },
};
