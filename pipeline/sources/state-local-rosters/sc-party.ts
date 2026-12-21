// The state party directory reports county chairs. A listing
// establishes neither a convention result nor the start date of an individual's service.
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

export const SC_DEMOCRATIC_CHAIRS: DirectorySource = {
  key: 'sc-democratic-county-chairs',
  state: 'SC',
  name: 'County Parties',
  publisher: 'South Carolina Democratic Party',
  url: 'https://scdp.org/our-party/county-parties/',
  hosts: ['scdp.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://scdp.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-17',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'County chair roster only. Omit contact fields and disputed listings. Review again before 2027 county conventions.',
};

const PARTY = ' Democratic Party';
const ROLE = 'Chair';
const COUNTY = /^[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)? County$/u;

function reviewed(day: string): boolean {
  return day >= '2026-12-17' && day <= '2026-12-31' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function southCarolinaChairOfficeTitle(unitName: string, role: string): string | null {
  if (role !== ROLE || !unitName.endsWith(PARTY)) return null;
  const county = unitName.slice(0, -PARTY.length);
  return COUNTY.test(county) ? unitName + ' Chairman' : null;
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
export function southCarolinaChairUnit(
  row: ChairRow,
  units: readonly Pick<BJurisdiction, 'name' | 'source_key' | 'state' | 'kind'>[],
  today: string,
): string | null {
  if (
    row.directory !== SC_DEMOCRATIC_CHAIRS.key ||
    row.source_url !== SC_DEMOCRATIC_CHAIRS.url ||
    row.unit_kind !== null ||
    row.seat !== null ||
    row.office_title === null ||
    southCarolinaChairOfficeTitle(row.unit_name, row.office_title) === null ||
    !reviewed(today) ||
    !reviewed(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000)
  )
    return null;
  const found = units.filter(
    (unit) =>
      unit.state === 'SC' &&
      unit.kind === 'party' &&
      unit.name === row.unit_name &&
      /^party:SC:45\d{3}:democratic$/u.test(unit.source_key),
  );
  return found.length === 1 ? (found[0]?.source_key ?? null) : null;
}

export function parseSouthCarolinaDemocraticChairs(html: string, today: string): DirectoryRead {
  const { key: directory, url } = SC_DEMOCRATIC_CHAIRS;
  const invalid = { kind: 'format', directory, url } as const;
  if (!reviewed(today)) return invalid;
  const $ = load(html);
  const titles = $('title').toArray();
  const grid = $('.county-boxes .supporters-grid .grid-columns');
  const entries = grid.children('a.supporters-item.has-popup');
  if (
    titles.length === 0 ||
    titles.some(
      (title) => words($(title).text()) !== 'County Parties – South Carolina Democratic Party',
    ) ||
    $('link[rel=canonical]').length !== 1 ||
    $('link[rel=canonical]').attr('href') !== url ||
    $('.county-boxes').length !== 1 ||
    entries.length === 0 ||
    entries.length > 46 ||
    entries.length !== grid.children('div.supporter-popup').length
  )
    return invalid;

  const seen = new Set<string>();
  const rowsToCheck: DirectoryRow[] = [];
  let unread = 0;
  for (const element of entries.toArray()) {
    // The hidden popup repeats each visible card. Count it once and check that the
    // two headings and the chair label describe the same person and county.
    const card = $(element);
    const popup = card.next('div.supporter-popup');
    const detail = popup.find('.popup-stuff');
    if (
      detail.length !== 1 ||
      [card, popup].some(
        (part) =>
          part.find('h3').length !== 1 ||
          part.find('h4').length !== 1 ||
          part.find('h3 *,h4 *,h3[hidden],h4[hidden]').length > 0,
      )
    )
      return invalid;
    const county = words(card.find('h3').text());
    const printed = words(card.find('h4').text());
    if (
      !COUNTY.test(county) ||
      seen.has(county.toLowerCase()) ||
      words(popup.find('h3').text()) !== county ||
      words(popup.find('h4').text()) !== printed
    )
      return invalid;
    seen.add(county.toLowerCase());

    const name = printed.replace(/, Chair$/u, '');
    const holder = holderName(name);
    // The first two lines repeat the office and name. Later lines include contacts.
    const [role, listed] = detail.text().trim().split(/\r?\n/u, 2);
    if (
      !printed.endsWith(', Chair') ||
      !holder ||
      !role ||
      !listed ||
      !/^(?:County )?Chair$/u.test(words(role)) ||
      words(detail.find('strong').first().text()) !== words(role) ||
      words(listed)
        .replace(/^NAME:\s*/iu, '')
        .replace(/[‘’]/gu, "'")
        .replace(/[“”]/gu, '"') !== name.replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"') ||
      /(?:,(?! (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$))|[/&]|\b(?:acting|and|appointed|chair|chairman|county|deputy|disputed|elect|former|interim|office|open|party|pending|position|resigned|temporary|unknown|vacant|vacancy|vice|not available)\b/iu.test(
        name,
      )
    ) {
      unread++;
      continue;
    }
    rowsToCheck.push(
      directoryRow({
        directory,
        unit: { state: 'SC', kind: null, name: county + PARTY, county },
        officeTitle: ROLE,
        holder,
        readOn: today,
        sourceUrl: url,
        quote: printed + ' ' + county,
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

export async function readSouthCarolinaDemocraticChairs(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = SC_DEMOCRATIC_CHAIRS;
  if (!reviewed(ctx.today)) return { kind: 'not_found', directory, url };
  const body = await fetchBody(ctx, url, { class: 'adapter', state: 'SC', maxBytes: 1_500_000 });
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== url) return { kind: 'format', directory, url };
  return parseSouthCarolinaDemocraticChairs(new TextDecoder().decode(body.bytes), ctx.today);
}
