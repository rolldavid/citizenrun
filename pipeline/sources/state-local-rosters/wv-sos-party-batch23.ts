// West Virginia Secretary of State official 2026 statutory political party
// executive committee membership lists (W. Va. Code § 3-1-9, 2026-2030 term)
// published as structured PDF tables on sos.wv.gov/elections/additional-resources/executive-committees:
// 1. Democratic County Executive Committees (all 55 counties)
// 2. Republican County Executive Committees (all 55 counties)
// 3. Democratic State Executive Committee (all 17 senatorial districts)
// 4. Republican State Executive Committee (all 17 senatorial districts)
// 5. Democratic District Executive Committees (Congressional, Senatorial, Delegate)
// 6. Republican District Executive Committees (Congressional, Senatorial, Delegate)
// Source PDFs contain only statutory position, party, county, district, gender slot,
// sitting member name, elected/appointed status, and date; zero personal contact fields.
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  parseUsDate,
  partyPersonId,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import { cleanRows, countsOf, directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'wv-democratic-county-executive-committees',
  'wv-republican-county-executive-committees',
  'wv-democratic-state-executive-committee',
  'wv-republican-state-executive-committee',
  'wv-democratic-district-executive-committees',
  'wv-republican-district-executive-committees',
] as const;

const WV_HOST = 'sos.wv.gov';
const WV_INDEX_URL = 'https://sos.wv.gov/elections/additional-resources/executive-committees';

const WV_DEM_COUNTY_PDF = 'https://sos.wv.gov/media/517/download?inline';
const WV_REP_COUNTY_PDF = 'https://sos.wv.gov/media/512/download?inline';
const WV_DEM_STATE_PDF = 'https://sos.wv.gov/media/511/download?inline';
const WV_REP_STATE_PDF = 'https://sos.wv.gov/media/516/download?inline';
const WV_DEM_CONG_PDF = 'https://sos.wv.gov/media/515/download?inline';
const WV_DEM_SEN_PDF = 'https://sos.wv.gov/media/519/download?inline';
const WV_DEM_DEL_PDF = 'https://sos.wv.gov/media/518/download?inline';
const WV_REP_CONG_PDF = 'https://sos.wv.gov/media/510/download?inline';
const WV_REP_SEN_PDF = 'https://sos.wv.gov/media/514/download?inline';
const WV_REP_DEL_PDF = 'https://sos.wv.gov/media/513/download?inline';

const WV_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

type WvParty = 'democratic' | 'republican';
type WvPositionType = 'COUNTY' | 'STATE' | 'CONGRESSIONAL' | 'SENATORIAL' | 'DELEGATE';

export const WV_DEMOCRATIC_COUNTY_EXECUTIVE_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WV',
  name: 'West Virginia Democratic County Executive Committees (2026-2030)',
  publisher: 'West Virginia Secretary of State',
  url: WV_DEM_COUNTY_PDF,
  hosts: [WV_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...WV_FIELDS],
  notes:
    'Official West Virginia Secretary of State statutory County Executive Committee membership PDF under W. Va. Code § 3-1-9 covering all 55 counties. Omits VACANT seats and carries zero personal contact fields.',
};

export const WV_REPUBLICAN_COUNTY_EXECUTIVE_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'WV',
  name: 'West Virginia Republican County Executive Committees (2026-2030)',
  publisher: 'West Virginia Secretary of State',
  url: WV_REP_COUNTY_PDF,
  hosts: [WV_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...WV_FIELDS],
  notes:
    'Official West Virginia Secretary of State statutory County Executive Committee membership PDF under W. Va. Code § 3-1-9 covering all 55 counties. Omits VACANT seats and carries zero personal contact fields.',
};

export const WV_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'WV',
  name: 'West Virginia Democratic State Executive Committee (2026-2030)',
  publisher: 'West Virginia Secretary of State',
  url: WV_DEM_STATE_PDF,
  hosts: [WV_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...WV_FIELDS],
  notes:
    'Official West Virginia Secretary of State statutory State Executive Committee membership PDF under W. Va. Code § 3-1-9 across all 17 senatorial districts. Omits VACANT seats and carries zero personal contact fields.',
};

export const WV_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'WV',
  name: 'West Virginia Republican State Executive Committee (2026-2030)',
  publisher: 'West Virginia Secretary of State',
  url: WV_REP_STATE_PDF,
  hosts: [WV_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...WV_FIELDS],
  notes:
    'Official West Virginia Secretary of State statutory State Executive Committee membership PDF under W. Va. Code § 3-1-9 across all 17 senatorial districts. Omits VACANT seats and carries zero personal contact fields.',
};

export const WV_DEMOCRATIC_DISTRICT_EXECUTIVE_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'WV',
  name: 'West Virginia Democratic Congressional, Senatorial, and Delegate Executive Committees (2026-2030)',
  publisher: 'West Virginia Secretary of State',
  url: WV_DEM_CONG_PDF,
  hosts: [WV_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...WV_FIELDS],
  notes:
    'Official West Virginia Secretary of State statutory Congressional, Senatorial, and Delegate District Executive Committee membership PDFs under W. Va. Code § 3-1-9. Omits VACANT seats and carries zero personal contact fields.',
};

export const WV_REPUBLICAN_DISTRICT_EXECUTIVE_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'WV',
  name: 'West Virginia Republican Congressional, Senatorial, and Delegate Executive Committees (2026-2030)',
  publisher: 'West Virginia Secretary of State',
  url: WV_REP_CONG_PDF,
  hosts: [WV_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...WV_FIELDS],
  notes:
    'Official West Virginia Secretary of State statutory Congressional, Senatorial, and Delegate District Executive Committee membership PDFs under W. Va. Code § 3-1-9. Omits VACANT seats and carries zero personal contact fields.',
};

export const WV_SOS_PARTY_BATCH23_SOURCES: readonly DirectorySource[] = [
  WV_DEMOCRATIC_COUNTY_EXECUTIVE_COMMITTEES,
  WV_REPUBLICAN_COUNTY_EXECUTIVE_COMMITTEES,
  WV_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  WV_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  WV_DEMOCRATIC_DISTRICT_EXECUTIVE_COMMITTEES,
  WV_REPUBLICAN_DISTRICT_EXECUTIVE_COMMITTEES,
] as const;

export function wvSosPartyBatch23Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-05-20' && day < '2030-07-01';
}

const WV_TERM_START = '2026-07-01';
const WV_TERM_END = '2030-06-30';

type ColKey = 'pos' | 'party' | 'county' | 'district' | 'gender' | 'name' | 'selection' | 'date';

type ColSpec = {
  readonly key: ColKey;
  readonly cx: number;
};

function itemCenter(item: PdfItem): number {
  return item.x + (Number.isFinite(item.width) && item.width > 0 ? item.width / 2 : 0);
}

function groupPageRows(page: readonly PdfItem[]): PdfItem[][] {
  const rows: { y: number; items: PdfItem[] }[] = [];
  for (const item of page) {
    if (!words(item.str)) continue;
    let bucket = rows.find((r) => Math.abs(r.y - item.y) <= 2.5);
    if (!bucket) {
      bucket = { y: item.y, items: [] };
      rows.push(bucket);
    }
    bucket.items.push(item);
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => r.items.sort((a, b) => a.x - b.x));
}

function detectColumns(rows: readonly (readonly PdfItem[])[]): readonly ColSpec[] | null {
  for (const row of rows.slice(0, 12)) {
    const joined = row.map((it) => words(it.str)).join(' ');
    if (!/\bPARTY\b/u.test(joined) || !/\bNAME\b/u.test(joined) || !/\bCOUNTY\b/u.test(joined)) {
      continue;
    }
    const cols: ColSpec[] = [];
    for (const it of row) {
      const s = words(it.str).toUpperCase();
      const cx = itemCenter(it);
      if (s === 'PARTY') cols.push({ key: 'party', cx });
      else if (s === 'COUNTY') cols.push({ key: 'county', cx });
      else if (s === 'DISTRICT') cols.push({ key: 'district', cx });
      else if (s === 'GENDER') cols.push({ key: 'gender', cx });
      else if (s === 'NAME') cols.push({ key: 'name', cx });
      else if (s.startsWith('ELECTED')) cols.push({ key: 'selection', cx });
      else if (s === 'DATE') cols.push({ key: 'date', cx });
      else if (s.includes('POSITION') || cols.length === 0) cols.push({ key: 'pos', cx });
    }
    if (!cols.some((c) => c.key === 'pos')) cols.unshift({ key: 'pos', cx: 75 });
    const keys = new Set(cols.map((c) => c.key));
    if (keys.has('party') && keys.has('county') && keys.has('district') && keys.has('name')) {
      return cols.sort((a, b) => a.cx - b.cx);
    }
  }
  return null;
}

function assignRowCells(row: readonly PdfItem[], cols: readonly ColSpec[]): Record<ColKey, string> {
  const acc: Record<ColKey, string[]> = {
    pos: [],
    party: [],
    county: [],
    district: [],
    gender: [],
    name: [],
    selection: [],
    date: [],
  };
  for (const item of row) {
    const text = words(item.str);
    if (!text) continue;
    let best = cols[0];
    if (!best) {
      return {
        pos: '',
        party: '',
        county: '',
        district: '',
        gender: '',
        name: '',
        selection: '',
        date: '',
      };
    }
    const cx = itemCenter(item);
    let bestDist = Math.abs(cx - best.cx);
    for (let i = 1; i < cols.length; i++) {
      const cand = cols[i];
      if (!cand) continue;
      const dist = Math.abs(cx - cand.cx);
      if (dist < bestDist) {
        best = cand;
        bestDist = dist;
      }
    }
    acc[best.key].push(text);
  }
  return {
    pos: words(acc.pos.join(' ')),
    party: words(acc.party.join(' ')),
    county: words(acc.county.join(' ')),
    district: words(acc.district.join(' ')),
    gender: words(acc.gender.join(' ')),
    name: words(acc.name.join(' ')),
    selection: words(acc.selection.join(' ')),
    date: words(acc.date.join(' ')),
  };
}

function parsePositionType(raw: string): WvPositionType | null {
  const upper = raw.toUpperCase();
  if (upper === 'COUNTY') return 'COUNTY';
  if (upper === 'STATE') return 'STATE';
  if (upper === 'CONGRESSIONAL') return 'CONGRESSIONAL';
  if (upper === 'SENATORIAL') return 'SENATORIAL';
  if (upper === 'DELEGATE') return 'DELEGATE';
  return null;
}

function formatDistrictLabel(raw: string): string {
  const cleaned = words(raw);
  if (!cleaned) return '';
  if (/^\d+[A-Z]?$/iu.test(cleaned)) return `District ${cleaned.toUpperCase()}`;
  return titleCasePlace(cleaned);
}

type ParsedWvRecord = {
  readonly posType: WvPositionType;
  readonly party: WvParty;
  readonly county: string;
  readonly district: string;
  readonly rawName: string;
  readonly selection: 'elected' | 'appointed';
  readonly isoDate: string | null;
};

function extractWvRecords(
  pages: readonly (readonly PdfItem[])[],
  expectedParty: WvParty,
  allowedTypes: readonly WvPositionType[],
  day: string,
): {
  readonly records: readonly ParsedWvRecord[];
  readonly vacant: number;
  readonly maxDate: string;
} {
  const allowed = new Set<WvPositionType>(allowedTypes);
  const expectedCode = expectedParty === 'democratic' ? 'D' : 'R';
  let cols: readonly ColSpec[] | null = null;
  const records: ParsedWvRecord[] = [];
  let vacant = 0;
  let maxDate = '2026-05-12';

  for (const page of pages) {
    const rows = groupPageRows(page);
    const detected = detectColumns(rows);
    if (detected) cols = detected;
    if (!cols) continue;

    for (const row of rows) {
      const cells = assignRowCells(row, cols);
      const posType = parsePositionType(cells.pos);
      if (!posType || !allowed.has(posType)) continue;
      if (cells.party.toUpperCase() !== expectedCode) continue;

      const county = titleCasePlace(cells.county);
      const district = words(cells.district);
      if (!district) continue;
      if (posType !== 'STATE' && !county) continue;

      if (!cells.name || /^VACANT$/iu.test(cells.name)) {
        vacant++;
        continue;
      }

      const rawIso = parseUsDate(cells.date);
      // Guard against occasional clerical future-year typos on published current rosters.
      const isoDate = rawIso !== null && rawIso <= day ? rawIso : null;
      if (isoDate && isoDate > maxDate) maxDate = isoDate;
      const selection: 'elected' | 'appointed' = /^appointed$/iu.test(cells.selection)
        ? 'appointed'
        : 'elected';

      records.push({
        posType,
        party: expectedParty,
        county,
        district,
        rawName: cells.name,
        selection,
        isoDate,
      });
    }
  }

  return { records, vacant, maxDate };
}

function buildWvRows(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly party: WvParty;
  readonly url: string;
  readonly day: string;
  readonly records: readonly ParsedWvRecord[];
  readonly asOf: string;
}): DirectoryRow[] {
  const partyLabel = input.party === 'democratic' ? 'Democratic' : 'Republican';
  const rows: DirectoryRow[] = [];
  const seenKey = new Set<string>();

  for (const rec of input.records) {
    const holder = cleanPartyHolder(rec.rawName);
    if (!holder) continue;

    const districtLabel = formatDistrictLabel(rec.district);
    let unitName: string;
    let unitCounty: string | null;
    let officeTitle: string;
    let bodyName: string;
    let seat: string;

    if (rec.posType === 'COUNTY') {
      unitName = `${rec.county} County ${partyLabel} Party`;
      unitCounty = `${rec.county} County`;
      officeTitle = `County Executive Committee Member, ${districtLabel}`;
      bodyName = `${rec.county} County ${partyLabel} Executive Committee`;
      seat = districtLabel;
    } else if (rec.posType === 'STATE') {
      unitName = `West Virginia ${partyLabel} Party`;
      unitCounty = null;
      officeTitle = `State Executive Committee Member, ${districtLabel}`;
      bodyName = `West Virginia ${partyLabel} State Executive Committee`;
      seat = rec.county ? `${districtLabel} (${rec.county} County)` : districtLabel;
    } else {
      const kindLabel =
        rec.posType === 'CONGRESSIONAL'
          ? 'Congressional'
          : rec.posType === 'SENATORIAL'
            ? 'Senatorial'
            : 'Delegate';
      unitName = `West Virginia ${partyLabel} Party`;
      unitCounty = `${rec.county} County`;
      officeTitle = `${kindLabel} Executive Committee Member, ${districtLabel}`;
      bodyName = `West Virginia ${partyLabel} ${kindLabel} ${districtLabel} Executive Committee`;
      seat = `${kindLabel} ${districtLabel} — ${rec.county} County`;
    }

    const dedupe = `${rec.posType}|${rec.county}|${districtLabel}|${partyPersonId(holder)}`;
    if (seenKey.has(dedupe)) continue;
    seenKey.add(dedupe);

    // W. Va. Code § 3-1-9(f): four-year terms begin July 1 following the May primary
    // (2026-07-01 through 2030-06-30). Post-July-1 appointments take their appointment date.
    const termStart =
      rec.selection === 'appointed' && rec.isoDate !== null && rec.isoDate > WV_TERM_START
        ? rec.isoDate
        : WV_TERM_START;

    const posQuote = rec.county
      ? `${rec.posType} ${rec.county} ${rec.district}`
      : `${rec.posType} ${rec.district}`;

    const row = directoryRow({
      directory: input.key,
      unit: {
        state: 'WV',
        kind: null,
        name: unitName,
        county: unitCounty,
      },
      officeTitle,
      bodyName,
      seat,
      holder,
      party: input.party,
      selection: rec.selection,
      termStart,
      termEnd: WV_TERM_END,
      bodyPage: WV_INDEX_URL,
      sourceUrl: input.url,
      quote: ['West Virginia Secretary of State', posQuote, holder.full].join(PARTY_SEP),
      readOn: input.day,
      asOf: input.asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }

  return rows;
}

export function parseWvCountyExecutivePages(
  pages: readonly (readonly PdfItem[])[],
  party: WvParty,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const url = party === 'democratic' ? WV_DEM_COUNTY_PDF : WV_REP_COUNTY_PDF;
  if (!wvSosPartyBatch23Period(day)) return { kind: 'format', directory: key, url };

  const { records, vacant, maxDate } = extractWvRecords(pages, party, ['COUNTY'], day);
  if (!records.length) return { kind: 'format', directory: key, url };

  const rows = buildWvRows({ key, party, url, day, records, asOf: maxDate });
  return finalizePartyRead(key, url, rows, vacant);
}

export function parseWvStateExecutivePages(
  pages: readonly (readonly PdfItem[])[],
  party: WvParty,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const url = party === 'democratic' ? WV_DEM_STATE_PDF : WV_REP_STATE_PDF;
  if (!wvSosPartyBatch23Period(day)) return { kind: 'format', directory: key, url };

  const { records, vacant, maxDate } = extractWvRecords(pages, party, ['STATE'], day);
  if (!records.length) return { kind: 'format', directory: key, url };

  const rows = buildWvRows({ key, party, url, day, records, asOf: maxDate });
  return finalizePartyRead(key, url, rows, vacant);
}

export function parseWvDistrictExecutiveBundle(
  docs: readonly {
    readonly url: string;
    readonly type: 'CONGRESSIONAL' | 'SENATORIAL' | 'DELEGATE';
    readonly pages: readonly (readonly PdfItem[])[];
  }[],
  party: WvParty,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[4] : SOURCE_IDS[5];
  if (!wvSosPartyBatch23Period(day)) return { kind: 'format', directory: key, url: WV_INDEX_URL };

  const allRows: DirectoryRow[] = [];
  let totalVacant = 0;
  let documents = 0;

  for (const doc of docs) {
    const { records, vacant, maxDate } = extractWvRecords(doc.pages, party, [doc.type], day);
    totalVacant += vacant;
    documents++;
    allRows.push(...buildWvRows({ key, party, url: doc.url, day, records, asOf: maxDate }));
  }

  const { rows, droppedContact } = cleanRows(allRows);
  if (!rows.length) return { kind: 'format', directory: key, url: WV_INDEX_URL };
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, documents, droppedContact, totalVacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function readSingleWvPdf(
  ctx: RunContext,
  key: (typeof SOURCE_IDS)[number],
  url: string,
  parse: (pages: readonly (readonly PdfItem[])[], day: string) => DirectoryRead,
): Promise<DirectoryRead> {
  if (!wvSosPartyBatch23Period(ctx.today)) return { kind: 'not_found', directory: key, url };
  const fetched = await fetchPdfPages(ctx, key, 'WV', url);
  if (!fetched.ok) return fetched.read;
  return parse(fetched.pages, ctx.today);
}

async function readWvDistrictCommittees(ctx: RunContext, party: WvParty): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[4] : SOURCE_IDS[5];
  if (!wvSosPartyBatch23Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: WV_INDEX_URL };
  }
  const targets: readonly {
    readonly url: string;
    readonly type: 'CONGRESSIONAL' | 'SENATORIAL' | 'DELEGATE';
  }[] =
    party === 'democratic'
      ? [
          { url: WV_DEM_CONG_PDF, type: 'CONGRESSIONAL' },
          { url: WV_DEM_SEN_PDF, type: 'SENATORIAL' },
          { url: WV_DEM_DEL_PDF, type: 'DELEGATE' },
        ]
      : [
          { url: WV_REP_CONG_PDF, type: 'CONGRESSIONAL' },
          { url: WV_REP_SEN_PDF, type: 'SENATORIAL' },
          { url: WV_REP_DEL_PDF, type: 'DELEGATE' },
        ];

  const docs: {
    readonly url: string;
    readonly type: 'CONGRESSIONAL' | 'SENATORIAL' | 'DELEGATE';
    readonly pages: readonly (readonly PdfItem[])[];
  }[] = [];

  for (const target of targets) {
    const fetched = await fetchPdfPages(ctx, key, 'WV', target.url);
    if (!fetched.ok) return fetched.read;
    docs.push({ url: target.url, type: target.type, pages: fetched.pages });
  }
  return parseWvDistrictExecutiveBundle(docs, party, ctx.today);
}

export const readWvDemocraticCountyExecutiveCommittees = (ctx: RunContext) =>
  readSingleWvPdf(ctx, SOURCE_IDS[0], WV_DEM_COUNTY_PDF, (pages, day) =>
    parseWvCountyExecutivePages(pages, 'democratic', day),
  );

export const readWvRepublicanCountyExecutiveCommittees = (ctx: RunContext) =>
  readSingleWvPdf(ctx, SOURCE_IDS[1], WV_REP_COUNTY_PDF, (pages, day) =>
    parseWvCountyExecutivePages(pages, 'republican', day),
  );

export const readWvDemocraticStateExecutiveCommittee = (ctx: RunContext) =>
  readSingleWvPdf(ctx, SOURCE_IDS[2], WV_DEM_STATE_PDF, (pages, day) =>
    parseWvStateExecutivePages(pages, 'democratic', day),
  );

export const readWvRepublicanStateExecutiveCommittee = (ctx: RunContext) =>
  readSingleWvPdf(ctx, SOURCE_IDS[3], WV_REP_STATE_PDF, (pages, day) =>
    parseWvStateExecutivePages(pages, 'republican', day),
  );

export const readWvDemocraticDistrictExecutiveCommittees = (ctx: RunContext) =>
  readWvDistrictCommittees(ctx, 'democratic');

export const readWvRepublicanDistrictExecutiveCommittees = (ctx: RunContext) =>
  readWvDistrictCommittees(ctx, 'republican');
