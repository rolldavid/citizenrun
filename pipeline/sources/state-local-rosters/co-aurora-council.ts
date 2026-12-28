// Aurora sitting elected Mayor and City Council Members from the City of Aurora's official
// Mayor & Council Members directory
// (`https://www.auroragov.org/city_hall/mayor___city_council/mayor___council_members`).
//
// Under the Aurora City Charter, Aurora elects a Mayor, 6 Ward Council Members (Wards I–VI),
// and 4 At-Large Council Members to four-year terms. Reads only the section headings and image
// button titles; zero contact data is parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['co-aurora-council'] as const;

export const CO_AURORA_COUNCIL_URL =
  'https://www.auroragov.org/city_hall/mayor___city_council/mayor___council_members';
export const CO_AURORA_SEAT_COUNT = 11;

export const CO_AURORA_COUNCIL: DirectorySource = {
  key: 'co-aurora-council',
  state: 'CO',
  name: 'City of Aurora Mayor and Council Members Directory',
  publisher: 'City of Aurora',
  url: CO_AURORA_COUNCIL_URL,
  hosts: ['www.auroragov.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.auroragov.org/city_hall/contact_us/privacy',
    sentence:
      'The City of Aurora privacy statement addresses visitor privacy with no restriction on automated reading or reuse of published council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Aurora directory listing all 11 sitting elected officials (Mayor, Wards I–VI, and 4 At-Large Council Members); carries zero personal contact data.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const ROMAN_WARD: Readonly<Record<string, string>> = {
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
};

const WARD_TITLE_RE = /^(.+?)\s*[-–—]\s*Ward\s+(I|II|III|IV|V|VI)$/iu;
const ROLE_SUFFIX_RE = /^(.+?)\s*[-–—]\s*(Mayor\s+Pro\s+Tem)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|mayor|ward)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Aurora Mayor & Council Members page HTML into `DirectoryRow` entries for
 * the Mayor, 6 Ward seats (`Ward 1`–`Ward 6`), and 4 At-Large seats.
 */
export function parseAuroraCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = CO_AURORA_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  let section: 'mayor' | 'wards' | 'at_large' | null = null;
  let mayorCount = 0;
  let atLargeCount = 0;
  const seenWards = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('h1, h2, h3, h4, a.imageButton').toArray()) {
    const tag = el.tagName.toLowerCase();
    if (tag !== 'a') {
      const heading = words($(el).text()).toLowerCase();
      if (heading === 'mayor') section = 'mayor';
      else if (heading === 'wards') section = 'wards';
      else if (/^at[- ]large$/u.test(heading)) section = 'at_large';
      continue;
    }

    const title = words($(el).attr('title') ?? $(el).text());
    if (title === '') continue;

    const wardMatch = WARD_TITLE_RE.exec(title);
    let officeTitle: string;
    let bodyName: string | null = 'City Council';
    let seat: string | null = null;
    let role: string | null = null;
    let rawName = title;

    if (wardMatch !== null) {
      const roman = (wardMatch[2] ?? '').toUpperCase();
      const wardNum = ROMAN_WARD[roman];
      if (wardNum === undefined || seenWards.has(wardNum)) return null;
      seenWards.add(wardNum);
      rawName = words(wardMatch[1] ?? '');
      officeTitle = 'City Council Member';
      seat = `Ward ${wardNum}`;
    } else if (section === 'mayor') {
      mayorCount += 1;
      if (mayorCount > 1) return null;
      officeTitle = 'Mayor';
      bodyName = null;
    } else if (section === 'at_large') {
      atLargeCount += 1;
      if (atLargeCount > 4) return null;
      officeTitle = 'City Council Member';
      seat = 'At-Large';
      const roleMatch = ROLE_SUFFIX_RE.exec(title);
      if (roleMatch !== null) {
        rawName = words(roleMatch[1] ?? '');
        role = words(roleMatch[2] ?? '');
      }
    } else {
      unread.push(`unclassified:${title}`);
      continue;
    }

    if (isExplicitVacancyText(rawName)) {
      rows.push(
        directoryRow({
          directory: CO_AURORA_COUNCIL.key,
          unit: { state: 'CO', name: 'Aurora', kind: 'city', county: null },
          officeTitle,
          bodyName,
          seat,
          holder: null,
          vacant: true,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${section ?? 'wards'} | ${title}`,
          readOn: source.readOn,
        }),
      );
      continue;
    }
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat ?? officeTitle} | ${title}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat ?? officeTitle} | ${title}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: CO_AURORA_COUNCIL.key,
        unit: { state: 'CO', name: 'Aurora', kind: 'city', county: null },
        officeTitle,
        bodyName,
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${section ?? 'wards'} | ${title}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Reads the City of Aurora Mayor and Council Members directory through the fetcher. */
export async function readAuroraCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CO_AURORA_COUNCIL.key;
  const file = await fetchBody(ctx, CO_AURORA_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CO',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAuroraCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
