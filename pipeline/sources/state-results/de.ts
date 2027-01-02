// Delaware's results (`de-sos-results`, PIPE-results-state): the Department of Elections' election
// archive page lists each election with its date and results report. From 2020 on, regular general
// and primary reports (`/reports/GE2024.html`, `/results/enr/GE2026.html`) sit beside either a
// matching CSV export (`/reports/GE2024.csv`) or the State of Delaware Open Data table
// (`data.delaware.gov/resource/4hbv-7brf.csv`), holding each candidate's statewide total per
// office: federal and state offices, the three counties' offices (council, levy court, row
// offices), and the City of Wilmington's. Special elections linked under `/elections/special/` are
// published as HTML results pages or text PDFs and are read directly; when two special elections
// share a date, both reports are bundled into one stored export for that date.
import { parse as parseCsv } from 'csv-parse/sync';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { ExportSidecarSchema, carriesCertifiedLabel, downloadExport, exportKey } from './store.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  parseVoteForInstruction,
  sortTallies,
} from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'de-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const DE_ARCHIVE_URL = 'https://elections.delaware.gov/elections/election_archive.html';
export const DE_OPEN_DATA_RESOURCE = '4hbv-7brf';
export const DE_OPEN_DATA_CSV_URL = `https://data.delaware.gov/resource/${DE_OPEN_DATA_RESOURCE}.csv`;
/** Row limit requested from the Delaware Open Data API (default Socrata cap is 1,000 rows). */
export const DE_OPEN_DATA_LIMIT = 50000;
/**
 * Heading printed on certified Delaware election reports and ENR JSON endpoints (`OFFICIAL RESULTS`).
 * Static `/reports/<CODE>.html` pages (2020–2024, PR2026) print `OFFICIAL RESULTS` in uppercase,
 * and 2026+ `/results/enr/GE<YYYY>.html` pages are client-rendered shells whose JSON endpoint
 * (`Election_VoterTurnout_ID_GE<YYYY>.json`) carries `"Results Type":"OFFICIAL RESULTS"`.
 */
export const DE_CERTIFIED_LABEL = 'OFFICIAL RESULTS';

const HOST = 'https://elections.delaware.gov';
/** The oldest election date read. */
const HISTORY_FROM = '2018-01-01';

export const DE_COLUMNS: readonly string[] = [
  'office',
  'candidatename',
  'partyname',
  'electiondate',
  'machinevotessum',
  'absenteevotessum',
  'earlyvotessum',
  'totalvotessum',
  'totalvotespercentage',
  'xmlreporttime',
  'electionname',
];

const REQUIRED_DE_COLUMNS: readonly string[] = [
  'office',
  'candidatename',
  'partyname',
  'electiondate',
  'totalvotessum',
  'electionname',
];

export type DeElectionKind = 'csv' | 'special_html' | 'special_pdf';

export type DeElection = {
  readonly date: string;
  readonly kind: DeElectionKind;
  readonly name: string;
  readonly reportUrl: string;
  readonly csvUrl: string | null;
};

/** Builds the Delaware Open Data CSV query URL for one election date with a high row limit. */
export function deOpenDataUrl(date: string, resourceCsvUrl: string = DE_OPEN_DATA_CSV_URL): string {
  const base = resourceCsvUrl.split('?')[0] ?? DE_OPEN_DATA_CSV_URL;
  return `${base}?electiondate=${encodeURIComponent(`${date}T00:00:00.000`)}&$limit=${String(DE_OPEN_DATA_LIMIT)}`;
}

/**
 * Extracts a Delaware Open Data CSV resource URL (`https://data.delaware.gov/resource/<id>.csv`)
 * from a state results page or archive snippet when linked; returns null if none is found.
 */
export function extractDeOpenDataUrl(
  html: string,
  pageUrl: string = DE_ARCHIVE_URL,
): string | null {
  const direct =
    /https?:\/\/data\.delaware\.gov\/resource\/([a-z0-9]{4}-[a-z0-9]{4})(?:\.(?:csv|json))?/iu.exec(
      html,
    );
  if (direct?.[1] !== undefined) {
    return `https://data.delaware.gov/resource/${direct[1].toLowerCase()}.csv`;
  }
  const dataset =
    /https?:\/\/data\.delaware\.gov\/(?:[^"'<>\s]+\/)?([a-z0-9]{4}-[a-z0-9]{4})(?:[/?#"'\s<]|$)/iu.exec(
      html,
    );
  if (dataset?.[1] !== undefined) {
    return `https://data.delaware.gov/resource/${dataset[1].toLowerCase()}.csv`;
  }
  const $ = load(html);
  let found: string | null = null;
  $('a[href]').each((_, a) => {
    if (found !== null) return;
    const href = ($(a).attr('href') ?? '').trim();
    if (href === '') return;
    try {
      const resolved = new URL(href, pageUrl);
      if (resolved.hostname.toLowerCase() !== 'data.delaware.gov') return;
      const id = /([a-z0-9]{4}-[a-z0-9]{4})/iu.exec(resolved.pathname)?.[1];
      if (id !== undefined) {
        found = `https://data.delaware.gov/resource/${id.toLowerCase()}.csv`;
      }
    } catch {
      // ignore malformed links
    }
  });
  return found;
}

function normalizeArchivePath(href: string): string {
  return href
    .trim()
    .replace(/^(\/+)/u, '/')
    .replace(/\/{2,}/gu, '/');
}

function isSpecialNonResultsLink(path: string, text: string): boolean {
  return /write[-_ ]?in|recount|official_order|sample/iu.test(`${path} ${text}`);
}

/**
 * The archive's elections whose results are readable: general and primary reports with CSV / open
 * data tables (`/reports/<code>.html`, `/results/enr/<code>.html`), plus special election results
 * pages and PDFs under `/elections/special/`.
 */
export function deElections(html: string): readonly DeElection[] {
  const $ = load(html);
  const out: DeElection[] = [];
  const seen = new Set<string>();
  $('tr').each((_, tr) => {
    const dateText = $(tr).find('td[data-label="Election Date"]').text().trim();
    const dateMatch = /^(?<m>\d{1,2})\/(?<d>\d{1,2})\/(?<y>\d{4})$/u.exec(dateText);
    if (dateMatch === null) return;
    const date = `${dateMatch.groups?.['y'] ?? ''}-${(dateMatch.groups?.['m'] ?? '').padStart(2, '0')}-${(dateMatch.groups?.['d'] ?? '').padStart(2, '0')}`;
    const name = $(tr).find('td[data-label="Election Name"]').text().replace(/\s+/gu, ' ').trim();
    $(tr)
      .find('td[data-label="Results"] a[href]')
      .each((__, a) => {
        const rawHref = ($(a).attr('href') ?? '').trim();
        if (rawHref === '') return;
        const linkText = $(a).text().replace(/\s+/gu, ' ').trim();
        if (/^https?:\/\/data\.delaware\.gov\/resource\/[a-z0-9]{4}-[a-z0-9]{4}/iu.test(rawHref)) {
          const openUrl = extractDeOpenDataUrl(rawHref, DE_ARCHIVE_URL);
          if (openUrl !== null) {
            const key = `${date}|${openUrl}`;
            if (seen.has(key)) return;
            seen.add(key);
            out.push({
              date,
              kind: 'csv',
              name,
              reportUrl: DE_ARCHIVE_URL,
              csvUrl: deOpenDataUrl(date, openUrl),
            });
          }
          return;
        }
        const path = normalizeArchivePath(rawHref);
        const report =
          /^(?<dir>\/(?:reports|results\/enr))\/(?<codeName>[A-Z]{2}\d{4})\.html$/u.exec(path);
        if (report !== null) {
          const dir = report.groups?.['dir'] ?? '';
          const codeName = report.groups?.['codeName'] ?? '';
          const reportUrl = `${HOST}${dir}/${codeName}.html`;
          const csvUrl = `${HOST}${dir}/${codeName}.csv`;
          const key = `${date}|${reportUrl}`;
          if (seen.has(key)) return;
          seen.add(key);
          out.push({ date, kind: 'csv', name, reportUrl, csvUrl });
          return;
        }
        const special = /^\/elections\/special\/.+\.(?<ext>html?|pdf)$/iu.exec(path);
        if (special !== null && !isSpecialNonResultsLink(path, linkText)) {
          const ext = (special.groups?.['ext'] ?? '').toLowerCase();
          const reportUrl = `${HOST}${path}`;
          const key = `${date}|${reportUrl}`;
          if (seen.has(key)) return;
          seen.add(key);
          out.push({
            date,
            kind: ext === 'pdf' ? 'special_pdf' : 'special_html',
            name,
            reportUrl,
            csvUrl: null,
          });
        }
      });
  });
  return out;
}

/** The county or city an office of its own names: `Kent County Levy Court District 5` is Kent's. */
function jurisdictionOf(office: string): string | null {
  if (/^(?:City of Wilmington|Wilmington City) /iu.test(office)) return 'Wilmington';
  return /^(?<county>New Castle|Kent|Sussex) County /iu.exec(office)?.groups?.['county'] ?? null;
}

function normalizeDateCell(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/u.test(trimmed)) return trimmed.slice(0, 10);
  const slash = /^(?<m>\d{1,2})\/(?<d>\d{1,2})\/(?<y>\d{4})/u.exec(trimmed);
  if (slash !== null) {
    return `${slash.groups?.['y'] ?? ''}-${(slash.groups?.['m'] ?? '').padStart(2, '0')}-${(slash.groups?.['d'] ?? '').padStart(2, '0')}`;
  }
  return trimmed.slice(0, 10);
}

function parseVoteCell(raw: string | undefined): number {
  const cleaned = cleanCell(raw).replaceAll(',', '');
  return countCell(SOURCE_ID, cleaned) ?? 0;
}

type Row = Readonly<Record<string, string>>;

/**
 * The tallies of one date's rows of a CSV export (either the archive report CSV or the Delaware
 * Open Data table): a contest per office, and per party in a primary. A file can hold earlier
 * elections too (the 2026 primary's holds every election from 2020 on), so only the rows of the
 * date are read. A file whose rows all name one other date is that election's own: the 2020
 * presidential primary's file keeps the date the primary was first set for (April 28), the archive
 * the date it was held (July 7).
 */
export function parseDeText(text: string, date: string): readonly ContestTally[] {
  let records: string[][];
  try {
    records = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [rawHeader, ...body] = records;
  if (rawHeader === undefined || rawHeader.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const header = rawHeader.map((name) => cleanCell(name).toLowerCase());
  const headerSet = new Set(header);
  if (headerSet.size !== header.length || REQUIRED_DE_COLUMNS.some((col) => !headerSet.has(col))) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const all: Row[] = body.map((values) =>
    Object.fromEntries(header.map((name, i) => [name, (values[i] ?? '').trim()])),
  );
  const dateOf = (row: Row): string => normalizeDateCell(row['electiondate'] ?? '');
  const fileDates = new Set(all.map(dateOf));
  const onDate = all.filter((row) => dateOf(row) === date);
  const rows = onDate.length === 0 && fileDates.size === 1 ? all : onDate;
  const contests = new Map<string, ContestAccumulator>();
  for (const row of rows) {
    const office = row['office'] ?? '';
    const label = row['electionname'] ?? '';
    if (office === '') throw new ResultsFormatError(SOURCE_ID, 'a row names no office');
    const primary = /primary/iu.test(label);
    const party = row['partyname'] || null;
    // Two school board elections of one day can each have a `District A`: the election is part of the contest.
    const key = `${label}|${office}|${primary ? (party ?? '') : ''}`;
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(office, {
        districtText: null,
        partyText: primary ? party : null,
        electionLabel: label || null,
      });
      contests.set(key, contest);
    }
    contest.add({
      choice: row['candidatename'] ?? '',
      namedWriteIn: null,
      partyText: party,
      votes: parseVoteCell(row['totalvotessum']),
      place: null,
      magnitude: null,
    });
  }
  return sortTallies(
    [...contests.values()].map((contest) =>
      contest.tally(SOURCE_ID, jurisdictionOf(contest.contestName)),
    ),
  );
}

// --- special elections (HTML pages and PDF reports) -------------------------------------------------

const SUMMARY_ROW_LABEL =
  /^(?:total(?:\s+votes)?|grand\s+total|totals?|ballots?\s+cast|registered\s+voters?|voter\s+turnout|turnout|precincts?\s+reporting|election\s+districts?|overvotes?|undervotes?|candidate(?:\s+name)?|office|party|machine|absentee|early(?:\s+voting)?|official\s+(?:election\s+)?results|unofficial\s+(?:election\s+)?results|state\s+of\s+delaware|department\s+of\s+elections|page\s+\d+(?:\s+of\s+\d+)?)$/iu;

const VOTE_INT_TOKEN = /^\d{1,3}(?:,\d{3})*$/u;
const PERCENT_TOKEN = /^\d{1,3}(?:\.\d+)?%$/u;

const PARTY_SUFFIX_IN_NAME =
  /^(?<name>.+?)\s*\((?<party>Democratic(?:\s+Party)?|Republican(?:\s+Party)?|Libertarian(?:\s+Party)?|Non-?Partisan|Independent(?:\s+Party\s+of\s+Delaware)?|Working\s+Families|DEM|REP|LIB|IND|NP|D|R|L|I)\)\s*$/iu;

const PARTY_TEXT_PATTERN =
  /^(?:Democratic(?:\s+Party)?|Republican(?:\s+Party)?|Libertarian(?:\s+Party)?|Green(?:\s+Party)?|Working\s+Families(?:\s+Party)?|Independent(?:\s+Party(?:\s+of\s+Delaware)?)?|Non-?Partisan|Unaffiliated|No\s+Party|Write-?In|DEM|REP|LIB|GRN|IND|WFP|NP|D|R|L|I)$/iu;

const SPECIAL_OFFICE_HEADING =
  /\b(?:(?:State\s+)?Representative\s+District\s+\d+|(?:State\s+)?Senat(?:e|or)\s+District\s+\d+|(?:New\s+Castle|Kent|Sussex)\s+County\s+(?:Council|Levy\s+Court|Sheriff|Clerk|Register|Recorder|Treasurer|Executive)[^|\n]*|(?:City\s+of\s+Wilmington|Wilmington\s+City)\s+[^|\n]+)\b/iu;

function canonicalSpecialOffice(raw: string): string {
  let cleaned = cleanCell(raw)
    .replace(/\s+/gu, ' ')
    .replace(/\s*[-–—:]?\s*(?:Official|Unofficial)\s+(?:Election\s+)?Results(?:\s+Report)?$/iu, '')
    .replace(
      /^(?:20\d{2}\s+)?(?:Official\s+|Unofficial\s+)?(?:Special\s+Election\s*[-–—:]?\s*)/iu,
      '',
    )
    .replace(/\s*[-–—:]?\s*(?:Official\s+|Unofficial\s+)?Special\s+Election(?:\s+Results)?$/iu, '')
    .replace(
      /\s*[-–—:]?\s*(?:Official\s+|Unofficial\s+)?(?:Election\s+)?Results(?:\s+Report)?$/iu,
      '',
    )
    .replace(/^20\d{2}\s+/u, '')
    .trim();
  const rep = /^(?:State\s+)?Representative\s+District\s+(\d+)$/iu.exec(cleaned);
  if (rep?.[1] !== undefined) {
    return `State Representative District ${String(Number(rep[1]))}`;
  }
  const sen = /^(?:State\s+)?Senat(?:e|or)\s+District\s+(\d+)$/iu.exec(cleaned);
  if (sen?.[1] !== undefined) {
    return `State Senator District ${String(Number(sen[1]))}`;
  }
  cleaned = cleaned.replace(/\s+/gu, ' ').trim();
  return cleaned;
}

function ensureSpecialLabel(raw: string | null | undefined, fallbackOffice: string): string {
  const cleaned = cleanCell(raw ?? undefined)
    .replace(/\s+/gu, ' ')
    .replace(/\s*[-–—:]\s*(?:Official|Unofficial)\s+(?:Election\s+)?Results(?:\s+Report)?$/iu, '')
    .trim();
  if (cleaned !== '' && /\bspecial\b/iu.test(cleaned)) return cleaned;
  return cleaned !== '' ? `${cleaned} Special Election` : `${fallbackOffice} Special Election`;
}

function splitCandidateAndParty(
  rawName: string,
  explicitParty: string | null,
): { readonly name: string; readonly partyText: string | null } {
  const cleanedName = cleanCell(rawName).replace(/\s+/gu, ' ').trim();
  const cleanedParty = cleanCell(explicitParty ?? undefined)
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleanedParty !== '') {
    return { name: cleanedName, partyText: cleanedParty };
  }
  const match = PARTY_SUFFIX_IN_NAME.exec(cleanedName);
  if (match?.groups?.['name'] !== undefined && match.groups['party'] !== undefined) {
    return { name: match.groups['name'].trim(), partyText: match.groups['party'].trim() };
  }
  return { name: cleanedName, partyText: null };
}

function parseIntegerToken(text: string): number | null {
  const trimmed = cleanCell(text);
  if (!VOTE_INT_TOKEN.test(trimmed)) return null;
  return Number(trimmed.replaceAll(',', ''));
}

/**
 * Parses a Delaware special election official results HTML page (such as New Castle County Council
 * District 10's December 8, 2026 special election) into `ContestTally` rows.
 */
export function parseDeSpecialHtml(
  html: string,
  electionName?: string | null,
): readonly ContestTally[] {
  const $ = load(html);
  const headingCandidates = [
    ...$('h1, h2, h3, caption')
      .toArray()
      .map((el) => $(el).text().replace(/\s+/gu, ' ').trim()),
    ...$('title')
      .toArray()
      .map((el) => $(el).text().replace(/\s+/gu, ' ').trim()),
  ];
  const pageHeading =
    cleanCell(
      headingCandidates.find((text) => SPECIAL_OFFICE_HEADING.test(text)) ??
        headingCandidates[0] ??
        '',
    ) || '';

  const fallbackElectionLabel = ensureSpecialLabel(
    electionName ?? (pageHeading !== '' ? pageHeading : null),
    canonicalSpecialOffice(electionName ?? pageHeading),
  );

  const contests = new Map<string, ContestAccumulator>();

  $('table').each((_, table) => {
    const caption = cleanCell($(table).find('caption').text());
    const prevHeading = cleanCell($(table).prevAll('h1, h2, h3, h4').first().text());
    let currentOffice =
      [caption, prevHeading, pageHeading, electionName ?? '']
        .map((candidate) => {
          const matched = SPECIAL_OFFICE_HEADING.exec(candidate);
          return matched !== null ? canonicalSpecialOffice(matched[0]) : '';
        })
        .find((v) => v !== '') ?? canonicalSpecialOffice(electionName ?? pageHeading);

    let candidateIdx = -1;
    let partyIdx = -1;
    let totalIdx = -1;
    let magnitude: number | null = 1;

    $(table)
      .find('tr')
      .each((__, tr) => {
        const cells = $(tr)
          .find('th, td')
          .toArray()
          .map((cell) => cleanCell($(cell).text()).replace(/\s+/gu, ' '));
        if (cells.length === 0 || cells.every((c) => c === '')) return;

        // Single-cell office section banner inside a table.
        if (cells.length === 1 || cells.filter((c) => c !== '').length === 1) {
          const only = cells.find((c) => c !== '') ?? '';
          const vf = parseVoteForInstruction(only);
          if (vf !== null) {
            magnitude = vf;
            return;
          }
          const matched = SPECIAL_OFFICE_HEADING.exec(only);
          if (matched !== null) {
            currentOffice = canonicalSpecialOffice(matched[0]);
          }
          return;
        }

        const lower = cells.map((c) => c.toLowerCase());
        const looksLikeHeader =
          $(tr).find('th').length >= 2 ||
          (lower.some((c) => /\bcandidate\b/u.test(c)) &&
            lower.some((c) => /\b(?:total|votes?)\b/u.test(c)));
        if (looksLikeHeader) {
          candidateIdx = lower.findIndex((c) => /\bcandidate\b/u.test(c));
          partyIdx = lower.findIndex((c) => /\bparty\b/u.test(c));
          totalIdx = lower.findIndex((c) => /\btotal(?:\s+votes)?\b/u.test(c));
          if (totalIdx === -1) {
            totalIdx = lower.findIndex((c) => /\bvotes?\b/u.test(c) && !/\bpercent|%/u.test(c));
          }
          return;
        }

        const nameCell =
          candidateIdx >= 0 && candidateIdx < cells.length
            ? (cells[candidateIdx] ?? '')
            : (cells[0] ?? '');
        if (nameCell === '' || SUMMARY_ROW_LABEL.test(nameCell)) return;

        let votes: number | null = null;
        if (totalIdx >= 0 && totalIdx < cells.length) {
          votes = parseIntegerToken(cells[totalIdx] ?? '');
        }
        if (votes === null) {
          // Fallback: take the rightmost whole-number vote cell (before any trailing percentage cell).
          for (let i = cells.length - 1; i >= 1; i -= 1) {
            const cell = cells[i] ?? '';
            if (PERCENT_TOKEN.test(cell)) continue;
            const parsed = parseIntegerToken(cell);
            if (parsed !== null) {
              votes = parsed;
              break;
            }
          }
        }
        if (votes === null) return;

        let partyCell: string | null = null;
        if (partyIdx >= 0 && partyIdx < cells.length) {
          partyCell = cells[partyIdx] ?? null;
        } else if (cells.length >= 3 && PARTY_TEXT_PATTERN.test(cells[1] ?? '')) {
          partyCell = cells[1] ?? null;
        }
        if (currentOffice === '') return;

        const { name, partyText } = splitCandidateAndParty(nameCell, partyCell);
        if (name === '' || SUMMARY_ROW_LABEL.test(name)) return;

        const key = `${fallbackElectionLabel}|${currentOffice}`;
        let contest = contests.get(key);
        if (contest === undefined) {
          contest = new ContestAccumulator(currentOffice, {
            districtText: null,
            partyText: null,
            electionLabel: fallbackElectionLabel,
          });
          contests.set(key, contest);
        }
        contest.add({
          choice: name,
          namedWriteIn: null,
          partyText,
          votes,
          place: null,
          magnitude,
        });
      });
  });

  if (contests.size === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the special election HTML holds no candidate results');
  }

  return sortTallies(
    [...contests.values()].map((contest) =>
      contest.tally(SOURCE_ID, jurisdictionOf(contest.contestName)),
    ),
  );
}

/**
 * Parses lines extracted from a Delaware special election results PDF into `ContestTally` rows.
 */
export function parseDeSpecialPdfLines(
  lines: readonly string[],
  electionName?: string | null,
): readonly ContestTally[] {
  let currentOffice = canonicalSpecialOffice(electionName ?? '');
  let electionLabel = cleanCell(electionName ?? undefined);
  let magnitude: number | null = 1;

  for (const rawLine of lines) {
    const line = cleanCell(rawLine).replace(/\s+/gu, ' ');
    if (line === '') continue;
    if (electionLabel === '' && /\bspecial\s+election\b/iu.test(line)) {
      electionLabel = line;
    }
    const officeMatch = SPECIAL_OFFICE_HEADING.exec(line);
    if (officeMatch !== null && currentOffice === '') {
      currentOffice = canonicalSpecialOffice(officeMatch[0]);
    }
  }

  const contests = new Map<string, ContestAccumulator>();

  for (const rawLine of lines) {
    const line = cleanCell(rawLine).replace(/\s+/gu, ' ');
    if (line === '' || SUMMARY_ROW_LABEL.test(line)) continue;

    const vf = parseVoteForInstruction(line);
    if (vf !== null && !/\d+%/u.test(line)) {
      magnitude = vf;
      continue;
    }

    const tokens = line.split(' ').filter(Boolean);
    const hasTrailingPercent = PERCENT_TOKEN.test(tokens[tokens.length - 1] ?? '');

    // An office / election heading line (for example "2025 Special Election Representative District 20")
    // ends with a district number rather than a vote tally; never parse it as a candidate row.
    if (!hasTrailingPercent && SPECIAL_OFFICE_HEADING.test(line)) {
      const officeMatch = SPECIAL_OFFICE_HEADING.exec(line);
      if (officeMatch !== null) {
        currentOffice = canonicalSpecialOffice(officeMatch[0]);
      }
      continue;
    }

    // Strip trailing percentage token if present.
    let end = tokens.length;
    if (hasTrailingPercent) {
      end -= 1;
    }
    // Collect trailing numeric vote columns (Machine, Absentee, Early, Total).
    const numericCols: number[] = [];
    while (end > 0) {
      const parsed = parseIntegerToken(tokens[end - 1] ?? '');
      if (parsed === null) break;
      numericCols.unshift(parsed);
      end -= 1;
    }

    if (numericCols.length === 0) {
      const officeMatch = SPECIAL_OFFICE_HEADING.exec(line);
      if (officeMatch !== null) {
        currentOffice = canonicalSpecialOffice(officeMatch[0]);
      }
      continue;
    }

    // The rightmost vote column before the percentage is the candidate's total votes.
    const votes = numericCols[numericCols.length - 1];
    if (votes === undefined) continue;

    // Extract optional party phrase right before the numeric columns.
    const prefixTokens = tokens.slice(0, end);
    let explicitParty: string | null = null;
    for (const width of [4, 3, 2, 1]) {
      if (prefixTokens.length <= width) continue;
      const candidateParty = prefixTokens.slice(prefixTokens.length - width).join(' ');
      if (PARTY_TEXT_PATTERN.test(candidateParty)) {
        explicitParty = candidateParty;
        prefixTokens.splice(prefixTokens.length - width, width);
        break;
      }
    }

    const rawCandidate = prefixTokens.join(' ').trim();
    if (rawCandidate === '' || SUMMARY_ROW_LABEL.test(rawCandidate)) continue;
    if (currentOffice === '') continue;

    const { name, partyText } = splitCandidateAndParty(rawCandidate, explicitParty);
    if (name === '' || SUMMARY_ROW_LABEL.test(name)) continue;

    const label = ensureSpecialLabel(electionLabel, currentOffice);
    const key = `${label}|${currentOffice}`;
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(currentOffice, {
        districtText: null,
        partyText: null,
        electionLabel: label,
      });
      contests.set(key, contest);
    }
    contest.add({
      choice: name,
      namedWriteIn: null,
      partyText,
      votes,
      place: null,
      magnitude,
    });
  }

  if (contests.size === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the special election PDF holds no candidate results');
  }

  return sortTallies(
    [...contests.values()].map((contest) =>
      contest.tally(SOURCE_ID, jurisdictionOf(contest.contestName)),
    ),
  );
}

async function extractPdfTextLines(raw: Uint8Array): Promise<readonly string[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable PDF');
  }
  const allLines: string[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    const items: { x: number; y: number; text: string }[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (item.str.trim() === '' || typeof x !== 'number' || typeof y !== 'number') continue;
      items.push({ x, y, text: item.str.trim() });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const grouped: { x: number; y: number; text: string }[][] = [];
    for (const item of items) {
      const prev = grouped.at(-1);
      const anchor = prev?.[0];
      if (prev !== undefined && anchor !== undefined && Math.abs(anchor.y - item.y) <= 2.5) {
        prev.push(item);
      } else {
        grouped.push([item]);
      }
    }
    for (const line of grouped) {
      const sorted = [...line].sort((a, b) => a.x - b.x);
      allLines.push(sorted.map((it) => it.text).join(' '));
    }
  }
  return allLines;
}

/** Parses one Delaware special election PDF report into `ContestTally` rows. */
export async function parseDeSpecialPdf(
  raw: Uint8Array,
  electionName?: string | null,
): Promise<readonly ContestTally[]> {
  const lines = await extractPdfTextLines(raw);
  return parseDeSpecialPdfLines(lines, electionName);
}

// --- multi-special-election date bundle -------------------------------------------------------------

const SpecialBundleSchema = z.object({
  kind: z.literal('de-special-bundle'),
  date: z.string(),
  items: z.array(
    z.object({
      name: z.string(),
      url: z.string(),
      format: z.enum(['html', 'pdf']),
      base64: z.string(),
    }),
  ),
});

function isPdfBytes(raw: Uint8Array): boolean {
  return (
    raw.length >= 5 &&
    raw[0] === 0x25 &&
    raw[1] === 0x50 &&
    raw[2] === 0x44 &&
    raw[3] === 0x46 &&
    raw[4] === 0x2d
  );
}

function looksLikeHtml(text: string): boolean {
  const head = text.trimStart().slice(0, 512);
  return /^<!doctype\s+html\b|^<html\b|^<table\b/iu.test(head);
}

function tryParseSpecialBundle(text: string): z.infer<typeof SpecialBundleSchema> | null {
  if (!text.trimStart().startsWith('{')) return null;
  try {
    const parsed = SpecialBundleSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function pdfCarriesOfficialLabel(raw: Uint8Array): Promise<boolean> {
  try {
    const lines = await extractPdfTextLines(raw);
    const joined = Buffer.from(lines.join('\n'), 'utf8');
    return (
      carriesCertifiedLabel(joined, DE_CERTIFIED_LABEL) ||
      carriesCertifiedLabel(joined, 'Official Results') ||
      carriesCertifiedLabel(joined, 'Official Election Results')
    );
  } catch {
    return false;
  }
}

/**
 * Returns the Delaware certificate / report status URL for a stored CSV export so its
 * `OFFICIAL RESULTS` heading can be checked; returns null for HTML/PDF special reports that carry
 * the label inside the stored file itself. For 2026+ ENR general elections, points at the live
 * `Election_VoterTurnout_ID_GE<YYYY>.json` endpoint because `GE<YYYY>.html` is a JS-rendered shell
 * whose static markup hardcodes `Unofficial Results`.
 */
export function deCertifiedReportUrl(stored: StoredExport): string | null {
  const enrCsv = /^https:\/\/elections\.delaware\.gov\/results\/enr\/([A-Z]{2}\d{4})\.csv$/u.exec(
    stored.url,
  );
  if (enrCsv?.[1] !== undefined) {
    return `${HOST}/results/enr/Election_VoterTurnout_ID_${enrCsv[1]}.json`;
  }
  if (/^https:\/\/elections\.delaware\.gov\/reports\/[A-Z]{2}\d{4}\.csv$/u.test(stored.url)) {
    return stored.url.replace(/\.csv$/u, '.html');
  }
  if (/^https:\/\/data\.delaware\.gov\/resource\/[a-z0-9]{4}-[a-z0-9]{4}\.csv/iu.test(stored.url)) {
    const year = Number(stored.date.slice(0, 4));
    const month = Number(stored.date.slice(5, 7));
    if (Number.isInteger(year) && month === 11) {
      return year >= 2026
        ? `${HOST}/results/enr/Election_VoterTurnout_ID_GE${String(year)}.json`
        : `${HOST}/reports/GE${String(year)}.html`;
    }
    if (Number.isInteger(year) && month === 9) {
      return `${HOST}/reports/PR${String(year)}.html`;
    }
    return DE_ARCHIVE_URL;
  }
  return null;
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly DeElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly DeElection[] | null> {
  let elections = electionsByRun.get(ctx);
  if (elections === undefined) {
    elections = fetchPage(ctx, SOURCE, DE_ARCHIVE_URL).then((page) =>
      page === null ? null : deElections(decodeText(page.bytes)),
    );
    electionsByRun.set(ctx, elections);
  }
  return elections;
}

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'DE',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: DE_CERTIFIED_LABEL,
  parserVersion: 2,

  certifiedLabelUrl(stored: StoredExport): string | null {
    return deCertifiedReportUrl(stored);
  },

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await runElections(ctx);
    if (elections === null) return null;
    return [...new Set(elections.map((e) => e.date))].filter((d) => d >= HISTORY_FROM).sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    if (elections === null) throw new ResultsFetchError(SOURCE_ID, 'archive_not_found');
    const onDate = elections.filter((e) => e.date === date);
    if (onDate.length === 0) return null;

    if (onDate.length === 1) {
      const [election] = onDate;
      if (election === undefined) return null;
      if (election.kind === 'csv') {
        const csvUrl = election.csvUrl ?? deOpenDataUrl(date);
        const fileName = csvUrl.startsWith('https://data.delaware.gov/')
          ? `open-data-${date}.csv`
          : csvUrl.slice(csvUrl.lastIndexOf('/') + 1);
        const direct = await downloadExport(ctx, SOURCE, { date, url: csvUrl, fileName, previous });
        if (direct !== null) return direct;

        // When the report's static CSV returns 404 (such as GE2026), read the open data table
        // linked by the state results page (or the verified Socrata resource) with a full row limit.
        if (!csvUrl.startsWith('https://data.delaware.gov/')) {
          let openResource = DE_OPEN_DATA_CSV_URL;
          const reportPage = await fetchPage(ctx, SOURCE, election.reportUrl);
          if (reportPage !== null) {
            const discovered = extractDeOpenDataUrl(
              decodeText(reportPage.bytes),
              reportPage.finalUrl,
            );
            if (discovered !== null) openResource = discovered;
          }
          return downloadExport(ctx, SOURCE, {
            date,
            url: deOpenDataUrl(date, openResource),
            fileName: `open-data-${date}.csv`,
            previous,
          });
        }
        return null;
      }

      const fileName =
        decodeURIComponent(new URL(election.reportUrl).pathname.split('/').at(-1) ?? '') ||
        `special-${date}.${election.kind === 'special_pdf' ? 'pdf' : 'html'}`;
      return downloadExport(ctx, SOURCE, {
        date,
        url: election.reportUrl,
        fileName,
        previous,
      });
    }

    // Multiple elections on the same date (for example, two special legislative elections):
    // download each special election report and bundle them into one stored JSON payload.
    const specialItems = onDate.filter((e) => e.kind !== 'csv');
    if (specialItems.length !== onDate.length) {
      throw new ResultsFetchError(SOURCE_ID, 'two_elections_one_date');
    }

    const items: {
      readonly name: string;
      readonly url: string;
      readonly format: 'html' | 'pdf';
      readonly base64: string;
    }[] = [];
    for (const item of specialItems) {
      const page = await fetchPage(ctx, SOURCE, item.reportUrl);
      if (page === null) continue;
      items.push({
        name: item.name,
        url: item.reportUrl,
        format: item.kind === 'special_pdf' ? 'pdf' : 'html',
        base64: Buffer.from(page.bytes).toString('base64'),
      });
    }
    if (items.length === 0) return null;

    const payload = Buffer.from(JSON.stringify({ kind: 'de-special-bundle', date, items }), 'utf8');
    const objectKey = exportKey(SOURCE, date, ctx.today, `special-${date}.json`);
    const fetchedAt = ctx.now.toISOString();
    const written = await ctx.bucket.putBytes(objectKey, payload, 'application/json');
    await ctx.bucket.putJson(
      `${objectKey}.json`,
      {
        url: DE_ARCHIVE_URL,
        fetched_at: fetchedAt,
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );
    return {
      date,
      objectKey,
      url: DE_ARCHIVE_URL,
      sha256: written.sha256,
      etag: null,
      lastModified: null,
      fetchedAt,
    };
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    if (isPdfBytes(raw)) {
      return parseDeSpecialPdf(raw);
    }
    const text = decodeText(raw);
    const bundle = tryParseSpecialBundle(text);
    if (bundle !== null) {
      const tallies: ContestTally[] = [];
      for (const item of bundle.items) {
        const bytes = new Uint8Array(Buffer.from(item.base64, 'base64'));
        const parsed =
          item.format === 'pdf'
            ? await parseDeSpecialPdf(bytes, item.name)
            : parseDeSpecialHtml(decodeText(bytes), item.name);
        tallies.push(...parsed);
      }
      return sortTallies(tallies);
    }
    if (looksLikeHtml(text)) {
      return parseDeSpecialHtml(text);
    }
    return parseDeText(text, date);
  },

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    if (isPdfBytes(raw)) {
      return pdfCarriesOfficialLabel(raw);
    }
    const text = decodeText(raw);
    const bundle = tryParseSpecialBundle(text);
    if (bundle !== null) {
      if (bundle.items.length === 0) return false;
      for (const item of bundle.items) {
        const bytes = new Uint8Array(Buffer.from(item.base64, 'base64'));
        const ok =
          item.format === 'pdf'
            ? await pdfCarriesOfficialLabel(bytes)
            : carriesCertifiedLabel(bytes, DE_CERTIFIED_LABEL) ||
              carriesCertifiedLabel(bytes, 'Official Results') ||
              carriesCertifiedLabel(bytes, 'Official Election Results');
        if (!ok) return false;
      }
      return true;
    }
    if (looksLikeHtml(text)) {
      return (
        carriesCertifiedLabel(raw, DE_CERTIFIED_LABEL) ||
        carriesCertifiedLabel(raw, 'Official Results') ||
        carriesCertifiedLabel(raw, 'Official Election Results')
      );
    }
    // Raw CSV exports carry no official mark; let readDateTallies check certifiedLabelUrl.
    return false;
  },
};

export const deResults: StateResultsSource = SOURCE;
