// Kansas sitting County Clerks from the Kansas Secretary of State's County Election Officers
// directory (`https://sos.ks.gov/elections/county_election_officers_all.aspx`).
//
// Under K.S.A. 19-3419 and K.S.A. 25-2504, the four largest counties (Johnson, Sedgwick, Shawnee,
// and Wyandotte) have appointed Election Commissioners rather than an elected County Clerk serving
// as county election officer; those four counties are excluded so only sitting elected County
// Clerks are emitted. Only the county name and sitting clerk name are read; email addresses,
// office hours, phone numbers, fax numbers, and street addresses are ignored at parse and every
// output row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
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

export const KS_CLERKS_URL = 'https://sos.ks.gov/elections/county_election_officers_all.aspx';

export const KS_COUNTY_CLERKS: DirectorySource = {
  key: 'ks-sos-county-clerks',
  state: 'KS',
  name: 'Kansas Secretary of State County Election Officers (County Clerks)',
  publisher: 'Kansas Secretary of State',
  url: KS_CLERKS_URL,
  hosts: ['sos.ks.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://sos.ks.gov/general-services/kora-policy-statement.html',
    sentence:
      'Under the Kansas Open Records Act (KORA) you may obtain copies of or inspect public records kept by the Secretary of State, unless a specific statutory provision exempts them from disclosure or requires redaction.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Single-page official table listing Kansas county election officers across all 105 counties; excludes the four appointed election commissioner counties (Johnson, Sedgwick, Shawnee, Wyandotte) to emit sitting elected County Clerks only, dropping all emails, phones, faxes, and addresses at parse.',
};

const MAX_PAGE_BYTES = 2_000_000;

/** Counties whose election officer is an appointed Election Commissioner (K.S.A. 19-3419). */
const APPOINTED_COMMISSIONER_COUNTIES: ReadonlySet<string> = new Set([
  'Johnson County',
  'Sedgwick County',
  'Shawnee County',
  'Wyandotte County',
]);

const NON_INCUMBENT_WORDS =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deputy|chief\s+deputy|assistant|office|none|n\/a|unknown)\b/iu;

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[\p{L}][\p{L}.' -]{1,35}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

/** Canonical Kansas County Clerk title for exact placement against Kansas county templates. */
export function kansasCountyClerkTitle(unitName: string, role: string): string | null {
  if (!/^[\p{Lu}][\p{L}.' -]{1,35} County$/u.test(unitName)) return null;
  if (role !== 'County Clerk') return null;
  return `${unitName} Clerk`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the Kansas Secretary of State all-counties election officer HTML table. */
export function parseKansasCountyClerks(html: string, readOn: string): DirectoryRead {
  const $ = load(html);
  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  let foundHeader = false;
  for (const tr of $('table tr').toArray()) {
    const headers = $(tr)
      .children('th')
      .toArray()
      .map((cell) => words($(cell).text()).toUpperCase());
    if (headers.length >= 2 && headers[0] === 'COUNTY' && headers[1] === 'OFFICER') {
      foundHeader = true;
      continue;
    }

    const cells = $(tr)
      .children('td')
      .toArray()
      .map((cell) => words($(cell).text()));
    if (cells.length < 2) continue;

    const firstCell = cells[0] ?? '';
    const secondCell = cells[1] ?? '';
    if (firstCell.toUpperCase() === 'COUNTY' && secondCell.toUpperCase() === 'OFFICER') {
      foundHeader = true;
      continue;
    }
    if (!foundHeader) continue;

    const countyName = normalizeCountyName(firstCell);
    if (countyName === null || seen.has(countyName)) continue;
    if (APPOINTED_COMMISSIONER_COUNTIES.has(countyName)) continue;

    const rawOfficer = secondCell.replace(/^(?:Hon\.?|Honorable)\s+/iu, '').trim();
    if (rawOfficer === '' || NON_INCUMBENT_WORDS.test(rawOfficer)) continue;

    const parsed = holderName(rawOfficer);
    if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
      unread += 1;
      continue;
    }

    seen.add(countyName);
    rawRows.push(
      directoryRow({
        directory: KS_COUNTY_CLERKS.key,
        unit: { state: 'KS', name: countyName, kind: 'county', county: null },
        officeTitle: 'County Clerk',
        holder: parsed,
        selection: 'elected',
        sourceUrl: KS_CLERKS_URL,
        quote: `${countyName} — County Clerk: ${parsed.full}`,
        readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (!foundHeader || cleaned.rows.length === 0) {
    return { kind: 'format', directory: KS_COUNTY_CLERKS.key, url: KS_CLERKS_URL };
  }

  return {
    kind: 'ok',
    directory: KS_COUNTY_CLERKS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the Kansas Secretary of State County Election Officers page through the fetcher. */
export async function readKansasCountyClerks(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, KS_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'KS',
  });
  if (res.kind !== 'ok') return readFailure(KS_COUNTY_CLERKS.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parseKansasCountyClerks(html, ctx.today);
}
