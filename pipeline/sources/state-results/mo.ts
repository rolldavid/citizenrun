// Missouri's certified results (`mo-sos-results`): the Secretary of State's elections hub links
// official certified election return PDFs from 2018 onward. Most elections publish a "Grand Totals"
// PDF (`Official Election Returns`, as announced by the Board of State Canvassers) listing every
// statewide, federal, legislative, judicial, and ballot measure contest; when only a county-matrix
// PDF (`OFFICIAL RESULTS` / "Results by County") is linked, its per-contest Total rows are read.
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { ContestAccumulator, countCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'mo-sos-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const MO_ARCHIVE_URL = 'https://www.sos.mo.gov/elections/s_default/';
export const MO_CERTIFIED_LABEL = 'Official Election Returns';
const HISTORY_FROM = '2018-01-01';

const MONTHS: Readonly<Record<string, string>> = {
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
};

export type MoElection = {
  readonly date: string;
  readonly label: string;
  readonly pdfUrl: string;
};

/** Parses an English calendar date (`November 5, 2024`) into ISO `YYYY-MM-DD`, or null. */
export function parseEnglishDate(text: string): string | null {
  const match =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})\b/iu.exec(
      text,
    );
  if (match === null) return null;
  const month = MONTHS[(match[1] ?? '').toLowerCase()];
  if (month === undefined) return null;
  return `${match[3] ?? ''}-${month}-${(match[2] ?? '').padStart(2, '0')}`;
}

/**
 * Reads the official election return PDF links from the Secretary of State's elections page.
 * Prefers the "Grand Totals" PDF for each election date and falls back to "Results by County"
 * when no Grand Totals PDF is linked (as for the 2026 General Election).
 */
export function moElections(html: string, pageUrl: string): readonly MoElection[] {
  const $ = load(html);
  const byDate = new Map<string, { label: string; pdfUrl: string; isGrandTotals: boolean }>();
  $('li').each((_, li) => {
    const directText = $(li)
      .clone()
      .children('ul,ol')
      .remove()
      .end()
      .text()
      .replace(/\s+/gu, ' ')
      .trim();
    const date = parseEnglishDate(directText);
    if (date === null || date < HISTORY_FROM) return;
    let grandTotalsUrl: string | null = null;
    let countyUrl: string | null = null;
    for (const anchor of $(li).find('a[href]').toArray()) {
      const href = $(anchor).attr('href') ?? '';
      let resolved: URL;
      try {
        resolved = new URL(href, pageUrl);
      } catch {
        continue;
      }
      if (!/\.pdf$/iu.test(resolved.pathname)) continue;
      if (!/ElectionResultsStatistics/iu.test(resolved.pathname)) continue;
      const linkText = $(anchor).text().replace(/\s+/gu, ' ').trim();
      if (/^Grand Totals$/iu.test(linkText)) {
        grandTotalsUrl ??= resolved.toString();
      } else if (/^Results by County$/iu.test(linkText)) {
        countyUrl ??= resolved.toString();
      }
    }
    const chosen = grandTotalsUrl ?? countyUrl;
    if (chosen === null) return;
    const isGrandTotals = grandTotalsUrl !== null;
    const existing = byDate.get(date);
    if (existing === undefined || (!existing.isGrandTotals && isGrandTotals)) {
      byDate.set(date, { label: directText, pdfUrl: chosen, isGrandTotals });
    }
  });
  return [...byDate.entries()]
    .map(([date, item]) => ({ date, label: item.label, pdfUrl: item.pdfUrl }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// --- PDF text extraction -------------------------------------------------------------------------

type PdfItem = { readonly x: number; readonly y: number; readonly text: string };
type RawPdfItem = { readonly x: number; readonly y: number; readonly width: number; raw: string };

const RUN_GAP = 0.5;

function joinRuns(line: readonly RawPdfItem[]): PdfItem[] {
  const runs: RawPdfItem[] = [];
  for (const item of line) {
    const last = runs.at(-1);
    if (last !== undefined && Math.abs(item.x - (last.x + last.width)) <= RUN_GAP) {
      runs[runs.length - 1] = {
        ...last,
        width: item.x + item.width - last.x,
        raw: last.raw + item.raw,
      };
    } else {
      runs.push({ ...item });
    }
  }
  return runs.map((run) => ({ x: run.x, y: run.y, text: run.raw.replace(/\s+/gu, ' ').trim() }));
}

async function extractPdfPages(raw: Uint8Array): Promise<readonly (readonly PdfItem[])[][]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable PDF');
  }
  const pages: (readonly PdfItem[])[][] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    const items: RawPdfItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (item.str.trim() === '' || typeof x !== 'number' || typeof y !== 'number') continue;
      items.push({ x, y, width: item.width, raw: item.str });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: RawPdfItem[][] = [];
    for (const item of items) {
      const line = lines.at(-1);
      const top = line?.[0];
      if (line !== undefined && top !== undefined && Math.abs(top.y - item.y) <= 2) {
        line.push(item);
      } else {
        lines.push([item]);
      }
    }
    pages.push(lines.map((line) => joinRuns([...line].sort((a, b) => a.x - b.x))));
  }
  return pages;
}

// --- Layout A: Grand Totals (`Official Election Returns`) ----------------------------------------

const PRECINCTS_REPORTED = /\(\s*\d+\s+of\s+\d+\s+Precincts Reported\s*\)/iu;
const VOTE_COUNT = /^\d+(?:,\d{3})*$/u;
const PCT_VALUE = /^\d{1,3}(?:\.\d+)?%?$/u;
const YES_NO_VOTES = /^(Yes|No)\s+Votes$/iu;

function isGrandTotalsBoilerplate(lineText: string): boolean {
  return /^(?:Election Results|Official Election Returns|State of Missouri|As announced by|Office\/Candidate Name|Total Votes\b|Party Total\b|Page \d|Printed\b)/iu.test(
    lineText,
  );
}

function parseGrandTotalsPages(pages: readonly (readonly PdfItem[])[][]): readonly ContestTally[] {
  let electionLabel: string | null = null;
  let isPrimary = false;
  for (const line of pages[0] ?? []) {
    const joined = line.map((item) => item.text).join(' ');
    if (/^State of Missouri\s*-/iu.test(joined)) {
      electionLabel = joined.replace(/\s*,\s*,/gu, ',').trim();
      isPrimary = /\bPrimary\b/iu.test(joined);
      break;
    }
  }
  const contests = new Map<string, ContestAccumulator>();
  let currentRace: string | null = null;
  let retentionContestName: string | null = null;

  for (const lines of pages) {
    for (const line of lines) {
      const fullText = line
        .map((item) => item.text)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim();
      if (fullText === '' || isGrandTotalsBoilerplate(fullText)) continue;

      if (PRECINCTS_REPORTED.test(fullText)) {
        const raceName = fullText.replace(PRECINCTS_REPORTED, '').replace(/\s+/gu, ' ').trim();
        if (raceName === '') {
          throw new ResultsFormatError(SOURCE_ID, 'a contest heading has no name');
        }
        currentRace = raceName;
        retentionContestName = null;
        continue;
      }

      // Candidate / choice row: ends with `<votes> <pct>%` (or `<votes> <pct> %`).
      const tokens = line.map((item) => item.text);
      let endIdx = tokens.length;
      if (tokens[endIdx - 1] === '%') endIdx -= 1;
      if (endIdx < 2 || !PCT_VALUE.test(tokens[endIdx - 1] ?? '')) continue;
      endIdx -= 1;
      const votesToken = tokens[endIdx - 1] ?? '';
      if (!VOTE_COUNT.test(votesToken)) continue;
      const votes = countCell(SOURCE_ID, votesToken.replaceAll(',', '')) ?? 0;
      const beforeVotes = line.slice(0, endIdx - 1);

      if (currentRace === null) {
        throw new ResultsFormatError(SOURCE_ID, 'a candidate row appears before any contest');
      }

      const lastLabelItem = beforeVotes.at(-1);
      const lastLabel = lastLabelItem?.text ?? '';
      const yesNoMatch = YES_NO_VOTES.exec(lastLabel);
      if (yesNoMatch !== null) {
        // Retention or ballot measure line: `<Judge or Measure> | Yes Votes` followed by `No Votes`.
        const leftText = beforeVotes
          .slice(0, -1)
          .map((item) => item.text)
          .join(' ')
          .trim();
        const choiceLabel = (yesNoMatch[1] ?? '').toUpperCase();
        if (leftText !== '') {
          retentionContestName =
            leftText.toLowerCase() === currentRace.toLowerCase()
              ? currentRace
              : `${currentRace} - ${leftText}`;
        }
        const contestName = retentionContestName ?? currentRace;
        const key = `${contestName}\u0000`;
        let contest = contests.get(key);
        if (contest === undefined) {
          contest = new ContestAccumulator(contestName, {
            districtText: null,
            partyText: null,
            electionLabel,
          });
          contests.set(key, contest);
        }
        contest.add({
          choice: choiceLabel,
          namedWriteIn: null,
          partyText: null,
          votes,
          place: null,
          magnitude: null,
        });
        continue;
      }

      // Standard candidate row: candidate name at left, party at middle column.
      const partyItem = beforeVotes.at(-1);
      const candidateItems = beforeVotes.slice(0, -1);
      const candidateName = candidateItems
        .map((item) => item.text)
        .join(' ')
        .trim();
      const rawParty = partyItem?.text ?? '';
      if (candidateName === '' || rawParty === '') {
        throw new ResultsFormatError(SOURCE_ID, 'a candidate row is missing name or party');
      }
      const isWriteIn = /^write-?in$/iu.test(rawParty);
      const partyText = isWriteIn ? null : rawParty;
      const contestParty = isPrimary ? partyText : null;
      const key = `${currentRace}\u0000${contestParty ?? ''}`;
      let contest = contests.get(key);
      if (contest === undefined) {
        contest = new ContestAccumulator(currentRace, {
          districtText: null,
          partyText: contestParty,
          electionLabel,
        });
        contests.set(key, contest);
      }
      contest.add({
        choice: candidateName,
        namedWriteIn: isWriteIn ? candidateName : null,
        partyText,
        votes,
        place: null,
        magnitude: null,
      });
    }
  }
  return sortTallies([...contests.values()].map((contest) => contest.tally(SOURCE_ID, null)));
}

// --- Layout B: Results by County (`OFFICIAL RESULTS`) --------------------------------------------

const KNOWN_PARTY_HEADER =
  /^(?:Republican|Democratic|Libertarian|Green|Constitution|Independent|Better|Nonpartisan|Write-In|YES|NO)$/iu;

function parseCountyMatrixPages(pages: readonly (readonly PdfItem[])[][]): readonly ContestTally[] {
  let electionLabel: string | null = null;
  for (const line of pages[0] ?? []) {
    const text = line.map((item) => item.text).join(' ');
    if (/(?:General|Primary|Special)\s+Election/iu.test(text)) {
      electionLabel = text.trim();
      break;
    }
  }
  const contests = new Map<string, ContestAccumulator>();
  let currentOfficePrefix = '';
  let currentParties: string[] = [];
  let currentContestName: string | null = null;
  let currentCandidates: readonly {
    readonly name: string;
    readonly party: string | null;
    readonly writeIn: boolean;
  }[] = [];

  for (const lines of pages) {
    for (const line of lines) {
      const fullText = line
        .map((item) => item.text)
        .join(' ')
        .trim();
      if (
        fullText === '' ||
        /^Missouri Office of Secretary of State$/iu.test(fullText) ||
        /^OFFICIAL RESULTS$/iu.test(fullText) ||
        /^(?:General|Primary|Special)\s+Election\s*-/iu.test(fullText) ||
        /^Page \d+/iu.test(fullText)
      ) {
        continue;
      }

      const texts = line.map((item) => item.text);
      const first = texts[0] ?? '';
      const last = texts.at(-1) ?? '';

      // Candidate header line ends with `Total` (and has at least one candidate column).
      if (last === 'Total' && texts.length >= 2 && !VOTE_COUNT.test(texts[1] ?? '')) {
        const hasLeftOffice = (line[0]?.x ?? 0) < 110;
        const leftLabel = hasLeftOffice ? first : '';
        const candNames = hasLeftOffice ? texts.slice(1, -1) : texts.slice(0, -1);
        if (leftLabel !== '') {
          currentContestName =
            currentOfficePrefix !== '' &&
            currentOfficePrefix.toLowerCase() !== leftLabel.toLowerCase()
              ? `${currentOfficePrefix} - ${leftLabel}`
              : leftLabel;
        } else if (currentOfficePrefix !== '') {
          currentContestName = currentOfficePrefix;
        }
        currentCandidates = candNames.map((name, idx) => {
          const party = currentParties[idx] ?? null;
          const isWriteIn = party !== null && /^write-?in$/iu.test(party);
          return {
            name,
            party: isWriteIn ? null : party,
            writeIn: isWriteIn,
          };
        });
        continue;
      }

      // Total row for the active contest (`Total | v1 | v2 | ... | sum`).
      if (
        first === 'Total' &&
        texts.length >= 3 &&
        texts.slice(1).every((t) => VOTE_COUNT.test(t))
      ) {
        if (currentContestName !== null && currentCandidates.length > 0) {
          const voteCols = texts.slice(1, 1 + currentCandidates.length);
          if (voteCols.length === currentCandidates.length) {
            const key = `${currentContestName}\u0000`;
            let contest = contests.get(key);
            if (contest === undefined) {
              contest = new ContestAccumulator(currentContestName, {
                districtText: null,
                partyText: null,
                electionLabel,
              });
              contests.set(key, contest);
            }
            for (let i = 0; i < currentCandidates.length; i += 1) {
              const cand = currentCandidates[i];
              if (cand === undefined) continue;
              const votes = countCell(SOURCE_ID, (voteCols[i] ?? '').replaceAll(',', '')) ?? 0;
              contest.add({
                choice: cand.name,
                namedWriteIn: cand.writeIn ? cand.name : null,
                partyText: cand.party,
                votes,
                place: null,
                magnitude: null,
              });
            }
          }
        }
        continue;
      }

      // County data row: ends with integer vote counts.
      if (texts.length >= 3 && texts.slice(-2).every((t) => VOTE_COUNT.test(t))) {
        continue;
      }

      // Party / office header line: either `[Office, Party1, Party2, ...]` or `[Party1, Party2, ...]` or `[Office]`.
      const partyTail = texts.slice(1);
      if (texts.every((t) => KNOWN_PARTY_HEADER.test(t))) {
        currentParties = texts;
        currentOfficePrefix = '';
      } else if (partyTail.length > 0 && partyTail.every((t) => KNOWN_PARTY_HEADER.test(t))) {
        currentOfficePrefix = first;
        currentParties = partyTail;
      } else if (texts.length === 1) {
        currentOfficePrefix = first;
        currentParties = [];
      }
    }
  }
  return sortTallies([...contests.values()].map((contest) => contest.tally(SOURCE_ID, null)));
}

/** Parses either Missouri official certified PDF layout (`Official Election Returns` or `OFFICIAL RESULTS`). */
export async function parseMoPdf(raw: Uint8Array): Promise<readonly ContestTally[]> {
  const pages = await extractPdfPages(raw);
  const firstPageText = (pages[0] ?? [])
    .map((line) => line.map((item) => item.text).join(' '))
    .join('\n');
  if (firstPageText.includes(MO_CERTIFIED_LABEL)) {
    return parseGrandTotalsPages(pages);
  }
  if (firstPageText.includes('OFFICIAL RESULTS')) {
    return parseCountyMatrixPages(pages);
  }
  throw new ResultsFormatError(SOURCE_ID, 'the PDF is not a recognized Missouri election return');
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly MoElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly MoElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, SOURCE, MO_ARCHIVE_URL).then((page) =>
      page === null ? null : moElections(decodeText(page.bytes), page.finalUrl),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MO',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: MO_CERTIFIED_LABEL,
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const elections = await runElections(ctx);
      return elections === null ? null : elections.map((entry) => entry.date);
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_export.listing_failed', {
        state: 'MO',
        source: SOURCE_ID,
        error: error.name,
      });
      return null;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    const election = elections?.find((entry) => entry.date === date);
    if (election === undefined) return null;
    const fileName = decodeURIComponent(
      new URL(election.pdfUrl).pathname.split('/').at(-1) ?? `mo-${date}.pdf`,
    );
    return downloadExport(ctx, SOURCE, {
      date,
      url: election.pdfUrl,
      fileName,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return parseMoPdf(raw);
  },

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    const pages = await extractPdfPages(raw);
    const firstPageText = (pages[0] ?? [])
      .map((line) => line.map((item) => item.text).join(' '))
      .join('\n');
    return firstPageText.includes(MO_CERTIFIED_LABEL) || firstPageText.includes('OFFICIAL RESULTS');
  },
};

export const moResults: StateResultsSource = SOURCE;
