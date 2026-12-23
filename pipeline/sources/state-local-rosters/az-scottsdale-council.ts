// Scottsdale, Arizona sitting elected Mayor and City Council Members from the City of Scottsdale
// official Mayor and City Council directory (`https://www.scottsdaleaz.gov/council`).
// Under the Scottsdale City Charter, Scottsdale elects a Mayor and 6 at-large City Councilmembers
// to four-year staggered terms.
//
// Reads only the `a.card` member tiles (`Mayor`, `Vice Mayor`, `Councilman`, `Councilwoman`,
// `Councilmember`) and their `Current term began: Month YYYY` subtitle. Staff phone numbers and
// email links elsewhere on the page are never parsed or retained.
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

export const SOURCE_IDS = ['az-scottsdale-council'] as const;

export const AZ_SCOTTSDALE_COUNCIL_URL = 'https://www.scottsdaleaz.gov/council';

export const AZ_SCOTTSDALE_COUNCIL: DirectorySource = {
  key: 'az-scottsdale-council',
  state: 'AZ',
  name: 'City of Scottsdale Mayor and City Council Directory',
  publisher: 'City of Scottsdale',
  url: AZ_SCOTTSDALE_COUNCIL_URL,
  hosts: ['www.scottsdaleaz.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.scottsdaleaz.gov/policies',
    sentence:
      'City of Scottsdale website policies and disclosures address visitor privacy and Arizona public records laws with no restriction on automated reading or reuse of council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termStart', 'selection'],
  notes:
    'Official City of Scottsdale Mayor and City Council page listing the sitting Mayor, Vice Mayor, and 5 at-large Councilmembers with term start months; staff phone numbers and emails are never parsed.',
};

const SCOTTSDALE_UNIT: DirectoryUnit = {
  state: 'AZ',
  name: 'Scottsdale',
  kind: 'city',
  county: 'Maricopa',
};

const MAX_BYTES = 1_500_000;
const CARD_RE =
  /^(Mayor|Vice\s+Mayor|Council(?:man|woman|member))\s+(.+?)(?:\s+Current\s+term\s+began:\s*([A-Za-z]+)\s+(20\d\d))?$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|home|council|charter|meetings?)\b/iu;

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

/** Parses City of Scottsdale `a.card` member cards into `DirectoryRow` records. */
export function parseScottsdaleCouncil(
  html: string,
  day: string,
  sourceUrl: string = AZ_SCOTTSDALE_COUNCIL_URL,
): DirectoryRead {
  const directory = AZ_SCOTTSDALE_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const cards = $('a.card').toArray();
  if (cards.length === 0) return invalid;

  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  const unread: string[] = [];
  let mayorCount = 0;

  for (const el of cards) {
    const href = words($(el).attr('href') ?? '');
    if (!href.startsWith('/council/')) continue;
    const text = words($(el).text());
    const match = CARD_RE.exec(text);
    if (match === null || !match[1] || !match[2]) continue;

    const rawPrefix = words(match[1]);
    const rawName = words(match[2]);
    const termStart = match[3] && match[4] ? parseMonthYear(match[3], match[4]) : null;

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${rawPrefix} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${rawPrefix} | ${rawName}`);
      continue;
    }

    const isMayor = rawPrefix.toLowerCase() === 'mayor';
    const isViceMayor = rawPrefix.toLowerCase() === 'vice mayor';
    if (isMayor) {
      mayorCount += 1;
      if (mayorCount > 1) return invalid;
    }

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    const quoteParts = [`${rawPrefix} ${holder.full}`];
    if (termStart !== null) quoteParts.push(`Current term began ${termStart}`);

    candidates.push(
      directoryRow({
        directory,
        unit: SCOTTSDALE_UNIT,
        officeTitle: isMayor ? 'Mayor' : 'Councilmember',
        bodyName: 'City Council',
        seat: isMayor ? null : 'At-Large',
        holder,
        role: isMayor ? 'Mayor' : isViceMayor ? 'Vice Mayor' : null,
        termStart,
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

export async function readScottsdaleCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_SCOTTSDALE_COUNCIL.key;
  const res = await fetchBody(ctx, AZ_SCOTTSDALE_COUNCIL_URL, {
    class: 'adapter',
    state: 'AZ',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseScottsdaleCouncil(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: AZ_SCOTTSDALE_COUNCIL_URL };
  }
}
