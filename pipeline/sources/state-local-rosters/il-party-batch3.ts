// Official county clerk sitting Precinct Committeeperson rosters for DeKalb,
// Livingston, and Randolph counties, Illinois (10 ILCS 5/7-8(b), 2026-2028 term).
// Reads only precinct labels, sitting member names, and election/appointment status;
// drops all addresses, cities, and phone numbers at parse time.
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

export const SOURCE_IDS = [
  'il-dekalb-precinct-committeepersons',
  'il-livingston-precinct-committeepersons',
  'il-randolph-precinct-committeepersons',
] as const;

const ROLE_PREFIX = 'Precinct Committeeperson, Precinct ';
const SEP = ' … ';

const DEKALB_INDEX_URL = 'https://dekalbcountyclerkil.gov/elected-officials/';
const DEKALB_UPLOAD_PREFIX = 'https://dekalbcountyclerkil.gov/wp-content/uploads/';
const LIVINGSTON_PDF_URL =
  'https://www.livingstoncountyil.gov/Documents/Government/Yearbook%20updated%2008%20-2026.pdf';
const RANDOLPH_INDEX_URL = 'https://randolphcountyclerk.com/precinct-committeemen/';
const RANDOLPH_UPLOAD_PREFIX = '/wp-content/uploads/';

export const IL_DEKALB_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'DeKalb County Precinct Committeepersons (2026-2028)',
  publisher: 'DeKalb County Clerk & Recorder',
  url: DEKALB_INDEX_URL,
  hosts: ['dekalbcountyclerkil.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection', 'asOf'],
  notes:
    'Official 2026-2028 Democratic and Republican precinct committeeperson PDFs linked from the DeKalb County Clerk elected officials page. Reads only precinct code, name, and elected/appointed flag across actual 2020 voting districts.',
};

export const IL_LIVINGSTON_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'IL',
  name: 'Livingston County Yearbook Precinct Committeepersons (2026)',
  publisher: 'Livingston County Clerk & Recorder',
  url: LIVINGSTON_PDF_URL,
  hosts: ['www.livingstoncountyil.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection'],
  notes:
    'Official August 2026 Livingston County Yearbook precinct committeeperson tables (Republican and Democratic). Drops the street address column by x-coordinate at parse time and skips vacant em-dash rows.',
};

export const IL_RANDOLPH_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'IL',
  name: 'Randolph County Precinct Committeemen (2026)',
  publisher: 'Randolph County Clerk & Recorder',
  url: RANDOLPH_INDEX_URL,
  hosts: ['randolphcountyclerk.com'],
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
    'Official 2026 Democratic and Republican precinct committeeman PDFs linked from the Randolph County Clerk page. Drops phone and address columns by x-coordinate at parse time.',
};

export const IL_PARTY_BATCH3_SOURCES: readonly DirectorySource[] = [
  IL_DEKALB_COMMITTEE,
  IL_LIVINGSTON_COMMITTEE,
  IL_RANDOLPH_COMMITTEE,
] as const;

type IlCountyMeta = {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly fips: string;
  readonly sourceUrl: string;
};

export const IL_PARTY_BATCH3_META: readonly IlCountyMeta[] = [
  { key: SOURCE_IDS[0], county: 'DeKalb', fips: '17037', sourceUrl: DEKALB_INDEX_URL },
  { key: SOURCE_IDS[1], county: 'Livingston', fips: '17105', sourceUrl: LIVINGSTON_PDF_URL },
  { key: SOURCE_IDS[2], county: 'Randolph', fips: '17157', sourceUrl: RANDOLPH_INDEX_URL },
] as const;

const metaByKey = new Map(IL_PARTY_BATCH3_META.map((m) => [m.key, m]));

// Actual 2020 voting districts for DeKalb County (61 actual; 4 pseudo withheld).
const DEKALB_VTDS = new Map<string, readonly [string, string]>([
  ['AF01', ['00AF01', 'AFTON 1']],
  ['CL01', ['00CL01', 'CLINTON 1']],
  ['CO01', ['00CO01', 'CORTLAND 1']],
  ['CO02', ['00CO02', 'CORTLAND 2']],
  ['CO03', ['00CO03', 'CORTLAND 3']],
  ['CO04', ['00CO04', 'CORTLAND 4']],
  ['CO05', ['00CO05', 'CORTLAND 5']],
  ['DK01', ['00DK01', 'DEKALB 1']],
  ['DK02', ['00DK02', 'DEKALB 2']],
  ['DK03', ['00DK03', 'DEKALB 3']],
  ['DK04', ['00DK04', 'DEKALB 4']],
  ['DK05', ['00DK05', 'DEKALB 5']],
  ['DK06', ['00DK06', 'DEKALB 6']],
  ['DK07', ['00DK07', 'DEKALB 7']],
  ['DK08', ['00DK08', 'DEKALB 8']],
  ['DK09', ['00DK09', 'DEKALB 9']],
  ['DK10', ['00DK10', 'DEKALB 10']],
  ['DK11', ['00DK11', 'DEKALB 11']],
  ['DK12', ['00DK12', 'DEKALB 12']],
  ['DK13', ['00DK13', 'DEKALB 13']],
  ['DK14', ['00DK14', 'DEKALB 14']],
  ['DK15', ['00DK15', 'DEKALB 15']],
  ['DK16', ['00DK16', 'DEKALB 16']],
  ['DK17', ['00DK17', 'DEKALB 17']],
  ['DK18', ['00DK18', 'DEKALB 18']],
  ['DK19', ['00DK19', 'DEKALB 19']],
  ['DK20', ['00DK20', 'DEKALB 20']],
  ['DK21', ['00DK21', 'DEKALB 21']],
  ['DK22', ['00DK22', 'DEKALB 22']],
  ['DK23', ['00DK23', 'DEKALB 23']],
  ['DK24', ['00DK24', 'DEKALB 24']],
  ['DK25', ['00DK25', 'DEKALB 25']],
  ['FR01', ['00FR01', 'FRANKLIN 1']],
  ['GE01', ['00GE01', 'GENOA 1']],
  ['GE02', ['00GE02', 'GENOA 2']],
  ['KI01', ['00KI01', 'KINGSTON 1']],
  ['MA01', ['00MA01', 'MALTA 1']],
  ['MF01', ['00MF01', 'MAYFIELD 1']],
  ['MI01', ['00MI01', 'MILAN 1']],
  ['PI01', ['00PI01', 'PIERCE 1']],
  ['PP01', ['00PP01', 'PAW PAW 1']],
  ['SA01', ['00SA01', 'SANDWICH 1']],
  ['SA02', ['00SA02', 'SANDWICH 2']],
  ['SA03', ['00SA03', 'SANDWICH 3']],
  ['SA04', ['00SA04', 'SANDWICH 4']],
  ['SA05', ['00SA05', 'SANDWICH 5']],
  ['SG01', ['00SG01', 'SOUTH GROVE 1']],
  ['SH01', ['00SH01', 'SHABBONA 1']],
  ['SO01', ['00SO01', 'SOMONAUK 1']],
  ['SQ01', ['00SQ01', 'SQUAW GROVE 1']],
  ['SY01', ['00SY01', 'SYCAMORE 1']],
  ['SY02', ['00SY02', 'SYCAMORE 2']],
  ['SY03', ['00SY03', 'SYCAMORE 3']],
  ['SY04', ['00SY04', 'SYCAMORE 4']],
  ['SY05', ['00SY05', 'SYCAMORE 5']],
  ['SY06', ['00SY06', 'SYCAMORE 6']],
  ['SY07', ['00SY07', 'SYCAMORE 7']],
  ['SY08', ['00SY08', 'SYCAMORE 8']],
  ['SY09', ['00SY09', 'SYCAMORE 9']],
  ['SY10', ['00SY10', 'SYCAMORE 10']],
  ['VI01', ['00VI01', 'VICTOR 1']],
]);
const dekalbBySeat = new Map(
  [...DEKALB_VTDS.values()].map(([vtd, seat]) => [seat, 'tiger:vtd:17037' + vtd]),
);

// Actual 2020 voting districts for Livingston County (45 actual; 1 pseudo withheld).
const LIVINGSTON_VTDS = new Map<string, string>([
  ['AMITY', '00AM01'],
  ['AVOCA', '00AV01'],
  ['BELLE PRAIRIE', '00BP01'],
  ['BROUGHTON', '00BR01'],
  ['CHARLOTTE', '00CH01'],
  ['CHATSWORTH', '00CW01'],
  ['DWIGHT 1', '00DW01'],
  ['DWIGHT 2', '00DW02'],
  ['DWIGHT 3', '00DW03'],
  ['DWIGHT 4', '00DW04'],
  ['EPPARDS POINT', '00EP01'],
  ['ESMEN', '00ES01'],
  ['FAYETTE', '00FY01'],
  ['FORREST 1', '00FR01'],
  ['GERMANVILLE', '00GM01'],
  ['INDIAN GROVE 1', '00IG01'],
  ['INDIAN GROVE 2', '00IG02'],
  ['INDIAN GROVE 3', '00IG03'],
  ['LONG POINT', '00LP01'],
  ['NEBRASKA 1', '00NE01'],
  ['NEVADA', '00NV01'],
  ['NEWTOWN', '00NW01'],
  ['ODELL 1', '00OD01'],
  ['OWEGO', '00OW01'],
  ['PIKE', '00PK01'],
  ['PLEASANT RIDGE', '00PR01'],
  ['PONTIAC 1', '00PT01'],
  ['PONTIAC 2', '00PT02'],
  ['PONTIAC 3', '00PT03'],
  ['PONTIAC 4', '00PT04'],
  ['PONTIAC 5', '00PT05'],
  ['PONTIAC 6', '00PT06'],
  ['PONTIAC 7', '00PT07'],
  ['PONTIAC 8', '00PT08'],
  ['PONTIAC 9', '00PT09'],
  ['PONTIAC 10', '00PT10'],
  ['READING 1', '00RD01'],
  ['READING 2', '00RD02'],
  ['ROOKS CREEK', '00RC01'],
  ['ROUND GROVE', '00RG01'],
  ['SAUNEMIN', '00SW01'],
  ['SULLIVAN', '00SL01'],
  ['SUNBURY', '00SN01'],
  ['UNION', '00UN01'],
  ['WALDO', '00WL01'],
]);

// Actual 2020 voting districts for Randolph County (36 actual; Chester 6 pseudo withheld).
const RANDOLPH_VTDS = new Map<string, string>([
  ['BALDWIN', '000101'],
  ['BREMEN', '000301'],
  ['BREWERVILLE', '000401'],
  ['CENTRAL', '000501'],
  ['CHESTER 1', '000601'],
  ['CHESTER 2', '000602'],
  ['CHESTER 3', '000603'],
  ['CHESTER 4', '000604'],
  ['CHESTER 5', '000605'],
  ['CHESTER 7', '000607'],
  ['COULTERVILLE 1', '000701'],
  ['COULTERVILLE 2', '000702'],
  ['ELLIS GROVE', '000801'],
  ['EVANSVILLE', '000901'],
  ['KASKASKIA', '001001'],
  ['PALESTINE', '001101'],
  ['PERCY', '001201'],
  ['PRAIRIE-DU-ROCHER', '001301'],
  ['RED BUD 1', '001401'],
  ['RED BUD 2', '001402'],
  ['RED BUD 3', '001403'],
  ['RED BUD 4', '001404'],
  ['ROCKWOOD', '001501'],
  ['RUMA', '001601'],
  ['SPARTA 1', '001701'],
  ['SPARTA 2', '001702'],
  ['SPARTA 3', '001703'],
  ['SPARTA 4', '001704'],
  ['SPARTA 5', '001705'],
  ['SPARTA 6', '001706'],
  ['STEELEVILLE 1', '001801'],
  ['STEELEVILLE 2', '001802'],
  ['STEELEVILLE 3', '001803'],
  ['TILDEN', '001901'],
  ['WALSH', '002001'],
  ['WINE HILL', '002101'],
]);

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|candidate|chair|committee)\b/iu;

function cleanPerson(raw: string): HolderName | null {
  const normalized = words(
    raw
      .replaceAll('\u2010', '-')
      .replaceAll('\u2013', '-')
      .replaceAll('\u00a0', ' ')
      .replace(/\*+$/u, '')
      .replace(/\s*-\s*/gu, '-'),
  );
  if (!normalized || normalized === '—' || NON_INCUMBENT.test(normalized)) return null;
  const holder = holderName(normalized);
  if (!holder || holder.full !== normalized || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(normalized, holder)) return null;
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

function groupPdfRows(items: readonly PdfItem[]): PdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfItem[][] = [];
  for (const item of sorted) {
    if (!words(item.str)) continue;
    const last = rows.at(-1);
    if (last?.[0] && Math.abs(last[0].y - item.y) <= 3) {
      last.push(item);
    } else {
      rows.push([item]);
    }
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

function parseDotDate(raw: string): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(202[6-8])$/u.exec(words(raw));
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
  const t = Date.parse(iso);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

export function ilBatch3Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-04-07' && day < '2028-04-10';
}

export function ilBatch3Title(unitName: string, title: string, seat: string | null): string | null {
  if (!seat || title !== ROLE_PREFIX + seat) return null;
  return unitName + ' ' + title;
}

export function ilBatch3District(row: DirectoryHolder): string | null {
  if (!row.seat) return null;
  if (row.directory === SOURCE_IDS[0]) return dekalbBySeat.get(row.seat) ?? null;
  if (row.directory === SOURCE_IDS[1]) {
    const vtd = LIVINGSTON_VTDS.get(row.seat);
    return vtd ? 'tiger:vtd:17105' + vtd : null;
  }
  if (row.directory === SOURCE_IDS[2]) {
    const vtd = RANDOLPH_VTDS.get(row.seat);
    return vtd ? 'tiger:vtd:17157' + vtd : null;
  }
  return null;
}

export function ilBatch3Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  const meta = metaByKey.get(row.directory as (typeof SOURCE_IDS)[number]);
  if (
    !meta ||
    !row.name ||
    !cleanPerson(row.name) ||
    !row.seat ||
    !ilBatch3District(row) ||
    row.unit_kind !== null ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.term_start !== null ||
    row.term_end !== null ||
    !ilBatch3Period(today) ||
    !ilBatch3Period(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000)
  )
    return null;

  const party =
    row.unit_name === meta.county + ' County Democratic Party'
      ? 'democratic'
      : row.unit_name === meta.county + ' County Republican Party'
        ? 'republican'
        : null;
  if (!party || row.roster_party !== party) return null;

  const key = 'party:IL:' + meta.fips + ':' + party;
  const found = units.filter(
    (u) =>
      u.kind === 'party' && u.state === 'IL' && u.source_key === key && u.name === row.unit_name,
  );
  return found.length === 1 ? key : null;
}

type StreamResult = Buffer | DirectoryRead;

async function fetchBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<StreamResult> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'IL',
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
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

function hasUnexpectedTerms($: ReturnType<typeof load>): boolean {
  return $('a[href]')
    .toArray()
    .some((a) =>
      /\b(?:terms of use|terms of service|terms and conditions|use policy)\b/iu.test(
        words($(a).text()) + ' ' + ($(a).attr('href') ?? ''),
      ),
    );
}

// --- 1. DeKalb County Clerk ---

export function dekalbPdfLinks(
  html: string,
):
  | { readonly kind: 'ok'; readonly democratic: string; readonly republican: string }
  | { readonly kind: 'refused' }
  | null {
  const $ = load(html);
  if (hasUnexpectedTerms($)) return { kind: 'refused' };
  const hrefs = $('a[href]')
    .toArray()
    .map((a) => $(a).attr('href') ?? '')
    .filter((h) => h.startsWith(DEKALB_UPLOAD_PREFIX) && h.endsWith('.pdf'));
  const dem = [...new Set(hrefs.filter((h) => /DEM_PCs_2026-2028\.pdf$/u.test(h)))];
  const rep = [...new Set(hrefs.filter((h) => /REP_PCs_2026-2028\.pdf$/u.test(h)))];
  if (dem.length !== 1 || rep.length !== 1 || !dem[0] || !rep[0]) return null;
  return { kind: 'ok', democratic: dem[0], republican: rep[0] };
}

type ParsedSeat = {
  readonly party: 'democratic' | 'republican';
  readonly seat: string;
  readonly holder: HolderName;
  readonly selection: 'elected' | 'appointed' | null;
  readonly quote: string;
  readonly sourceUrl: string;
  readonly asOf: string | null;
};

function parseDeKalbPartyPages(
  pages: readonly (readonly PdfItem[])[],
  party: 'democratic' | 'republican',
  sourceUrl: string,
): {
  readonly entries: readonly ParsedSeat[];
  readonly totalRows: number;
  readonly asOf: string | null;
} | null {
  if (pages.length < 1 || pages.length > 5) return null;
  const expectedWord = party === 'democratic' ? 'DEMOCRATIC' : 'REPUBLICAN';
  let sawHeading = false;
  let sawTerm = false;
  let asOf: string | null = null;
  let totalRows = 0;
  const entries: ParsedSeat[] = [];

  for (const page of pages) {
    let pctX: number | null = null;
    let firstX: number | null = null;
    let statusX: number | null = null;
    let cityX: number | null = null;

    for (const row of groupPdfRows(page)) {
      const line = words(row.map((i) => i.str).join(' '));
      if (line === `DeKalb County ${expectedWord} Precinct Committeepersons`) {
        sawHeading = true;
        continue;
      }
      if (/^March 17, 2026 Primary Election \(2026\s*[-‐–]\s*2028\)$/u.test(line)) {
        sawTerm = true;
        continue;
      }
      const updated = /^Updated\s+(\d{1,2}\.\d{1,2}\.202[6-8])$/u.exec(line);
      if (updated?.[1]) {
        asOf = parseDotDate(updated[1]);
        continue;
      }
      if (
        row.some((i) => words(i.str) === 'FIRST') &&
        row.some((i) => words(i.str) === 'LAST') &&
        row.some((i) => words(i.str) === 'CITY')
      ) {
        const pctItem = row.find((i) => words(i.str) === 'PRECINCT' || words(i.str) === 'PCT');
        const firstItem = row.find((i) => words(i.str) === 'FIRST');
        const aeItem = row.find((i) => words(i.str).startsWith('A/E'));
        const cityItem = row.find((i) => words(i.str) === 'CITY');
        if (!pctItem || !firstItem || !aeItem || !cityItem) return null;
        pctX = pctItem.x;
        firstX = firstItem.x;
        statusX = aeItem.x;
        cityX = cityItem.x;
        continue;
      }
      if (pctX === null || firstX === null || statusX === null || cityX === null) continue;
      const px = pctX;
      const fx = firstX;
      const sx = statusX;
      const cx = cityX;

      const pctItem = row.find((i) => i.x >= px - 15 && i.x < fx - 10);
      const code = pctItem ? words(pctItem.str) : '';
      if (!/^[A-Z]{2}\d{2}$/u.test(code)) continue;
      totalRows++;

      const vtd = DEKALB_VTDS.get(code);
      if (!vtd) continue;

      const nameItems = row.filter((i) => i.x >= fx - 35 && i.x < sx - 10);
      if (!nameItems.length) continue;

      const aeItem = row.find((i) => i.x >= sx - 10 && i.x < cx - 15);
      const ae = aeItem ? words(aeItem.str) : '';
      const selection = ae === 'E' ? 'elected' : ae === 'A' ? 'appointed' : null;
      if (!selection) continue;

      const rawName = nameItems.map((i) => words(i.str)).join(' ');
      const holder = cleanPerson(rawName);
      if (!holder) continue;

      entries.push({
        party,
        seat: vtd[1],
        holder,
        selection,
        quote: [
          `DeKalb County ${expectedWord} Precinct Committeepersons (2026-2028)`,
          code,
          holder.full,
          selection === 'elected' ? 'E' : 'A',
        ].join(SEP),
        sourceUrl,
        asOf,
      });
    }
  }

  if (!sawHeading || !sawTerm || !asOf || totalRows < 40) return null;
  return {
    entries: entries.map((e) => ({ ...e, asOf })),
    totalRows,
    asOf,
  };
}

function finalizeCountyRows(
  key: (typeof SOURCE_IDS)[number],
  county: string,
  url: string,
  entries: readonly ParsedSeat[],
  pagesRead: number,
  totalRecords: number,
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: key, url } as const;
  if (!ilBatch3Period(today)) return invalid;

  const seenSeats = new Set<string>();
  const ambiguousSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();

  for (const e of entries) {
    const sk = e.party + '|' + e.seat;
    if (seenSeats.has(sk)) ambiguousSeats.add(sk);
    seenSeats.add(sk);
    const pk = e.party + '|' + personId(e.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const candidates: DirectoryRow[] = [];
  for (const e of entries) {
    if (
      ambiguousSeats.has(e.party + '|' + e.seat) ||
      ambiguousPeople.has(e.party + '|' + personId(e.holder))
    )
      continue;
    const partyLabel = e.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: { state: 'IL', kind: null, name: `${county} County ${partyLabel} Party`, county: null },
      officeTitle: ROLE_PREFIX + e.seat,
      seat: e.seat,
      holder: e.holder,
      party: e.party,
      selection: e.selection,
      sourceUrl: e.sourceUrl,
      quote: e.quote,
      readOn: today,
      ...(e.asOf ? { asOf: e.asOf } : {}),
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, pagesRead, droppedContact, Math.max(0, totalRecords - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function parseDeKalbCommittee(
  demPages: readonly (readonly PdfItem[])[],
  repPages: readonly (readonly PdfItem[])[],
  demUrl: string,
  repUrl: string,
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: SOURCE_IDS[0], url: DEKALB_INDEX_URL } as const;
  if (!ilBatch3Period(today)) return invalid;
  const dem = parseDeKalbPartyPages(demPages, 'democratic', demUrl);
  const rep = parseDeKalbPartyPages(repPages, 'republican', repUrl);
  if (!dem || !rep) return invalid;
  return finalizeCountyRows(
    SOURCE_IDS[0],
    'DeKalb',
    DEKALB_INDEX_URL,
    [...dem.entries, ...rep.entries],
    demPages.length + repPages.length,
    dem.totalRows + rep.totalRows,
    today,
  );
}

export async function readDeKalbCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!ilBatch3Period(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[0], url: DEKALB_INDEX_URL };
  }
  const indexBytes = await fetchBytes(ctx, SOURCE_IDS[0], DEKALB_INDEX_URL, 1_500_000);
  if (!Buffer.isBuffer(indexBytes)) return indexBytes;
  const links = dekalbPdfLinks(indexBytes.toString('utf8'));
  if (!links) return { kind: 'format', directory: SOURCE_IDS[0], url: DEKALB_INDEX_URL };
  if (links.kind === 'refused') {
    return { kind: 'refused', directory: SOURCE_IDS[0], url: DEKALB_INDEX_URL, status: 200 };
  }
  const demBytes = await fetchBytes(ctx, SOURCE_IDS[0], links.democratic, 2_000_000);
  if (!Buffer.isBuffer(demBytes)) return demBytes;
  const repBytes = await fetchBytes(ctx, SOURCE_IDS[0], links.republican, 2_000_000);
  if (!Buffer.isBuffer(repBytes)) return repBytes;
  try {
    const demPages = await pdfItems(demBytes);
    const repPages = await pdfItems(repBytes);
    return parseDeKalbCommittee(demPages, repPages, links.democratic, links.republican, ctx.today);
  } catch {
    return { kind: 'format', directory: SOURCE_IDS[0], url: DEKALB_INDEX_URL };
  }
}

// --- 2. Livingston County Clerk Yearbook ---

export function parseLivingstonYearbook(
  pages: readonly (readonly PdfItem[])[],
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: SOURCE_IDS[1], url: LIVINGSTON_PDF_URL } as const;
  if (!ilBatch3Period(today) || pages.length < 2 || pages.length > 80) return invalid;

  let sawRep = false;
  let sawDem = false;
  let totalRows = 0;
  let pagesRead = 0;
  const entries: ParsedSeat[] = [];

  for (const page of pages) {
    const rows = groupPdfRows(page);
    const firstLine = rows[0] ? words(rows[0].map((i) => i.str).join(' ')) : '';
    const party: 'republican' | 'democratic' | null =
      firstLine === 'REPUBLICAN PRECINCT COMMITTEEPERSONS'
        ? 'republican'
        : firstLine === 'DEMOCRATIC PRECINCT COMMITTEE PERSONS'
          ? 'democratic'
          : null;
    if (!party) continue;
    pagesRead++;
    if (party === 'republican') sawRep = true;
    else sawDem = true;

    // The columns move with the edition: the address is the first cell that opens with a house number.
    const three = rows
      .slice(1)
      .filter((r) => r.length >= 3 && /^\d+ /u.test(words(r[2]?.str ?? '')));
    const addressFrom = Math.min(...three.map((r) => r[2]?.x ?? 999), 999) - 1;
    const nameFrom = Math.min(...three.map((r) => r[1]?.x ?? 170), 170) - 1;
    for (const row of rows.slice(1)) {
      if (row.length === 1 && /^\d{1,3}$/u.test(words(row[0]?.str ?? ''))) continue;
      // Columns: Precinct (x < 170), Name (170 <= x < 270), Address (dropped), Status (x >= 450).
      const precinctRaw = words(
        row
          .filter((i) => i.x < 170)
          .map((i) => i.str)
          .join(' '),
      );
      if (!precinctRaw) continue;
      totalRows++;

      const seat = precinctRaw.toUpperCase();
      if (!LIVINGSTON_VTDS.has(seat)) continue;

      const nameRaw = words(
        row
          .filter((i) => i.x >= nameFrom && i.x < addressFrom)
          .map((i) => i.str)
          .join(' '),
      );
      const statusRaw = words(
        row
          .filter((i) => i.x >= 450)
          .map((i) => i.str)
          .join(' '),
      ).replace(/\s+/gu, '');
      if (!nameRaw || nameRaw === '—') continue;

      const hasStatus = rows.some((r) =>
        r.some((i) => i.x >= 450 && /^(?:Elected|Appointed)$/u.test(words(i.str))),
      );
      const selection =
        statusRaw === 'Elected' ? 'elected' : statusRaw === 'Appointed' ? 'appointed' : null;
      if (!selection && hasStatus) continue;

      const holder = cleanPerson(nameRaw);
      if (!holder) continue;

      entries.push({
        party,
        seat,
        holder,
        selection,
        quote: [firstLine, precinctRaw, holder.full, statusRaw].join(SEP),
        sourceUrl: LIVINGSTON_PDF_URL,
        asOf: null,
      });
    }
  }

  if (!sawRep || !sawDem || totalRows < 60) return invalid;
  return finalizeCountyRows(
    SOURCE_IDS[1],
    'Livingston',
    LIVINGSTON_PDF_URL,
    entries,
    pagesRead,
    totalRows,
    today,
  );
}

export async function readLivingstonCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!ilBatch3Period(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[1], url: LIVINGSTON_PDF_URL };
  }
  const bytes = await fetchBytes(ctx, SOURCE_IDS[1], LIVINGSTON_PDF_URL, 10_000_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  try {
    return parseLivingstonYearbook(await pdfItems(bytes), ctx.today);
  } catch {
    return { kind: 'format', directory: SOURCE_IDS[1], url: LIVINGSTON_PDF_URL };
  }
}

// --- 3. Randolph County Clerk ---

export function randolphPdfLinks(
  html: string,
):
  | { readonly kind: 'ok'; readonly democratic: string; readonly republican: string }
  | { readonly kind: 'refused' }
  | null {
  const $ = load(html);
  if (hasUnexpectedTerms($)) return { kind: 'refused' };
  const resolve = (href: string): string | null => {
    if (href.startsWith('https://randolphcountyclerk.com' + RANDOLPH_UPLOAD_PREFIX)) return href;
    if (href.startsWith(RANDOLPH_UPLOAD_PREFIX)) return 'https://randolphcountyclerk.com' + href;
    return null;
  };
  const urls = $('a[href]')
    .toArray()
    .map((a) => resolve($(a).attr('href') ?? ''))
    .filter((u): u is string => u !== null);
  const dem = [...new Set(urls.filter((u) => /2026-PRECOMD\.pdf$/u.test(u)))];
  const rep = [...new Set(urls.filter((u) => /2026-PRECOMR\.pdf$/u.test(u)))];
  if (dem.length !== 1 || rep.length !== 1 || !dem[0] || !rep[0]) return null;
  return { kind: 'ok', democratic: dem[0], republican: rep[0] };
}

function normalizeRandolphSeat(raw: string): string | null {
  const cleaned = words(raw)
    .toUpperCase()
    .replace(/\s*#\s*(\d+)/gu, ' $1');
  if (RANDOLPH_VTDS.has(cleaned)) return cleaned;
  if (cleaned === 'PRAIRIE DU ROCHER') return 'PRAIRIE-DU-ROCHER';
  return null;
}

function parseRandolphPartyPages(
  pages: readonly (readonly PdfItem[])[],
  party: 'democratic' | 'republican',
  sourceUrl: string,
): { readonly entries: readonly ParsedSeat[]; readonly totalRows: number } | null {
  if (pages.length !== 1) return null;
  const page = pages[0];
  if (!page) return null;
  const expectedBanner =
    party === 'democratic'
      ? /^RANDOLPH COUNTY PRECINCT COMMITTEEMAN\s*[-–]\s*DEMOCRAT PARTY\s*[-–]\s*2026$/u
      : /^RANDOLPH COUNTY PRECINCT COMMITTEEMAN\s*[-–]\s*REPUBLICAN PARTY\s*[-–]\s*2026$/u;
  const nameMinX = party === 'democratic' ? 175 : 190;
  const phoneCutoffX = party === 'democratic' ? 355 : 335;

  let sawBanner = false;
  let bannerText = '';
  let totalRows = 0;
  const entries: ParsedSeat[] = [];

  for (const row of groupPdfRows(page)) {
    const line = words(row.map((i) => i.str).join(' '));
    if (expectedBanner.test(line)) {
      sawBanner = true;
      bannerText = line;
      continue;
    }
    if (!sawBanner || line.startsWith('*')) continue;

    // Read only precinct (x < nameMinX) and name (nameMinX <= x < phoneCutoffX); drop phone and address.
    const precinctRaw = words(
      row
        .filter((i) => i.x < nameMinX)
        .map((i) => i.str)
        .join(' '),
    );
    if (!precinctRaw) continue;
    totalRows++;

    const seat = normalizeRandolphSeat(precinctRaw);
    if (!seat) continue;

    const nameRaw = words(
      row
        .filter((i) => i.x >= nameMinX && i.x < phoneCutoffX)
        .map((i) => i.str)
        .join(' '),
    );
    if (!nameRaw) continue;

    const holder = cleanPerson(nameRaw);
    if (!holder) continue;

    entries.push({
      party,
      seat,
      holder,
      selection: null,
      quote: [bannerText, precinctRaw, holder.full].join(SEP),
      sourceUrl,
      asOf: null,
    });
  }

  if (!sawBanner || totalRows < 25) return null;
  return { entries, totalRows };
}

export function parseRandolphCommittee(
  demPages: readonly (readonly PdfItem[])[],
  repPages: readonly (readonly PdfItem[])[],
  demUrl: string,
  repUrl: string,
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: SOURCE_IDS[2], url: RANDOLPH_INDEX_URL } as const;
  if (!ilBatch3Period(today)) return invalid;
  const dem = parseRandolphPartyPages(demPages, 'democratic', demUrl);
  const rep = parseRandolphPartyPages(repPages, 'republican', repUrl);
  if (!dem || !rep) return invalid;
  return finalizeCountyRows(
    SOURCE_IDS[2],
    'Randolph',
    RANDOLPH_INDEX_URL,
    [...dem.entries, ...rep.entries],
    demPages.length + repPages.length,
    dem.totalRows + rep.totalRows,
    today,
  );
}

export async function readRandolphCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!ilBatch3Period(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[2], url: RANDOLPH_INDEX_URL };
  }
  const indexBytes = await fetchBytes(ctx, SOURCE_IDS[2], RANDOLPH_INDEX_URL, 1_000_000);
  if (!Buffer.isBuffer(indexBytes)) return indexBytes;
  const links = randolphPdfLinks(indexBytes.toString('utf8'));
  if (!links) return { kind: 'format', directory: SOURCE_IDS[2], url: RANDOLPH_INDEX_URL };
  if (links.kind === 'refused') {
    return { kind: 'refused', directory: SOURCE_IDS[2], url: RANDOLPH_INDEX_URL, status: 200 };
  }
  const demBytes = await fetchBytes(ctx, SOURCE_IDS[2], links.democratic, 2_000_000);
  if (!Buffer.isBuffer(demBytes)) return demBytes;
  const repBytes = await fetchBytes(ctx, SOURCE_IDS[2], links.republican, 2_000_000);
  if (!Buffer.isBuffer(repBytes)) return repBytes;
  try {
    const demPages = await pdfItems(demBytes);
    const repPages = await pdfItems(repBytes);
    return parseRandolphCommittee(
      demPages,
      repPages,
      links.democratic,
      links.republican,
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory: SOURCE_IDS[2], url: RANDOLPH_INDEX_URL };
  }
}
