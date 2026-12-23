// California sitting county Assessors, Auditors, and Tax Collectors from the California Assessors'
// Association (CAA) statewide county officer table (`www.calassessor.org/california-assessors`).
// Under Cal. Gov't Code § 24000, California's 58 counties elect County Assessors, Auditors, and
// Tax Collectors (or combined county finance offices).
//
// Reads only the county name row (skipping the paired phone-number row immediately beneath it)
// and the Assessor, Auditor-Controller, and Tax Collector columns plus their official office links;
// phone numbers and Clerk of the Board / BOE columns are never parsed or retained.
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

export const SOURCE_IDS = ['ca-caa-officers'] as const;

export const CA_CAA_OFFICERS_URL = 'https://www.calassessor.org/california-assessors';
export const CA_CAA_COUNTY_COUNT = 58;

export const CA_CAA_OFFICERS: DirectorySource = {
  key: 'ca-caa-officers',
  state: 'CA',
  name: "California Assessors' Association County Officers Directory",
  publisher: "California Assessors' Association",
  url: CA_CAA_OFFICERS_URL,
  hosts: ['www.calassessor.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.calassessor.org/privacy-policy',
    sentence:
      "The California Assessors' Association Privacy Policy addresses visitor privacy with no restriction on automated reading or reuse of published county officer listings.",
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'officePage', 'selection'],
  notes:
    'Single-page statewide table of California county Assessors, Auditors, and Tax Collectors across all 58 counties. Reads only county names, officer names, and official office URLs; paired telephone rows are never parsed or retained.',
};

const MAX_BYTES = 1_000_000;
const NUMBERED_COUNTY_RE = /^(\d{1,2})\.\s*([A-Za-z][A-Za-z .'-]{1,35})$/u;
const CREDENTIAL_SUFFIX_RE =
  /(?:,?\s+(?:CPA|CFE|CGFM|Ph\.?D\.?|MBA|MPA|JD|J\.D\.|Esq\.?|Esquire|CFP|CIA|CISA))+$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|assessor|auditor|collector|county)\b/iu;

const IsoDateSchema = z.iso.date();

const ALLOWED_ROLES: ReadonlySet<string> = new Set(['Assessor', 'Auditor', 'Tax Collector']);

/** Maps a California CAA officer row to its canonical CA county template title. */
export function caCaaOfficerTitle(unitName: string, role: string): string | null {
  if (!ALLOWED_ROLES.has(role)) return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} ${role}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the California Assessors' Association statewide HTML table into `DirectoryRow` entries
 * for Assessor (col 1), Auditor (col 2), and Tax Collector (col 4).
 * Returns null if the table or expected county rows are missing or duplicated.
 */
export function parseCaCaaOfficersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCounties: number | null = CA_CAA_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  let targetTable: ReturnType<typeof $> | null = null;
  for (const el of $('table').toArray()) {
    const t = $(el);
    const headerText = words(t.find('tr').first().text());
    if (
      /County/iu.test(headerText) &&
      /Assessor/iu.test(headerText) &&
      /Tax Collector/iu.test(headerText)
    ) {
      targetTable = t;
      break;
    }
  }
  if (targetTable === null) return null;

  const seenCounties = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  const officeColumns: readonly (readonly [number, string])[] = [
    [1, 'Assessor'],
    [2, 'Auditor'],
    [4, 'Tax Collector'],
  ];

  for (const tr of targetTable.find('tr').toArray()) {
    const cells = $(tr).find('td').toArray();
    if (cells.length < 5) continue;
    const firstCell = words($(cells[0]).text());
    const countyMatch = NUMBERED_COUNTY_RE.exec(firstCell);
    if (countyMatch === null) continue;

    const baseName = words(countyMatch[2] ?? '').replace(/\s+County$/iu, '');
    const countyName = `${baseName} County`;
    const countyKey = countyName.toLowerCase();
    if (seenCounties.has(countyKey)) return null;
    seenCounties.add(countyKey);

    for (const [colIdx, officeTitle] of officeColumns) {
      const cell = $(cells[colIdx]);
      const rawName = words(cell.text())
        .replace(/\s*\([^)]*\)\s*$/u, '')
        .replace(CREDENTIAL_SUFFIX_RE, '')
        .trim();
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
        unread.push(`${countyName} | ${officeTitle}: ${rawName}`);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`${countyName} | ${officeTitle}: ${rawName}`);
        continue;
      }
      const href = words(cell.find('a[href]').first().attr('href') ?? '');
      const officePage = officialUrl(href);

      rows.push(
        directoryRow({
          directory: CA_CAA_OFFICERS.key,
          unit: { state: 'CA', name: countyName, kind: 'county', county: null },
          officeTitle,
          holder,
          officePage,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${countyName} | ${officeTitle}: ${rawName}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (seenCounties.size === 0) return null;
  if (expectedCounties !== null && seenCounties.size !== expectedCounties) return null;

  rows.sort((a, b) => {
    const c = byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase());
    return c !== 0
      ? c
      : byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase());
  });
  return { rows, unread };
}

/** Reads the California Assessors' Association directory through the fetcher. */
export async function readCaCaaOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_CAA_OFFICERS.key;
  const file = await fetchBody(ctx, CA_CAA_OFFICERS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaCaaOfficersHtml(html, {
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
