// Kentucky sitting elected county officials from the Kentucky Association of Counties (KACo)
// County Officials Directory (`www.kaco.org/county-information/county-officials-directory/`).
// Covers all 120 Kentucky counties across constitutional and statutory elected county offices
// (County Judge/Executive, County Sheriff, County Clerk, County Attorney, Commonwealth's Attorney,
// Circuit Court Clerk, County Coroner, County Jailer, Property Valuation Administrator, County
// Magistrate, and County Commissioner).
//
// Reads only the county heading, official name, and office title from each card; street addresses,
// cities, ZIP codes, and phone numbers are ignored at parse and every row passes `cleanRows`.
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
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ky-kaco-officials'] as const;

export const KY_KACO_DIRECTORY_URL =
  'https://www.kaco.org/county-information/county-officials-directory/?coId=All&title=All';
export const KY_KACO_PAGE_URL =
  'https://www.kaco.org/county-information/county-officials-directory/';
export const KY_COUNTY_COUNT = 120;

export const KY_KACO_OFFICIALS: DirectorySource = {
  key: 'ky-kaco-officials',
  state: 'KY',
  name: 'Kentucky Association of Counties County Officials Directory',
  publisher: 'Kentucky Association of Counties (KACo)',
  url: KY_KACO_DIRECTORY_URL,
  hosts: ['www.kaco.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: KY_KACO_PAGE_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Public statewide directory of sitting elected county officials across all 120 Kentucky counties. Street addresses and phone numbers are dropped at parse.',
};

const MAX_BYTES = 6_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|to\s+be\s+determined|no\s+listing|n\/a)\b/iu;

const HONORIFIC_PREFIX = /^(?:hon\.?|honorable|judge|sheriff|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu;

const IsoDateSchema = z.iso.date();

type KyOfficeSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
};

const KY_OFFICE_MAP: Readonly<Record<string, KyOfficeSpec>> = Object.freeze({
  'county sheriff': { officeTitle: 'Sheriff', bodyName: null },
  'county judge/executive': { officeTitle: 'Judge/Executive', bodyName: null },
  'county clerk': { officeTitle: 'Clerk', bodyName: null },
  'county attorney': { officeTitle: 'Attorney', bodyName: null },
  'circuit court clerk': { officeTitle: 'Circuit Court Clerk', bodyName: null },
  'county coroner': { officeTitle: 'Coroner', bodyName: null },
  'county jailer': { officeTitle: 'Jailer', bodyName: null },
  'county pva': { officeTitle: 'Property Valuation Administrator', bodyName: null },
  'commonwealth attorney': { officeTitle: "Commonwealth's Attorney", bodyName: null },
  'county magistrate': { officeTitle: 'Magistrate', bodyName: 'Fiscal Court' },
  'county commissioner': { officeTitle: 'Commissioner', bodyName: 'Fiscal Court' },
});

const SPECIAL_KY_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  MCCRACKEN: 'McCracken',
  MCCREARY: 'McCreary',
  MCLEAN: 'McLean',
  LARUE: 'LaRue',
});

/** Normalizes a Kentucky county heading into canonical `<Name> County` form. */
export function normalizeKyCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(cleaned)) return null;
  const special = SPECIAL_KY_COUNTIES[cleaned.toUpperCase()];
  if (special !== undefined) return `${special} County`;
  return `${cleaned} County`;
}

/** Statutory Kentucky Judicial Circuit by county name (KRS 23A.020), matching template titles. */
const KY_COUNTY_TO_JUDICIAL_CIRCUIT: Readonly<Record<string, string>> = Object.freeze({
  ballard: 'First Judicial Circuit',
  carlisle: 'First Judicial Circuit',
  fulton: 'First Judicial Circuit',
  hickman: 'First Judicial Circuit',
  mccracken: 'Second Judicial Circuit',
  christian: 'Third Judicial Circuit',
  hopkins: 'Fourth Judicial Circuit',
  crittenden: 'Fifth Judicial Circuit',
  union: 'Fifth Judicial Circuit',
  webster: 'Fifth Judicial Circuit',
  daviess: 'Sixth Judicial Circuit',
  logan: 'Seventh Judicial Circuit',
  todd: 'Seventh Judicial Circuit',
  edmonson: 'Eighth Judicial Circuit',
  warren: 'Eighth Judicial Circuit',
  hardin: 'Ninth Judicial Circuit',
  hart: 'Tenth Judicial Circuit',
  larue: 'Tenth Judicial Circuit',
  nelson: 'Tenth Judicial Circuit',
  green: 'Eleventh Judicial Circuit',
  marion: 'Eleventh Judicial Circuit',
  taylor: 'Eleventh Judicial Circuit',
  washington: 'Eleventh Judicial Circuit',
  henry: 'Twelfth Judicial Circuit',
  oldham: 'Twelfth Judicial Circuit',
  trimble: 'Twelfth Judicial Circuit',
  garrard: 'Thirteenth Judicial Circuit',
  jessamine: 'Thirteenth Judicial Circuit',
  bourbon: 'Fourteenth Judicial Circuit',
  scott: 'Fourteenth Judicial Circuit',
  woodford: 'Fourteenth Judicial Circuit',
  carroll: 'Fifteenth Judicial Circuit',
  grant: 'Fifteenth Judicial Circuit',
  owen: 'Fifteenth Judicial Circuit',
  kenton: 'Sixteenth Judicial Circuit',
  campbell: 'Seventeenth Judicial Circuit',
  harrison: 'Eighteenth Judicial Circuit',
  nicholas: 'Eighteenth Judicial Circuit',
  pendleton: 'Eighteenth Judicial Circuit',
  robertson: 'Eighteenth Judicial Circuit',
  bracken: 'Nineteenth Judicial Circuit',
  fleming: 'Nineteenth Judicial Circuit',
  mason: 'Nineteenth Judicial Circuit',
  greenup: 'Twentieth Judicial Circuit',
  lewis: 'Twentieth Judicial Circuit',
  bath: 'Twenty-first Judicial Circuit',
  menifee: 'Twenty-first Judicial Circuit',
  montgomery: 'Twenty-first Judicial Circuit',
  rowan: 'Twenty-first Judicial Circuit',
  fayette: 'Twenty-second Judicial Circuit',
  estill: 'Twenty-third Judicial Circuit',
  lee: 'Twenty-third Judicial Circuit',
  owsley: 'Twenty-third Judicial Circuit',
  lawrence: 'Twenty-fourth Judicial Circuit',
  johnson: 'Twenty-fourth Judicial Circuit',
  martin: 'Twenty-fourth Judicial Circuit',
  clark: 'Twenty-fifth Judicial Circuit',
  madison: 'Twenty-fifth Judicial Circuit',
  harlan: 'Twenty-sixth Judicial Circuit',
  knox: 'Twenty-seventh Judicial Circuit',
  laurel: 'Twenty-seventh Judicial Circuit',
  lincoln: 'Twenty-eighth Judicial Circuit',
  pulaski: 'Twenty-eighth Judicial Circuit',
  rockcastle: 'Twenty-eighth Judicial Circuit',
  adair: 'Twenty-ninth Judicial Circuit',
  casey: 'Twenty-ninth Judicial Circuit',
  jefferson: 'Thirtieth Judicial Circuit',
  floyd: 'Thirty-first Judicial Circuit',
  boyd: 'Thirty-second Judicial Circuit',
  perry: 'Thirty-third Judicial Circuit',
  whitley: 'Thirty-fourth Judicial Circuit',
  mccreary: 'Thirty-fourth Judicial Circuit',
  pike: 'Thirty-fifth Judicial Circuit',
  magoffin: 'Thirty-sixth Judicial Circuit',
  knott: 'Thirty-sixth Judicial Circuit',
  carter: 'Thirty-seventh Judicial Circuit',
  elliott: 'Thirty-seventh Judicial Circuit',
  morgan: 'Thirty-seventh Judicial Circuit',
  butler: 'Thirty-eighth Judicial Circuit',
  ohio: 'Thirty-eighth Judicial Circuit',
  hancock: 'Thirty-eighth Judicial Circuit',
  breathitt: 'Thirty-ninth Judicial Circuit',
  wolfe: 'Thirty-ninth Judicial Circuit',
  powell: 'Thirty-ninth Judicial Circuit',
  clinton: 'Fortieth Judicial Circuit',
  cumberland: 'Fortieth Judicial Circuit',
  monroe: 'Fortieth Judicial Circuit',
  clay: 'Forty-first Judicial Circuit',
  jackson: 'Forty-first Judicial Circuit',
  leslie: 'Forty-first Judicial Circuit',
  calloway: 'Forty-second Judicial Circuit',
  marshall: 'Forty-second Judicial Circuit',
  barren: 'Forty-third Judicial Circuit',
  metcalfe: 'Forty-third Judicial Circuit',
  bell: 'Forty-fourth Judicial Circuit',
  muhlenberg: 'Forty-fifth Judicial Circuit',
  mclean: 'Forty-fifth Judicial Circuit',
  breckinridge: 'Forty-sixth Judicial Circuit',
  grayson: 'Forty-sixth Judicial Circuit',
  meade: 'Forty-sixth Judicial Circuit',
  letcher: 'Forty-seventh Judicial Circuit',
  franklin: 'Forty-eighth Judicial Circuit',
  allen: 'Forty-ninth Judicial Circuit',
  simpson: 'Forty-ninth Judicial Circuit',
  boyle: 'Fiftieth Judicial Circuit',
  mercer: 'Fiftieth Judicial Circuit',
  henderson: 'Fifty-first Judicial Circuit',
  graves: 'Fifty-second Judicial Circuit',
  shelby: 'Fifty-third Judicial Circuit',
  anderson: 'Fifty-third Judicial Circuit',
  spencer: 'Fifty-third Judicial Circuit',
  boone: 'Fifty-fourth Judicial Circuit',
  gallatin: 'Fifty-fourth Judicial Circuit',
  bullitt: 'Fifty-fifth Judicial Circuit',
  caldwell: 'Fifty-sixth Judicial Circuit',
  livingston: 'Fifty-sixth Judicial Circuit',
  lyon: 'Fifty-sixth Judicial Circuit',
  trigg: 'Fifty-sixth Judicial Circuit',
  russell: 'Fifty-seventh Judicial Circuit',
  wayne: 'Fifty-seventh Judicial Circuit',
});

/** Canonical statewide Commonwealth's Attorney title for a Kentucky county (KRS 23A.020). */
export function kyCommonwealthAttorneyTitle(countyName: string): string | null {
  const bare = words(countyName)
    .replace(/\s+County$/iu, '')
    .toLowerCase();
  const circuit = KY_COUNTY_TO_JUDICIAL_CIRCUIT[bare];
  return circuit !== undefined ? `Commonwealth's Attorney, ${circuit}` : null;
}

/** Counties merged with their city: the unit's offices keep the county's own titles. */
const KY_MERGED_UNIT_COUNTY: Readonly<Record<string, string>> = Object.freeze({
  'Lexington-Fayette urban county': 'Fayette County',
});

/**
 * Fayette County officers whose term ends when the winners of 2026 take office on the first Monday
 * in January (Ky. Const. sec. 99). The list prints no date, so from that day it cannot show whether
 * it names the old officer or the new one. The circuit court clerk serves from 2025 for six years.
 * The property valuation administrator's new term began on 7 December 2026 (KRS 132.370); the
 * official results of 3 November 2026 elect the person the list names, read on 2026-12-26:
 * https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Fayette.pdf
 */
const FAYETTE_TERM_OVER_ON = '2027-01-04';
const FAYETTE_TERM_ROLES: ReadonlySet<string> = new Set([
  'Sheriff',
  'Clerk',
  'Attorney',
  'Coroner',
]);

/** True when a KACo row may name an officer of a merged county whose term is over. */
export function kyKacoTermOver(county: string, role: string | null, today: string): boolean {
  return (
    county === 'Fayette County' &&
    role !== null &&
    FAYETTE_TERM_ROLES.has(role) &&
    today >= FAYETTE_TERM_OVER_ON
  );
}

/** Maps a KACo Kentucky county official row to its canonical template office title. */
export function kyKacoOfficialTitle(unit: string, role: string): string | null {
  const unitName = KY_MERGED_UNIT_COUNTY[unit] ?? unit;
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  switch (role) {
    case 'Sheriff':
    case 'Judge/Executive':
    case 'Clerk':
    case 'Attorney':
    case 'Circuit Court Clerk':
    case 'Coroner':
    case 'Jailer':
    case 'Property Valuation Administrator':
    case 'Magistrate':
      return `${unitName} ${role}`;
    case "Commonwealth's Attorney":
      return `${unitName} Commonwealth's Attorney`;
    default:
      return null;
  }
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanPersonName(raw: string): string {
  return words(raw).replace(HONORIFIC_PREFIX, '').replace(/\s+,/gu, ',').trim();
}

/**
 * Parses the KACo County Officials Directory HTML into `DirectoryRow` entries across all 120
 * Kentucky counties. Returns null if the expected `.contact-county` cards are missing or below the
 * minimum county threshold.
 */
export function parseKyKacoOfficialsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = 100,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.contact-county').toArray();
  if (cards.length === 0) return null;

  const counties = new Set<string>();
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const card of cards) {
    const rawCounty = words($(card).find('.title-county-name-all').first().text());
    const countyName = normalizeKyCountyName(rawCounty);
    if (countyName === null) {
      if (rawCounty !== '') unread.push(`invalid_county:${rawCounty}`);
      continue;
    }

    const rawTitle = words($(card).find('.official-title').first().text());
    const spec = KY_OFFICE_MAP[rawTitle.toLowerCase()];
    if (spec === undefined) {
      if (rawTitle !== '') unread.push(`unknown_title:${countyName}:${rawTitle}`);
      continue;
    }

    const rawName = cleanPersonName($(card).find('.official-name').first().text());
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawTitle} | ${rawName}`);
      continue;
    }

    counties.add(countyName);
    const dedupKey = `${countyName.toLowerCase()}|${spec.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: KY_KACO_OFFICIALS.key,
        unit: { state: 'KY', name: countyName, kind: 'county', county: null },
        officeTitle: spec.officeTitle,
        bodyName: spec.bodyName,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${countyName} | ${rawTitle} | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (counties.size < minCounties) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Kentucky Association of Counties County Officials Directory through the fetcher. */
export async function readKyKacoOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = KY_KACO_OFFICIALS.key;
  const file = await fetchBody(ctx, KY_KACO_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'KY',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseKyKacoOfficialsHtml(html, {
    sourceUrl: KY_KACO_PAGE_URL,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
