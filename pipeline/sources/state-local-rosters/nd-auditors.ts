// North Dakota sitting County Auditors from the North Dakota Secretary of
// State's County Election Officials directory
// (`https://www.sos.nd.gov/elections/voter/current-officials/county-election-officials`).
//
// Under N.D.C.C. § 11-10-02 and N.D. Const. art. VII, § 8, each county elects a
// County Auditor to a four-year term. Only the County Name and Auditor columns
// are read; phone, fax, email, and street address columns are ignored at parse
// and every output row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { filterNdCountyRowsForTurnover, type NdExpectedWinner } from './nd-ndaco-commissioners.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nd-sos-county-auditors'] as const;

export const ND_AUDITORS_URL =
  'https://www.sos.nd.gov/elections/voter/current-officials/county-election-officials';

export const ND_COUNTY_AUDITORS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ND',
  name: 'North Dakota Secretary of State County Election Officials (County Auditors)',
  publisher: 'North Dakota Secretary of State',
  url: ND_AUDITORS_URL,
  hosts: ['www.sos.nd.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.nd.gov/disclaimer',
    sentence:
      'North Dakota Secretary of State disclaimer and privacy policy place no restriction on automated reading or public reuse of official rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Single-page official table listing all 53 North Dakota sitting County Auditors in one HTTP request; phone, fax, email, and street address columns are ignored at parse.',
};

const MAX_PAGE_BYTES = 2_000_000;

const NON_INCUMBENT_WORDS =
  /\b(?:vacan\w*|interim|acting|temporary|tbd|pending|retired|former|resigned|deputy|assistant|office|none|n\/a|unknown)\b/iu;

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[\p{L}][\p{L}.' -]{1,35}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

/** Canonical North Dakota County Auditor title matching North Dakota county templates. */
export function ndCountyAuditorTitle(unitName: string, role: string): string | null {
  if (!/^[\p{Lu}][\p{L}.' -]{1,35} County$/u.test(unitName)) return null;
  if (role !== 'County Auditor') return null;
  return `${unitName} Auditor`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type ReadNdAuditorsOptions = {
  readonly winners?: readonly NdExpectedWinner[];
  readonly allowUnverifiedPostHandover?: boolean;
};

/** Parses the North Dakota Secretary of State County Election Officials HTML table. */
export function parseNdCountyAuditors(
  html: string,
  readOn: string,
  opts: ReadNdAuditorsOptions = {},
): DirectoryRead {
  const $ = load(html);
  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let foundHeader = false;
  let countyCol = 1;
  let auditorCol = 2;
  let unread = 0;

  for (const tr of $('table tr').toArray()) {
    const headerCells = $(tr)
      .children('th')
      .toArray()
      .map((cell) => words($(cell).text()).toUpperCase());
    if (headerCells.length >= 3) {
      const cIdx = headerCells.findIndex((h) => h.includes('COUNTY') && h.includes('NAME'));
      const aIdx = headerCells.findIndex((h) => h.includes('AUDITOR'));
      if (cIdx >= 0 && aIdx >= 0) {
        foundHeader = true;
        countyCol = cIdx;
        auditorCol = aIdx;
        continue;
      }
    }

    const cells = $(tr)
      .children('td')
      .toArray()
      .map((cell) => words($(cell).text()));
    if (cells.length <= Math.max(countyCol, auditorCol)) continue;

    if (!foundHeader) {
      const upper = cells.map((c) => c.toUpperCase());
      const cIdx = upper.findIndex((h) => h.includes('COUNTY') && h.includes('NAME'));
      const aIdx = upper.findIndex((h) => h.includes('AUDITOR'));
      if (cIdx >= 0 && aIdx >= 0) {
        foundHeader = true;
        countyCol = cIdx;
        auditorCol = aIdx;
        continue;
      }
      continue;
    }

    const countyName = normalizeCountyName(cells[countyCol] ?? '');
    if (countyName === null || seen.has(countyName)) continue;

    const rawOfficer = words(cells[auditorCol] ?? '').replace(/^(?:Hon\.?|Honorable)\s+/iu, '');
    if (rawOfficer === '' || NON_INCUMBENT_WORDS.test(rawOfficer)) continue;

    const parsed = holderName(rawOfficer);
    if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
      unread += 1;
      continue;
    }

    seen.add(countyName);
    rawRows.push(
      directoryRow({
        directory: ND_COUNTY_AUDITORS.key,
        unit: { state: 'ND', name: countyName, kind: 'county', county: null },
        officeTitle: 'County Auditor',
        holder: parsed,
        selection: 'elected',
        sourceUrl: ND_AUDITORS_URL,
        quote: `${countyName} — County Auditor: ${parsed.full}`,
        readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (!foundHeader || cleaned.rows.length === 0) {
    return { kind: 'format', directory: ND_COUNTY_AUDITORS.key, url: ND_AUDITORS_URL };
  }

  const filtered = filterNdCountyRowsForTurnover(cleaned.rows, {
    readOn,
    ...(opts.winners !== undefined ? { winners: opts.winners } : {}),
    ...(opts.allowUnverifiedPostHandover !== undefined
      ? { allowUnverifiedPostHandover: opts.allowUnverifiedPostHandover }
      : {}),
  });
  if (filtered.rows.length === 0 && filtered.heldPostHandover > 0) {
    return { kind: 'not_found', directory: ND_COUNTY_AUDITORS.key, url: ND_AUDITORS_URL };
  }

  return {
    kind: 'ok',
    directory: ND_COUNTY_AUDITORS.key,
    rows: filtered.rows,
    counts: countsOf(filtered.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the North Dakota Secretary of State County Auditors page through the fetcher. */
export async function readNdCountyAuditors(
  ctx: RunContext,
  opts: ReadNdAuditorsOptions = {},
): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, ND_AUDITORS_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'ND',
  });
  if (res.kind !== 'ok') return readFailure(ND_COUNTY_AUDITORS.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parseNdCountyAuditors(html, ctx.today, opts);
}
