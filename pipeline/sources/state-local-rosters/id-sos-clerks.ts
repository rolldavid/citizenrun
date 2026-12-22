// Idaho sitting elected county clerks and official county websites from the Idaho Secretary of
// State's published County Clerk CSV (`archive.voteidaho.gov/data/county_clerk_contact_list.csv`,
// linked from `voteidaho.gov/county-clerk/`). Under Idaho Constitution Article XVIII, Section 6,
// each of Idaho's 44 counties elects a Clerk of the District Court (ex-officio Auditor, Recorder
// and County Clerk) for a four-year term.
//
// Reads only `County`, `Full Name`, and `Website`; mailing addresses, physical addresses, cities,
// zip codes, phone numbers, fax numbers, and email addresses are dropped at parse.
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

export const SOURCE_IDS = ['id-sos-county-clerks'] as const;

export const ID_CLERKS_CSV_URL = 'https://archive.voteidaho.gov/data/county_clerk_contact_list.csv';
export const ID_CLERKS_PAGE_URL = 'https://voteidaho.gov/county-clerk/';
export const ID_COUNTY_COUNT = 44;

export const ID_SOS_CLERKS: DirectorySource = {
  key: 'id-sos-county-clerks',
  state: 'ID',
  name: 'Idaho County Clerks Directory',
  publisher: 'Idaho Secretary of State',
  url: ID_CLERKS_CSV_URL,
  hosts: ['archive.voteidaho.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://sos.idaho.gov/privacy-policy/',
    sentence: null,
    readOn: '2026-12-21',
  },
  fields: ['officeTitle', 'holder', 'selection', 'unitSite'],
  notes:
    'Official CSV of all 44 elected Idaho county clerks and their county websites published by the Secretary of State. Street addresses, PO boxes, phones, faxes and emails are dropped at parse.',
};

const MAX_BYTES = 500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
  'voteidaho.gov',
  'idaho.gov',
  'usa.gov',
]);

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|clerk|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Parses RFC 4180 CSV text into rows of string cells without external dependencies. */
export function parseCsvRows(text: string): string[][] {
  const input = text.replace(/^\uFEFF/u, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/** Validates an Idaho county website URL from the SOS CSV, allowing county `.gov`/`.us` or matching county domains. */
export function officialIdCountyUrl(
  raw: string | null | undefined,
  countyBase: string,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      // Allow dedicated county subdomains under `idaho.gov` (none expected), reject bare portal hosts.
      if (
        blocked === 'idaho.gov' &&
        host !== 'idaho.gov' &&
        host !== 'www.idaho.gov' &&
        host !== 'sos.idaho.gov'
      ) {
        continue;
      }
      return null;
    }
  }
  if (/\.(?:gov|us)$/u.test(host)) return url;
  const hostLetters = host.replace(/[^a-z]/gu, '');
  const countyLetters = countyBase.toLowerCase().replace(/[^a-z]/gu, '');
  if (countyLetters.length >= 3 && hostLetters.includes(countyLetters)) return url;
  const tokens = countyBase
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4);
  if (tokens.some((token) => hostLetters.includes(token))) return url;
  return null;
}

/** Maps an Idaho SOS County Clerk row to its canonical template title (`<County> Clerk of the District Court`). */
export function idSosClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'County Clerk') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Clerk of the District Court`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Idaho Secretary of State County Clerks CSV into `DirectoryRow` entries.
 * Returns null on missing required headers, invalid dates, duplicate counties, or unexpected count.
 */
export function parseIdCountyClerksCsv(
  csvText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = ID_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const table = parseCsvRows(csvText);
  if (table.length < 2) return null;

  const header = (table[0] ?? []).map((cell) => words(cell).toLowerCase());
  const countyIdx = header.indexOf('county');
  const nameIdx = header.indexOf('full name');
  const siteIdx = header.indexOf('website');
  if (countyIdx < 0 || nameIdx < 0 || siteIdx < 0) return null;

  const dataRows = table.slice(1);
  if (expectedCount !== null && dataRows.length !== expectedCount) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const cols of dataRows) {
    const rawCounty = words(cols[countyIdx] ?? '').replace(/\s+County$/iu, '');
    if (rawCounty === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(rawCounty)) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }
    const countyName = `${rawCounty} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const rawName = words(cols[nameIdx] ?? '');
    const rawSite = words(cols[siteIdx] ?? '');
    const unitSite = rawSite === '' ? null : officialIdCountyUrl(rawSite, rawCounty);

    const holder = rawName !== '' && !BLOCKED_NAME.test(rawName) ? holderName(rawName) : null;
    const validHolder = holder !== null && !hasUnsafeComma(rawName, holder) ? holder : null;

    if (validHolder === null) {
      if (rawName !== '') unread.push(`${countyName} | ${rawName}`);
      if (unitSite !== null) {
        rows.push(
          directoryRow({
            directory: ID_SOS_CLERKS.key,
            unit: { state: 'ID', name: countyName, kind: 'county', county: null },
            unitSite,
            sourceUrl: source.sourceUrl,
            quote: `${countyName} | ${rawSite}`,
            readOn: source.readOn,
          }),
        );
      }
      continue;
    }

    rows.push(
      directoryRow({
        directory: ID_SOS_CLERKS.key,
        unit: { state: 'ID', name: countyName, kind: 'county', county: null },
        officeTitle: 'County Clerk',
        holder: validHolder,
        selection: 'elected',
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: words(
          unitSite !== null
            ? `${countyName} | County Clerk | ${rawName} | ${rawSite}`
            : `${countyName} | County Clerk | ${rawName}`,
        ),
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Idaho Secretary of State County Clerks CSV through the fetcher. */
export async function readIdCountyClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ID_SOS_CLERKS.key;
  const file = await fetchBody(ctx, ID_CLERKS_CSV_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ID',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const text = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIdCountyClerksCsv(text, {
    sourceUrl: ID_CLERKS_PAGE_URL,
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
