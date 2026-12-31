// Illinois 7-county consolidated election candidate filings adapter (April 6, 2027): reads the
// seven county clerks whose April 2027 candidate lists are open directly (LaSalle, Kane,
// Winnebago, Kankakee, Macoupin, Logan, and Lee). DeKalb County is intentionally excluded because
// its public list prints surnames only.
//
// Privacy and accuracy rules enforced in memory before storing any snapshot:
// 1. Street addresses, PO boxes, city/state/ZIP tails, emails, and phone numbers (present in
//    Winnebago, Logan, and LaSalle write-in PDFs) are stripped before writing the CSV snapshot.
// 2. Three distinct contest states are preserved: named candidate, explicit `NO CANDIDATE`
//    (recorded only when printed by the administering county), and blank (treated as not known
//    yet, never as `NO CANDIDATE`).
// 3. Unexpired-term qualifiers (`Unexpired 2-Year Term`, etc.) are kept in `office_text` so
//    unexpired contests never merge into full-term board seats.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling } from '@citizenrun/shared';
import { PdfUnreadable, extractPdfText } from '../../../crawlers/text-pdf.ts';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const IL_COUNTY_2027_SOURCE_ID = 'il-county-2027';
export const IL_STATE = 'IL';
export const IL_CONSOLIDATED_2027_DATE = '2027-04-06';

const PDF_MAX_BYTES = 20_000_000;
const JSON_MAX_BYTES = 5_000_000;
const BOM = String.fromCharCode(0xfeff);

/** Counties intentionally omitted (DeKalb prints surnames only). */
export const IL_COUNTY_2027_EXCLUDED_COUNTIES: readonly string[] = ['DeKalb'];

export type IlCountyKey =
  'lasalle' | 'kane' | 'winnebago' | 'kankakee' | 'macoupin' | 'logan' | 'lee';

export type IlCountySourceSpec = {
  readonly key: IlCountyKey;
  readonly countyName: string;
  readonly electionPageUrl: string;
  readonly fallbackListUrl: string;
  readonly writeInFallbackUrl?: string;
  readonly format: 'pdf' | 'html' | 'jsonp';
  readonly allowedHosts: readonly string[];
  readonly listAsOf?: string;
};

/** The seven Illinois counties with open April 6, 2027 candidate lists. */
export const IL_COUNTY_2027_SOURCES: readonly IlCountySourceSpec[] = [
  {
    key: 'lasalle',
    countyName: 'LaSalle County',
    electionPageUrl: 'https://www.lasallecountyil.gov/247/Elections-Voting',
    fallbackListUrl: 'https://lasallecountyil.gov/DocumentCenter/View/4247/2027-Candidate-Filings',
    writeInFallbackUrl: 'https://lasallecountyil.gov/DocumentCenter/View/5344',
    format: 'pdf',
    allowedHosts: ['www.lasallecountyil.gov', 'lasallecountyil.gov'],
    listAsOf: '2026-12-17',
  },
  {
    key: 'kane',
    countyName: 'Kane County',
    electionPageUrl: 'https://applications.kanecountyil.gov/ElectionWebsite/en-US/Candidates',
    fallbackListUrl:
      'https://applications.kanecountyil.gov/ElectionWebsite/en-US/Candidates/List/33/NP',
    format: 'html',
    allowedHosts: ['applications.kanecountyil.gov', 'clerk.kanecountyil.gov'],
  },
  {
    key: 'winnebago',
    countyName: 'Winnebago County',
    electionPageUrl: 'https://wincoil.gov/departments/clerks-office/election-information',
    fallbackListUrl: 'https://wincoil.gov/departments/clerks-office/election-information',
    format: 'pdf',
    allowedHosts: ['wincoil.gov', 'www.wincoil.gov'],
    listAsOf: '2026-12-22',
  },
  {
    key: 'kankakee',
    countyName: 'Kankakee County',
    electionPageUrl: 'https://www.kankakeecountyclerk.gov/election-information/',
    fallbackListUrl:
      'https://www.kankakeecountyclerk.gov/wp-content/uploads/School-Board-Filings-as-of-5pm-nov-23.pdf',
    format: 'pdf',
    allowedHosts: ['www.kankakeecountyclerk.gov', 'kankakeecountyclerk.gov'],
    listAsOf: '2026-11-23',
  },
  {
    key: 'macoupin',
    countyName: 'Macoupin County',
    electionPageUrl: 'https://www.macoupinvotes.gov/',
    fallbackListUrl:
      'https://www.macoupinvotes.gov/ce/mobile/seam/resource/rest/sampleballot/getBallot?eid=24&lang=en&callback=cb',
    format: 'jsonp',
    allowedHosts: ['www.macoupinvotes.gov', 'macoupinvotes.gov'],
  },
  {
    key: 'logan',
    countyName: 'Logan County',
    electionPageUrl:
      'https://www.logancountyil.gov/index.php?option=com_content&view=article&id=180:election-information&catid=47:county-clerk&Itemid=544&lang=en',
    fallbackListUrl:
      'https://www.logancountyil.gov/images/Candidate_List_for_School_Board_Filings_-_4-6-27_FINAL.pdf',
    format: 'pdf',
    allowedHosts: ['www.logancountyil.gov', 'logancountyil.gov'],
    listAsOf: '2026-12-03',
  },
  {
    key: 'lee',
    countyName: 'Lee County',
    electionPageUrl: 'https://www.leecountyil.com/207/Election-Information',
    fallbackListUrl: 'https://www.leecountyil.com/DocumentCenter/View/6001/040627Candidate-List',
    format: 'pdf',
    allowedHosts: ['www.leecountyil.com', 'leecountyil.com'],
    listAsOf: '2026-11-23',
  },
];

export const IL_COUNTY_2027_COLUMNS: readonly string[] = [
  'County',
  'SourceUrl',
  'ListDate',
  'OfficeText',
  'UnexpiredTerm',
  'EntryState',
  'CandidateName',
  'WriteIn',
];

const COLUMN = {
  county: 0,
  sourceUrl: 1,
  listDate: 2,
  officeText: 3,
  unexpiredTerm: 4,
  entryState: 5,
  candidateName: 6,
  writeIn: 7,
} as const;

export type IlCountyRawRecord = {
  readonly county: string;
  readonly sourceUrl: string;
  readonly listDate: string;
  readonly officeText: string;
  readonly unexpiredTerm: string;
  readonly entryState: 'candidate' | 'no_candidate';
  readonly candidateName: string;
  readonly writeIn: boolean;
};

export type IlEntryState =
  | { readonly kind: 'candidate'; readonly name: string }
  | { readonly kind: 'no_candidate' }
  | { readonly kind: 'blank' };

const NO_CANDIDATE_PATTERN =
  /^(?:no\s+candidates?(?:\s+filed)?|none\s+filed|no\s+filings?(?:\s+received)?)$/iu;
const BLANK_PATTERN = /^(?:|[-–—_.]+|tbd|pending|n\/a)$/iu;
const UNEXPIRED_PATTERN =
  /\b(unexpired\s+(?:\d+\s*[- ]?year\s+)?term|(?:\d+\s*[- ]?year\s+)?unexpired\s+term)\b/iu;
const STREET_ADDRESS_TAIL =
  /(?:(?:,|\s+[-–—]\s+|\s+)(?:\d{1,6}\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?(?:[A-Za-z0-9.'#]+\s+){1,4}(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Blvd|Boulevard|Cir(?:cle)?|Way|Pl(?:ace)?|Trl|Trail|Pkwy|Parkway|Hwy|Highway|Route|Rt|Terr?(?:ace)?|Loop|Pike)\b.*|P\.?\s*O\.?\s*Box\s+\d+.*|R\.?R\.?\s*\d+.*))$/iu;
const STANDALONE_STREET_ADDRESS =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?(?:[a-z0-9'.-]+\s+){0,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?/giu;
const PO_BOX_INLINE = /\bp\.?\s*o\.?\s*box\s+\d+\b/giu;
const CITY_STATE_ZIP_TAIL = /,?\s+[A-Za-z .'-]+,\s*(?:IL|Illinois)\s+\d{5}(?:-\d{4})?.*$/iu;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PHONE_PATTERN = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu;
/**
 * Illinois municipality/district "St. <Name>" prefixes (e.g. St. Charles CUSD 303, St. Anne CCSD
 * 256, St. George CCSD 258) that can follow a district or term number and otherwise falsely match
 * the personal-data street regex (`\d+ ... St.`). Never matches when followed by a street suffix
 * such as `St. Charles Rd`.
 */
const IL_SAINT_PLACE_RE =
  /\bSt\.?\s+(Anne|Augustine|Charles|Clair|David|Elmo|Francisville|George|Jacob|Johns|Joseph|Libory|Marie|Peter)\b(?!\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Blvd|Boulevard|Cir(?:cle)?|Way|Pl(?:ace)?|Trl|Trail|Pkwy|Parkway|Hwy|Highway|Terr?(?:ace)?|Loop|Pike)\b)/giu;
const OFFICE_HEADING_PATTERN =
  /\b(?:board of education|school district|cusd|ccsd|chsd|hsd|township|city of|village of|park district|library district|fire protection district|community college|mayor|alderman|alderperson|trustee|clerk|treasurer|commissioner|supervisor|assessor|highway commissioner|collector|council)\b/iu;
const NOISE_LINE_PATTERN =
  /^(?:page\s+\d+(?:\s+of\s+\d+)?|consolidated\s+election|april\s+6,?\s+2027|candidate\s+list|candidate\s+filings|official\s+list|unofficial\s+list|as\s+of\s+|vote\s+for\s+\d+|full\s+\d+-year\s+term|office\s+candidate|name\s+address|printed\s+on)/iu;

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

/**
 * Strips street addresses, PO boxes, city/state/ZIP tails, emails, and phone numbers in memory
 * so personal contact data from county PDFs is never written to snapshots or rows.
 */
export function stripIlPersonalData(raw: string): string {
  let out = raw.replace(EMAIL_PATTERN, '').replace(PHONE_PATTERN, '');
  out = out.replace(STREET_ADDRESS_TAIL, '');
  out = out.replace(CITY_STATE_ZIP_TAIL, '');
  // Drop tab- or multi-space-separated address columns when present after a candidate name.
  const segments = out
    .split(/\t|\s{3,}/u)
    .map(clean)
    .filter((segment) => segment !== '' && !looksPersonal(segment));
  const candidate = clean(segments[0] ?? out)
    .replace(/[,;|]+$/u, '')
    .trim();
  if (looksPersonal(candidate)) {
    return clean(
      candidate
        .replace(PO_BOX_INLINE, '')
        .replace(STANDALONE_STREET_ADDRESS, '')
        .replace(CITY_STATE_ZIP_TAIL, ''),
    )
      .replace(/[,;|]+$/u, '')
      .trim();
  }
  return candidate;
}

/**
 * Sanitizes an Illinois county office heading so embedded district office addresses, PO boxes,
 * phones, or emails are never persisted, and expands Illinois "St. <Place>" prefixes (such as
 * St. Charles, St. Anne, St. George) so district numbers preceding "St." never trip the
 * personal-data street guard.
 */
export function sanitizeIlOfficeText(raw: string): string {
  let out = clean(raw).replace(IL_SAINT_PLACE_RE, 'Saint $1');
  out = out.replace(EMAIL_PATTERN, '').replace(PHONE_PATTERN, '');
  out = out.replace(STREET_ADDRESS_TAIL, '');
  out = out.replace(PO_BOX_INLINE, '');
  out = out.replace(STANDALONE_STREET_ADDRESS, '');
  out = out.replace(CITY_STATE_ZIP_TAIL, '');
  out = out.replace(/\(\s*\)/gu, '');
  return clean(out)
    .replace(/^[-–—,:;|]+|[-–—,:;|]+$/gu, '')
    .trim();
}

/** True when a raw PDF line is a standalone street address, PO box, phone, or email line (with no candidate name). */
function isStandaloneAddressOrContactLine(raw: string): boolean {
  const trimmed = clean(raw);
  if (trimmed === '') return false;
  if (/^(?:\d{1,6}\s+|P\.?\s*O\.?\s*Box\s+\d+|R\.?R\.?\s*\d+)/iu.test(trimmed)) {
    return looksPersonal(trimmed) || CITY_STATE_ZIP_TAIL.test(trimmed);
  }
  const normalized = trimmed.replace(IL_SAINT_PLACE_RE, 'Saint $1');
  if (!looksPersonal(normalized)) return false;
  return stripIlPersonalData(normalized) === '';
}

/** Extracts an unexpired-term qualifier from a contest heading or row, or null for regular terms. */
export function extractUnexpiredTermQualifier(text: string): string | null {
  const match = UNEXPIRED_PATTERN.exec(clean(text));
  return match?.[1] === undefined ? null : clean(match[1]);
}

/**
 * Classifies one candidate cell into its three states:
 * - `no_candidate`: explicit "NO CANDIDATE" printed by the county clerk
 * - `blank`: blank/empty slot (not known yet — never treated as no_candidate)
 * - `candidate`: a cleaned full candidate name (single-token surnames are rejected as blank)
 */
export function parseIlThreeStateEntry(raw: string): IlEntryState {
  const trimmed = clean(raw);
  if (BLANK_PATTERN.test(trimmed)) {
    return { kind: 'blank' };
  }
  if (NO_CANDIDATE_PATTERN.test(trimmed)) {
    return { kind: 'no_candidate' };
  }
  const stripped = stripIlPersonalData(trimmed);
  if (stripped === '' || BLANK_PATTERN.test(stripped)) {
    return { kind: 'blank' };
  }
  if (NO_CANDIDATE_PATTERN.test(stripped)) {
    return { kind: 'no_candidate' };
  }
  if (looksPersonal(stripped)) {
    return { kind: 'blank' };
  }
  // Reject surname-only rows (must have at least two name tokens).
  if (stripped.split(/\s+/u).filter(Boolean).length < 2) {
    return { kind: 'blank' };
  }
  return { kind: 'candidate', name: stripped };
}

function formatOfficeWithUnexpired(officeText: string, unexpiredTerm: string | null): string {
  const base = clean(officeText);
  if (unexpiredTerm === null || unexpiredTerm === '') {
    return base;
  }
  if (UNEXPIRED_PATTERN.test(base)) {
    return base;
  }
  return `${base} (${unexpiredTerm})`;
}

/** Follows links on a county election page matching `matcher` and restricted to `allowedHosts`. */
export function discoverCountyLinks(
  html: string,
  pageUrl: string,
  allowedHosts: readonly string[],
  matcher: (linkText: string, resolvedUrl: URL) => boolean,
): string[] {
  const $ = load(html);
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  const found = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (!allowed.has(resolved.hostname.toLowerCase())) {
      continue;
    }
    const text = clean($(el).text());
    if (matcher(text, resolved)) {
      found.add(resolved.href);
    }
  }
  return [...found].sort(byteOrder);
}

/** Discovers the LaSalle 2027 candidate list PDF and optional write-in PDF from the election page. */
export function discoverLaSalleLinks(
  html: string,
  spec: IlCountySourceSpec,
): { readonly mainUrl: string; readonly writeInUrl: string | null } {
  const mainMatches = discoverCountyLinks(
    html,
    spec.electionPageUrl,
    spec.allowedHosts,
    (text, url) =>
      /2027/u.test(`${text} ${url.pathname}`) &&
      /candidate|filing/iu.test(`${text} ${url.pathname}`) &&
      !/write[\s-]?in/iu.test(`${text} ${url.pathname}`),
  );
  const writeInMatches = discoverCountyLinks(
    html,
    spec.electionPageUrl,
    spec.allowedHosts,
    (text, url) =>
      /2027/u.test(`${text} ${url.pathname}`) && /write[\s-]?in/iu.test(`${text} ${url.pathname}`),
  );
  return {
    mainUrl: mainMatches[0] ?? spec.fallbackListUrl,
    writeInUrl: writeInMatches[0] ?? spec.writeInFallbackUrl ?? null,
  };
}

/** Discovers the Kane County April 6, 2027 candidate list URL (`/Candidates/List/<id>/NP`). */
export function discoverKaneListUrl(html: string, spec: IlCountySourceSpec): string {
  const matches = discoverCountyLinks(
    html,
    spec.electionPageUrl,
    spec.allowedHosts,
    (text, url) =>
      /\/Candidates\/List\/\d+\/NP/iu.test(url.pathname) &&
      (/2027|consolidated|april/iu.test(text) || url.pathname.includes('/33/')),
  );
  return matches[0] ?? spec.fallbackListUrl;
}

/** Discovers the Winnebago County `"April 6, 2027 Candidates"` PDF link from the election page. */
export function discoverWinnebagoPdfUrl(html: string, spec: IlCountySourceSpec): string | null {
  const matches = discoverCountyLinks(
    html,
    spec.electionPageUrl,
    spec.allowedHosts,
    (text, url) =>
      /april\s+6,?\s+2027/iu.test(text) &&
      /candidate/iu.test(text) &&
      /\.pdf$/iu.test(url.pathname),
  );
  if (matches[0] !== undefined) {
    return matches[0];
  }
  const fallbackMatches = discoverCountyLinks(
    html,
    spec.electionPageUrl,
    spec.allowedHosts,
    (text, url) =>
      /2027/u.test(`${text} ${url.pathname}`) &&
      /candidate/iu.test(`${text} ${url.pathname}`) &&
      /\.pdf$/iu.test(url.pathname),
  );
  return fallbackMatches[0] ?? null;
}

/**
 * Parses text extracted from an Illinois county candidate-filing PDF (LaSalle, Winnebago,
 * Kankakee, Logan, Lee) into normalized records while stripping personal data in memory.
 */
export function parseIlCountyCandidateText(
  text: string,
  meta: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly listDate: string;
    readonly writeIn?: boolean;
  },
): IlCountyRawRecord[] {
  const records: IlCountyRawRecord[] = [];
  let currentOffice = '';
  let currentUnexpired: string | null = null;
  for (const rawLine of text.split(/\r?\n/u)) {
    const trimmed = clean(rawLine);
    if (trimmed === '' || NOISE_LINE_PATTERN.test(trimmed)) {
      continue;
    }
    if (isStandaloneAddressOrContactLine(trimmed)) {
      continue;
    }
    const inlineUnexpired = extractUnexpiredTermQualifier(trimmed);
    if (
      OFFICE_HEADING_PATTERN.test(trimmed) &&
      !NO_CANDIDATE_PATTERN.test(trimmed) &&
      !trimmed.includes('\t')
    ) {
      const sanitizedOffice = sanitizeIlOfficeText(trimmed);
      if (sanitizedOffice !== '' && !looksPersonal(sanitizedOffice)) {
        currentOffice = sanitizedOffice;
        currentUnexpired = inlineUnexpired;
      }
      continue;
    }
    if (
      inlineUnexpired !== null &&
      currentOffice !== '' &&
      trimmed.toLowerCase().includes('term')
    ) {
      currentUnexpired = inlineUnexpired;
      continue;
    }
    if (currentOffice === '') {
      continue;
    }
    const state = parseIlThreeStateEntry(rawLine);
    if (state.kind === 'blank') {
      continue;
    }
    const officeText = formatOfficeWithUnexpired(currentOffice, currentUnexpired);
    records.push({
      county: meta.county,
      sourceUrl: meta.sourceUrl,
      listDate: meta.listDate,
      officeText,
      unexpiredTerm: currentUnexpired ?? '',
      entryState: state.kind,
      candidateName: state.kind === 'candidate' ? state.name : '',
      writeIn: meta.writeIn === true,
    });
  }
  return records;
}

/**
 * Parses the Kane County candidate HTML list page (`.../Candidates/List/<id>/NP`) into normalized
 * records preserving explicit `NO CANDIDATE` markers and unexpired-term qualifiers.
 */
export function parseKaneCandidatesHtml(
  html: string,
  meta: { readonly sourceUrl: string; readonly listDate: string },
): IlCountyRawRecord[] {
  const $ = load(html);
  const records: IlCountyRawRecord[] = [];

  // Structured table rows: Contest/Office + Candidate Name (optional term column).
  for (const table of $('table').toArray()) {
    let currentOffice = '';
    let currentUnexpired: string | null = null;
    for (const row of $(table).find('tr').toArray()) {
      const ths = $(row).find('th').toArray();
      const tds = $(row).find('td').toArray();
      if (ths.length === 1 && tds.length === 0) {
        const heading = clean($(ths[0]).text());
        if (heading !== '' && !NOISE_LINE_PATTERN.test(heading)) {
          currentOffice = heading;
          currentUnexpired = extractUnexpiredTermQualifier(heading);
        }
        continue;
      }
      if (tds.length === 1) {
        const text = clean($(tds[0]).text());
        if (OFFICE_HEADING_PATTERN.test(text) && !NO_CANDIDATE_PATTERN.test(text)) {
          currentOffice = text;
          currentUnexpired = extractUnexpiredTermQualifier(text);
        } else if (currentOffice !== '') {
          const state = parseIlThreeStateEntry(text);
          if (state.kind !== 'blank') {
            records.push({
              county: 'Kane County',
              sourceUrl: meta.sourceUrl,
              listDate: meta.listDate,
              officeText: formatOfficeWithUnexpired(currentOffice, currentUnexpired),
              unexpiredTerm: currentUnexpired ?? '',
              entryState: state.kind,
              candidateName: state.kind === 'candidate' ? state.name : '',
              writeIn: false,
            });
          }
        }
        continue;
      }
      if (tds.length >= 2) {
        const first = clean($(tds[0]).text());
        const second = clean($(tds[1]).text());
        const third = tds.length >= 3 ? clean($(tds[2]).text()) : '';
        const office = first !== '' ? first : currentOffice;
        if (office === '') continue;
        currentOffice = office;
        const unexpired =
          extractUnexpiredTermQualifier(office) ?? extractUnexpiredTermQualifier(third);
        const state = parseIlThreeStateEntry(second);
        if (state.kind === 'blank') continue;
        records.push({
          county: 'Kane County',
          sourceUrl: meta.sourceUrl,
          listDate: meta.listDate,
          officeText: formatOfficeWithUnexpired(office, unexpired),
          unexpiredTerm: unexpired ?? '',
          entryState: state.kind,
          candidateName: state.kind === 'candidate' ? state.name : '',
          writeIn: false,
        });
      }
    }
  }

  // Fallback heading + list layout if no table rows matched.
  if (records.length === 0) {
    let currentOffice = '';
    let currentUnexpired: string | null = null;
    for (const el of $('h2,h3,h4,li').toArray()) {
      const tag = el.tagName.toLowerCase();
      const text = clean($(el).text());
      if (text === '') continue;
      if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
        currentOffice = text;
        currentUnexpired = extractUnexpiredTermQualifier(text);
      } else if (currentOffice !== '') {
        const state = parseIlThreeStateEntry(text);
        if (state.kind === 'blank') continue;
        records.push({
          county: 'Kane County',
          sourceUrl: meta.sourceUrl,
          listDate: meta.listDate,
          officeText: formatOfficeWithUnexpired(currentOffice, currentUnexpired),
          unexpiredTerm: currentUnexpired ?? '',
          entryState: state.kind,
          candidateName: state.kind === 'candidate' ? state.name : '',
          writeIn: false,
        });
      }
    }
  }
  return records;
}

/**
 * Parses the Macoupin County JSONP/JSON sample ballot feed (`getBallot?eid=24&callback=cb`) into
 * normalized candidate and explicit no-candidate records.
 */
export function parseMacoupinBallotFeed(
  rawBody: string,
  meta: { readonly sourceUrl: string; readonly listDate: string },
): IlCountyRawRecord[] {
  const trimmed = rawBody.trim();
  const unwrapped = /^[A-Za-z_$][A-Za-z0-9_$]*\(([\s\S]*)\);?$/u.exec(trimmed)?.[1] ?? trimmed;
  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapped) as unknown;
  } catch {
    throw new FilingFormatError('Macoupin ballot feed is not valid JSON or JSONP');
  }
  const stringField = (rec: Record<string, unknown>, keys: readonly string[]): string => {
    for (const key of keys) {
      const value = rec[key];
      if (typeof value === 'string' && value.trim() !== '') {
        return value;
      }
    }
    return '';
  };
  const records: IlCountyRawRecord[] = [];
  const visitContest = (contest: Record<string, unknown>): void => {
    const title = clean(stringField(contest, ['title', 'name', 'office', 'contestName']));
    if (title === '') return;
    const subtitle = clean(stringField(contest, ['subtitle', 'term']));
    const unexpired =
      extractUnexpiredTermQualifier(title) ?? extractUnexpiredTermQualifier(subtitle);
    const officeText = formatOfficeWithUnexpired(title, unexpired);
    const candidates = contest['candidates'] ?? contest['choices'] ?? contest['entries'];
    if (!Array.isArray(candidates)) return;
    for (const item of candidates) {
      const rawName =
        typeof item === 'string'
          ? item
          : item !== null && typeof item === 'object'
            ? stringField(item as Record<string, unknown>, ['name', 'ballotName', 'candidateName'])
            : '';
      const state = parseIlThreeStateEntry(rawName);
      if (state.kind === 'blank') continue;
      records.push({
        county: 'Macoupin County',
        sourceUrl: meta.sourceUrl,
        listDate: meta.listDate,
        officeText,
        unexpiredTerm: unexpired ?? '',
        entryState: state.kind,
        candidateName: state.kind === 'candidate' ? state.name : '',
        writeIn: false,
      });
    }
  };
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    const rec = node as Record<string, unknown>;
    if (Array.isArray(rec['candidates']) || Array.isArray(rec['choices'])) {
      visitContest(rec);
    }
    for (const key of ['contests', 'races', 'ballots', 'ballot', 'data', 'items']) {
      if (rec[key] !== undefined) walk(rec[key]);
    }
  };
  walk(parsed);
  return records;
}

/** Serializes normalized 7-county records into one deterministic CSV snapshot body. */
export function combineIlCounty2027Records(records: readonly IlCountyRawRecord[]): Uint8Array {
  const sorted = [...records].sort(
    (a, b) =>
      byteOrder(a.county, b.county) ||
      byteOrder(a.officeText, b.officeText) ||
      byteOrder(a.entryState, b.entryState) ||
      byteOrder(a.candidateName, b.candidateName),
  );
  const lines = [IL_COUNTY_2027_COLUMNS.map(quoted).join(',')];
  for (const r of sorted) {
    lines.push(
      [
        r.county,
        r.sourceUrl,
        r.listDate,
        r.officeText,
        r.unexpiredTerm,
        r.entryState,
        r.candidateName,
        r.writeIn ? 'Y' : '',
      ]
        .map(quoted)
        .join(','),
    );
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

export type IlCounty2027ParseResult = ParseResult & {
  /** Contests explicitly marked `NO CANDIDATE` by the administering county clerk. */
  readonly noCandidateContests: readonly {
    readonly county: string;
    readonly officeText: string;
    readonly sourceUrl: string;
  }[];
};

/** Pure: parses the combined 7-county CSV snapshot into allow-listed filing rows and explicit no-candidate contests. */
export function parseIlCounty2027(raw: Uint8Array): IlCounty2027ParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is an HTML page, not the combined Illinois county CSV');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== IL_COUNTY_2027_COLUMNS.length ||
    header.some((col, idx) => col.trim() !== IL_COUNTY_2027_COLUMNS[idx])
  ) {
    throw new FilingFormatError('the header does not match the Illinois county 2027 CSV columns');
  }

  const rows: ParsedFiling[] = [];
  const noCandidateContests: { county: string; officeText: string; sourceUrl: string }[] = [];
  const seen = new Map<string, string>();
  const seenNoCandidate = new Set<string>();
  let errors = 0;

  for (const record of data) {
    if (record.length !== IL_COUNTY_2027_COLUMNS.length) {
      errors += 1;
      continue;
    }
    const county = clean(record[COLUMN.county]);
    const sourceUrlRaw = clean(record[COLUMN.sourceUrl]);
    const officeText = sanitizeIlOfficeText(clean(record[COLUMN.officeText]));
    const entryState = clean(record[COLUMN.entryState]);
    const candidateName = stripIlPersonalData(clean(record[COLUMN.candidateName]));
    const writeIn = clean(record[COLUMN.writeIn]).toUpperCase() === 'Y';

    let sourceUrl: string;
    try {
      sourceUrl = new URL(sourceUrlRaw).href;
    } catch {
      errors += 1;
      continue;
    }
    if (looksPersonal(sourceUrl)) {
      const fallback = IL_COUNTY_2027_SOURCES.find((s) => s.countyName === county);
      if (fallback !== undefined && !looksPersonal(fallback.electionPageUrl)) {
        sourceUrl = fallback.electionPageUrl;
      } else {
        errors += 1;
        continue;
      }
    }
    if (county === '' || officeText === '' || looksPersonal(officeText)) {
      errors += 1;
      continue;
    }
    if (entryState === 'no_candidate') {
      const noCandKey = `${county}|${officeText}`;
      if (!seenNoCandidate.has(noCandKey)) {
        seenNoCandidate.add(noCandKey);
        noCandidateContests.push({ county, officeText, sourceUrl });
      }
      continue;
    }
    if (entryState !== 'candidate' || candidateName === '' || looksPersonal(candidateName)) {
      errors += 1;
      continue;
    }
    const status: CandidacyStatusFromFiling = writeIn ? 'qualified' : 'filed';
    const row: AllowedFilingRow = {
      name: candidateName,
      ...nameParts(candidateName, 'first_last'),
      office_text: officeText,
      district_text: null,
      jurisdiction_text: county,
      party: null,
      filed_on: null,
      status,
      election_date: IL_CONSOLIDATED_2027_DATE,
      source_url: sourceUrl,
    };
    const key = filingKey({
      state: IL_STATE,
      source: IL_COUNTY_2027_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (
      looksPersonal(key) ||
      Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))
    ) {
      errors += 1;
      continue;
    }
    const plain = JSON.stringify({ row, electionKind: 'general', officeHint: null });
    const before = seen.get(key);
    if (before !== undefined) {
      if (before !== plain) {
        errors += 1;
      }
      continue;
    }
    seen.set(key, plain);
    rows.push({
      row,
      electionKind: 'general',
      officeHint: null,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [],
    noCandidateContests,
  };
}

function mapIlRefusal(
  answer: Exclude<Awaited<ReturnType<typeof readInMemory>>, { readonly kind: 'read' }>,
): FilingFetchError {
  if (answer.kind === 'challenge') return new FilingFetchError('challenge');
  if (answer.kind === 'disallowed') return new FilingFetchError('disallowed');
  if (answer.kind === 'error' && answer.status === 403) return new FilingFetchError('disallowed');
  return new FilingFetchError('fetch_failed');
}

async function fetchOneCounty(
  ctx: AdapterContext,
  spec: IlCountySourceSpec,
): Promise<{ readonly records: IlCountyRawRecord[]; readonly urls: string[] }> {
  const listDate = spec.listAsOf ?? ctx.run.today;
  const urls: string[] = [];

  if (spec.key === 'macoupin') {
    const answer = await readInMemory(
      ctx.run.fetcher,
      {
        url: spec.fallbackListUrl,
        class: 'adapter',
        method: 'GET',
        state: IL_STATE,
        purpose: `snapshot:${IL_COUNTY_2027_SOURCE_ID}`,
      },
      JSON_MAX_BYTES,
    );
    if (answer.kind !== 'read') throw mapIlRefusal(answer);
    urls.push(spec.fallbackListUrl);
    const body = Buffer.from(answer.bytes).toString('utf8');
    return {
      records: parseMacoupinBallotFeed(body, { sourceUrl: spec.fallbackListUrl, listDate }),
      urls,
    };
  }

  if (spec.key === 'kane') {
    let targetUrl = spec.fallbackListUrl;
    const index = await readInMemory(
      ctx.run.fetcher,
      {
        url: spec.electionPageUrl,
        class: 'adapter',
        method: 'GET',
        state: IL_STATE,
        purpose: `snapshot:${IL_COUNTY_2027_SOURCE_ID}`,
      },
      PAGE_MAX_BYTES,
    );
    if (index.kind === 'read') {
      urls.push(spec.electionPageUrl);
      targetUrl = discoverKaneListUrl(Buffer.from(index.bytes).toString('utf8'), spec);
    }
    const listPage = await readInMemory(
      ctx.run.fetcher,
      {
        url: targetUrl,
        class: 'adapter',
        method: 'GET',
        state: IL_STATE,
        purpose: `snapshot:${IL_COUNTY_2027_SOURCE_ID}`,
      },
      PAGE_MAX_BYTES,
    );
    if (listPage.kind !== 'read') throw mapIlRefusal(listPage);
    urls.push(targetUrl);
    return {
      records: parseKaneCandidatesHtml(Buffer.from(listPage.bytes).toString('utf8'), {
        sourceUrl: targetUrl,
        listDate,
      }),
      urls,
    };
  }

  // PDF counties: LaSalle, Winnebago, Kankakee, Logan, Lee.
  const pdfTargets: { readonly url: string; readonly writeIn: boolean }[] = [];
  if (spec.key === 'lasalle' || spec.key === 'winnebago') {
    const page = await readInMemory(
      ctx.run.fetcher,
      {
        url: spec.electionPageUrl,
        class: 'adapter',
        method: 'GET',
        state: IL_STATE,
        purpose: `snapshot:${IL_COUNTY_2027_SOURCE_ID}`,
      },
      PAGE_MAX_BYTES,
    );
    if (page.kind !== 'read') throw mapIlRefusal(page);
    urls.push(spec.electionPageUrl);
    const html = Buffer.from(page.bytes).toString('utf8');
    if (spec.key === 'lasalle') {
      const links = discoverLaSalleLinks(html, spec);
      pdfTargets.push({ url: links.mainUrl, writeIn: false });
      if (links.writeInUrl !== null) {
        pdfTargets.push({ url: links.writeInUrl, writeIn: true });
      }
    } else {
      const pdfUrl = discoverWinnebagoPdfUrl(html, spec);
      if (pdfUrl === null) {
        throw new FilingFetchError('fetch_failed', 'no Winnebago April 2027 PDF link found');
      }
      pdfTargets.push({ url: pdfUrl, writeIn: false });
    }
  } else {
    pdfTargets.push({ url: spec.fallbackListUrl, writeIn: false });
  }

  const allRecords: IlCountyRawRecord[] = [];
  for (const target of pdfTargets) {
    const pdf = await readInMemory(
      ctx.run.fetcher,
      {
        url: target.url,
        class: 'adapter',
        method: 'GET',
        state: IL_STATE,
        purpose: `snapshot:${IL_COUNTY_2027_SOURCE_ID}`,
      },
      PDF_MAX_BYTES,
    );
    if (pdf.kind !== 'read') {
      if (target.writeIn) continue;
      throw mapIlRefusal(pdf);
    }
    urls.push(target.url);
    let text: string;
    try {
      ({ text } = await extractPdfText(pdf.bytes));
    } catch (error) {
      if (error instanceof PdfUnreadable) {
        throw new FilingFetchError('fetch_failed', `unreadable PDF for ${spec.countyName}`);
      }
      throw error;
    }
    allRecords.push(
      ...parseIlCountyCandidateText(text, {
        county: spec.countyName,
        sourceUrl: target.url,
        listDate,
        writeIn: target.writeIn,
      }),
    );
  }
  return { records: allRecords, urls };
}

/**
 * Fetches all seven open Illinois county April 6, 2027 candidate lists independently, strips any
 * personal contact details in memory, combines into one CSV snapshot, and stores it in the bucket.
 */
export async function fetchIlCounty2027(ctx: AdapterContext): Promise<RawSnapshot> {
  const records: IlCountyRawRecord[] = [];
  const fetchedUrls: string[] = [];
  let succeededCounties = 0;
  let lastError: FilingFetchError | null = null;

  for (const spec of IL_COUNTY_2027_SOURCES) {
    try {
      const one = await fetchOneCounty(ctx, spec);
      succeededCounties += 1;
      records.push(...one.records);
      fetchedUrls.push(...one.urls);
    } catch (error) {
      if (error instanceof FilingFetchError) {
        lastError = error;
        continue;
      }
      throw error;
    }
  }

  if (succeededCounties === 0) {
    throw lastError ?? new FilingFetchError('fetch_failed', 'no Illinois county list was readable');
  }

  const body = combineIlCounty2027Records(records);
  return putRawSnapshot(ctx.run.bucket, {
    state: IL_STATE,
    source: IL_COUNTY_2027_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url:
      IL_COUNTY_2027_SOURCES[0]?.electionPageUrl ??
      'https://www.lasallecountyil.gov/247/Elections-Voting',
    status: 200,
    parts: [...new Set(fetchedUrls)].sort(byteOrder),
  });
}

/** The Illinois 7-county April 6, 2027 consolidated election candidate filings adapter. */
export const ilCounty2027: FilingAdapter = {
  id: IL_COUNTY_2027_SOURCE_ID,
  state: IL_STATE,
  class: 'fragmented',
  conditional: false,
  coversLocalOffices: true,
  fetch: fetchIlCounty2027,
  parse: parseIlCounty2027,
};

export {
  IL_GENERAL_2027_DATE,
  IL_PRIMARY_2027_DATE,
  classifyDeKalbAttachment,
  parseDeKalbSpatialRequirements,
  parseIlSectionedWriteInSheet,
  parseIlSpecimenBallotChoices,
  trackIlAttachmentEdition,
  validateSequentialSigPair,
  type DeKalbAttachmentClassification,
  type DeKalbRequirementCategory,
  type DeKalbRequirementRow,
  type IlAttachmentEditionRecord,
  type IlBallotChoiceRef,
  type IlEmptyWriteInSection,
  type IlQuarantinedDateSection,
  type IlSectionedWriteInParseResult,
  type PdfGlyphToken,
  type SequentialPairValidation,
} from './attachments.ts';
