// Purcellville, Virginia Town Council bios page (`www.purcellvilleva.gov/524/Council-Bios`):
// Supplements `va-election-winners` for the 2025-2028 Town Council class that `VA_VACATED_SEAT_HOLDS`
// holds empty after two of the three November 2024 winners left office.
//
// Rules:
// - Stream strictly in memory (`transientStream: true`) and discard all emails/phones/addresses.
// - Read ONLY `Council Member` bios whose printed term ends in `2028` (strictly ignoring the Mayor
//   and the members whose printed terms end `2026-12-31`).
// - Mark a 2028-class council member who was certified in November 2024 as `elected` (`2025-01-01`
//   to `2028-12-31`).
// - Mark an interim member appointed to a vacated 2028-class seat as `appointed` (`role: 'Interim'`,
//   `termStart: null`, `termEnd: null`) because the interim seat ends when the March 9, 2027
//   special election winner takes the oath, NOT on `2028-12-31` as the town page prints.
// - Leave the third vacated seat empty until filled by election or appointment.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['va-purcellville-council'] as const;

export const VA_PURCELLVILLE_COUNCIL_URL = 'https://www.purcellvilleva.gov/524/Council-Bios';

export const VA_PURCELLVILLE_COUNCIL: DirectorySource = {
  key: 'va-purcellville-council',
  state: 'VA',
  name: 'Town of Purcellville Town Council Bios',
  publisher: 'Town of Purcellville, Virginia',
  url: VA_PURCELLVILLE_COUNCIL_URL,
  hosts: ['www.purcellvilleva.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Town of Purcellville Council Bios page; robots.txt allows /524/Council-Bios for standard HTTP clients.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termStart', 'termEnd', 'selection'],
  notes:
    'Streams Purcellville Town Council bios strictly in memory, retains only Council Member entries with 2028 term endings (ignoring 2026-ending bios and the Mayor), marks the staying 2024 winner elected and the interim appointee appointed with null termEnd (serving until the March 9, 2027 special election winner takes oath), and leaves the third vacated seat empty.',
};

const PAGE_MAX_BYTES = 2_000_000;

/**
 * Normalized `nameKey` set of the three certified November 2024 Purcellville Town Council winners
 * (Virginia Department of Elections `2024NovemberGeneral` Election Winners CSV). Any 2028-ending
 * Council Member on `524/Council-Bios` outside this set is an interim appointee serving until the
 * March 9, 2027 special election winner takes the oath.
 */
export const PURCELLVILLE_2024_ELECTED_MEMBERS: ReadonlySet<string> = new Set([
  'caleb stought',
  'carl nett',
  'susan khalil',
]);

const COUNCIL_MEMBER_HEADING_RE = /^Council\s+Member\s+(.+)$/iu;
const TERM_RANGE_RE =
  /Current\s+Term\s+of\s+Office\s*:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})\s*[-–—]\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})/iu;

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

function parseUsLongDate(raw: string): string | null {
  const m = /^([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})$/u.exec(words(raw));
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return null;
  const day = m[2].padStart(2, '0');
  return `${m[3]}-${month}-${day}`;
}

export type PurcellvilleBioParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly ignoredNon2028: number;
};

/**
 * Parses Purcellville's `524/Council-Bios` HTML into `DirectoryRow` records for the 2028-ending
 * Town Council class only, discarding all bio body prose and contact details.
 */
export function parsePurcellvilleCouncilBiosHtml(
  html: string,
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly elected2024Members?: ReadonlySet<string>;
  },
): PurcellvilleBioParseResult {
  const $ = load(html);
  const electedMembers = source.elected2024Members ?? PURCELLVILLE_2024_ELECTED_MEMBERS;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let ignoredNon2028 = 0;

  const headings = $('h2').toArray();
  for (const headingEl of headings) {
    const headingText = words($(headingEl).text());
    const memberMatch = COUNCIL_MEMBER_HEADING_RE.exec(headingText);
    if (memberMatch?.[1] === undefined) continue;

    const rawName = words(memberMatch[1]);
    const sectionText = words(
      $(headingEl)
        .nextUntil('h2')
        .map((_, el) => $(el).text())
        .get()
        .join(' '),
    );
    const termMatch = TERM_RANGE_RE.exec(sectionText);
    if (termMatch?.[1] === undefined || termMatch[2] === undefined) {
      unread.push(`Purcellville Council Bio missing term range: ${rawName}`);
      continue;
    }

    const startDate = parseUsLongDate(termMatch[1]);
    const endDate = parseUsLongDate(termMatch[2]);
    if (startDate === null || endDate === null) {
      unread.push(`Purcellville Council Bio unparsed term dates: ${rawName}`);
      continue;
    }

    // Take ONLY lines whose printed term ends in 2028 (strictly ignoring 2026-ending members).
    if (!endDate.startsWith('2028-')) {
      ignoredNon2028 += 1;
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`Purcellville Council Bio unparsed member name: ${rawName}`);
      continue;
    }

    const pKey = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (seen.has(pKey)) continue;
    seen.add(pKey);

    const isElected2024 = electedMembers.has(pKey);
    if (isElected2024) {
      rows.push(
        directoryRow({
          directory: VA_PURCELLVILLE_COUNCIL.key,
          unit: { state: 'VA', name: 'Purcellville', kind: 'town', county: 'Loudoun' },
          officeTitle: 'Town Council',
          bodyName: 'Town Council',
          seat: null,
          holder,
          role: null,
          termStart: startDate,
          termEnd: endDate,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `Council Member ${holder.full} | Current Term of Office: ${words(termMatch[1])} - ${words(termMatch[2])}`,
          readOn: source.readOn,
        }),
      );
    } else {
      // Interim member appointed to a vacated 2025-2028 seat: ends when the 2027-03-09 special
      // election winner takes the oath, NOT on 2028-12-31.
      rows.push(
        directoryRow({
          directory: VA_PURCELLVILLE_COUNCIL.key,
          unit: { state: 'VA', name: 'Purcellville', kind: 'town', county: 'Loudoun' },
          officeTitle: 'Town Council',
          bodyName: 'Town Council',
          seat: null,
          holder,
          role: 'Interim',
          termStart: null,
          termEnd: null,
          selection: 'appointed',
          sourceUrl: source.sourceUrl,
          quote: `Council Member ${holder.full} (interim appointee; serves until winner of 2027-03-09 special election takes oath)`,
          readOn: source.readOn,
        }),
      );
    }
  }

  return { rows, unread, ignoredNon2028 };
}

/**
 * Streams Purcellville's `524/Council-Bios` page strictly in memory and returns the sitting
 * 2028-class council members (staying elected member + interim appointee, keeping the third
 * vacated seat empty).
 */
export async function readVaPurcellvilleCouncil(
  ctx: RunContext,
  opts: { readonly elected2024Members?: ReadonlySet<string> } = {},
): Promise<DirectoryRead> {
  const directory = VA_PURCELLVILLE_COUNCIL.key;
  const answer = await readInMemory(
    ctx.fetcher,
    {
      url: VA_PURCELLVILLE_COUNCIL_URL,
      class: 'adapter',
      maxBytes: PAGE_MAX_BYTES,
      state: 'VA',
      transientStream: true,
    },
    PAGE_MAX_BYTES,
  );
  if (answer.kind !== 'read') {
    return readFailure(directory, failureOf(VA_PURCELLVILLE_COUNCIL_URL, answer));
  }

  const html = Buffer.from(answer.bytes).toString('utf8');
  const parsed = parsePurcellvilleCouncilBiosHtml(html, {
    sourceUrl: answer.finalUrl,
    readOn: ctx.today,
    ...(opts.elected2024Members === undefined
      ? {}
      : { elected2024Members: opts.elected2024Members }),
  });

  if (parsed.rows.length === 0) {
    return { kind: 'format', directory, url: answer.finalUrl };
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
