// Chandler, Arizona sitting elected Mayor and City Council Members from the City of Chandler
// official Mayor and Council directory (`https://www.chandleraz.gov/government/mayor-and-council`).
// Under the Chandler City Charter, Chandler elects a Mayor and 6 at-large City Councilmembers to
// four-year staggered terms.
//
// Reads only each member's title/name heading (`Mayor`, `Vice Mayor`, `Councilmember`) and
// `Current Term: Month YYYY – Month YYYY` line. Email links and biographies are never retained.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['az-chandler-council'] as const;

export const AZ_CHANDLER_COUNCIL_URL = 'https://www.chandleraz.gov/government/mayor-and-council';

export const AZ_CHANDLER_COUNCIL: DirectorySource = {
  key: 'az-chandler-council',
  state: 'AZ',
  name: 'City of Chandler Mayor and City Council Directory',
  publisher: 'City of Chandler',
  url: AZ_CHANDLER_COUNCIL_URL,
  hosts: ['www.chandleraz.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.chandleraz.gov/privacy-policy',
    sentence:
      'City of Chandler Privacy Policy addresses website privacy and Arizona public records laws with no restriction on automated reading or reuse of published council rosters.',
    readOn: '2026-12-22',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'selection',
  ],
  notes:
    'Official City of Chandler Mayor and Council page listing the sitting Mayor, Vice Mayor, and 5 at-large Councilmembers with current term start and end months; zero contact data.',
};

const CHANDLER_UNIT: DirectoryUnit = {
  state: 'AZ',
  name: 'Chandler',
  kind: 'city',
  county: 'Maricopa',
};

const MAX_BYTES = 1_500_000;
const TITLE_NAME_RE = /^(Mayor|Vice\s+Mayor|Councilmember)\s+(.+)$/iu;
const TERM_RE = /Current\s+Term:\s*([A-Za-z]+)\s+(20\d\d)\s*[–—-]\s*([A-Za-z]+)\s+(20\d\d)/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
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
});

function parseMonthYear(monthRaw: string, yearRaw: string): string | null {
  const mm = MONTHS[monthRaw.toLowerCase()];
  if (mm === undefined) return null;
  return `${yearRaw}-${mm}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses City of Chandler Mayor and Council blocks into `DirectoryRow` records with term dates. */
export function parseChandlerCouncil(
  html: string,
  day: string,
  sourceUrl: string = AZ_CHANDLER_COUNCIL_URL,
): DirectoryRead {
  const directory = AZ_CHANDLER_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const termParagraphs = $('p')
    .filter((_, el) => /Current\s+Term:/iu.test($(el).text()))
    .toArray();
  if (termParagraphs.length === 0) return invalid;

  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  const unread: string[] = [];
  let mayorCount = 0;

  for (const p of termParagraphs) {
    const termText = words($(p).text());
    const termMatch = TERM_RE.exec(termText);
    const termStart =
      termMatch?.[1] && termMatch[2] ? parseMonthYear(termMatch[1], termMatch[2]) : null;
    const termEnd =
      termMatch?.[3] && termMatch[4] ? parseMonthYear(termMatch[3], termMatch[4]) : null;

    // Mayor lives in a generic-content paragraph (`<h2>Mayor Name</h2>`), while councilmembers
    // live inside `.paragraph--type--accordion-section` with their title in the first child block.
    const accordion = $(p).closest('.paragraph--type--accordion-section');
    const rawHeader =
      accordion.length > 0
        ? words(accordion.children().first().text())
        : words($(p).parent().find('h2, h3, h4').first().text());

    const titleMatch = TITLE_NAME_RE.exec(rawHeader);
    if (titleMatch === null || !titleMatch[1] || !titleMatch[2]) continue;

    const rawPrefix = words(titleMatch[1]);
    const rawName = words(titleMatch[2]);
    const isMayor = rawPrefix.toLowerCase() === 'mayor';
    const isViceMayor = rawPrefix.toLowerCase() === 'vice mayor';

    if (isMayor) {
      mayorCount += 1;
      if (mayorCount > 1) return invalid;
    }

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${rawPrefix} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${rawPrefix} | ${rawName}`);
      continue;
    }

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    const quoteParts = [`${rawPrefix} ${holder.full}`];
    if (termStart !== null && termEnd !== null) {
      quoteParts.push(`Current Term: ${termStart} to ${termEnd}`);
    }

    candidates.push(
      directoryRow({
        directory,
        unit: CHANDLER_UNIT,
        officeTitle: isMayor ? 'Mayor' : 'Councilmember',
        bodyName: 'City Council',
        seat: isMayor ? null : 'At-Large',
        holder,
        role: isMayor ? 'Mayor' : isViceMayor ? 'Vice Mayor' : null,
        termStart,
        termEnd,
        termYears: 4,
        selection: 'elected',
        sourceUrl,
        quote: quoteParts.join(' — '),
        readOn: day,
      }),
    );
  }

  if (candidates.length === 0) return invalid;
  candidates.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}

export async function readChandlerCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_CHANDLER_COUNCIL.key;
  const res = await fetchBody(ctx, AZ_CHANDLER_COUNCIL_URL, {
    class: 'adapter',
    state: 'AZ',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseChandlerCouncil(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: AZ_CHANDLER_COUNCIL_URL };
  }
}
