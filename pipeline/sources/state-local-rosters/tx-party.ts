// The state party directory lists serving chairs, including replacements. A listing
// establishes neither a primary result nor the start date of an individual's service.
import { load } from 'cheerio';
import type { BJurisdiction } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const TX_DEMOCRATIC_CHAIRS: DirectorySource = {
  key: 'tx-democratic-county-chairs',
  state: 'TX',
  name: 'County Parties',
  publisher: 'Texas Democratic Party',
  url: 'https://www.texasdemocrats.org/county-parties',
  hosts: ['www.texasdemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.texasdemocrats.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-17',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'County chair roster only. Omit contact columns and disputed listings. Review again before the next primary cycle.',
};

const PARTY = ' Democratic Party';
const ROLE = 'County Chair';
const COUNTY = /^[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)? County$/u;

// The local party reported the chair's departure. Reconcile before using its listing.
const disputed = new Set(['Fayette County']);

function reviewed(day: string): boolean {
  return day >= '2026-12-17' && day < '2028-01-01';
}

export function texasChairOfficeTitle(unitName: string, role: string): string | null {
  if (role !== ROLE || !unitName.endsWith(PARTY)) return null;
  const county = unitName.slice(0, -PARTY.length);
  return COUNTY.test(county) && !disputed.has(county) ? unitName + ' ' + ROLE : null;
}

type ChairRow = {
  readonly directory: string;
  readonly unit_name: string;
  readonly unit_kind: string | null;
  readonly office_title: string | null;
  readonly read_on: string;
  readonly source_url: string;
  readonly seat: string | null;
};

// DirectoryUnitKind has no party variant. Require the complete party jurisdiction
// before office matching and never let a chair fall back to a local governing body.
export function texasChairUnit(
  row: ChairRow,
  units: readonly Pick<BJurisdiction, 'name' | 'source_key' | 'state' | 'kind'>[],
  today: string,
  carried = false,
): string | null {
  if (
    row.directory !== TX_DEMOCRATIC_CHAIRS.key ||
    row.source_url !== TX_DEMOCRATIC_CHAIRS.url ||
    row.unit_kind !== null ||
    row.seat !== null ||
    row.office_title === null ||
    texasChairOfficeTitle(row.unit_name, row.office_title) === null ||
    !reviewed(today) ||
    !reviewed(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= (carried ? 60 : 7) * 86_400_000)
  )
    return null;
  const found = units.filter(
    (unit) =>
      unit.state === 'TX' &&
      unit.kind === 'party' &&
      unit.name === row.unit_name &&
      /^party:TX:48\d{3}:democratic$/u.test(unit.source_key),
  );
  return found.length === 1 ? (found[0]?.source_key ?? null) : null;
}

export function parseTexasDemocraticChairs(html: string, today: string): DirectoryRead {
  const { key: directory, url } = TX_DEMOCRATIC_CHAIRS;
  const invalid = { kind: 'format', directory, url } as const;
  if (!reviewed(today)) return invalid;
  const $ = load(html);
  const table = $('table');
  const headings = table
    .find('thead th')
    .toArray()
    .map((e) => words($(e).text()));
  const entries = table.find('tbody > tr');
  if (
    words($('title').text()) !== 'COUNTY PARTIES | Texas Democratic Party' ||
    $('link[rel=canonical]').attr('href') !== url ||
    table.length !== 1 ||
    headings.length !== 4 ||
    headings[0] !== 'County' ||
    headings[1] !== ROLE ||
    headings[2] !== 'Contact' ||
    entries.length === 0 ||
    entries.length > 254
  )
    return invalid;

  const seen = new Set<string>();
  const rowsToCheck: DirectoryRow[] = [];
  let unread = 0;
  for (const element of entries.toArray()) {
    const cells = $(element).children('td');
    if (cells.length !== 4 || cells.slice(0, 2).find('a,br,script,style,[hidden]').length !== 0)
      return invalid;
    const printed = words(cells.eq(0).text());
    const county =
      printed === 'LaSalle County'
        ? 'La Salle County'
        : printed === 'De Witt County'
          ? 'DeWitt County'
          : printed;
    const key = county.toLowerCase();
    if (!COUNTY.test(county) || seen.has(key)) return invalid;
    seen.add(key);
    const name = words(cells.eq(1).text());
    const holder = holderName(name);
    if (
      !holder ||
      disputed.has(county) ||
      /\b(?:acting|appointed|chair|co-chair|county|deputy|elect|interim|office|open|party|pending|position|resigned|temporary|unknown|vacant|vacancy|vice|not available)\b/iu.test(
        name,
      )
    ) {
      unread++;
      continue;
    }
    rowsToCheck.push(
      directoryRow({
        directory,
        unit: { state: 'TX', kind: null, name: county + PARTY, county },
        officeTitle: ROLE,
        holder,
        readOn: today,
        sourceUrl: url,
        quote: printed + ' ' + name,
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(rowsToCheck);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readTexasDemocraticChairs(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = TX_DEMOCRATIC_CHAIRS;
  if (!reviewed(ctx.today)) return { kind: 'not_found', directory, url };
  const body = await fetchBody(ctx, url, { class: 'adapter', state: 'TX', maxBytes: 3_000_000 });
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== url) return { kind: 'format', directory, url };
  return parseTexasDemocraticChairs(new TextDecoder().decode(body.bytes), ctx.today);
}
