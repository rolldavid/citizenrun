// The clerk publishes the current term's elected and appointed committee members.
// The two party reports have different column positions and independent update dates.
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

const clerk = 'https://sangamonil.gov/departments/a-c/county-clerk/';
const maps = clerk + 'elections/election-information/maps';
const blob = 'https://sangamondepartments.blob.core.windows.net';
const url = clerk + 'elected-officials/local-officials/precinct-committeeperson';
const directory = 'il-sangamon-precinct-committeepersons';
export const SANGAMON_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'IL',
  name: 'Precinct Committeepersons (Term 2026-2028)',
  publisher: 'Sangamon County Clerk',
  url,
  hosts: ['sangamonil.gov', new URL(blob).hostname],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://sangamonil.gov/terms',
    sentence: null,
    readOn: '2026-12-20',
  },
  fields: ['holder', 'party', 'officeTitle', 'seat', 'selection', 'asOf'],
  notes:
    'Read the two clerk-linked public reports against the precinct map index. Keep only reviewed office labels, never contacts, temporary links or a claim of boundary continuity.',
};
const parties = ['Democratic', 'Republican'] as const;
type Party = (typeof parties)[number];
const heading = (party: Party) => '2026 - 2028 ' + party + ' Precinct Committeepersons';
const partyUnit = (party: Party) => 'Sangamon County ' + party + ' Party';
const role = 'Precinct Committeeperson, Precinct ';
function seatLabel(label: string) {
  const m = /^([A-Z]+(?: [A-Z]+)*) (\d{1,3})$/u.exec(words(label).toUpperCase());
  return m?.[1] && m[2] && Number(m[2]) > 0 ? m[1] + ' ' + m[2].padStart(3, '0') : null;
}
// The 60 reviewed precincts have the same complete township label sets in the
// clerk index and 2020 inventory. Capital, Rochester and Woodside differ.
const reviewed = new Map<string, number>([
  ['AUBURN', 5],
  ['BALL', 5],
  ['BUFFALO HART', 1],
  ['CARTWRIGHT', 1],
  ['CHATHAM', 5],
  ['CLEARLAKE', 7],
  ['COOPER', 1],
  ['COTTON HILL', 1],
  ['CURRAN', 2],
  ['DIVERNON', 2],
  ['FANCY CREEK', 5],
  ['GARDNER', 4],
  ['ILLIOPOLIS', 1],
  ['ISLAND GROVE', 1],
  ['LANESVILLE', 1],
  ['LOAMI', 1],
  ['MAXWELL', 1],
  ['MECHANICSBURG', 3],
  ['NEW BERLIN', 1],
  ['PAWNEE', 3],
  ['SPRINGFIELD', 5],
  ['TALKINGTON', 1],
  ['WILLIAMS', 3],
]);
function supported(label: string) {
  return (
    (reviewed.get(label.slice(0, -4)) ?? 0) >= Number(label.slice(-3)) &&
    Number(label.slice(-3)) > 0
  );
}
function writtenDate(value: string) {
  const [, month, day, year] = /^(\d{1,2})\/(\d{1,2})\/(26|27|2026|2027)$/u.exec(value) ?? [];
  if (!month || !day || !year) return null;
  const date = '20' + year.slice(-2) + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
  const instant = new Date(date);
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === date
    ? date
    : null;
}
// Recheck the listing weekly. The clerk's "Updated" date is a separate fact.
// Stop before the next primary year, without inventing a personal term end.
function inPeriod(asOf: string, read: string, today: string) {
  return (
    asOf >= '2026-03-17' &&
    asOf <= read &&
    read <= today &&
    today < '2028-01-01' &&
    Date.parse(today) - Date.parse(read) <= 7 * 86400000
  );
}
export function sangamonTitle(unit: string, title: string, seat: string | null) {
  return seat && title === role + seat && seatLabel(seat) === seat && supported(seat)
    ? unit + ' ' + title
    : null;
}
type Saved = {
  unit_kind: string | null;
  unit_name: string;
  seat: string | null;
  office_title: string | null;
  read_on: string;
  as_of?: string | undefined;
  name: string | null;
  source_url: string;
  quote: string;
  term_start: string | null;
  term_end: string | null;
};
export function sangamonUnit(
  row: Saved,
  units: readonly Pick<BJurisdiction, 'name' | 'source_key' | 'kind' | 'state'>[],
  today: string,
) {
  if (
    !row.as_of ||
    !inPeriod(row.as_of, row.read_on, today) ||
    row.source_url !== url ||
    row.unit_kind !== null ||
    !row.office_title ||
    !sangamonTitle(row.unit_name, row.office_title, row.seat) ||
    row.term_start !== null ||
    row.term_end !== null
  )
    return null;
  const party = parties.find(
    (p) => row.unit_name === partyUnit(p) && row.quote.startsWith(heading(p) + ' … '),
  );
  if (!party) return null;
  const [, stamp, label, full, status, ...rest] = row.quote.split(' … ');
  const date = status && /^(?:Elected|Appointed) (.+)$/u.exec(status)?.[1];
  const start = date && writtenDate(date);
  if (
    rest.length ||
    !start ||
    start < '2026-03-17' ||
    start > row.as_of ||
    !label ||
    seatLabel(label) !== row.seat ||
    !row.name ||
    row.name !== full ||
    !stamp?.startsWith('Updated ') ||
    writtenDate(stamp.slice(8)) !== row.as_of
  )
    return null;
  const key = 'party:IL:17167:' + party.toLowerCase();
  return units.filter(
    (u) =>
      u.name === row.unit_name && u.kind === 'party' && u.state === 'IL' && u.source_key === key,
  ).length === 1
    ? key
    : null;
}

export function parseSangamonReport(
  pages: readonly (readonly PdfItem[])[],
  party: Party,
  today: string,
) {
  if (pages.length !== 5) return null;
  const d = party === 'Democratic';
  const columns = d
    ? { label: 20, first: 113, middle: 167, last: 227, status: 668 }
    : { label: 19, first: 112, middle: 200, last: 251, status: 684 };
  const seats = new Set<string>();
  const rows: DirectoryRow[] = [];
  let revision: string | null = null;
  for (const [i, page] of pages.entries()) {
    const header = page.filter((p) => p.y >= 545).map((p) => p.str);
    if (
      header.join('|') !==
      heading(party) + '|Precinct|First|M.|Last|Address|A/L/B|City|St.|Zip|Start Date'
    )
      return null;
    const dates = page.filter((p) => p.str.startsWith('Updated '));
    const stamp = dates[0]?.str;
    const asOf = stamp && writtenDate(stamp.slice(8));
    if (
      !stamp ||
      !asOf ||
      dates.length !== 1 ||
      !inPeriod(asOf, today, today) ||
      (revision && revision !== asOf) ||
      !page.some((p) => p.x === (d ? 768 : 774) && p.str === String(i + 1))
    )
      return null;
    revision = asOf;
    const labels = page.filter((p) => p.x === columns.label);
    if (!labels.length) return null;
    for (const label of labels) {
      const seat = seatLabel(label.str);
      if (!seat || seats.has(seat)) return null;
      seats.add(seat);
      const cells = page.filter((p) => p.y === label.y);
      const at = (x: number) => cells.filter((p) => p.x === x);
      if (at(columns.label).length !== 1 || at(columns.first).length !== 1) return null;
      const first = at(columns.first)[0]?.str;
      if (!first || first === 'VACANT' || !supported(seat)) continue;
      const middle = at(columns.middle),
        last = at(columns.last),
        status = at(columns.status);
      const stated = status[0]?.str;
      const m = stated && /^(Elected|Appointed) (\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4}))$/u.exec(stated);
      const date = m && m[2] && writtenDate(m[2]);
      if (
        !m ||
        !date ||
        date < '2026-03-17' ||
        date > asOf ||
        status.length !== 1 ||
        middle.length > 1 ||
        last.length !== 1 ||
        !last[0]?.str
      )
        continue;
      const full = words([first, middle[0]?.str, last[0].str].join(' '));
      const holder = holderName(full);
      if (!holder || /\b(?:vacant|unknown|unfilled|resigned|removed)\b/iu.test(full)) continue;
      rows.push(
        directoryRow({
          directory,
          unit: { state: 'IL', kind: null, name: partyUnit(party), county: 'Sangamon County' },
          officeTitle: role + seat,
          seat,
          holder,
          party,
          selection: m[1] === 'Elected' ? 'elected' : 'appointed',
          // The date printed next to "Elected" does not establish when service began.
          sourceUrl: url,
          quote: [heading(party), stamp, label.str, full, stated].join(' … '),
          readOn: today,
          asOf,
        }),
      );
    }
  }
  for (const [town, count] of reviewed) {
    const labels = [...seats].filter((s) => s.slice(0, -4) === town);
    if (labels.length !== count || !labels.every(supported)) return null;
  }
  return seats.size === 166 && rows.length ? { seats, rows } : null;
}

function clerkLink(html: Uint8Array, party: Party) {
  const $ = load(Buffer.from(html));
  if (!words($('body').text()).includes(SANGAMON_COMMITTEE.name)) return null;
  const links = $('a')
    .toArray()
    .filter((a) => words($(a).text()) === party + ' Precinct Committeeperson (PDF)');
  const value = links[0] && $(links[0]).attr('href');
  const target = value && URL.parse(value);
  if (
    links.length !== 1 ||
    !target ||
    target.origin !== blob ||
    target.username ||
    target.password ||
    target.hash
  )
    return null;
  const file =
    party === 'Democratic'
      ? 'Democratic%20Precinct%20Committeeepersons.pdf'
      : 'Republican%20Precinct%20Committeepersons.pdf';
  if (
    target.pathname !==
      '/dnnfiles/Clerk/Elected-Officials/Precinct%20Committeepersons/2026%20Web%20' + file ||
    [...target.searchParams.keys()].sort().join(',') !== 'si,sig,sr,sv'
  )
    return null;
  return target.href;
}
export function clerkMapsAgree(html: Uint8Array, seats: ReadonlySet<string>) {
  const $ = load(Buffer.from(html));
  const found = new Set<string>();
  const townships = new Set([...seats].map((s) => s.slice(0, -4)));
  for (const a of $('a').toArray()) {
    const target = URL.parse($(a).attr('href') ?? '');
    if (
      target?.origin !== blob ||
      !target.pathname.startsWith('/dnnfiles/Clerk/Elections/Maps/') ||
      !target.pathname.endsWith('.pdf')
    )
      continue;
    const name = words($(a).text()).toUpperCase();
    const label = seatLabel(name);
    const town = label ? label.slice(0, -4) : name;
    if (!townships.has(town)) continue;
    // An unnumbered township link must have exactly one numbered seat on both reports.
    if (!label && [...seats].filter((s) => s.slice(0, -4) === town).length !== 1) return false;
    const key = label ?? town + ' 001';
    if (!seats.has(key) || found.has(key)) return false;
    found.add(key);
  }
  return found.size === seats.size && found.size === 166;
}

async function stream(
  ctx: RunContext,
  link: string,
): Promise<{ kind: 'ok'; bytes: Buffer } | FetchFailure> {
  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: link,
      state: 'IL',
      class: 'adapter',
      transientStream: true,
      maxBytes: 4000000,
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
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.status !== 200 || result.aborted || result.finalUrl !== link)
    return { kind: 'fetch_error', url };
  return { kind: 'ok', bytes: Buffer.concat(parts) };
}
export async function readSangamon(ctx: RunContext): Promise<DirectoryRead> {
  const invalid = { kind: 'format', directory, url } as const;
  if (ctx.today >= '2028-01-01') return { kind: 'not_found', directory, url };
  try {
    const landing = await stream(ctx, url);
    if (landing.kind !== 'ok') return readFailure(directory, landing);
    const index = await stream(ctx, maps);
    if (index.kind !== 'ok') return readFailure(directory, index);
    const results: DirectoryRow[] = [];
    for (const party of parties) {
      const link = clerkLink(landing.bytes, party);
      if (!link) return invalid;
      const pdf = await stream(ctx, link);
      if (pdf.kind !== 'ok') return readFailure(directory, pdf);
      if (pdf.bytes.toString('ascii', 0, 5) !== '%PDF-') return invalid;
      const parsed = parseSangamonReport(await pdfItems(pdf.bytes), party, ctx.today);
      if (!parsed || !clerkMapsAgree(index.bytes, parsed.seats)) return invalid;
      results.push(...parsed.rows);
    }
    const { rows, droppedContact } = cleanRows(results);
    if (!rows.length) return invalid;
    return {
      kind: 'ok',
      directory,
      rows,
      counts: countsOf(rows, 4, droppedContact, 0),
      failed: [],
      refused: [],
      unreadLines: [],
    };
  } catch {
    // A transport error may reference the temporary link. Never return or log it.
    return { kind: 'failed', directory };
  }
}
