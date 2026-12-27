// A current county directory with one reviewed, headerless Word table. Any
// new edition needs review of its columns and its precinct labels before use.
import { createHash } from 'node:crypto';
import { text } from 'node:stream/consumers';
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import yauzl from 'yauzl';
import type { RunContext } from '../../lib/runner.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

const directory = 'id-twin-falls-committee';
const page = 'https://twinfallscounty.org/election/committeemen/';
const heading = 'Precinct Committeemen';
const label = 'Republican-Party-Precinct-Committeemen-Updated-10-9-2026';
const report = 'https://twinfallscounty.org/wp-content/uploads/' + label + '.docx';
const digest = 'bc9c98e735b3385270061d569d479e6b6932f9cac813ab62acc882494e1e43c7';
const asOf = '2026-10-09';
const unit = 'Twin Falls County Republican Party';
const unitKey = 'party:ID:16083:republican';
const role = 'Precinct Committeeman, Precinct ';

export const TWIN_FALLS: DirectorySource = {
  key: directory,
  state: 'ID',
  name: heading,
  publisher: 'Twin Falls County',
  url: page,
  hosts: ['twinfallscounty.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://twinfallscounty.org/terms-of-use/',
    sentence:
      'The web pages may be used to review and retrieve publicly available government information.',
    readOn: '2026-12-20',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat', 'asOf', 'bodyPage'],
  notes:
    'Read only the dated October Republican committee table linked from the county directory. The separate precinct captains list is outside this review.',
};

// The complete 44-label October register matches the May 19 county contest
// labels. Each has one 2020 VTD name. The county writes Twin Falls as TF on
// that map. VTD identifiers are lookup values, never precinct numbers.
const seats = new Map<string, { seat: string; district: string }>([
  ['Buhl 1', { seat: 'Buhl 01', district: 'tiger:vtd:16083832301' }],
  ['Buhl 2', { seat: 'Buhl 02', district: 'tiger:vtd:16083832302' }],
  ['Buhl 3', { seat: 'Buhl 03', district: 'tiger:vtd:16083832503' }],
  ['Buhl 4', { seat: 'Buhl 04', district: 'tiger:vtd:16083832504' }],
  ['Buhl 5', { seat: 'Buhl 05', district: 'tiger:vtd:16083832505' }],
  ['Castleford', { seat: 'Castleford', district: 'tiger:vtd:16083832303' }],
  ['Deep Creek', { seat: 'Deep Creek', district: 'tiger:vtd:16083832304' }],
  ['Filer 1', { seat: 'Filer 01', district: 'tiger:vtd:16083832506' }],
  ['Filer 2', { seat: 'Filer 02', district: 'tiger:vtd:16083832507' }],
  ['Filer 3', { seat: 'Filer 03', district: 'tiger:vtd:16083832508' }],
  ['Hansen', { seat: 'Hansen', district: 'tiger:vtd:16083832509' }],
  ['Hollister', { seat: 'Hollister', district: 'tiger:vtd:16083832510' }],
  ['Kimberly 1', { seat: 'Kimberly 01', district: 'tiger:vtd:16083832511' }],
  ['Kimberly 2', { seat: 'Kimberly 02', district: 'tiger:vtd:16083832512' }],
  ['Kimberly 3', { seat: 'Kimberly 03', district: 'tiger:vtd:16083832513' }],
  ['Kimberly 4', { seat: 'Kimberly 04', district: 'tiger:vtd:16083832514' }],
  ['Maroa', { seat: 'Maroa', district: 'tiger:vtd:16083832305' }],
  ['Murtaugh', { seat: 'Murtaugh', district: 'tiger:vtd:16083832501' }],
  ['Twin Falls 1', { seat: 'TF 01', district: 'tiger:vtd:16083832401' }],
  ['Twin Falls 10', { seat: 'TF 10', district: 'tiger:vtd:16083832410' }],
  ['Twin Falls 11', { seat: 'TF 11', district: 'tiger:vtd:16083832411' }],
  ['Twin Falls 12', { seat: 'TF 12', district: 'tiger:vtd:16083832412' }],
  ['Twin Falls 13', { seat: 'TF 13', district: 'tiger:vtd:16083832413' }],
  ['Twin Falls 14', { seat: 'TF 14', district: 'tiger:vtd:16083832414' }],
  ['Twin Falls 15', { seat: 'TF 15', district: 'tiger:vtd:16083832415' }],
  ['Twin Falls 16', { seat: 'TF 16', district: 'tiger:vtd:16083832416' }],
  ['Twin Falls 17', { seat: 'TF 17', district: 'tiger:vtd:16083832417' }],
  ['Twin Falls 18', { seat: 'TF 18', district: 'tiger:vtd:16083832418' }],
  ['Twin Falls 19', { seat: 'TF 19', district: 'tiger:vtd:16083832419' }],
  ['Twin Falls 2', { seat: 'TF 02', district: 'tiger:vtd:16083832402' }],
  ['Twin Falls 20', { seat: 'TF 20', district: 'tiger:vtd:16083832420' }],
  ['Twin Falls 21', { seat: 'TF 21', district: 'tiger:vtd:16083832421' }],
  ['Twin Falls 22', { seat: 'TF 22', district: 'tiger:vtd:16083832422' }],
  ['Twin Falls 23', { seat: 'TF 23', district: 'tiger:vtd:16083832423' }],
  ['Twin Falls 24', { seat: 'TF 24', district: 'tiger:vtd:16083832524' }],
  ['Twin Falls 25', { seat: 'TF 25', district: 'tiger:vtd:16083832525' }],
  ['Twin Falls 26', { seat: 'TF 26', district: 'tiger:vtd:16083832526' }],
  ['Twin Falls 3', { seat: 'TF 03', district: 'tiger:vtd:16083832403' }],
  ['Twin Falls 4', { seat: 'TF 04', district: 'tiger:vtd:16083832404' }],
  ['Twin Falls 5', { seat: 'TF 05', district: 'tiger:vtd:16083832405' }],
  ['Twin Falls 6', { seat: 'TF 06', district: 'tiger:vtd:16083832406' }],
  ['Twin Falls 7', { seat: 'TF 07', district: 'tiger:vtd:16083832407' }],
  ['Twin Falls 8', { seat: 'TF 08', district: 'tiger:vtd:16083832408' }],
  ['Twin Falls 9', { seat: 'TF 09', district: 'tiger:vtd:16083832409' }],
]);
// Under Idaho Code §§ 34-624(1) and 34-601(1), precinct committeemen elected in May 2026
// serve two-year terms until the eighth day after the May 16, 2028 primary (2028-05-24).
export const TWIN_FALLS_TERM_END = '2028-05-23';

export function twinFallsPeriod(day: string) {
  return day >= asOf && day <= TWIN_FALLS_TERM_END;
}

/** Active two-year precinct term window plus the 60-day post-term-end hold window. */
export function twinFallsHoldPeriod(day: string, holdDays = 60): boolean {
  if (twinFallsPeriod(day)) return true;
  if (day < asOf) return false;
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${TWIN_FALLS_TERM_END}T00:00:00.000Z`)) /
    86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}

export function twinFallsListing(html: string) {
  const $ = load(html);
  const heads = $('h1,h2,h3').filter((_, h) => words($(h).text()) === heading);
  const links = $('a').filter(
    (_, a) =>
      /republican/iu.test(words($(a).text())) || /republican/iu.test($(a).attr('href') ?? ''),
  );
  return (
    heads.length === 1 &&
    links.length === 1 &&
    words(links.text()) === label &&
    links.attr('href') === report
  );
}

function member(raw: string, first: string, last: string, day: string) {
  const seat = seats.get(raw)?.seat;
  const full = first + ' ' + last;
  const holder = holderName(full);
  if (
    !seat ||
    !holder ||
    holder.full !== full ||
    !holder.first ||
    !holder.last ||
    !first ||
    !last ||
    /\b(?:vacant|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|appointed|vacancy)\b/iu.test(
      full,
    )
  )
    return null;
  const row = directoryRow({
    directory,
    unit: { state: 'ID', kind: null, name: unit, county: null },
    holder,
    seat,
    officeTitle: role + seat,
    party: 'republican',
    readOn: day,
    asOf,
    sourceUrl: page,
    bodyPage: report,
    quote: [heading, label, raw, first, last].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function twinFallsRows(xml: string, day: string) {
  const $ = load(xml, { xml: true });
  const lines = $('w\\:tbl w\\:tr');
  if (!twinFallsPeriod(day) || $('w\\:tbl').length !== 1 || lines.length !== seats.size)
    return null;
  const seen = new Set<string>(),
    names = new Set<string>(),
    rows: DirectoryRow[] = [];
  for (const line of lines.toArray()) {
    const cells = $(line)
      .children('w\\:tc')
      .toArray()
      .map((c) => words($(c).find('w\\:t').text()));
    const [raw, first, last] = cells;
    if (cells.length !== 3 || !raw || !first || !last || seen.has(raw)) return null;
    seen.add(raw);
    const row = member(raw, first, last, day);
    const key = row?.holder && nameKey(row.holder.first, row.holder.last);
    if (!row || !key || names.has(key)) return null;
    names.add(key);
    rows.push(row);
  }
  return rows;
}

export function twinFallsTitle(name: string, title: string, seat: string | null) {
  return name === unit && seat && title === role + seat ? name + ' ' + title : null;
}
export function twinFallsDistrict(row: DirectoryHolder) {
  const [, , raw, first, last] = row.quote.split(' … ');
  if (!raw || !first || !last) return null;
  const proof = member(raw, first, last, row.read_on);
  if (
    !proof?.holder ||
    row.quote !== proof.quote ||
    row.name !== proof.holder.full ||
    row.first !== proof.holder.first ||
    row.last !== proof.holder.last ||
    row.middle !== proof.holder.middle ||
    row.suffix !== proof.holder.suffix ||
    row.seat !== proof.seat ||
    row.office_title !== proof.officeTitle
  )
    return null;
  return seats.get(raw)?.district ?? null;
}
export function twinFallsUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'state' | 'kind' | 'source_key' | 'name'>[],
  day: string,
  carried = false,
) {
  if (
    row.directory !== directory ||
    row.source_url !== page ||
    row.body_page !== report ||
    row.unit_name !== unit ||
    row.unit_kind !== null ||
    row.as_of !== asOf ||
    row.roster_party !== 'republican' ||
    row.role !== null ||
    row.term_start !== null ||
    row.term_end !== null ||
    row.term_years !== null ||
    row.saved_at ||
    row.council_term ||
    row.unit_site ||
    row.body_name ||
    row.body_size ||
    row.meeting_schedule ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(day) ||
    (!carried && !twinFallsHoldPeriod(day)) ||
    !twinFallsPeriod(row.read_on) ||
    row.read_on > day ||
    !(
      Date.parse(day) - Date.parse(row.read_on) <=
      (carried || !twinFallsPeriod(day) ? 60 : 7) * 86400000
    ) ||
    !twinFallsDistrict(row)
  )
    return null;
  const found = units.filter((u) => u.source_key === unitKey);
  return found.length === 1 &&
    found[0]?.state === 'ID' &&
    found[0].kind === 'party' &&
    found[0].name === unit
    ? unitKey
    : null;
}

export function twinFallsOffice(
  refs: readonly OfficeRefRow[] | undefined,
  district: string | undefined | null,
) {
  if (!district || !refs) return null;
  const matches = refs.filter((r) => r.jurisdiction_key === unitKey && r.district_key === district);
  const ref = matches[0];
  if (
    matches.length !== 1 ||
    !ref ||
    ref.ramp !== 'precinct' ||
    ref.origin !== 's04-expand' ||
    ref.office_type_id !== 'party-precinct-committee' ||
    ref.county_geoid !== '16083' ||
    ref.jurisdiction_kind !== 'party' ||
    ref.party !== 'republican' ||
    ref.partisan !== true ||
    ref.seats !== 1 ||
    ref.template_seats !== 1 ||
    ref.party_selection !== 'primary_ballot' ||
    ref.template_key !== 'precinct-committeeman' ||
    ref.schedule !== 'id_party_primary' ||
    ref.track_set !== 'id_party_precinct_committee' ||
    ref.identity !== unitKey + '|precinct-committeeman|' + district
  )
    return null;
  return ref.slug;
}

async function unpack(bytes: Buffer) {
  try {
    const zip = await yauzl.fromBufferPromise(bytes, { lazyEntries: true });
    try {
      let xml: string | null = null;
      for await (const entry of zip.eachEntry()) {
        if (entry.fileName !== 'word/document.xml') continue;
        if (xml !== null || entry.uncompressedSize > 500000) return null;
        xml = await text(await zip.openReadStreamPromise(entry));
      }
      return xml;
    } finally {
      zip.close();
    }
  } catch {
    return null;
  }
}
async function read(ctx: RunContext, url: string) {
  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'ID',
      class: 'adapter',
      transientStream: true,
      maxBytes: 250000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        parts.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url } as const;
  return Buffer.concat(parts);
}
export async function readTwinFalls(ctx: RunContext): Promise<DirectoryRead> {
  if (!twinFallsPeriod(ctx.today)) return { kind: 'not_found', directory, url: page };
  const html = await read(ctx, page);
  if (!Buffer.isBuffer(html)) return html;
  if (!twinFallsListing(html.toString('utf8'))) return { kind: 'format', directory, url: page };
  const bytes = await read(ctx, report);
  if (!Buffer.isBuffer(bytes)) return bytes;
  const actualDigest = createHash('sha256').update(bytes).digest('hex');
  if (actualDigest !== digest) {
    ctx.log.info('local.id_twin_falls_edition_changed', { directory, digest: actualDigest });
  }
  const xml = await unpack(bytes);
  const rows = xml && twinFallsRows(xml, ctx.today);
  if (!rows) return { kind: 'format', directory, url: report };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, 0, 0),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
