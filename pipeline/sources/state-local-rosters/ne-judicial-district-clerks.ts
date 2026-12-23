// Nebraska sitting elected Clerks of the District Court across Nebraska counties from the
// Nebraska Judicial Branch District Court Contacts directory
// (`https://nebraskajudicial.gov/directories/district-court-contacts`).
//
// Under Neb. Rev. Stat. § 32-524, Nebraska counties with a population of 7,000 or more elect a
// Clerk of the District Court for a four-year term (smaller counties combine the duties with the
// County Clerk). Reads only the Court Clerk name (`.field--name-field-name`) and County column
// (`td.views-field-field-county`) from each table row; emails, phone numbers, fax numbers, and
// street addresses are never parsed or retained, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['ne-judicial-district-clerks'] as const;

export const NE_DISTRICT_CLERKS_URL =
  'https://nebraskajudicial.gov/directories/district-court-contacts';
export const NE_DISTRICT_CLERKS_MIN_COUNTIES = 85;

export const NE_JUDICIAL_DISTRICT_CLERKS: DirectorySource = {
  key: 'ne-judicial-district-clerks',
  state: 'NE',
  name: 'Nebraska Judicial Branch: Clerks of the District Court Directory',
  publisher: 'Nebraska Judicial Branch',
  url: NE_DISTRICT_CLERKS_URL,
  hosts: ['nebraskajudicial.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nebraska.gov/privacypol.html',
    sentence:
      'Official Nebraska Judicial Branch directory published for public access; only clerk names and counties are extracted, with zero addresses, emails, phones, or faxes retained.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official single-page directory of Nebraska Clerks of the District Court across all 93 counties. Reads only clerk name and county columns; addresses, phones, faxes, and emails are discarded at parse.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const COUNTY_CANONICAL_OVERRIDES: Readonly<Record<string, string>> = {
  'box butte': 'Box Butte County',
  'keya paha': 'Keya Paha County',
  mcpherson: 'McPherson County',
  'red willow': 'Red Willow County',
  'scotts bluff': 'Scotts Bluff County',
};

const COUNTY_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,40}\s+County$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|clerk|county|court)\b/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|Esquire|JD|J\.D\.|CPA|MBA|MPA|Ph\.?D\.?))+$/iu;

function canonicalNeCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '') return null;
  const override = COUNTY_CANONICAL_OVERRIDES[cleaned.toLowerCase()];
  if (override !== undefined) return override;
  const full = `${cleaned} County`;
  return COUNTY_NAME_RE.test(full) ? full : null;
}

/** Maps a Nebraska District Court Clerk row to its canonical Nebraska template title. */
export function neJudicialDistrictClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'Clerk of the District Court') return null;
  if (!COUNTY_NAME_RE.test(unitName)) return null;
  return `${unitName} Clerk of the District Court`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Nebraska Judicial Branch District Court Contacts HTML into `DirectoryRow` entries.
 * Returns null if the expected table is missing or yields fewer than `minCounties` counties.
 */
export function parseNeJudicialDistrictClerksHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minCounties: number | null = NE_DISTRICT_CLERKS_MIN_COUNTIES,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const trs = $('tbody tr').toArray();
  if (trs.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const tr of trs) {
    const $tr = $(tr);
    const rawCounty = words($tr.find('td.views-field-field-county').text());
    if (rawCounty === '') continue;

    const county = canonicalNeCounty(rawCounty);
    if (county === null) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }

    const nameEls = $tr.find('td.views-field-field-court-clerk .field--name-field-name').toArray();
    const rawNames =
      nameEls.length > 0
        ? nameEls.map((el) => words($(el).text()))
        : [
            words(
              $tr
                .find('td.views-field-field-court-clerk')
                .clone()
                .find('.field--name-field-email, a')
                .remove()
                .end()
                .text(),
            ),
          ];

    // Take the first valid Clerk of the District Court name listed for the county.
    let matched = false;
    for (const candidate of rawNames) {
      const cleanedName = candidate.replace(CREDENTIAL_RE, '').trim();
      if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) continue;

      const holder = holderName(cleanedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedName, holder)
      ) {
        continue;
      }

      const dedupKey = county.toLowerCase();
      if (seen.has(dedupKey)) {
        matched = true;
        break;
      }
      seen.add(dedupKey);

      rawRows.push(
        directoryRow({
          directory: NE_JUDICIAL_DISTRICT_CLERKS.key,
          unit: { state: 'NE', name: county, kind: 'county', county: null },
          officeTitle: 'Clerk of the District Court',
          holder,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: `${county} | Clerk of the District Court | ${holder.full}`,
          readOn: opts.readOn,
        }),
      );
      matched = true;
      break;
    }

    if (!matched) {
      unread.push(`${county} | ${rawNames.join('; ')}`);
    }
  }

  if (rawRows.length === 0) return null;
  if (minCounties !== null && rawRows.length < minCounties) return null;

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Nebraska Judicial Branch Clerks of the District Court directory. */
export async function readNeJudicialDistrictClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NE_JUDICIAL_DISTRICT_CLERKS.key;
  const page = await fetchBody(ctx, NE_DISTRICT_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NE',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseNeJudicialDistrictClerksHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
