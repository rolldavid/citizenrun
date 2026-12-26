// New Hampshire Secretary of State saved 2027-2028 County Officers Roster PDF reader
// (`nh-county-roster-2027-2028.pdf` from owner-saves item `nh-sos-officeholder-rosters`).
//
// Reads county headings, office headings, commissioner district headings, officer names, and
// party affiliations (DEM, REP, IND) for all 10 New Hampshire counties while skipping all home
// address, town, ZIP, phone, and email columns on reading. Under RSA 653:10, county terms begin
// on the first Wednesday after the first Tuesday in January (2027-01-06 for the 2027-2028 term).
import { looksPersonal } from '@citizenrun/shared';
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { cleanRows, countsOf, directoryRow, hasUnsafeComma, holderName, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['nh-sos-county-roster'] as const;

export const NH_SOS_COUNTY_ROSTER_URL =
  'https://mm.nh.gov/files/uploads/sos/docs/roster-county-2027-2028.pdf';
export const NH_SOS_OWNER_SAVE_ID = 'nh-sos-officeholder-rosters';
export const NH_SOS_COUNTY_ROSTER_FILE = 'nh-county-roster-2027-2028.pdf';
export const NH_SOS_COUNTY_TERM_START = '2027-01-06';

export const NH_SOS_COUNTY_ROSTER: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NH',
  name: 'New Hampshire Secretary of State 2027-2028 County Officers Roster',
  publisher: 'New Hampshire Secretary of State',
  url: NH_SOS_COUNTY_ROSTER_URL,
  hosts: ['mm.nh.gov', 'www.sos.nh.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.sos.nh.gov/2026-election-details',
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'termStart', 'selection'],
  notes:
    'Reads the owner-saved New Hampshire Secretary of State 2027-2028 certified county officers roster PDF (all 10 counties: Sheriff, County Attorney, County Treasurer, Register of Deeds, Register of Probate, and County Commissioners by district), skipping all home-address columns at parse time.',
};

const MAX_BYTES = 10_000_000;
const IsoDateSchema = z.iso.date();

const NH_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  belknap: 'Belknap County',
  carroll: 'Carroll County',
  cheshire: 'Cheshire County',
  coos: 'Coos County',
  grafton: 'Grafton County',
  hillsborough: 'Hillsborough County',
  merrimack: 'Merrimack County',
  rockingham: 'Rockingham County',
  strafford: 'Strafford County',
  sullivan: 'Sullivan County',
});

type NhCountyOfficeSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly hasDistrict: boolean;
};

const NH_COUNTY_OFFICES: readonly (readonly [RegExp, NhCountyOfficeSpec])[] = [
  [
    /^(?:County\s+)?Commissioners?$/iu,
    { officeTitle: 'County Commissioner', bodyName: 'Board of Commissioners', hasDistrict: true },
  ],
  [/^(?:County\s+)?Sheriff$/iu, { officeTitle: 'Sheriff', bodyName: null, hasDistrict: false }],
  [/^County\s+Attorney$/iu, { officeTitle: 'County Attorney', bodyName: null, hasDistrict: false }],
  [
    /^(?:County\s+)?Treasurer$/iu,
    { officeTitle: 'County Treasurer', bodyName: null, hasDistrict: false },
  ],
  [
    /^Register\s+of\s+Deeds$/iu,
    { officeTitle: 'Register of Deeds', bodyName: null, hasDistrict: false },
  ],
  [
    /^Register\s+of\s+Probate$/iu,
    { officeTitle: 'Register of Probate', bodyName: null, hasDistrict: false },
  ],
];

const ADDRESS_HEADER_RE =
  /^(?:Address|Mailing\s+Address|Street|City|Town|City\/Town|State|Zip|Zip\s+Code|Phone|Telephone|Email|E-mail)$/iu;
const NAME_HEADER_RE = /^(?:Name|Official|Officer|Candidate)$/iu;
const PARTY_HEADER_RE = /^Party$/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|pending|none|tbd|open|deceased|resigned|write[- ]in)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Maps a New Hampshire county roster row to its canonical NH county template office title. */
export function nhSosCountyRosterTitle(
  unitName: string,
  role: string,
  seat: string | null = null,
): string | null {
  if (!/^[A-Za-z]+ County$/u.test(unitName)) return null;
  if (role === 'County Commissioner') {
    return seat !== null && /^District [1-3]$/u.test(seat)
      ? `${unitName} Commissioner, ${seat}`
      : `${unitName} Commissioner`;
  }
  if (
    role === 'Sheriff' ||
    role === 'County Attorney' ||
    role === 'County Treasurer' ||
    role === 'Register of Deeds' ||
    role === 'Register of Probate'
  ) {
    const suffix = role.startsWith('County ') ? role.slice('County '.length) : role;
    return `${unitName} ${suffix}`;
  }
  return null;
}

function normalizeParty(raw: string): string | null {
  const token = words(raw).toUpperCase().replace(/\.$/u, '');
  if (token === 'DEM' || token === 'D' || token === 'DEMOCRAT' || token === 'DEMOCRATIC') {
    return 'Democratic';
  }
  if (token === 'REP' || token === 'R' || token === 'REPUBLICAN') return 'Republican';
  if (token === 'IND' || token === 'I' || token === 'INDEPENDENT' || token === 'UNDECLARED') {
    return 'Independent';
  }
  if (token === 'DEM/REP' || token === 'REP/DEM' || token === 'R/D' || token === 'D/R') {
    return token.startsWith('D') ? 'Democratic/Republican' : 'Republican/Democratic';
  }
  return null;
}

function matchCountyHeading(line: string): string | null {
  const m = /^([A-Za-z]+)(?:\s+County)?$/iu.exec(words(line).replace(/:$/u, ''));
  if (m === null) return null;
  const candidate = (m[1] ?? '').toLowerCase();
  if (!/\bCounty\b/iu.test(line) && line !== line.toUpperCase()) return null;
  return NH_COUNTIES[candidate] ?? null;
}

function matchOfficeHeading(line: string): {
  readonly spec: NhCountyOfficeSpec;
  readonly district: string | null;
} | null {
  const cleaned = words(line).replace(/:$/u, '');
  // Support combined heading like "County Commissioner - District 1" or "County Commissioner District 2".
  const combined =
    /^(?:County\s+)?Commissioners?\s*(?:[-–—,:]\s*|\s+)(?:District|Dist\.?)\s*([1-3])$/iu.exec(
      cleaned,
    );
  if (combined !== null) {
    return {
      spec: {
        officeTitle: 'County Commissioner',
        bodyName: 'Board of Commissioners',
        hasDistrict: true,
      },
      district: `District ${combined[1] ?? ''}`,
    };
  }
  for (const [pattern, spec] of NH_COUNTY_OFFICES) {
    if (pattern.test(cleaned)) {
      return { spec, district: null };
    }
  }
  return null;
}

function matchDistrictHeading(line: string): string | null {
  const cleaned = words(line).replace(/:$/u, '');
  const m = /^(?:Commissioner\s+)?(?:District|Dist\.?)\s*([1-3])$/iu.exec(cleaned);
  if (m !== null) return `District ${m[1] ?? ''}`;
  const ord = /^([1-3])(?:st|nd|rd)\s+District$/iu.exec(cleaned);
  if (ord !== null) return `District ${ord[1] ?? ''}`;
  return null;
}

/**
 * Strips address-column items from one PDF page before grouping items into visual lines.
 * When column headers (`Name`, `Address`/`Street`/`Town`/`City`/`Zip`, `Party`) are present,
 * every item whose x-coordinate lies in the address band (between the first address header and
 * the `Party` header, or past the address header if Party is to the left) is dropped before any
 * text is assembled.
 */
function safeLinesFromPdfPage(page: readonly PdfItem[]): readonly string[] {
  const rows = new Map<number, PdfItem[]>();
  for (const item of page) {
    const text = words(item.str);
    if (text === '') continue;
    // Bucket items within 2pt vertical tolerance onto the same visual line.
    let bucketY: number | null = null;
    for (const existingY of rows.keys()) {
      if (Math.abs(existingY - item.y) <= 2) {
        bucketY = existingY;
        break;
      }
    }
    const yKey = bucketY ?? item.y;
    const list = rows.get(yKey) ?? [];
    list.push({ ...item, str: text });
    rows.set(yKey, list);
  }

  // Detect column header band if present on the page.
  let addressMinX: number | null = null;
  let partyMinX: number | null = null;
  let nameMinX: number | null = null;
  let headerY: number | null = null;

  const sortedY = [...rows.keys()].sort((a, b) => b - a);
  for (const y of sortedY) {
    const items = rows.get(y) ?? [];
    const hasAddr = items.some((it) => ADDRESS_HEADER_RE.test(it.str));
    if (!hasAddr) continue;
    headerY = y;
    for (const it of items) {
      if (ADDRESS_HEADER_RE.test(it.str)) {
        addressMinX = addressMinX === null ? it.x : Math.min(addressMinX, it.x);
      } else if (PARTY_HEADER_RE.test(it.str)) {
        partyMinX = partyMinX === null ? it.x : Math.min(partyMinX, it.x);
      } else if (NAME_HEADER_RE.test(it.str)) {
        nameMinX = nameMinX === null ? it.x : Math.min(nameMinX, it.x);
      }
    }
    break;
  }

  const lines: string[] = [];
  for (const y of sortedY) {
    if (headerY !== null && y === headerY) continue;
    const items = [...(rows.get(y) ?? [])].sort((a, b) => a.x - b.x);
    const filtered = items.filter((it) => {
      if (addressMinX === null) return true;
      // Keep items left of the address column (county/office/district/name) or in the party column.
      if (partyMinX !== null && partyMinX > addressMinX) {
        return it.x < addressMinX - 4 || it.x >= partyMinX - 4;
      }
      if (nameMinX !== null && nameMinX < addressMinX) {
        return it.x < addressMinX - 4;
      }
      return it.x < addressMinX - 4;
    });
    const text = words(filtered.map((it) => it.str).join(' '));
    if (text !== '') lines.push(text);
  }
  return lines;
}

/**
 * Parses a single officer line (`<Name> <Party>` or `<Name>, <Party>`) after address columns have
 * been skipped. Returns null when the line does not end with a recognized NH party token or
 * contains any contact/address text.
 */
function parseOfficerLine(line: string): {
  readonly rawName: string;
  readonly party: string;
} | null {
  const cleaned = words(line);
  const partyMatch =
    /^(.+?)\s*[,\t -]*\b(DEM\/REP|REP\/DEM|DEM|REP|IND|Democratic|Republican|Independent)\b\.?$/iu.exec(
      cleaned,
    );
  if (partyMatch === null) return null;
  const party = normalizeParty(partyMatch[2] ?? '');
  if (party === null) return null;

  // Strip any leading honorific or stray trailing punctuation.
  const candidateName = words(
    (partyMatch[1] ?? '')
      .replace(/^(?:Hon\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu, '')
      .replace(/[-–—,|]+$/u, ''),
  );
  if (candidateName === '' || looksPersonal(candidateName) || BLOCKED_NAME_RE.test(candidateName)) {
    return null;
  }
  return { rawName: candidateName, party };
}

/**
 * Parses extracted lines from the New Hampshire 2027-2028 County Officers Roster PDF into
 * `DirectoryRow` records. Requires `2027-2028` in the document header and drops any row carrying
 * personal contact or address text.
 */
export function parseNhCountyRosterLines(
  lines: readonly string[],
  opts: {
    readonly readOn: string;
    readonly sourceUrl?: string;
    readonly savedAt?: string;
  },
): DirectoryRead {
  const directory = NH_SOS_COUNTY_ROSTER.key;
  const sourceUrl = opts.sourceUrl ?? NH_SOS_COUNTY_ROSTER_URL;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!IsoDateSchema.safeParse(opts.readOn).success) return invalid;

  const hasEditionTitle = lines.some((line) => /\b2027\s*[-–—]\s*2028\b/u.test(line));
  if (!hasEditionTitle) return invalid;

  let currentCounty: string | null = null;
  let currentOffice: NhCountyOfficeSpec | null = null;
  let currentDistrict: string | null = null;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let unread = 0;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /\b2027\s*[-–—]\s*2028\b/u.test(line) || /^Page\s+\d+/iu.test(line)) {
      continue;
    }

    const county = matchCountyHeading(line);
    if (county !== null) {
      currentCounty = county;
      currentOffice = null;
      currentDistrict = null;
      continue;
    }

    const office = matchOfficeHeading(line);
    if (office !== null) {
      currentOffice = office.spec;
      currentDistrict = office.district;
      continue;
    }

    const district = matchDistrictHeading(line);
    if (district !== null) {
      currentDistrict = district;
      continue;
    }

    if (currentCounty === null || currentOffice === null) continue;
    if (currentOffice.hasDistrict && currentDistrict === null) continue;

    // Never accept lines that still contain street/PO Box/phone/email/ZIP tokens.
    if (looksPersonal(line) || /\b\d{5}(?:-\d{4})?\b/u.test(line)) {
      unread += 1;
      continue;
    }

    const officer = parseOfficerLine(line);
    if (officer === null) {
      unread += 1;
      continue;
    }

    const holder = holderName(officer.rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(officer.rawName, holder)
    ) {
      unread += 1;
      continue;
    }

    const seat = currentOffice.hasDistrict ? currentDistrict : null;
    const dedupeKey = `${currentCounty.toLowerCase()}|${currentOffice.officeTitle}|${seat ?? ''}`;
    if (seen.has(dedupeKey)) {
      unread += 1;
      continue;
    }
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory,
        unit: { state: 'NH', name: currentCounty, kind: 'county', county: null },
        officeTitle: currentOffice.officeTitle,
        bodyName: currentOffice.bodyName,
        seat,
        holder,
        party: officer.party,
        termStart: NH_SOS_COUNTY_TERM_START,
        selection: 'elected',
        sourceUrl,
        quote: [currentCounty, currentOffice.officeTitle, seat, holder.full, officer.party]
          .filter((v): v is string => v !== null)
          .join(' | '),
        readOn: opts.readOn,
        ...(opts.savedAt !== undefined ? { savedAt: opts.savedAt } : {}),
      }),
    );
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.officeTitle ?? ''}|${a.seat ?? ''}`,
      `${b.unit.name}|${b.officeTitle ?? ''}|${b.seat ?? ''}`,
    ),
  );

  const cleaned = cleanRows(rows);
  if (cleaned.rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Parses PDF item pages from the NH 2027-2028 County Officers Roster, skipping address columns. */
export function parseNhCountyRosterPages(
  pages: readonly (readonly PdfItem[])[],
  opts: {
    readonly readOn: string;
    readonly sourceUrl?: string;
    readonly savedAt?: string;
  },
): DirectoryRead {
  const lines = pages.flatMap((page) => safeLinesFromPdfPage(page));
  return parseNhCountyRosterLines(lines, opts);
}

async function findSavedRoster(ctx: RunContext): Promise<OwnerSaveEntry | null> {
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) return null;
  return (
    index.saves.find(
      (save) =>
        save.item_id === NH_SOS_OWNER_SAVE_ID &&
        save.folder === 'nh' &&
        save.name.trim().toLowerCase() === NH_SOS_COUNTY_ROSTER_FILE &&
        save.content_type === 'application/pdf' &&
        save.bytes <= MAX_BYTES &&
        Date.parse(save.saved_at) <= Date.parse(index.generated_at),
    ) ?? null
  );
}

/**
 * Reads the owner-saved New Hampshire 2027-2028 County Officers Roster PDF strictly in memory,
 * skipping all home-address columns on reading.
 */
export async function readNhSosCountyRoster(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NH_SOS_COUNTY_ROSTER.key;
  const save = await findSavedRoster(ctx);
  if (save === null) {
    return { kind: 'not_found', directory, url: NH_SOS_COUNTY_ROSTER_URL };
  }
  const key = bucketKeys.ownerSave(save.folder, save.save_id, 'pdf');
  const head = await ctx.bucket.head(key);
  if (head === null || head.size !== save.bytes) {
    return { kind: 'format', directory, url: NH_SOS_COUNTY_ROSTER_URL };
  }
  const bytes = await ctx.bucket.getBytes(key);
  if (bytes === null || bytes.length !== save.bytes) {
    return { kind: 'format', directory, url: NH_SOS_COUNTY_ROSTER_URL };
  }
  const pages = await pdfItems(bytes);
  return parseNhCountyRosterPages(pages, {
    readOn: save.saved_at.slice(0, 10),
    savedAt: save.saved_at,
    sourceUrl: NH_SOS_COUNTY_ROSTER_URL,
  });
}
