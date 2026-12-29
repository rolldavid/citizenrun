// Silver Bow County, Montana 2026 Federal Primary precinct committee sole filers and non-filed seats
// (Mont. Code Ann. § 13-38-201(4): when filings do not exceed the one seat per precinct/sex/party,
// the sole filer is elected by acclamation without a ballot contest).
// Reads only the Precinct Committee People sections from the county's official post-deadline filing PDF
// (filing closed March 4, 2026; updated March 5, 2026), seats sole filers on Montana's 2026 precinct map
// (COUNTYFP20 093, 31 precincts = 124 seats), and marks non-filed seats "No candidate filed" without
// ever using the word "vacant".
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { pdfPagesToLines } from './county-primary-party-batch20.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['mt-silver-bow-precinct-committee'] as const;

const SILVER_BOW_PDF_URL =
  'https://www.bsbmt.gov/DocumentCenter/View/37163/Candidates-Filed-for-2026-Federal-Primary-Election';
const SILVER_BOW_PAGE_URL = 'https://www.bsbmt.gov/3482/Elections';
const MAX_PDF_BYTES = 5_000_000;
const SEP = ' … ';

/**
 * The 31 voting precinct codes of Silver Bow County, MT (COUNTYFP20 = 093) on the official 2026
 * Montana State Library Voting Precincts layer (NUMBER with leading zeros stripped).
 */
export const SILVER_BOW_MT_PRECINCTS: readonly string[] = Object.freeze([
  '1.1',
  '2.1',
  '2.2',
  '3.1',
  '3.2',
  '4.1',
  '4.2',
  '5.1',
  '5.2',
  '5.3',
  '5.4',
  '6.1',
  '6.2',
  '7.1',
  '8.1',
  '8.2',
  '9.1',
  '9.2',
  '9.3',
  '10.1',
  '10.2',
  '11.2',
  '11.4',
  '12.1',
  '12.2',
  '12.3',
  '12.4',
  '12.5',
  '12.6',
  '12.10N',
  '12.10S',
]);

const SILVER_BOW_PRECINCT_SET: ReadonlySet<string> = new Set(SILVER_BOW_MT_PRECINCTS);

export const MT_SILVER_BOW_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MT',
  name: 'Silver Bow County 2026 Primary Precinct Committee Filings',
  publisher: 'Butte-Silver Bow Clerk and Recorder / Election Office',
  url: SILVER_BOW_PDF_URL,
  hosts: ['www.bsbmt.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'party',
    'selection',
    'termStart',
    'termEnd',
    'asOf',
    'bodyPage',
  ],
  notes:
    'Official Butte-Silver Bow post-filing-deadline list for the 2026 Federal Primary Election (updated March 5, 2026). Seats unopposed sole filers elected by acclamation under MCA 13-38-201(4) and records non-filed precinct committee seats as "No candidate filed" without contact fields.',
};

export const MT_SILVER_BOW_PARTY_SOURCES: readonly DirectorySource[] = [
  MT_SILVER_BOW_PRECINCT_COMMITTEE,
] as const;

type PartyKind = 'democratic' | 'republican';
type SexKind = 'male' | 'female';

const NON_INCUMBENT_RE =
  /\b(?:vacan\w*|unfilled|no\s+candidates?|write[- ]?in|withdrawn|deceased|removed|tbd|none)\b/iu;

const HONORIFIC_PREFIX_RE = /^(?:Rev\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

function validIsoDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const ts = Date.parse(day);
  return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === day;
}

export function mtSilverBowPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-03-05' && day < '2028-07-01';
}

function parseUpdatedDate(header: string): string | null {
  const m = /\bupdated\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/iu.exec(header);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  const iso = `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return validIsoDay(iso) ? iso : null;
}

function cleanSilverBowHolder(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[*†]+$/gu, '')
      .replace(/[“”]/gu, '"')
      .replace(/[‘’]/gu, "'")
      .replace(HONORIFIC_PREFIX_RE, ''),
  );
  if (!cleaned || NON_INCUMBENT_RE.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

function officeTitleForSex(sex: SexKind): string {
  return sex === 'male'
    ? 'Precinct Committee Representative (Male)'
    : 'Precinct Committee Representative (Female)';
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses lines extracted from Butte-Silver Bow's official 2026 primary candidate filing PDF.
 * Emits sole filers elected by acclamation (MCA 13-38-201(4)) and marks unfiled seats across
 * all 31 Silver Bow precincts as `"No candidate filed"` (never `"Vacant"`).
 */
export function parseMtSilverBowPartyLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!mtSilverBowPeriod(day) || lines.length === 0) return invalid;

  const headerLine = lines.slice(0, 5).join(' ');
  if (!/Candidates\s+Filed\s+for\s+2026\s+Federal\s+Primary\s+Election/iu.test(headerLine)) {
    return invalid;
  }
  const asOf = parseUpdatedDate(headerLine);
  if (asOf === null || asOf < '2026-03-05') return invalid;

  let currentParty: PartyKind | null = null;
  let sawRepublicanHeading = false;
  let sawDemocraticHeading = false;
  const unreadLines: string[] = [];

  type FilingEntry = {
    readonly party: PartyKind;
    readonly precinct: string;
    readonly sex: SexKind;
    readonly holder: HolderName;
    readonly rawLine: string;
  };
  const bySeat = new Map<string, FilingEntry[]>();

  for (const raw of lines) {
    const line = words(raw);
    if (!line) continue;
    if (/^Precinct\s+Committee\s+People:\s*Republican\b/iu.test(line)) {
      currentParty = 'republican';
      sawRepublicanHeading = true;
      continue;
    }
    if (/^Precinct\s+Committee\s+People:\s*Democrat(?:ic)?\b/iu.test(line)) {
      currentParty = 'democratic';
      sawDemocraticHeading = true;
      continue;
    }
    if (currentParty === null) continue;

    const match = /^(.+?)\s*[–—-]\s*(?:Precinct\s+)?([A-Za-z0-9.]+)\s+Committee(man|woman)$/iu.exec(
      line,
    );
    if (!match?.[1] || !match[2] || !match[3]) {
      unreadLines.push(line);
      continue;
    }

    const rawPrecinct = match[2].trim().replace(/^0+(?=[1-9A-Za-z])/u, '') || '0';
    if (!SILVER_BOW_PRECINCT_SET.has(rawPrecinct)) {
      return invalid;
    }
    const sex: SexKind = match[3].toLowerCase() === 'woman' ? 'female' : 'male';
    const holder = cleanSilverBowHolder(match[1]);
    if (!holder) {
      unreadLines.push(line);
      continue;
    }
    const seatKey = `${currentParty}|${rawPrecinct}|${sex}`;
    const list = bySeat.get(seatKey) ?? [];
    list.push({ party: currentParty, precinct: rawPrecinct, sex, holder, rawLine: line });
    bySeat.set(seatKey, list);
  }

  if (!sawRepublicanHeading || !sawDemocraticHeading || bySeat.size === 0) return invalid;

  const seenPeopleByParty = new Map<string, number>();
  for (const entries of bySeat.values()) {
    if (entries.length !== 1 || entries[0] === undefined) continue;
    const pid = `${entries[0].party}|${personId(entries[0].holder)}`;
    seenPeopleByParty.set(pid, (seenPeopleByParty.get(pid) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  const parties: readonly PartyKind[] = ['democratic', 'republican'];
  const sexes: readonly SexKind[] = ['male', 'female'];

  for (const party of parties) {
    const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
    const unitName = `Silver Bow County ${partyLabel} Party`;
    for (const precinct of SILVER_BOW_MT_PRECINCTS) {
      for (const sex of sexes) {
        const seatKey = `${party}|${precinct}|${sex}`;
        const entries = bySeat.get(seatKey) ?? [];
        const officeTitle = officeTitleForSex(sex);

        if (entries.length === 0) {
          const noFilerRow = directoryRow({
            directory: key,
            unit: {
              state: 'MT',
              kind: null,
              name: unitName,
              county: 'Silver Bow County',
            },
            officeTitle,
            bodyName: `Silver Bow County ${partyLabel} Central Committee`,
            seat: precinct,
            holder: null,
            role: 'No candidate filed',
            party,
            selection: 'elected',
            asOf,
            bodyPage: SILVER_BOW_PAGE_URL,
            sourceUrl,
            quote: [
              `Candidates Filed for 2026 Federal Primary Election (as of ${asOf})`,
              `${unitName} ${officeTitle}, Precinct ${precinct}`,
              'No candidate filed',
            ].join(SEP),
            readOn: day,
          });
          if (!rowCarriesContact(noFilerRow)) candidates.push(noFilerRow);
          continue;
        }

        // Contested seats (2+ filers) are decided on the ballot, never seated from the filing list.
        if (entries.length !== 1 || entries[0] === undefined) continue;
        const sole = entries[0];
        if ((seenPeopleByParty.get(`${party}|${personId(sole.holder)}`) ?? 0) > 1) continue;

        const row = directoryRow({
          directory: key,
          unit: {
            state: 'MT',
            kind: null,
            name: unitName,
            county: 'Silver Bow County',
          },
          officeTitle,
          bodyName: `Silver Bow County ${partyLabel} Central Committee`,
          seat: precinct,
          holder: sole.holder,
          party,
          selection: 'elected',
          termStart: '2026-06-02',
          termEnd: '2028-06-06',
          asOf,
          bodyPage: SILVER_BOW_PAGE_URL,
          sourceUrl,
          quote: [
            `Butte-Silver Bow Election Office (as of ${asOf})`,
            `Precinct Committee People: ${partyLabel}`,
            sole.rawLine,
          ].join(SEP),
          readOn: day,
        });
        if (!rowCarriesContact(row)) candidates.push(row);
      }
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  rows.sort((a, b) =>
    byteOrder(
      `${a.party ?? ''}|${a.seat ?? ''}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.party ?? ''}|${b.seat ?? ''}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  const holderCount = rows.filter((r) => r.holder !== null).length;
  if (holderCount === 0) return invalid;

  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

export function parseMtSilverBowPartyPages(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseMtSilverBowPartyLines(pdfPagesToLines(pages), sourceUrl, day);
}

export async function readMtSilverBowPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!mtSilverBowPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: SILVER_BOW_PDF_URL };
  }
  const fetched = await fetchBody(ctx, SILVER_BOW_PDF_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'MT',
  });
  if (fetched.kind !== 'ok') return readFailure(key, fetched);
  if (Buffer.from(fetched.bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
    return { kind: 'format', directory: key, url: fetched.finalUrl };
  }
  try {
    const pages = await (deps.pdfItems ?? pdfItems)(fetched.bytes);
    return parseMtSilverBowPartyPages(pages, fetched.finalUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: fetched.finalUrl };
  }
}
