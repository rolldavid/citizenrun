// Sitting Democratic Precinct Committee Officer roster for Kitsap County,
// Washington (RCW 29A.80.051, 2026-2028 term). Reads the official PCO PDF
// linked from the Kitsap County Democrats PCO page (Precinct, First, Last Name,
// Legislative District) with zero personal contact fields.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['wa-kitsap-democratic-pcos'] as const;

const DIRECTORY = SOURCE_IDS[0];
const LANDING_URL = 'https://kitsapdemocrats.org/pcos/';
const PDF_PREFIX = 'https://kitsapdemocrats.org/';
const EXPECTED_TITLE = 'PCOs | Kitsap County Democrats';
const UNIT_NAME = 'Kitsap County Democratic Party';
const UNIT_KEY = 'party:WA:53035:democratic';
const ROLE_PREFIX = 'Precinct Committee Officer, Precinct ';
const SEP = ' … ';

export const WA_KITSAP_DEMOCRATIC_PCOS: DirectorySource = {
  key: DIRECTORY,
  state: 'WA',
  name: 'Kitsap County Democrats Precinct Committee Officers',
  publisher: 'Kitsap County Democrats',
  url: LANDING_URL,
  hosts: ['kitsapdemocrats.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Sitting Kitsap County Democratic Precinct Committee Officers from the public PDF linked on the county party PCO page. Mapped to actual 2020 Kitsap County voting districts; source PDF contains zero personal contact fields.',
};

export const WA_PARTY_BATCH4_SOURCES: readonly DirectorySource[] = [
  WA_KITSAP_DEMOCRATIC_PCOS,
] as const;

// Complete 214 actual 2020 Census voting districts for Kitsap County, WA (53035).
const KITSAP_VTDS = new Map<string, string>([
  ['001', 'BREMERTON 001'],
  ['002', 'BREMERTON 002'],
  ['003', 'BREMERTON 003'],
  ['005', 'BREMERTON 005'],
  ['006', 'BREMERTON 006'],
  ['007', 'BREMERTON 007'],
  ['012', 'BREMERTON 012'],
  ['013', 'BREMERTON 013'],
  ['015', 'BREMERTON 015'],
  ['016', 'BREMERTON 016'],
  ['022', 'BREMERTON 022'],
  ['029', 'BREMERTON 029'],
  ['030', 'BREMERTON 030'],
  ['031', 'BREMERTON 031'],
  ['032', 'BREMERTON 032'],
  ['037', 'BREMERTON 037'],
  ['040', 'BREMERTON 040'],
  ['041', 'BREMERTON 041'],
  ['046', 'BREMERTON 046'],
  ['051', 'BREMERTON 051'],
  ['052', 'BREMERTON 052'],
  ['053', 'BREMERTON 053'],
  ['054', 'BREMERTON 054'],
  ['055', 'BREMERTON 055'],
  ['056', 'BREMERTON 056'],
  ['058', 'BREMERTON 058'],
  ['065', 'ILLAHEE'],
  ['066', 'SYLVAN'],
  ['067', 'RAINIER'],
  ['073', 'PERRY'],
  ['082', 'UELAND'],
  ['083', 'ROCKY POINT'],
  ['084', 'RIDGEWAY'],
  ['085', 'KITSAP LAKE'],
  ['086', 'POWERLINE'],
  ['087', 'BAYVIEW'],
  ['088', 'BREMERTON 088'],
  ['090', 'MARION'],
  ['095', 'NAVY YARD CITY'],
  ['099', 'OLYMPIC'],
  ['101', 'TRIDENT'],
  ['102', 'FRONTIER'],
  ['103', 'OLYMPIC VIEW'],
  ['105', 'BROWNSVILLE'],
  ['106', 'OLD FRONTIER'],
  ['107', 'BREMERTON 107'],
  ['109', 'BREMERTON 109'],
  ['110', 'CHARLAND'],
  ['111', 'ALPINE'],
  ['112', 'HERITAGE PARK'],
  ['113', 'COUNTRY CLUB'],
  ['114', 'BREMERTON 114'],
  ['120', 'CLEAR CREEK'],
  ['121', 'BUCKLIN'],
  ['122', 'LUOTO'],
  ['125', 'COTTONWOOD'],
  ['126', 'FOREST RIDGE'],
  ['127', 'WOODMERE'],
  ['128', 'CENTRAL VALLEY'],
  ['129', 'WINSTON'],
  ['130', 'ERLANDS POINT'],
  ['131', 'REGAL'],
  ['135', 'FAIRVIEW'],
  ['137', 'FIRGLADE'],
  ['139', 'TIBARDIS'],
  ['140', 'GILBERTON'],
  ['141', 'RIDGEPOINT'],
  ['142', 'UNIVERSITY POINT'],
  ['143', 'KARIOTIS'],
  ['144', 'CAMBRIDGE'],
  ['146', 'SPINNAKER'],
  ['147', 'BARKER CREEK'],
  ['148', 'SANTA FE'],
  ['149', 'RIDGETOP'],
  ['150', 'MEADOWDALE'],
  ['151', 'SYMINGTON'],
  ['152', 'PIONEER'],
  ['153', 'LARSON'],
  ['155', 'SEABECK'],
  ['157', 'LOST HIGHWAY'],
  ['158', 'HOLLY'],
  ['159', 'BREMERTON 159'],
  ['160', 'SILVERDALE'],
  ['161', 'MORKEN'],
  ['162', 'APEX'],
  ['163', 'ANDERSON CREEK'],
  ['164', 'EAGLE CREST'],
  ['165', 'SUTTON'],
  ['170', 'TRACYTON'],
  ['173', 'VENA'],
  ['175', 'FUSON'],
  ['200', 'PORT ORCHARD 200'],
  ['201', 'PORT ORCHARD 201'],
  ['202', 'PORT ORCHARD 202'],
  ['203', 'PORT ORCHARD 203'],
  ['204', 'PORT ORCHARD 204'],
  ['205', 'PORT ORCHARD 205'],
  ['206', 'PORT ORCHARD 206'],
  ['207', 'PORT ORCHARD 207'],
  ['208', 'PORT ORCHARD 208'],
  ['209', 'PORT ORCHARD 209'],
  ['210', 'PORT ORCHARD 210'],
  ['211', 'CEDAR'],
  ['212', 'ANNAPOLIS'],
  ['213', 'BRASCH'],
  ['214', 'LAKE HELENA'],
  ['215', 'PORT ORCHARD 215'],
  ['216', 'MINTERBROOK'],
  ['217', 'SPRING CREEK'],
  ['218', 'BURLEY'],
  ['219', 'HUNTER'],
  ['220', 'PORT ORCHARD 220'],
  ['221', 'ALASKA'],
  ['222', 'WOODRIDGE'],
  ['223', 'NEBRASKA'],
  ['227', 'WHISPERING PINES'],
  ['230', 'FERNWOOD'],
  ['232', 'GLENWOOD'],
  ['240', 'HARPER'],
  ['241', 'YUKON'],
  ['242', 'WILSON CREEK'],
  ['245', 'LONG LAKE'],
  ['246', 'LOCKER'],
  ['247', 'EBBERT'],
  ['250', 'LUNDBERG'],
  ['252', 'CONVERSE'],
  ['255', 'MANCHESTER'],
  ['257', 'EVERGREEN'],
  ['258', 'WILLOCK'],
  ['259', 'FRAGARIA'],
  ['260', 'MULLENIX'],
  ['263', 'BANDIX'],
  ['265', 'OLALLA'],
  ['266', 'CRESCENT VALLEY'],
  ['267', 'OVERLOOK'],
  ['269', 'MADRONA'],
  ['270', 'PARKWOOD'],
  ['271', 'CONIFER'],
  ['272', 'SEDGWICK'],
  ['275', 'SINCLAIR'],
  ['278', 'SHERMAN HEIGHTS'],
  ['279', 'BERRY LAKE'],
  ['280', 'BELFAIR VALLEY'],
  ['281', 'SUNNYSLOPE'],
  ['282', 'DICKENSON'],
  ['283', 'DRIVE-IN'],
  ['285', 'TWIN LAKES'],
  ['292', 'LIGHTHOUSE POINT'],
  ['293', 'BREMERTON 293'],
  ['294', 'BREMERTON 294'],
  ['295', 'WATERMAN'],
  ['296', 'BREMERTON 296'],
  ['297', 'HEINS CREEK'],
  ['301', 'BLUE HERON'],
  ['302', 'AZALEA'],
  ['303', 'ERICKSEN'],
  ['304', 'WINSLOW'],
  ['305', 'WING POINT'],
  ['310', 'BLAKELY'],
  ['312', 'CRYSTAL SPRINGS'],
  ['314', 'FINCH'],
  ['315', 'FERNCLIFF'],
  ['317', 'EAGLE HARBOR'],
  ['318', 'FORT WARD'],
  ['320', 'ISLAND CENTER'],
  ['321', 'MEADOWMEER'],
  ['322', 'NEW BROOKLYN'],
  ['325', 'LIBERTY'],
  ['328', 'SKIFF POINT'],
  ['330', 'ROLLING BAY'],
  ['332', 'LOVGREN'],
  ['333', 'TOLO'],
  ['335', 'SEABOLD'],
  ['336', 'MANZANITA'],
  ['340', 'PORT MADISON'],
  ['345', 'TORVANGER'],
  ['401', 'POULSBO 401'],
  ['402', 'POULSBO 402'],
  ['403', 'POULSBO 403'],
  ['404', 'POULSBO 404'],
  ['405', 'POULSBO 405'],
  ['406', 'POULSBO 406'],
  ['407', 'POULSBO 407'],
  ['410', 'BREIDABLIK'],
  ['412', 'VINLAND'],
  ['413', 'BELLA VISTA'],
  ['414', 'BUCK LAKE'],
  ['415', 'HANSVILLE'],
  ['416', 'POINT NO POINT'],
  ['417', 'TWIN SPITS'],
  ['418', "S'KLALLAM"],
  ['419', 'POINT JEFFERSON'],
  ['420', 'INDIANOLA'],
  ['421', 'ORCA'],
  ['422', 'APPLE TREE'],
  ['423', 'HIGHLAND'],
  ['425', 'KEYPORT'],
  ['426', 'EVERGREEN RIDGE'],
  ['427', 'ISLAND LAKE'],
  ['430', 'KINGSTON'],
  ['435', 'LEMOLO'],
  ['440', 'LINCOLN'],
  ['441', 'BIG VALLEY'],
  ['442', 'LOFALL'],
  ['445', 'PEARSON'],
  ['450', 'PORT GAMBLE'],
  ['453', 'STRIEBEL'],
  ['454', 'GAMBLEWOOD'],
  ['455', 'SCANDIA'],
  ['458', 'MILLER BAY'],
  ['460', 'SUQUAMISH'],
  ['461', 'AUGUSTA'],
  ['463', 'TOTTEN'],
  ['464', 'SANDY HOOK'],
]);

const DISTRICT_BY_SEAT = new Map<string, string>(
  [...KITSAP_VTDS.entries()].map(([code, seat]) => [seat, 'tiger:vtd:53035000' + code]),
);

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|captain)\b/iu;

export function waBatch4Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-12-01' && day < '2028-12-01';
}

function cleanPcoName(first: string, last: string): HolderName | null {
  const full = words((first + ' ' + last).replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!full || NON_INCUMBENT.test(full)) return null;
  const holder = holderName(full);
  if (!holder || holder.full !== full || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(full, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export function waBatch4Title(
  unitName: string,
  title: string,
  seat: string | null,
): string | null {
  return unitName === UNIT_NAME && seat && title === ROLE_PREFIX + seat
    ? unitName + ' ' + title
    : null;
}

export function waBatch4District(row: DirectoryHolder): string | null {
  if (row.directory !== DIRECTORY || !row.seat) return null;
  return DISTRICT_BY_SEAT.get(row.seat) ?? null;
}

export function waBatch4Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  if (
    row.directory !== DIRECTORY ||
    row.unit_kind !== null ||
    row.unit_name !== UNIT_NAME ||
    !row.seat ||
    !waBatch4District(row) ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.roster_party !== 'democratic' ||
    !row.name ||
    row.term_start !== null ||
    row.term_end !== null ||
    !waBatch4Period(today) ||
    !waBatch4Period(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000)
  ) {
    return null;
  }
  const found = units.filter(
    (u) =>
      u.source_key === UNIT_KEY && u.kind === 'party' && u.state === 'WA' && u.name === UNIT_NAME,
  );
  return found.length === 1 ? UNIT_KEY : null;
}

export function kitsapPcoPdfUrl(
  html: string,
): { readonly kind: 'ok'; readonly pdfUrl: string } | { readonly kind: 'refused' } | null {
  const $ = load(html);
  const hasTerms = $('a[href]')
    .toArray()
    .some((a) => {
      const text = words($(a).text());
      const href = $(a).attr('href') ?? '';
      return /\b(?:terms of use|terms of service|terms and conditions|terms & conditions|use policy)\b/iu.test(
        text + ' ' + href,
      );
    });
  if (hasTerms) return { kind: 'refused' };
  if (words($('title').text()) !== EXPECTED_TITLE) return null;

  const pdfLinks = $('a[href]')
    .toArray()
    .map((a) => ({ text: words($(a).text()), href: $(a).attr('href') ?? '' }))
    .filter(
      (l) =>
        l.href.startsWith(PDF_PREFIX) &&
        /\.pdf$/iu.test(l.href) &&
        /\bcurrent pcos\b/iu.test(l.text),
    );
  if (pdfLinks.length !== 1 || !pdfLinks[0]) return null;
  return { kind: 'ok', pdfUrl: pdfLinks[0].href };
}

type LineRow = {
  readonly y: number;
  readonly items: PdfItem[];
};

function groupLines(items: readonly PdfItem[]): LineRow[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: LineRow[] = [];
  for (const item of sorted) {
    const existing = lines.find((l) => Math.abs(l.y - item.y) <= 4);
    if (existing) existing.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines;
}

export function parseKitsapPcoPages(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: DIRECTORY, url: LANDING_URL } as const;
  if (!waBatch4Period(today) || pages.length === 0) return invalid;

  const allLines = pages.flatMap((page) => groupLines(page));
  const headerIdx = allLines.findIndex((line) => {
    const joined = line.items.map((i) => i.str).join('|');
    return joined === 'Precinct|First|Last Name|Legislative District';
  });
  if (headerIdx < 0) return invalid;

  const header = allLines[headerIdx];
  const [hPrec, hFirst, hLast, hLd] = header?.items ?? [];
  if (!hPrec || !hFirst || !hLast || !hLd) return invalid;
  const cutPrecFirst = (hPrec.x + hFirst.x) / 2;
  const cutFirstLast = (hFirst.x + hLast.x) / 2;
  const cutLastLd = (hLast.x + hLd.x) / 2;

  const seenSeats = new Set<string>();
  const duplicateSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const parsed: { seat: string; label: string; holder: HolderName }[] = [];
  let precinctRows = 0;

  for (const line of allLines.slice(headerIdx + 1)) {
    const precParts: string[] = [];
    const firstParts: string[] = [];
    const lastParts: string[] = [];
    for (const item of line.items) {
      if (item.x < cutPrecFirst) precParts.push(item.str);
      else if (item.x < cutFirstLast) firstParts.push(item.str);
      else if (item.x < cutLastLd) lastParts.push(item.str);
    }
    const label = words(precParts.join(' '));
    const match = /^(\d{3})\s+(.+)$/u.exec(label);
    if (!match?.[1]) continue;
    precinctRows++;

    const code = match[1];
    const seat = KITSAP_VTDS.get(code);
    if (!seat) continue;

    if (seenSeats.has(seat)) duplicateSeats.add(seat);
    seenSeats.add(seat);

    const first = words(firstParts.join(' '));
    const last = words(lastParts.join(' '));
    if (!first || !last) continue;

    const holder = cleanPcoName(first, last);
    if (!holder) continue;

    const pid = personId(holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);

    parsed.push({ seat, label, holder });
  }

  if (precinctRows < 100) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateSeats.has(item.seat) || duplicatePeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: DIRECTORY,
      unit: { state: 'WA', kind: null, name: UNIT_NAME, county: 'Kitsap County' },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      bodyPage: LANDING_URL,
      sourceUrl,
      quote: ['Kitsap County Democrats PCO List', item.label, item.holder.full].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: DIRECTORY,
    rows,
    counts: countsOf(rows, 2, droppedContact, Math.max(0, precinctRows - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'WA',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(DIRECTORY, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory: DIRECTORY, url };
  }
  return Buffer.concat(parts);
}

export async function readKitsapDemocraticPcos(ctx: RunContext): Promise<DirectoryRead> {
  if (!waBatch4Period(ctx.today)) {
    return { kind: 'not_found', directory: DIRECTORY, url: LANDING_URL };
  }
  const landing = await fetchBytes(ctx, LANDING_URL, 1_000_000);
  if (!Buffer.isBuffer(landing)) return landing;
  const lookup = kitsapPcoPdfUrl(landing.toString('utf8'));
  if (!lookup) return { kind: 'format', directory: DIRECTORY, url: LANDING_URL };
  if (lookup.kind === 'refused') {
    return { kind: 'refused', directory: DIRECTORY, url: LANDING_URL, status: 200 };
  }
  const pdfBytes = await fetchBytes(ctx, lookup.pdfUrl, 2_000_000);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  const pages = await pdfItems(new Uint8Array(pdfBytes));
  return parseKitsapPcoPages(pages, lookup.pdfUrl, ctx.today);
}
