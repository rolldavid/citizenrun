// Vermont sitting elected County State's Attorneys and County Sheriffs from the Vermont
// Department of State's Attorneys and Sheriffs (`https://prosecutors.vermont.gov/offices`).
// Under Vt. Const. ch. II, §§ 43 and 50, each of Vermont's 14 counties elects a State's Attorney
// and a County Sheriff to four-year terms.
//
// Reads only `<article class="county-office">` headings (`h2.office-heading`) and `.office-lead`
// names for `State's Attorney` and `County Sheriff`; deputy prosecutors, administrative staff,
// street addresses, phone numbers, and fax numbers are never parsed or retained.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['vt-sas-states-attorneys'] as const;

export const VT_SAS_OFFICES_URL = 'https://prosecutors.vermont.gov/offices';
export const VT_SAS_MIN_OFFICIALS = 24;

export type VtCountyPage = {
  readonly county: string;
  readonly url: string;
};

export const VT_COUNTY_PAGES: readonly VtCountyPage[] = [
  { county: 'Addison County', url: 'https://prosecutors.vermont.gov/offices/addison' },
  { county: 'Bennington County', url: 'https://prosecutors.vermont.gov/offices/bennington' },
  { county: 'Caledonia County', url: 'https://prosecutors.vermont.gov/offices/caledonia' },
  { county: 'Chittenden County', url: 'https://prosecutors.vermont.gov/offices/chittenden' },
  { county: 'Essex County', url: 'https://prosecutors.vermont.gov/offices/essex' },
  { county: 'Franklin County', url: 'https://prosecutors.vermont.gov/offices/franklin' },
  { county: 'Grand Isle County', url: 'https://prosecutors.vermont.gov/offices/grand-isle' },
  { county: 'Lamoille County', url: 'https://prosecutors.vermont.gov/offices/lamoille' },
  { county: 'Orange County', url: 'https://prosecutors.vermont.gov/offices/orange' },
  { county: 'Orleans County', url: 'https://prosecutors.vermont.gov/offices/orleans' },
  { county: 'Rutland County', url: 'https://prosecutors.vermont.gov/offices/rutland' },
  { county: 'Washington County', url: 'https://prosecutors.vermont.gov/offices/washington' },
  { county: 'Windham County', url: 'https://prosecutors.vermont.gov/offices/windham' },
  { county: 'Windsor County', url: 'https://prosecutors.vermont.gov/offices/windsor' },
];

export const VT_SAS_STATES_ATTORNEYS: DirectorySource = {
  key: 'vt-sas-states-attorneys',
  state: 'VT',
  name: "Vermont Department of State's Attorneys and Sheriffs County Offices",
  publisher: "Vermont Department of State's Attorneys and Sheriffs",
  url: VT_SAS_OFFICES_URL,
  hosts: ['prosecutors.vermont.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    "Official Vermont state agency directory covering all 14 counties' sitting elected State's Attorneys and County Sheriffs. Reads only the elected office lead in each county-office article; staff lists, addresses, and phones are ignored.",
};

const MAX_BYTES = 1_000_000;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|attorney|sheriff|county|deputy|staff)\b/iu;
const IsoDateSchema = z.iso.date();

/** Maps a Vermont SAS row to its canonical VT county template title. */
export function vtSasOfficerTitle(unitName: string, role: string): string | null {
  if (!/^[A-Za-z][A-Za-z ]{1,25} County$/u.test(unitName)) return null;
  if (role === "State's Attorney") return `${unitName} State's Attorney`;
  if (role === 'Sheriff') return `${unitName} Sheriff`;
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses one Vermont county SAS office page into sitting State's Attorney and Sheriff rows. */
export function parseVtSasCountyHtml(
  html: string,
  county: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('article.county-office').each((_, el) => {
    const heading = words($(el).find('h2.office-heading').first().text());
    let officeTitle: string | null = null;
    if (/State['’]?s\s+Attorney$/iu.test(heading)) officeTitle = "State's Attorney";
    else if (/(?:County\s+)?Sheriff$/iu.test(heading)) officeTitle = 'Sheriff';
    if (officeTitle === null || seen.has(officeTitle)) return;

    const leadClone = $(el).find('.office-lead').first().clone();
    leadClone.find('svg, img, .office-lead-photo').remove();
    const rawName = words(leadClone.text()).replace(/^Sheriff\s+/iu, '');
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      if (rawName !== '') unread.push(`${county} ${officeTitle} | ${rawName}`);
      return;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${county} ${officeTitle} | ${rawName}`);
      return;
    }

    seen.add(officeTitle);
    rows.push(
      directoryRow({
        directory: VT_SAS_STATES_ATTORNEYS.key,
        unit: { state: 'VT', name: county, kind: 'county', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${county} ${officeTitle} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  });

  return { rows, unread };
}

/** Fetches and parses all 14 Vermont county State's Attorney and Sheriff office pages. */
export async function readVtSasStatesAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VT_SAS_STATES_ATTORNEYS.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const page of VT_COUNTY_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'VT',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseVtSasCountyHtml(html, page.county, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: VT_SAS_OFFICES_URL };
  const clean = cleanRows(rows);
  if (clean.rows.length < VT_SAS_MIN_OFFICIALS) {
    return { kind: 'format', directory, url: VT_SAS_OFFICES_URL };
  }
  clean.rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.officeTitle ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.officeTitle ?? ''}`.toLowerCase(),
    ),
  );
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
