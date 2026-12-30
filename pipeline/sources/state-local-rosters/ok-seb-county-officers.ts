// Oklahoma sitting elected County Commissioners (Districts 1–3), County Clerks, and Court Clerks
// across all 77 Oklahoma counties from the Oklahoma State Election Board Roster of State and
// County Officers (`oklahoma.gov/content/dam/ok/en/elections/rosters/officer-roster-2024.pdf`).
//
// Scope:
// - Reads ONLY elected County Clerks, Court Clerks, and County Commissioners (Districts 1, 2, 3)
//   serving current four-year terms following the November 2024 general election.
// - Skips appointed Election Board Secretaries and offices covered by dedicated statewide readers
//   (Sheriffs, Treasurers, Assessors), as well as vacant entries.
// - Discards city of residence and phone numbers at parse; every row passes `cleanRows`.
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ok-seb-county-officers'] as const;

export const OK_SEB_ROSTER_PDF_URL =
  'https://oklahoma.gov/content/dam/ok/en/elections/rosters/officer-roster-2024.pdf';

export const OK_SEB_COUNTY_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OK',
  name: 'Oklahoma State Election Board Roster of County Officers',
  publisher: 'Oklahoma State Election Board',
  url: OK_SEB_ROSTER_PDF_URL,
  hosts: ['oklahoma.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://oklahoma.gov/about/policy-disclaimers.html',
    sentence: 'Official Oklahoma State Election Board public roster of state and county officers.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termEnd', 'selection', 'unitSite'],
  notes:
    'Reads sitting elected Oklahoma County Commissioners (Districts 1-3), County Clerks, Court Clerks, Sheriffs, County Treasurers, and County Assessors across all 77 counties from the official Oklahoma State Election Board roster PDF. Excludes appointed Election Board Secretaries, vacant seats, city of residence, and phone numbers.',
};

/** Last day of the 2022-2026 term for OK offices turning over on the first business day in Jan 2027 (2027-01-04). */
export const OK_SEB_2024_ROSTER_JAN_TERM_END = '2027-01-03';
/** Last day of the 2022-2026 term for OK County Treasurers turning over on the first Monday in July 2027 (2027-07-05). */
export const OK_SEB_2024_ROSTER_JULY_TERM_END = '2027-07-04';
/** Last day of the 2024-2028 term for OK offices turning over on the first business day in Jan 2029 (2029-01-02). */
export const OK_SEB_2024_ROSTER_2029_TERM_END = '2029-01-01';

/**
 * Statutory term end date (`19 O.S. § 131(A)-(C)`) for an entry read from the 2024 Oklahoma State
 * Election Board roster (`officer-roster-2024.pdf`):
 * - County Commissioners (Districts 1 & 3) and County Assessors were elected in Nov 2022 and turn
 *   over on the first business day in January 2027 (`2027-01-04`), so their term ends `2027-01-03`.
 * - County Treasurers were elected in Nov 2022 and turn over on the first Monday in July 2027
 *   (`2027-07-05`), so their term ends `2027-07-04`.
 * - County Clerks, Court Clerks, Sheriffs, and County Commissioners (District 2) were elected in
 *   Nov 2024 and serve through `2029-01-01` (new terms begin `2029-01-02`).
 * Returns null if `sourceUrl` explicitly names a different roster edition year.
 */
export function okSeb2024RosterTermEnd(
  officeTitle: string,
  seat: string | null,
  sourceUrl: string = OK_SEB_ROSTER_PDF_URL,
): string | null {
  const yearMatch = /officer-roster-(20\d{2})\.pdf/iu.exec(sourceUrl);
  if (yearMatch?.[1] !== undefined && yearMatch[1] !== '2024') {
    return null;
  }
  if (
    officeTitle === 'County Assessor' ||
    (officeTitle === 'County Commissioner' && (seat === 'District 1' || seat === 'District 3'))
  ) {
    return OK_SEB_2024_ROSTER_JAN_TERM_END;
  }
  if (officeTitle === 'County Treasurer') {
    return OK_SEB_2024_ROSTER_JULY_TERM_END;
  }
  if (
    officeTitle === 'County Clerk' ||
    officeTitle === 'Court Clerk' ||
    officeTitle === 'Sheriff' ||
    (officeTitle === 'County Commissioner' && seat === 'District 2')
  ) {
    return OK_SEB_2024_ROSTER_2029_TERM_END;
  }
  return null;
}

const MAX_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

/** Verified official county websites that moved away from legacy `.org` hosts (emitted as `unit_site`). */
const OK_COUNTY_UNIT_SITES: Readonly<Record<string, string>> = Object.freeze({
  'Lincoln County': 'https://www.lincolncountyok.gov/',
});

const COUNTY_CANONICAL: Readonly<Record<string, string>> = Object.freeze({
  leflore: 'Le Flore County',
  'le flore': 'Le Flore County',
  'roger mills': 'Roger Mills County',
});

const PARTY_MAP: Readonly<Record<string, string>> = Object.freeze({
  R: 'Republican',
  D: 'Democratic',
  I: 'Independent',
  L: 'Libertarian',
});

const BLOCKED_NAME_RE = /\b(?:vacant|vacancy|unfilled|none|tbd|tba|unknown|open|pending)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonicalOkCounty(raw: string): string | null {
  const cleaned = words(raw).replace(/\s+County$/iu, '');
  if (cleaned === '') return null;
  const special = COUNTY_CANONICAL[cleaned.toLowerCase()];
  if (special !== undefined) return special;
  return `${cleaned} County`;
}

function normalizePersonName(raw: string): string {
  return words(raw)
    .replace(/\b([A-Z])\s+(?=[A-Z][a-z])/gu, '$1. ')
    .replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.')
    .replace(/,?\s+(II|III|IV|V|VI)\s*$/u, ', $1')
    .replace(/\s+,/gu, ',')
    .trim();
}

/**
 * Exact county-office title resolver for `s09-local` (`exactTitles`).
 */
export function okSebCountyOfficerTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (role === 'County Clerk') return `${unitName} Clerk`;
  if (role === 'Court Clerk') return `${unitName} Court Clerk`;
  if (role === 'Sheriff') return `${unitName} Sheriff`;
  if (role === 'County Treasurer') return `${unitName} Treasurer`;
  if (role === 'County Assessor') return `${unitName} Assessor`;
  if (role === 'County Commissioner' && seat !== null && /^District [123]$/u.test(seat)) {
    return `${unitName} Commissioner, ${seat}`;
  }
  return null;
}

function parseEntryValue(rawValue: string): {
  readonly name: string;
  readonly party: string | null;
} | null {
  const cleaned = words(rawValue);
  if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) return null;

  // Format: "<Full Name[, Suffix]>, <PartyLetter>, <City>" or "<Full Name>, <PartyLetter>"
  const partyMatch = /^(.+?),\s*([RDIL])(?:,\s*.+)?$/u.exec(cleaned);
  if (partyMatch?.[1] && partyMatch[2]) {
    const name = normalizePersonName(partyMatch[1]);
    const party = PARTY_MAP[partyMatch[2]] ?? null;
    return name === '' || BLOCKED_NAME_RE.test(name) ? null : { name, party };
  }

  // Fallback without party letter: "<Full Name[, Suffix]>, <City>"
  const noParty = cleaned.replace(/,\s*[^,]+$/u, '');
  const name = normalizePersonName(noParty);
  return name === '' || BLOCKED_NAME_RE.test(name) ? null : { name, party: null };
}

/**
 * Parses the county-officers pages of the Oklahoma State Election Board roster PDF text into
 * `DirectoryRow` entries for County Clerks, Court Clerks, and County Commissioners (Districts 1–3).
 */
export function parseOkSebCountyOfficersText(
  text: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const lines = text
    .split(/[\r\n\f]+/u)
    .map((line) => words(line))
    .filter((line) => line !== '');

  // County sections begin where "<Name> County" is immediately followed by "County Seat:".
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let currentCounty: string | null = null;
  let inCommissioners = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const nextLine = lines[i + 1] ?? '';

    if (/^STATE OF OKLAHOMA KEY TO DISTRICTS/iu.test(line)) {
      break;
    }

    if (/^[A-Za-z][A-Za-z .'-]{1,28}\s+County$/u.test(line) && /^County Seat:/iu.test(nextLine)) {
      currentCounty = canonicalOkCounty(line);
      inCommissioners = false;
      continue;
    }

    if (currentCounty === null) continue;

    if (/^Commissioners:?$/iu.test(line)) {
      inCommissioners = true;
      continue;
    }
    if (/^For additional county information/iu.test(line) || /^County Officers$/iu.test(line)) {
      inCommissioners = false;
      continue;
    }

    let officeTitle:
      | 'Court Clerk'
      | 'County Clerk'
      | 'Sheriff'
      | 'County Treasurer'
      | 'County Assessor'
      | 'County Commissioner'
      | null = null;
    let seat: string | null = null;
    let rawVal: string | null = null;

    if (!inCommissioners) {
      const courtClerk = /^Court Clerk\s*[-–—]\s*(.+)$/iu.exec(line);
      const countyClerk = /^Clerk\s*[-–—]\s*(.+)$/iu.exec(line);
      const sheriff = /^Sheriff\s*[-–—]\s*(.+)$/iu.exec(line);
      const treasurer = /^Treasurer\s*[-–—]\s*(.+)$/iu.exec(line);
      const assessor = /^Assessor\s*[-–—]\s*(.+)$/iu.exec(line);
      if (courtClerk?.[1]) {
        officeTitle = 'Court Clerk';
        rawVal = courtClerk[1];
      } else if (countyClerk?.[1]) {
        officeTitle = 'County Clerk';
        rawVal = countyClerk[1];
      } else if (sheriff?.[1]) {
        officeTitle = 'Sheriff';
        rawVal = sheriff[1];
      } else if (treasurer?.[1]) {
        officeTitle = 'County Treasurer';
        rawVal = treasurer[1];
      } else if (assessor?.[1]) {
        officeTitle = 'County Assessor';
        rawVal = assessor[1];
      }
    } else {
      const comm = /^District\s+([123])\s*[-–—]\s*(.+)$/iu.exec(line);
      if (comm?.[1] && comm[2]) {
        officeTitle = 'County Commissioner';
        seat = `District ${comm[1]}`;
        rawVal = comm[2];
      }
    }

    if (officeTitle === null || rawVal === null) continue;

    const parsedVal = parseEntryValue(rawVal);
    if (parsedVal === null) continue;

    const holder = holderName(parsedVal.name);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(parsedVal.name, holder)
    ) {
      unread.push(`${currentCounty} | ${officeTitle}${seat ? ` ${seat}` : ''} | ${parsedVal.name}`);
      continue;
    }

    const dedupKey = `${currentCounty.toLowerCase()}|${officeTitle}|${seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const termEnd = okSeb2024RosterTermEnd(officeTitle, seat, source.sourceUrl);
    const quote = `${currentCounty} — ${officeTitle}${seat ? `, ${seat}` : ''}: ${holder.full}${parsedVal.party ? ` (${parsedVal.party})` : ''}`;
    rows.push(
      directoryRow({
        directory: OK_SEB_COUNTY_OFFICERS.key,
        unit: { state: 'OK', name: currentCounty, kind: 'county', county: null },
        officeTitle,
        seat,
        holder,
        party: parsedVal.party,
        termEnd,
        selection: 'elected',
        unitSite: OK_COUNTY_UNIT_SITES[currentCounty] ?? null,
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Fetches and parses the Oklahoma State Election Board county officers roster PDF. */
export async function readOkSebCountyOfficers(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? OK_SEB_ROSTER_PDF_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OK',
  });
  if (body.kind !== 'ok') {
    return readFailure(OK_SEB_COUNTY_OFFICERS.key, body);
  }

  let text: string;
  try {
    const extracted = await extractPdfText(body.bytes);
    text = extracted.text;
  } catch {
    return { kind: 'format', directory: OK_SEB_COUNTY_OFFICERS.key, url };
  }

  const parsed = parseOkSebCountyOfficersText(text, {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: OK_SEB_COUNTY_OFFICERS.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: OK_SEB_COUNTY_OFFICERS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
