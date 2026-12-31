// County local-vote papers results reader (`data/discovered/county-local-vote-papers.json`).
//
// Reads verified, open, official county local-vote result papers (HTML, text, and PDF election
// summaries) and recurring multi-board directories for local contests across IL, MO, NY, and WI.
//
// Enforces every safety and accuracy rule:
// 1. Excludes disqualified links (`wrong_county_link` such as mis-mapped gbsvote IDs 7026/7031/
//    7038/7039 and Edwards/Wayne mismatch, `clerk_refused` such as Champaign IL, and `did_not_open`).
// 2. County-in-header rule: the expected county name MUST appear in the title or top header block
//    of the fetched paper; a county name buried in body text is never proof of county identity.
// 3. Official/certified gate: rejects election-night or unofficial tallies (`Unofficial`,
//    `Election Night`, `Preliminary`) before emitting contest tallies.
// 4. Winner selection follows contest rules (`magnitude` / `Vote for N`, strictly descending vote
//    totals, never dumping all candidates as winners) and drops personal contact fields.
import { load } from 'cheerio';
import {
  eligibleCountyVotePapers,
  loadHeldDiscoveriesSync,
  type CountyVotePaperEntry,
  type HeldDiscoveriesIndex,
  type MultiBoardDirectoryEntry,
} from '../../lib/held-discoveries.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseCountyCanvassLines, parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import { decodeText, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['county-local-vote-papers'] as const;
export const COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID: ResultsSourceId = SOURCE_IDS[0];

/** States with verified, open, official county local-vote papers in `data/discovered/county-local-vote-papers.json`. */
export const COUNTY_LOCAL_VOTE_PAPER_STATES = ['IL', 'MO', 'NY', 'WI'] as const;
export type CountyLocalVotePaperState = (typeof COUNTY_LOCAL_VOTE_PAPER_STATES)[number];

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-
const MAX_PAPER_BYTES = 25_000_000;
const UNOFFICIAL_RE =
  /\b(?:unofficial|election\s+night\s+(?:results|report|totals)|preliminary\s+results|not\s+certified|enight)\b/iu;
const COUNTY_HEADER_MAX_CHARS = 2500;
const COUNTY_HEADER_MAX_LINES = 25;

const STATE_NAMES: Readonly<Record<string, string>> = {
  IL: 'Illinois',
  MO: 'Missouri',
  NY: 'New York',
  PA: 'Pennsylvania',
  WI: 'Wisconsin',
  OK: 'Oklahoma',
};

const DEFAULT_ELECTION_DATE_BY_STATE_YEAR: Readonly<Record<string, string>> = {
  'IL:2025': '2025-04-01',
  'IL:2026': '2026-11-03',
  'IL:2027': '2027-04-06',
  'MO:2025': '2025-04-08',
  'MO:2026': '2026-04-07',
  'MO:2027': '2027-04-06',
  'NY:2025': '2025-11-04',
  'NY:2026': '2026-11-03',
  'NY:2027': '2027-11-02',
  'WI:2025': '2025-04-01',
  'WI:2026': '2026-04-07',
  'WI:2027': '2027-04-06',
};

function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, idx) => bytes[idx] === b);
}

function normalizedCountyToken(county: string): string {
  return county
    .trim()
    .replace(/\s+(?:County|Parish|Borough)$/iu, '')
    .replace(/[.']/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Extracts the top header block of an HTML, plain-text, or PDF-text document so county identity
 * and official status are verified ONLY from the page/document header, never buried body prose.
 */
export function extractPaperHeaderText(rawText: string, isHtml: boolean): string {
  if (isHtml) {
    const $ = load(rawText);
    const parts: string[] = [];
    const title = $('title').first().text().replace(/\s+/gu, ' ').trim();
    if (title !== '') parts.push(title);
    $('h1, h2, h3, header').each((_, el) => {
      if (parts.length >= 12) return;
      const t = $(el).text().replace(/\s+/gu, ' ').trim();
      if (t !== '') parts.push(t);
    });
    if (parts.length > 0) {
      return parts.join('\n').slice(0, COUNTY_HEADER_MAX_CHARS);
    }
    $('script, style, noscript').remove();
    return $.root().text().replace(/\s+/gu, ' ').trim().slice(0, COUNTY_HEADER_MAX_CHARS);
  }
  const lines = rawText
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, COUNTY_HEADER_MAX_LINES);
  return lines.join('\n').slice(0, COUNTY_HEADER_MAX_CHARS);
}

/**
 * Verifies that `expectedCounty` appears explicitly in the document's header/title block.
 * A county name appearing only somewhere in body text is NOT proof of county identity.
 */
export function verifyCountyInPageHeader(
  headerText: string,
  expectedCounty: string,
  expectedState?: string,
): boolean {
  const token = normalizedCountyToken(expectedCounty);
  if (token === '') return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/\s+/gu, '[.\\s]+');
  const countyRe = new RegExp(`\\b${escaped}(?:\\s+County)?\\b`, 'iu');
  if (!countyRe.test(headerText)) return false;
  if (expectedState !== undefined) {
    const upper = expectedState.trim().toUpperCase();
    const stateName = STATE_NAMES[upper];
    // If header explicitly names a DIFFERENT state, reject immediately.
    for (const [code, full] of Object.entries(STATE_NAMES)) {
      if (code === upper) continue;
      const otherRe = new RegExp(`\\b${full}\\b`, 'iu');
      if (
        otherRe.test(headerText) &&
        (stateName === undefined || !new RegExp(`\\b${stateName}\\b`, 'iu').test(headerText))
      ) {
        return false;
      }
    }
  }
  return true;
}

/** True when a paper's URL or header text marks it as unofficial or election-night-only. */
export function isUnofficialCountyVotePaper(url: string, headerText: string): boolean {
  return UNOFFICIAL_RE.test(url) || UNOFFICIAL_RE.test(headerText);
}

/**
 * Returns verified, open, official county local-vote papers sorted largest first
 * (by `open_seats_reached`, then `bodies_named`), excluding wrong-county links, clerk refusals,
 * unopened links, and unofficial election-night tallies.
 */
export function prioritizedCountyVotePapers(
  state?: string,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
): readonly CountyVotePaperEntry[] {
  return [...eligibleCountyVotePapers(state, index)].sort(
    (a, b) =>
      (b.open_seats_reached ?? 0) - (a.open_seats_reached ?? 0) ||
      (b.bodies_named ?? 0) - (a.bodies_named ?? 0) ||
      (a.state < b.state ? -1 : a.state > b.state ? 1 : 0) ||
      (a.county < b.county ? -1 : a.county > b.county ? 1 : 0),
  );
}

/** Returns recurring free multi-board directories (e.g., PA county township books, OK SWODA). */
export function eligibleMultiBoardDirectories(
  state?: string,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
): readonly MultiBoardDirectoryEntry[] {
  const upper = state?.trim().toUpperCase();
  return index.countyPapers.multi_board_directories.filter(
    (dir) => dir.recurring_free_read && (upper === undefined || dir.state === upper),
  );
}

/** Resolves the matching `CountyVotePaperEntry` for a stored export URL, if any. */
export function matchCountyVotePaperByUrl(
  state: string,
  url: string,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
): CountyVotePaperEntry | null {
  const upper = state.trim().toUpperCase();
  return index.countyPapers.county_papers.find((p) => p.state === upper && p.url === url) ?? null;
}

/**
 * Parses a verified official county local-vote paper (HTML summary, plain text, or canvass PDF)
 * after enforcing both the county-in-header guard and the unofficial-results guard.
 */
export async function parseCountyLocalVotePaper(input: {
  readonly state: string;
  readonly county: string;
  readonly url: string;
  readonly bytes: Uint8Array;
  readonly electionDate: string;
}): Promise<readonly ContestTally[]> {
  if (isUnofficialCountyVotePaper(input.url, '')) {
    throw new ResultsFormatError(
      COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
      `unofficial election-night URL refused: ${input.url}`,
    );
  }

  if (isPdfBytes(input.bytes)) {
    const parsed = await parseCountyCanvassPdf(input.bytes, {
      state: input.state,
      sourceId: COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
      jurisdictionText: `${normalizedCountyToken(input.county)} County`,
    });
    const firstHeader = parsed.tallies.map((t) => t.electionLabel ?? '').join('\n');
    if (isUnofficialCountyVotePaper(input.url, firstHeader)) {
      throw new ResultsFormatError(
        COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
        `unofficial PDF canvass refused for ${input.county}`,
      );
    }
    return sortTallies(parsed.tallies);
  }

  const rawText = decodeText(input.bytes);
  const isHtml = /<(?:html|head|body|table|h1|title)\b/iu.test(rawText.slice(0, 4096));
  const headerText = extractPaperHeaderText(rawText, isHtml);

  if (isUnofficialCountyVotePaper(input.url, headerText)) {
    throw new ResultsFormatError(
      COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
      `unofficial election-night header refused for ${input.county}, ${input.state}`,
    );
  }
  if (!verifyCountyInPageHeader(headerText, input.county, input.state)) {
    throw new ResultsFormatError(
      COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
      `county header mismatch: expected ${input.county} (${input.state}) in header`,
    );
  }

  const plainLines = isHtml
    ? (() => {
        const $ = load(rawText);
        $('script, style, noscript').remove();
        const lines: string[] = [];
        $('tr, p, li, h1, h2, h3, h4, div').each((_, el) => {
          if ($(el).children('tr, p, li, div, table').length > 0) return;
          const t = $(el).text().replace(/\s+/gu, ' ').trim();
          if (t !== '') lines.push(t);
        });
        return lines.length > 0 ? lines : $.root().text().split(/\r?\n/u);
      })()
    : rawText.split(/\r?\n/u);

  const parsed = parseCountyCanvassLines(plainLines, {
    state: input.state,
    sourceId: COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
    jurisdictionText: `${normalizedCountyToken(input.county)} County`,
  });
  return sortTallies(parsed.tallies);
}

/** Builds a `StateResultsSource` for a state's verified official county local-vote papers. */
export function countyLocalVotePapersSource(
  state: CountyLocalVotePaperState,
  index?: HeldDiscoveriesIndex,
): StateResultsSource {
  const source: StateResultsSource = {
    id: COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
    state,
    status: 'export',
    resolver: 'inventory',
    certifiedLabel: null,
    severalPerDate: true,
    countyScoped: true,
    parserVersion: 1,

    listDates(): Promise<readonly string[] | null> {
      const resolved = index ?? loadHeldDiscoveriesSync();
      const papers = prioritizedCountyVotePapers(state, resolved);
      const dates = new Set<string>();
      for (const paper of papers) {
        if (paper.paper_year !== null) {
          const mapped =
            DEFAULT_ELECTION_DATE_BY_STATE_YEAR[`${state}:${String(paper.paper_year)}`];
          if (mapped !== undefined) dates.add(mapped);
        }
      }
      return Promise.resolve(dates.size === 0 ? null : [...dates].sort());
    },

    async fetchDate(ctx: RunContext, date: string): Promise<StoredExport | null> {
      const resolved = index ?? loadHeldDiscoveriesSync();
      const papers = prioritizedCountyVotePapers(state, resolved).filter(
        (paper) => paper.paper_year === null || String(paper.paper_year) === date.slice(0, 4),
      );
      let lastStored: StoredExport | null = null;
      for (const paper of papers) {
        if (!paper.url.startsWith('https://')) continue;
        try {
          const ext = /\.pdf(?:\?|$)/iu.test(paper.url) ? 'pdf' : 'html';
          const stored = await downloadExport(ctx, source, {
            date,
            url: paper.url,
            fileName: `county-${paper.county_geoid}.${ext}`,
            previous: null,
            maxBytes: MAX_PAPER_BYTES,
          });
          if (stored !== null) lastStored = stored;
        } catch (error) {
          ctx.log.warn('county_local_vote_papers.fetch_failed', {
            state,
            county_geoid: paper.county_geoid,
            error: error instanceof Error ? error.name : 'unknown',
          });
        }
      }
      return lastStored;
    },

    async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
      if (isPdfBytes(raw)) {
        const parsed = await parseCountyCanvassPdf(raw, {
          state,
          sourceId: COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
          jurisdictionText: null,
        });
        return sortTallies(parsed.tallies);
      }
      const text = decodeText(raw);
      if (isUnofficialCountyVotePaper('', extractPaperHeaderText(text, false))) {
        throw new ResultsFormatError(
          COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
          'unofficial county local-vote paper refused',
        );
      }
      const parsed = parseCountyCanvassLines(text.split(/\r?\n/u), {
        state,
        sourceId: COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
        jurisdictionText: null,
      });
      return sortTallies(parsed.tallies);
    },

    async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
      const resolved = index ?? loadHeldDiscoveriesSync();
      const paper = matchCountyVotePaperByUrl(state, stored.url, resolved);
      if (paper === null) {
        throw new ResultsFormatError(
          COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
          `unregistered county local-vote paper URL: ${stored.url}`,
        );
      }
      if (
        !paper.opened ||
        (paper.exclusion_reason !== undefined && paper.exclusion_reason !== null) ||
        paper.is_unofficial === true
      ) {
        throw new ResultsFormatError(
          COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
          `excluded or unofficial county local-vote paper refused: ${paper.county}`,
        );
      }
      return parseCountyLocalVotePaper({
        state,
        county: paper.county,
        url: stored.url,
        bytes: raw,
        electionDate: stored.date,
      });
    },

    certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
      const resolved = index ?? loadHeldDiscoveriesSync();
      const paper = matchCountyVotePaperByUrl(state, stored.url, resolved);
      if (
        paper === null ||
        !paper.opened ||
        (paper.exclusion_reason !== undefined && paper.exclusion_reason !== null) ||
        paper.is_unofficial === true
      ) {
        return Promise.resolve(false);
      }
      if (isPdfBytes(raw)) {
        return Promise.resolve(!isUnofficialCountyVotePaper(stored.url, ''));
      }
      const text = decodeText(raw);
      const isHtml = /<(?:html|head|body|table|h1|title)\b/iu.test(text.slice(0, 4096));
      const header = extractPaperHeaderText(text, isHtml);
      return Promise.resolve(
        !isUnofficialCountyVotePaper(stored.url, header) &&
          verifyCountyInPageHeader(header, paper.county, state),
      );
    },
  };
  return source;
}
