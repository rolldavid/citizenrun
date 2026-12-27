// Montana Supreme Court justices from the Montana Judicial Branch Supreme Court Biographies
// page (`courts.mt.gov`) joined with the Montana Secretary of State numbered Supreme Court
// election results (`electionresults.mt.gov/resultsSW.aspx?type=SCJ&map=CTY`).
//
// The biographies page names the Chief Justice unambiguously and lists associate justices without
// seat numbers (Justice No. 1-6). The Secretary of State SCJ results page prints the exact seat
// number (e.g. `SUPREME COURT JUSTICE #4`), so joining that certified winner onto Seat 4 seats
// the incoming justice on the statutory term start (first Monday of January following the
// November election, MCA 3-2-101; January 4, 2027 for the November 2026 election).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mt-supreme-court-chief'] as const;

export const MT_SUPREME_COURT_URL = 'https://courts.mt.gov/Courts/Supreme/About/bios/';
export const MT_SUPREME_COURT_RESULTS_URL =
  'https://electionresults.mt.gov/resultsSW.aspx?type=SCJ&map=CTY';

export const MT_SUPREME_COURT: DirectorySource = {
  key: 'mt-supreme-court-chief',
  state: 'MT',
  name: 'Montana Supreme Court Justice Biographies and Numbered Seat Results',
  publisher: 'Montana Judicial Branch; Montana Secretary of State',
  url: MT_SUPREME_COURT_URL,
  hosts: ['courts.mt.gov', 'electionresults.mt.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection', 'termEnd'],
  notes:
    'Reads the sitting Chief Justice from the Montana Supreme Court Biographies page and joins numbered associate justice seat results (e.g. Supreme Court Justice #4) from electionresults.mt.gov once the statutory term starts (first Monday of January, MCA 3-2-101).',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const CHIEF_RE = /\bChief\s+Justice\s+([A-Z][\p{L}'’.-]+(?:\s+[A-Z][\p{L}'’.-]+){1,4})\b/u;
const SEAT_CONTEST_RE = /^SUPREME\s+COURT\s+JUSTICE\s*#\s*([1-6])$/iu;
const ELECTION_DATE_HEADING_RE =
  /\b(20\d{2})\s+General\s+Election\s*[-–—]\s*November\s+(\d{1,2}),\s*(20\d{2})\b/iu;
const ELECTION_DATE_INPUT_RE = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u;

/** First Monday of January in `year` (MCA 3-2-101 term start for Montana Supreme Court). */
export function firstMondayOfJanuary(year: number): string {
  for (let day = 1; day <= 7; day += 1) {
    const dt = new Date(Date.UTC(year, 0, day));
    if (dt.getUTCDay() === 1) {
      return `${String(year)}-01-${String(day).padStart(2, '0')}`;
    }
  }
  return `${String(year)}-01-01`;
}

function titleCaseAllCapsName(raw: string): string {
  const cleaned = words(raw);
  if (cleaned !== cleaned.toUpperCase()) return cleaned;
  return cleaned
    .toLowerCase()
    .replace(/\b([a-z])/gu, (m) => m.toUpperCase())
    .replace(/\bMc([a-z])/gu, (_, c: string) => `Mc${c.toUpperCase()}`)
    .replace(/\bO'([a-z])/gu, (_, c: string) => `O'${c.toUpperCase()}`);
}

function parseElectionYear(html: string): number | null {
  const heading = ELECTION_DATE_HEADING_RE.exec(html);
  if (heading?.[3]) {
    return Number.parseInt(heading[3], 10);
  }
  const $ = load(html);
  const hidDate =
    $('input#hidElectionDate').attr('value') ?? $('input[name*="hidElectionDate"]').attr('value');
  if (hidDate) {
    const m = ELECTION_DATE_INPUT_RE.exec(hidDate);
    if (m?.[3]) return Number.parseInt(m[3], 10);
  }
  return null;
}

export type MtSeatResult = {
  readonly seatNumber: number;
  readonly electionYear: number;
  readonly termStart: string;
  readonly termEnd: string;
  readonly winnerName: string;
  readonly votes: number;
  readonly totalVotes: number;
};

/**
 * Parses numbered Supreme Court Justice contests (`SUPREME COURT JUSTICE #<1-6>`) from
 * `electionresults.mt.gov/resultsSW.aspx?type=SCJ&map=CTY`. Emits a winning candidate only when
 * precincts are substantially complete (>=99% reporting) and a single candidate strictly leads.
 */
export function parseMtSupremeCourtResultsHtml(html: string): readonly MtSeatResult[] {
  const electionYear = parseElectionYear(html);
  if (electionYear === null || electionYear % 2 !== 0) return [];

  const $ = load(html);
  const results: MtSeatResult[] = [];
  const seenSeats = new Set<number>();

  $('.wrapper-inside').each((_, box) => {
    const heading = words($(box).find('.display-results-box-a h1').first().text());
    const seatMatch = SEAT_CONTEST_RE.exec(heading);
    if (!seatMatch?.[1]) return;
    const seatNumber = Number.parseInt(seatMatch[1], 10);
    if (seenSeats.has(seatNumber)) return;

    const precinctText = words($(box).find('.precinct-fully').first().text());
    const pctMatch = /(\d+)\s*\/\s*(\d+)/u.exec(precinctText);
    if (pctMatch?.[1] && pctMatch[2]) {
      const reported = Number.parseInt(pctMatch[1], 10);
      const total = Number.parseInt(pctMatch[2], 10);
      if (total <= 0 || reported / total < 0.99) return;
    }

    const candidates: { name: string; votes: number }[] = [];
    $(box)
      .find('.section.group')
      .each((__, row) => {
        const rawName = words($(row).find('.display-results-box-d h1').first().text());
        const rawVotes = words($(row).find('.display-results-box-f h1').first().text()).replace(
          /,/gu,
          '',
        );
        if (rawName === '' || !/^\d+$/u.test(rawVotes)) return;
        candidates.push({ name: rawName, votes: Number.parseInt(rawVotes, 10) });
      });

    if (candidates.length === 0) return;
    candidates.sort((a, b) => b.votes - a.votes);
    const leader = candidates[0];
    const runnerUp = candidates[1];
    if (!leader || leader.votes <= 0) return;
    if (runnerUp !== undefined && leader.votes === runnerUp.votes) return;

    const totalVotes = candidates.reduce((sum, c) => sum + c.votes, 0);
    const termStart = firstMondayOfJanuary(electionYear + 1);
    const termEnd = firstMondayOfJanuary(electionYear + 9);
    seenSeats.add(seatNumber);
    results.push({
      seatNumber,
      electionYear,
      termStart,
      termEnd,
      winnerName: titleCaseAllCapsName(leader.name),
      votes: leader.votes,
      totalVotes,
    });
  });

  return results;
}

/** Parses the Montana Supreme Court Biographies HTML for the sitting Chief Justice. */
export function parseMtSupremeCourtHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  seatResultsHtml?: string | null,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  $('script, style, nav, header, footer').remove();
  const paragraphs = $('p, h2, h3, h4, div')
    .toArray()
    .map((el) => words($(el).text()))
    .filter((t) => t.startsWith('Chief Justice '));

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  for (const text of paragraphs) {
    const match = CHIEF_RE.exec(text);
    if (match === null) continue;
    const candidate = words(match[1] ?? '').replace(
      /\s+(?:is|was|has|graduated|earned)\b.*$/iu,
      '',
    );
    const holder = parseJudgeName(candidate);
    if (holder === null) continue;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const officeTitle = 'Chief Justice of the Montana Supreme Court';
    rows.push(
      directoryRow({
        directory: MT_SUPREME_COURT.key,
        unit: { state: 'MT', name: 'Montana', kind: null, county: null },
        officeTitle,
        holder,
        role: 'Chief Justice',
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | Chief Justice ${holder.full}`,
        readOn: source.readOn,
      }),
    );
    break;
  }

  if (rows.length !== 1) return null;

  if (seatResultsHtml) {
    const seatResults = parseMtSupremeCourtResultsHtml(seatResultsHtml);
    for (const seat of seatResults) {
      if (source.readOn < seat.termStart) continue;
      const holder = parseJudgeName(seat.winnerName);
      if (holder === null) continue;
      const officeTitle = `Montana Supreme Court Justice No. ${String(seat.seatNumber)}`;
      rows.push(
        directoryRow({
          directory: MT_SUPREME_COURT.key,
          unit: { state: 'MT', name: 'Montana', kind: null, county: null },
          officeTitle,
          holder,
          role: 'Justice',
          selection: 'elected',
          termEnd: seat.termEnd,
          sourceUrl: MT_SUPREME_COURT_RESULTS_URL,
          quote: `SUPREME COURT JUSTICE #${String(seat.seatNumber)} | ${holder.full} (${String(seat.votes)} of ${String(seat.totalVotes)} votes; term begins ${seat.termStart})`,
          readOn: source.readOn,
        }),
      );
    }
  }

  return { rows, unread: [] };
}

/** Reads the Montana Supreme Court Biographies page and numbered SCJ results through the fetcher. */
export async function readMtSupremeCourt(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MT_SUPREME_COURT.key;
  const file = await fetchBody(ctx, MT_SUPREME_COURT_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MT',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const resultsFile = await fetchBody(ctx, MT_SUPREME_COURT_RESULTS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MT',
  });
  const resultsHtml =
    resultsFile.kind === 'ok' ? new TextDecoder('utf-8').decode(resultsFile.bytes) : null;
  const failed = resultsFile.kind === 'ok' ? [] : [MT_SUPREME_COURT_RESULTS_URL];

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMtSupremeCourtHtml(
    html,
    {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    },
    resultsHtml,
  );
  if (parsed === null) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      resultsHtml === null ? 1 : 2,
      clean.droppedContact,
      parsed.unread.length,
    ),
    refused: [],
    failed,
    unreadLines: [...parsed.unread],
  };
}
