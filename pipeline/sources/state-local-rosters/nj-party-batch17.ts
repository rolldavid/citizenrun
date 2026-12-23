// Sitting New Jersey County Committee rosters (N.J.S.A. 19:5-3, 2026-2030 cycle)
// from official Ocean County Clerk PDFs:
// 1. 2026-2030 Ocean County Official Democratic County Committee List
// 2. 2026-2030 Ocean County Official Republican County Committee List
// Reads only PARTY, MUNI, DIST, FIRST NAME, LAST NAME, and SELECTED columns by
// rotated page coordinate; drops ADDRESS, CITY, STATE, and ZIP columns at parse
// time before constructing any row or quote.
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
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'nj-ocean-democratic-committee',
  'nj-ocean-republican-committee',
] as const;

const OCEAN_DEM_PDF =
  'https://co.ocean.nj.us/WebContentFiles/71b61b7e-dd73-4f0c-8071-3845443018a9.pdf';
const OCEAN_REP_PDF =
  'https://co.ocean.nj.us/WebContentFiles/28e41854-5e5c-4962-92b3-04f62c19fa8e.pdf';

const NJ_FIELDS = [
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

export const NJ_OCEAN_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'Ocean County Official Democratic County Committee List (2026-2030)',
  publisher: 'Ocean County Clerk',
  url: OCEAN_DEM_PDF,
  hosts: ['co.ocean.nj.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...NJ_FIELDS],
  notes:
    'Official 2026-2030 Ocean County Clerk Democratic County Committee PDF. Reads only municipality, election district, member name, and selection code (B/W elected, A appointed) by page coordinate; drops street address, city, state, and ZIP columns at parse time and skips Vacant rows.',
};

export const NJ_OCEAN_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NJ',
  name: 'Ocean County Official Republican County Committee List (2026-2030)',
  publisher: 'Ocean County Clerk',
  url: OCEAN_REP_PDF,
  hosts: ['co.ocean.nj.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...NJ_FIELDS],
  notes:
    'Official 2026-2030 Ocean County Clerk Republican County Committee PDF. Reads only municipality, election district, member name, and selection code (B/W elected, A appointed) by page coordinate; drops street address, city, state, and ZIP columns at parse time and skips Vacant rows.',
};

export const NJ_PARTY_BATCH17_SOURCES: readonly DirectorySource[] = [
  NJ_OCEAN_DEMOCRATIC_COMMITTEE,
  NJ_OCEAN_REPUBLICAN_COMMITTEE,
] as const;

export function njPartyBatch17Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-06-01' && day < '2030-07-01';
}

type OceanColumns = {
  readonly muniMin: number;
  readonly distMin: number;
  readonly firstMin: number;
  readonly lastMin: number;
  readonly addrMin: number;
  readonly selectedMin: number;
};

function detectOceanColumns(page: readonly PdfItem[]): OceanColumns | null {
  const findY = (label: RegExp): number | null => {
    const hit = page.find((it) => label.test(words(it.str)));
    return hit ? hit.y : null;
  };
  const yParty = findY(/^PARTY$/iu);
  const yMuni = findY(/^MUNI$/iu);
  const yDist = findY(/^DIST$/iu);
  const yFirst = findY(/^FIRST NAME$/iu);
  const yLast = findY(/^LAST NAME$/iu);
  const yAddr = findY(/^ADDRESS$/iu);
  const ySel = findY(/^SELECTED$/iu);
  if (
    yParty === null ||
    yMuni === null ||
    yDist === null ||
    yFirst === null ||
    yLast === null ||
    yAddr === null ||
    ySel === null
  ) {
    return null;
  }
  // In the Ocean County Clerk rotated landscape report, municipality text starts
  // well left of the centered "MUNI" header (around y=75 vs header y=150), while
  // address text can start left of the centered "ADDRESS" header (around y=525 vs
  // header y=598 in the Republican PDF). Use a strict ceiling right after the
  // LAST NAME column so address tokens are never read.
  return {
    muniMin: yParty + 30,
    distMin: yDist - 12,
    firstMin: yFirst - 8,
    lastMin: yLast - 8,
    addrMin: Math.min(yAddr - 8, yLast + 110),
    selectedMin: ySel - 10,
  };
}

function joinColumn(items: readonly PdfItem[], minY: number, maxY: number): string {
  return words(
    items
      .filter((it) => it.y >= minY && it.y < maxY)
      .sort((a, b) => a.y - b.y)
      .map((it) => it.str)
      .join(' '),
  );
}

export function parseNjOceanCommitteePages(
  pages: readonly (readonly PdfItem[])[],
  party: 'democratic' | 'republican',
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const url = party === 'democratic' ? OCEAN_DEM_PDF : OCEAN_REP_PDF;
  const invalid = { kind: 'format', directory: key, url } as const;
  if (!njPartyBatch17Period(day) || !pages.length) return invalid;

  const partyMarker = party === 'democratic' ? /^Dem\.?$/iu : /^Rep\.?$/iu;
  const partyTitleRe =
    party === 'democratic'
      ? /OCEAN COUNTY OFFICIAL DEMOCRATIC COUNTY COMMITTEE LIST/iu
      : /OCEAN COUNTY OFFICIAL REPUBLICAN COUNTY COMMITTEE LIST/iu;

  const firstPageText = words(pages[0]?.map((it) => it.str).join(' ') ?? '');
  if (!partyTitleRe.test(firstPageText)) return invalid;

  let asOf: string | null = null;
  for (const it of pages[0] ?? []) {
    if (/UPDATED AS OF/iu.test(it.str)) {
      asOf = parseUsDate(it.str);
      if (asOf) break;
    }
  }

  let cols = detectOceanColumns(pages[0] ?? []);
  if (!cols) return invalid;

  type ParsedRecord = {
    readonly seat: string;
    readonly holder: NonNullable<ReturnType<typeof cleanPartyHolder>>;
    readonly selection: 'elected' | 'appointed';
  };

  const records: ParsedRecord[] = [];
  let vacant = 0;

  for (const pg of pages) {
    const pageCols = detectOceanColumns(pg);
    if (pageCols) cols = pageCols;
    const activeCols = cols;

    const headerParty = pg.find((it) => /^PARTY$/iu.test(words(it.str)));
    const minRowX = headerParty ? headerParty.x + 6 : 100;

    // Anchor each table row on its PARTY cell (`Dem.` or `Rep.`), sorted top-to-bottom
    // along x (the PDF is rotated 90 degrees so x increases down the table).
    const anchors = pg
      .filter(
        (it) => it.x >= minRowX && it.y < activeCols.muniMin && partyMarker.test(words(it.str)),
      )
      .sort((a, b) => a.x - b.x);

    const rowBuckets: PdfItem[][] = anchors.map(() => []);
    for (const it of pg) {
      if (it.x < minRowX - 5) continue;
      // Assign item to nearest anchor within 6pt vertical tolerance.
      let bestIdx = -1;
      let bestDist = 6.5;
      for (let i = 0; i < anchors.length; i++) {
        const anchor = anchors[i];
        if (!anchor) continue;
        const dist = Math.abs(it.x - anchor.x);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) rowBuckets[bestIdx]?.push(it);
    }

    for (const bucket of rowBuckets) {
      const muniRaw = joinColumn(bucket, cols.muniMin, cols.distMin);
      const distRaw = joinColumn(bucket, cols.distMin, cols.firstMin);
      const firstRaw = joinColumn(bucket, cols.firstMin, cols.lastMin);
      const lastRaw = joinColumn(bucket, cols.lastMin, cols.addrMin);
      const selRaw = joinColumn(bucket, cols.selectedMin, 1_200);

      if (/^vacant$/iu.test(firstRaw) || /^vacant$/iu.test(lastRaw)) {
        vacant++;
        continue;
      }
      const muni = titleCasePlace(muniRaw);
      const dist = words(distRaw);
      if (!muni || !/^\d{1,3}[A-Z]?$/iu.test(dist)) continue;

      const fullRaw = words(`${firstRaw} ${lastRaw}`);
      const holder = cleanPartyHolder(fullRaw);
      if (!holder) continue;

      const selection: 'elected' | 'appointed' = /^A$/iu.test(selRaw) ? 'appointed' : 'elected';
      records.push({ seat: `${muni} District ${dist}`, holder, selection });
    }
  }

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const rec of records) {
    const pid = partyPersonId(rec.holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const candidates: DirectoryRow[] = [];
  for (const rec of records) {
    if (duplicatePeople.has(partyPersonId(rec.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'NJ',
        kind: null,
        name: `Ocean County ${partyLabel} Party`,
        county: 'Ocean County',
      },
      officeTitle: 'County Committee Member',
      bodyName: `Ocean County ${partyLabel} County Committee`,
      seat: rec.seat,
      holder: rec.holder,
      party,
      selection: rec.selection,
      termStart: '2026-06-02',
      termEnd: '2030-06-04',
      bodyPage: url,
      sourceUrl: url,
      quote: [
        'Ocean County Clerk',
        `${partyLabel} County Committee`,
        rec.seat,
        rec.holder.full,
      ].join(PARTY_SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, url, candidates, vacant);
}

async function readOcean(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const url = party === 'democratic' ? OCEAN_DEM_PDF : OCEAN_REP_PDF;
  const fetched = await fetchPdfPages(ctx, key, 'NJ', url);
  if (!fetched.ok) return fetched.read;
  return parseNjOceanCommitteePages(fetched.pages, party, ctx.today);
}

export const readNjOceanDemocraticCommittee = (ctx: RunContext) => readOcean(ctx, 'democratic');
export const readNjOceanRepublicanCommittee = (ctx: RunContext) => readOcean(ctx, 'republican');
