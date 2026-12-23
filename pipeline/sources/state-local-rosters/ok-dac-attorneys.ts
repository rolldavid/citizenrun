// Oklahoma sitting elected District Attorneys from the Oklahoma District Attorneys Council
// (`oklahoma.gov/dac/district-attorneys.html`). Under 19 O.S. § 215.1, Oklahoma elects 27
// District Attorneys across 27 prosecutorial districts covering all 77 counties for four-year terms.
//
// Reads only the District number, sitting District Attorney name, and Counties Served columns from
// the official directory table; no personal contact information exists in the table.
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

export const SOURCE_IDS = ['ok-dac-district-attorneys'] as const;

export const OK_DAC_ATTORNEYS_URL = 'https://oklahoma.gov/dac/district-attorneys.html';
export const OK_DA_DISTRICT_COUNT = 27;

export const OK_DAC_ATTORNEYS: DirectorySource = {
  key: 'ok-dac-district-attorneys',
  state: 'OK',
  name: 'Oklahoma District Attorneys Council District Attorneys Directory',
  publisher: 'Oklahoma District Attorneys Council',
  url: OK_DAC_ATTORNEYS_URL,
  hosts: ['oklahoma.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://oklahoma.gov/about/policy-disclaimers.html',
    sentence:
      'Public records of the Oklahoma District Attorneys Council; Oklahoma.gov Policy Disclaimers state no restriction on automated reading or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'seat', 'holder', 'selection'],
  notes:
    'Official table of all 27 sitting elected Oklahoma District Attorneys covering all 77 counties. Zero contact information in the parsed table.',
};

const MAX_BYTES = 1_000_000;
const DISTRICT_NUM_RE = /^([1-9]|1\d|2[0-7])$/u;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|attorney|district)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical Oklahoma multi-county template title for a District Attorney district (`District Attorney, District <n>`). */
export function okDacDistrictTitle(district: string): string | null {
  const match = /^District\s+([1-9]|1\d|2[0-7])$/u.exec(district);
  if (match?.[1] === undefined) return null;
  return `District Attorney, District ${match[1]}`;
}

/**
 * Parses the Oklahoma District Attorneys Council directory HTML table into `DirectoryRow` entries.
 * Returns null if the expected `District | District Attorney | Counties Served` table is missing,
 * has duplicate districts, or does not match `expectedCount`.
 */
export function parseOkDacAttorneysHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = OK_DA_DISTRICT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const tables = $('table').toArray();
  let targetTable: ReturnType<typeof $> | null = null;
  for (const t of tables) {
    const headers = $(t)
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    if (headers[0] === 'district' && headers[1] === 'district attorney') {
      targetTable = $(t);
      break;
    }
  }
  if (targetTable === null) return null;

  const dataRows = targetTable.find('tr').toArray().slice(1);
  if (dataRows.length === 0) return null;

  const seenDistricts = new Set<number>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const tr of dataRows) {
    const cells = $(tr)
      .find('td, th')
      .toArray()
      .map((c) => words($(c).text()));
    if (cells.length < 2) continue;

    const rawDist = cells[0] ?? '';
    const rawName = cells[1] ?? '';
    const rawCounties = cells[2] ?? '';
    const distMatch = DISTRICT_NUM_RE.exec(rawDist);
    if (distMatch === null) {
      unread.push(`invalid_district:${rawDist}|${rawName}`);
      continue;
    }
    const distNum = Number(distMatch[1]);
    if (seenDistricts.has(distNum)) return null;
    seenDistricts.add(distNum);

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`District ${String(distNum)} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`District ${String(distNum)} | ${rawName}`);
      continue;
    }

    const districtLabel = `District ${String(distNum)}`;
    const quoteParts = [districtLabel, rawName, ...(rawCounties !== '' ? [rawCounties] : [])];

    rows.push(
      directoryRow({
        directory: OK_DAC_ATTORNEYS.key,
        unit: {
          state: 'OK',
          name: `District Attorney ${districtLabel}`,
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'District Attorney',
        seat: districtLabel,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && seenDistricts.size !== expectedCount) return null;

  rows.sort((a, b) => {
    const na = Number((a.seat ?? '').replace(/\D+/gu, '')) || 0;
    const nb = Number((b.seat ?? '').replace(/\D+/gu, '')) || 0;
    return na - nb;
  });
  return { rows, unread };
}

/** Reads the Oklahoma District Attorneys Council directory through the fetcher. */
export async function readOkDacAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OK_DAC_ATTORNEYS.key;
  const file = await fetchBody(ctx, OK_DAC_ATTORNEYS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OK',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOkDacAttorneysHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
