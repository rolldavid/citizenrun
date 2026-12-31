// Colorado Business Improvement District (BID) governing-board roster and dated-agenda reader.
//
// Covers the 23 verified elected Colorado Business Improvement Districts with dated agendas and
// election evidence plus Painted Prairie Business Improvement Districts Nos. 1 and 2, while
// strictly excluding mayor-appointed BIDs (e.g. Downtown Denver BID), pending-selection BIDs
// (e.g. Westray BID), and restricted landowner-only special districts (conservation, groundwater,
// irrigation, drainage, cemetery, and library districts).
//
// Critical safeguards:
// 1. Multi-block scoping guard: on shared district websites hosting both a Metropolitan District
//    board and a Business Improvement District board (e.g. Fourth Street Crossing, Fourth North,
//    Windler, Painted Prairie), reads ONLY the Business Improvement District block and never
//    attributes Metropolitan District directors or vacancies to a BID (or vice versa).
// 2. Election vs ballot-issue guard: accepts director declarations/canvasses for named BIDs and
//    rejects special-election certificates that contain only ballot issues (such as property-tax
//    limit waivers) without a director election.
// 3. Starred 2029 vacancy / 2027 ballot trigger: preserves starred 2029 entries as needing a
//    2027 ballot check (`electionYears: [2027]`).
// 4. Explicit vacancies (`vacant: true, holder: null`): never invents names for vacant seats.
// 5. Strict privacy scrubbing: strips all email addresses, phone numbers, and street/mailing
//    addresses at parse time and passes every emitted row through `cleanRows`.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { extractPdfText, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseTermAndBallotTrigger, stripContactDetails } from './co-osa-filings.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['co-bid-rosters'] as const;

export const CO_BID_ROSTERS_URL = 'https://www.firstandmainbid.com/first-main-bid-board-members';
const MAX_DOC_BYTES = 10_000_000;

export type CoBidEntry = {
  readonly lgId: string;
  readonly name: string;
  readonly county: string;
  readonly host: string;
  readonly boardUrl: string | null;
  readonly electionEvidenceUrl: string;
  readonly selectionEvidence:
    'election_by_declaration' | 'election_certificate' | 'elected_in_operating_plan';
  /** When true, the site hosts both Metro and BID blocks and must be strictly BID-scoped. */
  readonly sharedMetroSite?: boolean;
};

/**
 * The 23 verified elected Colorado Business Improvement Districts (plus Painted Prairie BIDs 1-2).
 * Appointed BIDs (Downtown Denver) and pending-selection BIDs (Westray) are explicitly excluded.
 */
export const CO_VERIFIED_BIDS: readonly CoBidEntry[] = [
  {
    lgId: '65273',
    name: 'First and Main Business Improvement District',
    county: 'El Paso',
    host: 'www.firstandmainbid.com',
    boardUrl: 'https://www.firstandmainbid.com/first-main-bid-board-members',
    electionEvidenceUrl:
      'https://www.firstandmainbid.com/files/39ac7532e/FMBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '66113',
    name: 'First and Main Business Improvement District No. 2',
    county: 'El Paso',
    host: 'www.firstandmainbid.com',
    boardUrl: 'https://www.firstandmainbid.com/first-main-bid-no-2-documents',
    electionEvidenceUrl:
      'https://www.firstandmainbid.com/files/c4869f31e/FMBID2+-+Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '65276',
    name: 'First & Main North Business Improvement District',
    county: 'El Paso',
    host: 'www.firstandmainbid.com',
    boardUrl: 'https://www.firstandmainbid.com/first-main-north-bid-board-members',
    electionEvidenceUrl:
      'https://www.firstandmainbid.com/files/331e452b9/FMNBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '65274',
    name: 'Barnes & Powers North Business Improvement District',
    county: 'El Paso',
    host: 'www.barnespowersbid.com',
    boardUrl: 'https://www.barnespowersbid.com/',
    electionEvidenceUrl:
      'https://www.barnespowersbid.com/files/e08a159e5/BPNBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '65275',
    name: 'Barnes & Powers South Business Improvement District',
    county: 'El Paso',
    host: 'www.barnespowersbid.com',
    boardUrl: 'https://www.barnespowersbid.com/',
    electionEvidenceUrl:
      'https://www.barnespowersbid.com/files/ffaa47ff8/BPSBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '65277',
    name: 'Powers & Woodmen Commercial Business Improvement District',
    county: 'El Paso',
    host: 'www.powerswoodmenbid.com',
    boardUrl: 'https://www.powerswoodmenbid.com/',
    electionEvidenceUrl:
      'https://www.powerswoodmenbid.com/files/b94363437/PWCBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '65314',
    name: 'Interquest North Business Improvement District',
    county: 'El Paso',
    host: 'www.interquestnorthbid.com',
    boardUrl: 'https://www.interquestnorthbid.com/',
    electionEvidenceUrl:
      'https://www.interquestnorthbid.com/files/1b61360da/INBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '65315',
    name: 'Interquest South Business Improvement District',
    county: 'El Paso',
    host: 'www.interquestsouthbid.com',
    boardUrl: 'https://www.interquestsouthbid.com/',
    electionEvidenceUrl:
      'https://www.interquestsouthbid.com/files/bdab98376/Notice+of+Canceled+Regular+Election+-+May+6%2C+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '67460',
    name: 'GSF Business Improvement District',
    county: 'El Paso',
    host: 'www.gsfbid.com',
    boardUrl: 'https://www.gsfbid.com/',
    electionEvidenceUrl:
      'https://www.gsfbid.com/files/f384100e5/GSFBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '67077',
    name: 'TrueNorth Commons Business Improvement District',
    county: 'El Paso',
    host: 'www.truenorthcommonsbid.org',
    boardUrl: 'https://www.truenorthcommonsbid.org/',
    electionEvidenceUrl:
      'https://www.truenorthcommonsbid.org/files/452eb791e/TCBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025%289909647.1%29.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '65131',
    name: 'Arvada West Town Center Business Improvement District',
    county: 'Jefferson',
    host: 'www.arvadawesttowncenterbid.com',
    boardUrl: 'https://www.arvadawesttowncenterbid.com/',
    electionEvidenceUrl:
      'https://www.arvadawesttowncenterbid.com/files/4824f2142/AWTCBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025%289937661.1%29.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '67566',
    name: 'Ladera Business Improvement District',
    county: 'Larimer',
    host: 'www.laderabid.com',
    boardUrl: 'https://www.laderabid.com/',
    electionEvidenceUrl:
      'https://www.laderabid.com/files/192950c77/LBID+-+May+6%2C+2025+Election+Results.pdf',
    selectionEvidence: 'election_certificate',
  },
  {
    lgId: '67924',
    name: 'Mineral Business Improvement District',
    county: 'Arapahoe',
    host: 'www.mineralbusinessimprovementdistrict.com',
    boardUrl: 'https://www.mineralbusinessimprovementdistrict.com/',
    electionEvidenceUrl:
      'https://www.mineralbusinessimprovementdistrict.com/files/cd9bc9e86/MBID+-+May+6%2C+2025+Election+Results.pdf',
    selectionEvidence: 'election_certificate',
  },
  {
    lgId: '67745',
    name: 'Foster Farm Business Improvement District',
    county: 'Adams',
    host: 'www.fosterfarmbid.com',
    boardUrl: 'https://www.fosterfarmbid.com/',
    electionEvidenceUrl:
      'https://www.fosterfarmbid.com/files/4f6fe8dc5/FFBID+-+Certified+Election+Results+-+May+6+2025_executed.pdf',
    selectionEvidence: 'election_certificate',
  },
  {
    lgId: '66645',
    name: 'Creekwalk Marketplace Business Improvement District',
    county: 'El Paso',
    host: 'www.creekwalkmarketplacebid.com',
    boardUrl: 'https://www.creekwalkmarketplacebid.com/',
    electionEvidenceUrl:
      'https://www.creekwalkmarketplacebid.com/files/931a70a3f/Certified+May+2025+Election+Results-+CMBID.pdf',
    selectionEvidence: 'election_certificate',
  },
  {
    lgId: '67534',
    name: 'Gold Hill North Business Improvement District',
    county: 'El Paso',
    host: 'www.goldhillnorthbid.com',
    boardUrl: 'https://www.goldhillnorthbid.com/',
    electionEvidenceUrl:
      'https://www.goldhillnorthbid.com/files/8f36e88c9/Canvass+Board+Statement+and+Certificate+of+Election+Results+%28BID%29.pdf',
    selectionEvidence: 'election_certificate',
  },
  {
    lgId: '67210',
    name: 'MW Retail Business Improvement District',
    county: 'El Paso',
    host: 'www.mwretailbid.com',
    boardUrl: 'https://www.mwretailbid.com/',
    electionEvidenceUrl:
      'https://www.mwretailbid.com/files/174bd73a4/MWRBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '67940',
    name: 'Chambers Commercial Center Business Improvement District',
    county: 'Douglas',
    host: 'www.chamberscommercialcenterbid.com',
    boardUrl: 'https://www.chamberscommercialcenterbid.com/meetings-and-board-members',
    electionEvidenceUrl:
      'https://www.chamberscommercialcenterbid.com/files/359012d8e/CCCBID+-Notice+of+Canceled+Regular+Election+-+May+6+2025.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '66846',
    name: 'Interquest Town Center Business Improvement District',
    county: 'El Paso',
    host: 'www.interquesttowncenterbid.com',
    boardUrl: 'https://www.interquesttowncenterbid.com/',
    electionEvidenceUrl:
      'https://www.interquesttowncenterbid.com/files/6d8ee7ae0/2026+Operating+Plan+-+Interquest+Town+Center%2810409892.1%29.pdf',
    selectionEvidence: 'elected_in_operating_plan',
  },
  {
    lgId: '66852',
    name: 'Parkside at City Centre Business Improvement District',
    county: 'Arapahoe',
    host: 'www.parksideatcitycentrebid.com',
    boardUrl: 'https://www.parksideatcitycentrebid.com/',
    electionEvidenceUrl:
      'https://www.parksideatcitycentrebid.com/files/3cde5c9dd/PACCBID+-+Notice+of+Canceled+Regular+Election+-+May+6+2025%289962911.1%29.pdf',
    selectionEvidence: 'election_by_declaration',
  },
  {
    lgId: '67054',
    name: 'Roberts 81 Business Improvement District',
    county: 'Morgan',
    host: 'www.roberts81bid.com',
    boardUrl: 'https://www.roberts81bid.com/',
    electionEvidenceUrl:
      'https://www.roberts81bid.com/files/118329055/R81BID+-+Certified+Election+Results+-+May+6+2025_executed.pdf',
    selectionEvidence: 'election_certificate',
  },
  {
    lgId: '67201',
    name: 'Fourth Street Crossing Business Improvement District',
    county: 'Summit',
    host: 'www.fourthstreetcrossingdistricts.com',
    boardUrl: 'https://www.fourthstreetcrossingdistricts.com/board-meetings',
    electionEvidenceUrl:
      'https://www.fourthstreetcrossingdistricts.com/files/8a42b40aa/FSCBID+-+Certified+Election+Results+-+May+6+2025_executed.pdf',
    selectionEvidence: 'election_certificate',
    sharedMetroSite: true,
  },
  {
    lgId: '67549',
    name: 'Fourth North Business Improvement District',
    county: 'Summit',
    host: 'www.fourthnorthdistricts.com',
    boardUrl: 'https://www.fourthnorthdistricts.com/board-meetings',
    electionEvidenceUrl:
      'https://www.fourthnorthdistricts.com/files/0ab5b9e77/FNBID+-+Certified+Election+Results+-+May+6+2025_executed.pdf',
    selectionEvidence: 'election_certificate',
    sharedMetroSite: true,
  },
  {
    lgId: 'painted-prairie-bid-1',
    name: 'Painted Prairie Business Improvement District No. 1',
    county: 'Adams',
    host: 'www.paintedprairiemetrodistrict.com',
    boardUrl: 'https://www.paintedprairiemetrodistrict.com/board-members',
    electionEvidenceUrl: 'https://www.paintedprairiemetrodistrict.com/elections',
    selectionEvidence: 'election_certificate',
    sharedMetroSite: true,
  },
  {
    lgId: 'painted-prairie-bid-2',
    name: 'Painted Prairie Business Improvement District No. 2',
    county: 'Adams',
    host: 'www.paintedprairiemetrodistrict.com',
    boardUrl: 'https://www.paintedprairiemetrodistrict.com/board-members',
    electionEvidenceUrl: 'https://www.paintedprairiemetrodistrict.com/elections',
    selectionEvidence: 'election_certificate',
    sharedMetroSite: true,
  },
];

/**
 * BIDs explicitly excluded from elected board ingestion:
 * - Downtown Denver BID (LG 16022): directors are appointed by the mayor.
 * - Westray BID (LG 67768): selection method unverified / pending scope review.
 */
export const CO_EXCLUDED_BIDS: ReadonlyMap<string, 'appointed_by_mayor' | 'selection_unverified'> =
  new Map([
    ['16022', 'appointed_by_mayor'],
    ['67768', 'selection_unverified'],
  ]);

const LANDOWNER_OR_APPOINTED_DISTRICT_RE =
  /\b(?:conservation\s+dist(?:rict)?|groundwater\s+management\s+dist(?:rict)?|cemetery\s+dist(?:rict)?|library\s+dist(?:rict)?|irrigation\s+dist(?:rict)?|water\s+conservancy\s+dist(?:rict)?|downtown\s+denver\s+business\s+improvement)\b/iu;

/** Returns true when a district name or LG ID is an excluded appointed or landowner-only body. */
export function isExcludedCoBidOrRestrictedDistrict(
  districtName: string,
  lgId?: string | null,
): boolean {
  if (lgId !== undefined && lgId !== null && CO_EXCLUDED_BIDS.has(lgId.trim())) return true;
  return LANDOWNER_OR_APPOINTED_DISTRICT_RE.test(districtName);
}

const CO_BID_HOSTS: readonly string[] = [
  ...new Set(CO_VERIFIED_BIDS.map((entry) => entry.host)),
].sort();

export const CO_BID_ROSTERS: DirectorySource = {
  key: 'co-bid-rosters',
  state: 'CO',
  name: 'Colorado Elected Business Improvement District Board Rosters and Agendas',
  publisher: 'Colorado Business Improvement Districts',
  url: CO_BID_ROSTERS_URL,
  hosts: CO_BID_HOSTS,
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public board rosters, dated meeting agendas, and May 2025 election certificates published on official Colorado Business Improvement District websites; excludes appointed BIDs and landowner-only districts and strips all contact details in memory.',
    readOn: '2026-12-29',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termEnd',
    'electionYears',
    'selection',
    'asOf',
  ],
  notes:
    'Reads verified elected Colorado Business Improvement Districts (23 agenda-backed BIDs plus Painted Prairie BIDs 1-2), isolating BID board blocks from shared Metropolitan District blocks, preserving explicit vacancies and starred 2029/2027 ballot checks, and excluding appointed BIDs such as Downtown Denver.',
};

// ---------------------------------------------------------------------------------------------
// Multi-block BID scoping guard & parsing helpers

const VACANT_RE =
  /^(?:\*?\s*)?(?:vacan(?:t|cy)(?:\s+(?:seat|position))?|open\s+(?:seat|position)|unfilled)(?:\s*\*?)?$/iu;

const BID_ROLE_RE =
  /\b((?:Vice[\s-]+|Assistant\s+|Asst\.?\s+)?(?:President|Chair(?:man|woman|person)?)|Secretary\s*(?:\/|&|and)\s*Treasurer|Treasurer\s*(?:\/|&|and)\s*Secretary|(?:Assistant\s+|Asst\.?\s+)?Secretary|(?:Assistant\s+|Asst\.?\s+)?Treasurer|Director|Member)\b/iu;

const DATE_HEADING_RE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(202[5-9])\b/iu;

const BALLOT_ISSUE_ONLY_RE =
  /\b(?:ballot\s+issue|property\s+tax\s+limit\s+waiver|mill\s+levy|debt\s+authorization|tabor)\b/iu;

const DIRECTOR_CONTEST_RE =
  /\b(?:board\s+of\s+directors|directors?\s+(?:declared\s+)?elected|elected\s+to\s+(?:a\s+)?[24]-year\s+term|notice\s+of\s+canceled\s+regular\s+election|canvass\s+board\s+statement)\b/iu;

function parseMonthDayYear(text: string): string | null {
  const m = DATE_HEADING_RE.exec(text);
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const months: Readonly<Record<string, string>> = {
    january: '01',
    february: '02',
    march: '03',
    april: '04',
    may: '05',
    june: '06',
    july: '07',
    august: '08',
    september: '09',
    october: '10',
    november: '11',
    december: '12',
  };
  const mm = months[m[1].toLowerCase()];
  return mm !== undefined ? `${m[3]}-${mm}-${m[2].padStart(2, '0')}` : null;
}

function parseBidPerson(raw: string): HolderName | null {
  const cleaned = words(
    stripContactDetails(raw)
      .replace(/^\*+|\*+$/gu, '')
      .replace(/^(?:Dr|Mr|Mrs|Ms|Hon)\.?\s+/iu, ''),
  );
  if (
    cleaned === '' ||
    VACANT_RE.test(cleaned) ||
    /\b(?:district|metropolitan|business\s+improvement|board|director|secretary|president|treasurer|candidate|counted|vacan\w*|no\s+candidates?)\b/iu.test(
      cleaned,
    ) ||
    looksPersonal(cleaned)
  ) {
    return null;
  }
  const parsed = holderName(cleaned);
  if (
    parsed === null ||
    parsed.first === null ||
    parsed.last === null ||
    hasUnsafeComma(cleaned, parsed)
  ) {
    return null;
  }
  return parsed;
}

/**
 * Isolates only the Business Improvement District section from text or lines that also include a
 * Metropolitan District board block (e.g. Fourth Street Crossing, Fourth North, Painted Prairie).
 * Never lets Metropolitan District directors bleed into a BID roster.
 */
export function extractBidScopedLines(rawText: string): readonly string[] {
  const lines = rawText
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l !== '');

  const hasMetroBlock = lines.some((l) => /\bmetropolitan\s+district\b/iu.test(l));
  const hasBidHeading = lines.some((l) =>
    /\b(?:business\s+improvement\s+district|bid\s+(?:nos?\.?|board))\b/iu.test(l),
  );
  if (!hasMetroBlock || !hasBidHeading) {
    return lines;
  }

  const scoped: string[] = [];
  let inBidBlock = false;
  for (const line of lines) {
    const isBidHeader =
      /\b(?:business\s+improvement\s+district|bid\s+(?:nos?\.?\s*\d|board\s+of\s+directors|board\s+members))\b/iu.test(
        line,
      ) && !/\(\s*bid\b/iu.test(line);
    const isMetroHeader =
      /\bmetropolitan\s+district(?:s)?(?:\s+nos?\.?\s*[\d,\s&-]+)?\b/iu.test(line) &&
      !/\bbusiness\s+improvement\b/iu.test(line) &&
      !/\bbid\b/iu.test(line);

    if (isBidHeader) {
      inBidBlock = true;
      scoped.push(line);
      continue;
    }
    if (isMetroHeader) {
      inBidBlock = false;
      continue;
    }
    if (inBidBlock) {
      scoped.push(line);
    }
  }
  return scoped;
}

export type BidRosterParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly asOf: string | null;
  readonly namedCount: number;
  readonly vacantCount: number;
  readonly starredVacancy2029Count: number;
  readonly rejectedReason:
    'excluded_district' | 'ballot_issue_only' | 'stale_agenda_year' | 'no_bid_rows' | null;
};

/**
 * Parses a Colorado Business Improvement District dated agenda PDF or text roster.
 * Supports tab-separated (`Name\tTitle\tMay 2027`), parenthesized (`Name, Title (May 2029)` or
 * `Name, Title (BID, May 2027)`), and comma-separated board blocks, preserving explicit vacancies
 * and starred 2029/2027 ballot checks.
 */
export function parseCoBidAgendaText(
  text: string,
  entry: Pick<CoBidEntry, 'lgId' | 'name' | 'county' | 'sharedMetroSite'>,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly minAgendaYear?: number },
): BidRosterParseResult {
  if (isExcludedCoBidOrRestrictedDistrict(entry.name, entry.lgId)) {
    return emptyBidResult('excluded_district', null);
  }

  const asOf = parseMonthDayYear(text);
  const minYear = source.minAgendaYear ?? 2026;
  if (asOf !== null && Number.parseInt(asOf.slice(0, 4), 10) < minYear) {
    return emptyBidResult('stale_agenda_year', asOf);
  }

  const lines = entry.sharedMetroSite ? extractBidScopedLines(text) : text.split(/\r?\n/u);
  const rows: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  let namedCount = 0;
  let vacantCount = 0;
  let starredVacancy2029Count = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;
    if (!/\b202[79]\b/u.test(trimmed)) continue;

    // Preserve raw tab structure before collapsing whitespace.
    const parsed = parseSingleBidLine(trimmed);
    if (parsed === null) continue;

    if (parsed.holder !== null) {
      const dedupeKey = `${parsed.holder.first ?? ''}|${parsed.holder.last ?? ''}`.toLowerCase();
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      namedCount += 1;
    } else if (parsed.vacant) {
      vacantCount += 1;
    }

    if (parsed.needsEarlyBallotCheck) starredVacancy2029Count += 1;
    const electionYears = parsed.ballotCheckYear !== null ? [parsed.ballotCheckYear] : [];
    const quote = words(
      [
        entry.name,
        parsed.vacant ? 'Vacant' : (parsed.holder?.full ?? ''),
        parsed.role,
        parsed.termEnd !== null ? `Term ${parsed.termEnd}` : null,
        parsed.needsEarlyBallotCheck ? '2027 ballot check' : null,
      ]
        .filter((part): part is string => part !== null && part !== '')
        .join(' — '),
    );
    if (looksPersonal(quote)) continue;

    rows.push(
      directoryRow({
        directory: CO_BID_ROSTERS.key,
        unit: {
          state: 'CO',
          name: entry.name,
          kind: 'special_district',
          county: entry.county,
        },
        officeTitle: 'Board of Directors',
        bodyName: `${entry.name} Board of Directors`,
        holder: parsed.holder,
        role: parsed.role,
        termEnd: parsed.termEnd,
        electionYears,
        selection: 'elected',
        ...(parsed.vacant ? { vacant: true } : {}),
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
        asOf,
      }),
    );
  }

  const clean = cleanRows(rows);
  if (clean.rows.length === 0) {
    return emptyBidResult('no_bid_rows', asOf);
  }
  return {
    rows: clean.rows,
    asOf,
    namedCount,
    vacantCount,
    starredVacancy2029Count,
    rejectedReason: null,
  };
}

/**
 * Parses an HTML board-of-directors page (tables or Streamline cards) for a Colorado BID.
 * On shared Metro + BID pages, isolates only tables/sections explicitly headed for the BID.
 */
export function parseCoBidHtmlBoard(
  html: string,
  entry: Pick<CoBidEntry, 'lgId' | 'name' | 'county' | 'sharedMetroSite'>,
  source: { readonly sourceUrl: string; readonly readOn: string },
): BidRosterParseResult {
  if (isExcludedCoBidOrRestrictedDistrict(entry.name, entry.lgId)) {
    return emptyBidResult('excluded_district', null);
  }

  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  let namedCount = 0;
  let vacantCount = 0;
  let starredVacancy2029Count = 0;

  const tables = $('table').toArray();
  const candidateTables = entry.sharedMetroSite
    ? tables.filter((tbl) => {
        const heading = words($(tbl).prevAll('h1,h2,h3,h4,p,div').first().text());
        const caption = words($(tbl).find('caption').text());
        const scopeText = `${heading} ${caption}`;
        return (
          /\b(?:business\s+improvement|bid)\b/iu.test(scopeText) &&
          !/\bmetropolitan\s+district\b/iu.test(scopeText)
        );
      })
    : tables;

  for (const tbl of candidateTables) {
    const trs = $(tbl).find('tr').toArray();
    for (const tr of trs) {
      const cells = $(tr)
        .find('td')
        .toArray()
        .map((td) => words(stripContactDetails($(td).text())));
      if (cells.length < 2) continue;
      const joined = cells.join('\t');
      if (!/\b202[79]\b/u.test(joined) && !VACANT_RE.test(cells[0] ?? '')) continue;
      const parsed = parseSingleBidLine(joined);
      if (parsed === null) continue;
      if (parsed.holder !== null) {
        const dedupeKey = `${parsed.holder.first ?? ''}|${parsed.holder.last ?? ''}`.toLowerCase();
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
        namedCount += 1;
      } else if (parsed.vacant) {
        vacantCount += 1;
      }
      if (parsed.needsEarlyBallotCheck) starredVacancy2029Count += 1;
      const electionYears = parsed.ballotCheckYear !== null ? [parsed.ballotCheckYear] : [];
      const quote = words(
        [
          entry.name,
          parsed.vacant ? 'Vacant' : (parsed.holder?.full ?? ''),
          parsed.role,
          parsed.termEnd !== null ? `Term ${parsed.termEnd}` : null,
        ]
          .filter((part): part is string => part !== null && part !== '')
          .join(' — '),
      );
      if (looksPersonal(quote)) continue;
      rows.push(
        directoryRow({
          directory: CO_BID_ROSTERS.key,
          unit: {
            state: 'CO',
            name: entry.name,
            kind: 'special_district',
            county: entry.county,
          },
          officeTitle: 'Board of Directors',
          bodyName: `${entry.name} Board of Directors`,
          holder: parsed.holder,
          role: parsed.role,
          termEnd: parsed.termEnd,
          electionYears,
          selection: 'elected',
          ...(parsed.vacant ? { vacant: true } : {}),
          sourceUrl: source.sourceUrl,
          quote,
          readOn: source.readOn,
          asOf: null,
        }),
      );
    }
  }

  const clean = cleanRows(rows);
  if (clean.rows.length === 0) {
    return emptyBidResult('no_bid_rows', null);
  }
  return {
    rows: clean.rows,
    asOf: null,
    namedCount,
    vacantCount,
    starredVacancy2029Count,
    rejectedReason: null,
  };
}

/**
 * Parses a Colorado BID election cancellation declaration or certified canvass PDF (e.g. Painted
 * Prairie BIDs 1-2 May 2025 certificates), rejecting ballot-issue-only special elections (such as
 * property-tax limit waivers) that do not elect directors.
 */
export function parseCoBidElectionPdf(
  text: string,
  entry: Pick<CoBidEntry, 'lgId' | 'name' | 'county'>,
  source: { readonly sourceUrl: string; readonly readOn: string },
): BidRosterParseResult {
  if (isExcludedCoBidOrRestrictedDistrict(entry.name, entry.lgId)) {
    return emptyBidResult('excluded_district', null);
  }

  // Negative-control guard: reject special election certificates covering only ballot issues
  // (e.g. property tax limit waivers) with no director election lines.
  if (BALLOT_ISSUE_ONLY_RE.test(text) && !DIRECTOR_CONTEST_RE.test(text)) {
    return emptyBidResult('ballot_issue_only', parseMonthDayYear(text));
  }

  const asOf = parseMonthDayYear(text);
  const rows: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  let namedCount = 0;
  let vacantCount = 0;

  for (const rawLine of text.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;
    const scrubbed = stripContactDetails(trimmed);

    // Match cancellation declaration: "Alice Carter to a 4-year term (2025-2029)" or "Alice Carter 4-year term (2025-2029)"
    const declMatch =
      /^([A-Za-zÀ-ž’'. -]+?)(?:\s+to\s+a)?\s+[24]-year\s+term\s*\(\s*2025\s*[-–—]\s*(202[79])\s*\)/iu.exec(
        scrubbed,
      );
    if (declMatch?.[1] !== undefined && declMatch[2] !== undefined) {
      const holder = parseBidPerson(declMatch[1]);
      if (holder === null) continue;
      const key = `${holder.first ?? ''}|${holder.last ?? ''}`.toLowerCase();
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      namedCount += 1;
      rows.push(
        directoryRow({
          directory: CO_BID_ROSTERS.key,
          unit: {
            state: 'CO',
            name: entry.name,
            kind: 'special_district',
            county: entry.county,
          },
          officeTitle: 'Board of Directors',
          bodyName: `${entry.name} Board of Directors`,
          holder,
          termEnd: `${declMatch[2]}-05`,
          electionYears: declMatch[2] === '2027' ? [2027] : [],
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(
            `${entry.name} — ${holder.full} — declared elected through May ${declMatch[2]}`,
          ),
          readOn: source.readOn,
          asOf,
        }),
      );
      continue;
    }

    // Match canvass winner row: "Alice Carter\t12 votes\tMay 2029" or "Alice Carter\t(2025-2029)"
    const parts = trimmed.split('\t').map((p) => words(stripContactDetails(p)));
    if (parts.length >= 2) {
      const lastCol = parts[parts.length - 1] ?? '';
      const yearMatch = /\b(202[79])\b/u.exec(lastCol);
      if (yearMatch?.[1] !== undefined) {
        const namePart = parts[0] ?? '';
        if (/^no\s+candidates?$/iu.test(namePart) || VACANT_RE.test(namePart)) {
          vacantCount += 1;
          rows.push(
            directoryRow({
              directory: CO_BID_ROSTERS.key,
              unit: {
                state: 'CO',
                name: entry.name,
                kind: 'special_district',
                county: entry.county,
              },
              officeTitle: 'Board of Directors',
              bodyName: `${entry.name} Board of Directors`,
              holder: null,
              vacant: true,
              termEnd: `${yearMatch[1]}-05`,
              electionYears: yearMatch[1] === '2027' ? [2027] : [],
              selection: 'elected',
              sourceUrl: source.sourceUrl,
              quote: words(`${entry.name} — Vacant (no candidates) — May ${yearMatch[1]}`),
              readOn: source.readOn,
              asOf,
            }),
          );
          continue;
        }
        const holder = parseBidPerson(namePart);
        if (holder !== null) {
          const key = `${holder.first ?? ''}|${holder.last ?? ''}`.toLowerCase();
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          namedCount += 1;
          rows.push(
            directoryRow({
              directory: CO_BID_ROSTERS.key,
              unit: {
                state: 'CO',
                name: entry.name,
                kind: 'special_district',
                county: entry.county,
              },
              officeTitle: 'Board of Directors',
              bodyName: `${entry.name} Board of Directors`,
              holder,
              termEnd: `${yearMatch[1]}-05`,
              electionYears: yearMatch[1] === '2027' ? [2027] : [],
              selection: 'elected',
              sourceUrl: source.sourceUrl,
              quote: words(`${entry.name} — ${holder.full} — elected through May ${yearMatch[1]}`),
              readOn: source.readOn,
              asOf,
            }),
          );
        }
      }
    }
  }

  const clean = cleanRows(rows);
  if (clean.rows.length === 0) {
    return emptyBidResult('no_bid_rows', asOf);
  }
  return {
    rows: clean.rows,
    asOf,
    namedCount,
    vacantCount,
    starredVacancy2029Count: 0,
    rejectedReason: null,
  };
}

type ParsedBidLine = {
  readonly holder: HolderName | null;
  readonly vacant: boolean;
  readonly role: string | null;
  readonly termEnd: string | null;
  readonly needsEarlyBallotCheck: boolean;
  readonly ballotCheckYear: number | null;
};

function parseSingleBidLine(rawLine: string): ParsedBidLine | null {
  const termInfo = parseTermAndBallotTrigger(rawLine);

  // Format 1: Tab-separated (`Name\tRole\tMay 2027` or `Name, Role\tMay 2029*`).
  if (rawLine.includes('\t')) {
    const cols = rawLine
      .split('\t')
      .map((c) => words(stripContactDetails(c)))
      .filter((c) => c !== '');
    if (cols.length < 2) return null;
    let namePart = cols[0] ?? '';
    let role: string | null = null;
    if (cols.length >= 3) {
      const candidateRole = BID_ROLE_RE.exec(cols[1] ?? '');
      role = candidateRole?.[1] !== undefined ? words(candidateRole[1]) : null;
    } else if (namePart.includes(', ')) {
      const [left = '', right = ''] = namePart.split(/,\s+/u, 2);
      const roleMatch = BID_ROLE_RE.exec(right);
      if (roleMatch?.[1] !== undefined) {
        namePart = left;
        role = words(roleMatch[1]);
      }
    }
    return finalizeBidLine(namePart, role, termInfo);
  }

  // Format 2: Parenthesized term (`Alice Carter, President (BID, May 2027)` or `Vacant (May 2029)*`).
  const parenIdx = rawLine.indexOf('(');
  if (parenIdx > 0) {
    const left = words(stripContactDetails(rawLine.slice(0, parenIdx))).replace(/,\s*$/u, '');
    let namePart = left;
    let role: string | null = null;
    const commaIdx = left.indexOf(', ');
    if (commaIdx > 0) {
      const candidateRight = left.slice(commaIdx + 2);
      const roleMatch = BID_ROLE_RE.exec(candidateRight);
      if (roleMatch?.[1] !== undefined) {
        namePart = left.slice(0, commaIdx);
        role = words(roleMatch[1]);
      }
    }
    return finalizeBidLine(namePart, role, termInfo);
  }

  return null;
}

function finalizeBidLine(
  namePart: string,
  role: string | null,
  termInfo: ReturnType<typeof parseTermAndBallotTrigger>,
): ParsedBidLine | null {
  const cleanName = words(namePart).replace(/^\*+|\*+$/gu, '');
  if (VACANT_RE.test(cleanName)) {
    return {
      holder: null,
      vacant: true,
      role,
      termEnd: termInfo.termEnd,
      needsEarlyBallotCheck: termInfo.needsEarlyBallotCheck,
      ballotCheckYear: termInfo.ballotCheckYear,
    };
  }
  const holder = parseBidPerson(cleanName);
  if (holder === null) return null;
  return {
    holder,
    vacant: false,
    role,
    termEnd: termInfo.termEnd,
    needsEarlyBallotCheck: termInfo.needsEarlyBallotCheck,
    ballotCheckYear: termInfo.ballotCheckYear,
  };
}

function emptyBidResult(
  rejectedReason: BidRosterParseResult['rejectedReason'],
  asOf: string | null,
): BidRosterParseResult {
  return {
    rows: [],
    asOf,
    namedCount: 0,
    vacantCount: 0,
    starredVacancy2029Count: 0,
    rejectedReason,
  };
}

// ---------------------------------------------------------------------------------------------
// Live / injectable runner

export type ReadCoBidRostersOptions = {
  readonly entries?: readonly CoBidEntry[];
  readonly extractPdfTextFn?: (bytes: Uint8Array) => Promise<string>;
};

async function defaultExtractPdfText(bytes: Uint8Array): Promise<string> {
  try {
    const out = await extractPdfText(bytes);
    return out.text;
  } catch (err) {
    if (err instanceof PdfUnreadable) return '';
    throw err;
  }
}

/**
 * Reads verified elected Colorado Business Improvement District board pages and election PDFs
 * strictly in memory (`transientStream: true`).
 */
export async function readCoBidRosters(
  ctx: RunContext,
  options: ReadCoBidRostersOptions = {},
): Promise<DirectoryRead> {
  const key = CO_BID_ROSTERS.key;
  const entries = options.entries ?? CO_VERIFIED_BIDS;
  const extractPdf = options.extractPdfTextFn ?? defaultExtractPdfText;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let pagesRead = 0;

  for (const entry of entries) {
    if (isExcludedCoBidOrRestrictedDistrict(entry.name, entry.lgId)) {
      unread.push(`Excluded non-elected or restricted district: ${entry.name}`);
      continue;
    }
    const targetUrl = entry.boardUrl ?? entry.electionEvidenceUrl;
    const chunks: Uint8Array[] = [];
    const streamed = await ctx.fetcher.stream(
      {
        url: targetUrl,
        class: 'crawl',
        state: 'CO',
        maxBytes: MAX_DOC_BYTES,
        transientStream: true,
      },
      async (body) => {
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    if (streamed.kind !== 'streamed') {
      const f = failureOf(targetUrl, streamed);
      if (f.kind === 'refused' || f.kind === 'deferred') refused.push(targetUrl);
      else failed.push(targetUrl);
      continue;
    }
    if (streamed.aborted || streamed.status !== 200) {
      failed.push(streamed.finalUrl);
      continue;
    }
    pagesRead += 1;

    const bytes = Buffer.concat(chunks);
    const isPdf =
      targetUrl.toLowerCase().endsWith('.pdf') ||
      new TextDecoder('latin1').decode(bytes.subarray(0, 8)).startsWith('%PDF-');

    const result = isPdf
      ? parseCoBidElectionPdf(await extractPdf(bytes), entry, {
          sourceUrl: streamed.finalUrl,
          readOn: ctx.today,
        })
      : parseCoBidHtmlBoard(new TextDecoder('utf-8').decode(bytes), entry, {
          sourceUrl: streamed.finalUrl,
          readOn: ctx.today,
        });

    if (result.rejectedReason !== null) {
      unread.push(`${entry.name}: ${result.rejectedReason}`);
      continue;
    }
    rows.push(...result.rows);
  }

  const clean = cleanRows(rows);
  const unreadLines = withoutContact(unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
