// California sitting elected County Auditors (Auditor-Controllers) and County Tax Collectors
// (Treasurer-Tax Collectors), plus validated official county websites, from the California State
// Board of Equalization's Listing of County Assessors, Auditors and Auditor-Controllers, Clerks
// of the Board, and Tax Collectors (`www.boe.ca.gov/proptaxes/countycontacts.htm`).
//
// Under Cal. Gov. Code § 24009(a), general-law California counties elect an Auditor and a Tax
// Collector. Charter counties and general-law counties that have consolidated financial offices
// under an appointed Director of Finance (flagged by BOE footnote `#note8`) or charter-appointed
// officer (Los Angeles, Santa Clara; San Diego and San Francisco for Auditor/Controller) are
// strictly excluded so only elected seats are emitted. Entries flagged as Acting (`#note11`) or
// vacant are also excluded. Phone numbers are never parsed or retained.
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
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-boe-auditors-tax-collectors'] as const;

export const CA_BOE_URL = 'https://www.boe.ca.gov/proptaxes/countycontacts.htm';
export const CA_COUNTY_COUNT = 58;

export const CA_BOE_OFFICERS: DirectorySource = {
  key: 'ca-boe-auditors-tax-collectors',
  state: 'CA',
  name: 'California BOE Listing of County Auditors and Tax Collectors',
  publisher: 'California State Board of Equalization',
  url: CA_BOE_URL,
  hosts: ['www.boe.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.boe.ca.gov/info/conditofuse.htm',
    sentence:
      'The Board of Equalization Conditions of Use place no restriction on reading or reusing public county officer listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection', 'unitSite'],
  notes:
    'Reads sitting elected California County Auditors (Auditor-Controllers) and County Tax Collectors from the BOE statewide directory in one HTTP request, strictly excluding appointed charter officers, Director of Finance offices, and acting/vacant entries. Phone numbers are dropped at parse.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|auditor|collector|treasurer|director|county)\b/iu;

// Footnote IDs on `countycontacts.htm` that mark non-elected Director of Finance (`note8`)
// or Acting officers (`note11`).
const EXCLUDED_NOTE_IDS: ReadonlySet<string> = new Set(['note8', 'note11']);

// California charter counties where the Auditor-Controller / Controller is appointed rather
// than elected by voters (in addition to `#note8` Director of Finance counties).
const APPOINTED_AUDITOR_COUNTIES: ReadonlySet<string> = new Set([
  'glenn',
  'kings',
  'los angeles',
  'marin',
  'sacramento',
  'san diego',
  'san francisco',
  'santa clara',
  'yolo',
]);

// California charter/consolidated counties where the Tax Collector is appointed rather than
// elected by voters (San Diego and San Francisco elect their Treasurer-Tax Collector / Treasurer).
const APPOINTED_TAX_COLLECTOR_COUNTIES: ReadonlySet<string> = new Set([
  'glenn',
  'kings',
  'los angeles',
  'marin',
  'sacramento',
  'santa clara',
  'yolo',
]);

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'boe.ca.gov',
  'ca.gov',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
  'wikipedia.org',
]);

const DEDICATED_OFFICE_SUBDOMAIN =
  /^(?:auditor|assessor|tax|taxcollector|treasurer|ttc|controller|dtac|acdcweb\d*|clerk|finance)\./iu;

const DEDICATED_OFFICE_DOMAIN =
  /(?:assessor|auditor|taxcollector|treasurer|controller|mytaxcollector|sdttc|sfcontroller|sftreasurer|sbcountyatc|kcttc)/iu;

const IsoDateSchema = z.iso.date();

/** Maps a California BOE Auditor/Tax Collector row to its canonical template office title. */
export function caBoeOfficerTitle(unitName: string, role: string): string | null {
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  if (role === 'Auditor') return `${unitName} Auditor`;
  if (role === 'Tax Collector') return `${unitName} Tax Collector`;
  return null;
}

/**
 * Extracts a validated official California county root website (`https://<host>/`) from a BOE
 * department link, rejecting single-office hosts, state portal hosts, and third-party domains.
 */
export function officialCaCountyRoot(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      if (blocked === 'ca.gov' && /^[^.]+\.(?:[^.]+\.)?ca\.gov$/u.test(host)) {
        const sub = host.slice(0, -'.ca.gov'.length);
        if (sub !== 'www' && sub !== 'boe' && sub !== 'www.boe') continue;
      }
      return null;
    }
  }
  if (DEDICATED_OFFICE_SUBDOMAIN.test(host) || DEDICATED_OFFICE_DOMAIN.test(host)) return null;
  if (!/\.(?:gov|us|org|net|com)$/u.test(host)) return null;
  return `https://${host}/`;
}

/** Normalizes stray periods inside given names (e.g. `Charles. A Lomeli` -> `Charles A. Lomeli`). */
function cleanOfficerName(raw: string): string {
  return words(raw)
    .replace(/\b(\p{L}{2,})\.\s+(\p{Lu})(?=\s|$)/gu, '$1 $2.')
    .replace(/\b(\p{L}{2,})\.\s+(\p{Lu}\p{L}+)/gu, '$1 $2');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseCell(
  $: ReturnType<typeof load>,
  cell: Parameters<ReturnType<typeof load>>[0],
): { readonly name: string; readonly href: string | null; readonly notes: readonly string[] } {
  const el = $(cell);
  const notes: string[] = [];
  let href: string | null = null;
  let primaryName = '';
  for (const anchor of el.find('a[href]').toArray()) {
    const rawHref = words($(anchor).attr('href') ?? '');
    const noteMatch = /^#(note\d+)$/iu.exec(rawHref);
    if (noteMatch?.[1] !== undefined) {
      notes.push(noteMatch[1].toLowerCase());
      continue;
    }
    if (href === null && !rawHref.startsWith('#') && !rawHref.startsWith('mailto:')) {
      href = rawHref;
      primaryName = words($(anchor).text());
    }
  }
  if (primaryName === '') {
    // Fallback when an officer name is rendered as plain text before the phone number.
    const text = words(el.text());
    primaryName = words(text.replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b.*$/u, ''));
  }
  return { name: primaryName, href, notes };
}

/**
 * Parses the California BOE `countycontacts.htm` HTML into sitting elected Auditor and Tax
 * Collector `DirectoryRow` entries. Returns null if the expected 58-county table is missing or
 * malformed.
 */
export function parseCaBoeOfficersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = CA_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  let targetTable: ReturnType<typeof $> | null = null;
  let countyCol = -1;
  let auditorCol = -1;
  let taxCollectorCol = -1;

  for (const tableEl of $('table').toArray()) {
    const table = $(tableEl);
    const headers = table
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const cIdx = headers.indexOf('county');
    const aIdx = headers.indexOf('auditor-controller');
    const tIdx = headers.indexOf('tax collector');
    if (cIdx >= 0 && aIdx >= 0 && tIdx >= 0) {
      targetTable = table;
      countyCol = cIdx;
      auditorCol = aIdx;
      taxCollectorCol = tIdx;
      break;
    }
  }

  if (targetTable === null) return null;

  const dataRows = targetTable.find('tr').toArray().slice(1);
  if (expectedCount !== null && dataRows.length !== expectedCount) return null;

  const seenCounties = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const tr of dataRows) {
    const cells = $(tr).find('td, th').toArray();
    const rawCounty = words($(cells[countyCol]).text())
      .replace(/^\d+\.\s*/u, '')
      .replace(/\s+County$/iu, '');
    if (rawCounty === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(rawCounty)) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }
    const countyKey = rawCounty.toLowerCase();
    if (seenCounties.has(countyKey)) return null;
    seenCounties.add(countyKey);

    const countyName = `${rawCounty} County`;
    const auditorCell = parseCell($, cells[auditorCol]);
    const taxCell = parseCell($, cells[taxCollectorCol]);
    const countySite = officialCaCountyRoot(auditorCell.href) ?? officialCaCountyRoot(taxCell.href);

    const roles: readonly {
      readonly title: 'Auditor' | 'Tax Collector';
      readonly cell: ReturnType<typeof parseCell>;
      readonly appointedSet: ReadonlySet<string>;
    }[] = [
      { title: 'Auditor', cell: auditorCell, appointedSet: APPOINTED_AUDITOR_COUNTIES },
      { title: 'Tax Collector', cell: taxCell, appointedSet: APPOINTED_TAX_COLLECTOR_COUNTIES },
    ];

    let emittedSite = false;

    for (const spec of roles) {
      if (spec.appointedSet.has(countyKey)) continue;
      if (spec.cell.notes.some((id) => EXCLUDED_NOTE_IDS.has(id))) continue;
      const cleanedName = cleanOfficerName(spec.cell.name);
      if (cleanedName === '' || BLOCKED_NAME.test(cleanedName)) {
        if (cleanedName !== '') unread.push(`${countyName} | ${spec.title} | ${cleanedName}`);
        continue;
      }
      const holder = holderName(cleanedName);
      if (holder === null || hasUnsafeComma(cleanedName, holder)) {
        unread.push(`${countyName} | ${spec.title} | ${cleanedName}`);
        continue;
      }
      rows.push(
        directoryRow({
          directory: CA_BOE_OFFICERS.key,
          unit: { state: 'CA', name: countyName, kind: 'county', county: null },
          officeTitle: spec.title,
          holder,
          selection: 'elected',
          unitSite: countySite,
          sourceUrl: source.sourceUrl,
          quote: words(`${countyName} | ${spec.title} | ${spec.cell.name}`),
          readOn: source.readOn,
        }),
      );
      if (countySite !== null) emittedSite = true;
    }

    if (!emittedSite && countySite !== null) {
      rows.push(
        directoryRow({
          directory: CA_BOE_OFFICERS.key,
          unit: { state: 'CA', name: countyName, kind: 'county', county: null },
          unitSite: countySite,
          sourceUrl: source.sourceUrl,
          quote: words(`${countyName} | ${countySite}`),
          readOn: source.readOn,
        }),
      );
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''),
  );
  return { rows, unread };
}

/** Reads California BOE sitting elected County Auditors and Tax Collectors through the fetcher. */
export async function readCaBoeOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_BOE_OFFICERS.key;
  const file = await fetchBody(ctx, CA_BOE_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaBoeOfficersHtml(html, {
    sourceUrl: file.finalUrl,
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
