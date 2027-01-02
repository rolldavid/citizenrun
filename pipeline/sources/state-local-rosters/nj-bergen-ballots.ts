// New Jersey County Committee rosters from official primary sample ballots
// (N.J.S.A. 19:5-3, two seats per election district and party):
// 1-2. Bergen County Clerk — June 2, 2026 Primary Election sample ballots by municipality
//      (P26-<Municipality>.pdf). A voting district with at most as many ballot candidates as seats
//      emits those unopposed members; any contested district (more candidates than seats) is held
//      with zero rows emitted, and "NO PETITION FILED" lines are counted without marking seats
//      vacant because write-in candidates may still win.
// 3. Shared county configuration table and parser rules for additional New Jersey counties whose
//    primary sample ballots follow the same unopposed-candidate rule (including Middlesex, Camden,
//    Union, Passaic, Warren, and Mercer counties for 2027/2028 primary windows).
// Reads only party band, municipality/ward/district heading, seat count ("VOTE FOR TWO"), and
// candidate ballot names inside the County Committee column; strips any slogan, address, phone, or
// email text before constructing any row or quote.
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  partyPersonId,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'nj-bergen-democratic-committee',
  'nj-bergen-republican-committee',
] as const;

export const BERGEN_LISTING_URL = 'https://www.bergencountyclerk.gov/Services/34';
export const BERGEN_2026_BALLOT_BASE =
  'https://www.bergencountyclerk.gov/_Content/pdf/voting/sample-ballots/2026-primary';
export const BERGEN_2026_PRIMARY_DATE = '2026-06-02';
export const BERGEN_2028_PRIMARY_DATE = '2028-06-06';
/** Bergen names drop 60 days after the June 6, 2028 primary unless superseded by 2028 results. */
export const BERGEN_2026_DROP_DATE = '2028-08-05';

/**
 * Verified Bergen County 2026 primary sample ballot file stems (`P26-<Stem>.pdf`).
 * Covers 69 municipalities across 72 PDFs (Englewood publishes four ward files W1–W4).
 * Maywood answered 404 under tested spellings and is omitted unless published under a new link.
 */
export const NJ_BERGEN_BALLOT_TOWNS: readonly string[] = [
  'Allendale',
  'Alpine',
  'Bergenfield',
  'Bogota',
  'Carlstadt',
  'Cliffside-Park',
  'Closter',
  'Cresskill',
  'Demarest',
  'Dumont',
  'East-Rutherford',
  'Edgewater',
  'Elmwood-Park',
  'Emerson',
  'Englewood-Cliffs',
  'Englewood-W1',
  'Englewood-W2',
  'Englewood-W3',
  'Englewood-W4',
  'Fair-Lawn',
  'Fairview',
  'Fort-Lee',
  'Franklin-Lakes',
  'Garfield',
  'Glen-Rock',
  'Hackensack',
  'Harrington-Park',
  'Hasbrouck-Heights',
  'Haworth',
  'Hillsdale',
  'Ho-Ho-Kus',
  'Leonia',
  'Little-Ferry',
  'Lodi',
  'Lyndhurst',
  'Mahwah',
  'Midland-Park',
  'Montvale',
  'Moonachie',
  'New-Milford',
  'North-Arlington',
  'Northvale',
  'Norwood',
  'Oakland',
  'Old-Tappan',
  'Oradell',
  'Palisades-Park',
  'Paramus',
  'Park-Ridge',
  'Ramsey',
  'Ridgefield',
  'Ridgefield-Park',
  'Ridgewood',
  'River-Edge',
  'River-Vale',
  'Rochelle-Park',
  'Rockleigh',
  'Rutherford',
  'Saddle-Brook',
  'Saddle-River',
  'South-Hackensack',
  'Teaneck',
  'Tenafly',
  'Teterboro',
  'Township-of-Washington',
  'Upper-Saddle-River',
  'Waldwick',
  'Wallington',
  'Westwood',
  'Wood-Ridge',
  'Woodcliff-Lake',
  'Wyckoff',
] as const;

export type NjSampleBallotCountyConfig = {
  readonly county: string;
  readonly host: string;
  readonly listingUrl: string;
  readonly cycleParity: 'even' | 'odd' | 'mixed';
  readonly seatsPerDistrict: number;
  readonly runnerStatus: 'active' | 'probe_from_runner';
  readonly notes: string;
};

/**
 * New Jersey counties sharing the sample-ballot unopposed county committee reader pattern.
 * Middlesex, Passaic, Warren, and Mercer clerk hosts answered 403 to residential reads and wait
 * for a single probe from the pipeline runner; Camden and Union Democrats vote in June 2027.
 */
export const NJ_SAMPLE_BALLOT_COUNTIES: readonly NjSampleBallotCountyConfig[] = [
  {
    county: 'Bergen County',
    host: 'www.bergencountyclerk.gov',
    listingUrl: BERGEN_LISTING_URL,
    cycleParity: 'even',
    seatsPerDistrict: 2,
    runnerStatus: 'active',
    notes:
      '72 municipality/ward sample ballot PDFs (P26-<Town>.pdf) for the June 2026 primary; two seats per election district and party under N.J.S.A. 19:5-3.',
  },
  {
    county: 'Middlesex County',
    host: 'www.middlesexcountynj.gov',
    listingUrl: 'https://www.middlesexcountynj.gov/',
    cycleParity: 'mixed',
    seatsPerDistrict: 2,
    runnerStatus: 'probe_from_runner',
    notes:
      'Publishes town sample machine ballots under home/showpublisheddocument with two-year County Committee contests (Vote for Two); probe host once from the pipeline runner.',
  },
  {
    county: 'Camden County',
    host: 'www.camdencounty.com',
    listingUrl: 'https://www.camdencounty.com/service/voting-and-elections/',
    cycleParity: 'odd',
    seatsPerDistrict: 2,
    runnerStatus: 'probe_from_runner',
    notes:
      'Democratic County Committee elects in June 2027; read May 2027 sample ballots before the primary and reconcile against certified results.',
  },
  {
    county: 'Union County',
    host: 'ucnj.org',
    listingUrl: 'https://ucnj.org/county-clerk/',
    cycleParity: 'odd',
    seatsPerDistrict: 2,
    runnerStatus: 'probe_from_runner',
    notes:
      'Democratic County Committee elects in June 2027; read May 2027 sample ballots before the primary and reconcile against certified results.',
  },
  {
    county: 'Passaic County',
    host: 'www.passaiccountynj.org',
    listingUrl: 'https://www.passaiccountynj.org/',
    cycleParity: 'even',
    seatsPerDistrict: 2,
    runnerStatus: 'probe_from_runner',
    notes: 'Clerk host answered 403 to residential reads; probe once from the pipeline runner.',
  },
  {
    county: 'Warren County',
    host: 'www.warrencountynj.gov',
    listingUrl: 'https://www.warrencountynj.gov/',
    cycleParity: 'even',
    seatsPerDistrict: 2,
    runnerStatus: 'probe_from_runner',
    notes: 'Clerk host answered 403 to residential reads; probe once from the pipeline runner.',
  },
  {
    county: 'Mercer County',
    host: 'www.mercercounty.org',
    listingUrl: 'https://www.mercercounty.org/',
    cycleParity: 'even',
    seatsPerDistrict: 2,
    runnerStatus: 'probe_from_runner',
    notes: 'Clerk host answered 403 to residential reads; probe once from the pipeline runner.',
  },
] as const;

const BERGEN_FIELDS = [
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

export const NJ_BERGEN_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'Bergen County Democratic County Committee Sample Ballots (2026)',
  publisher: 'Bergen County Clerk',
  url: BERGEN_LISTING_URL,
  hosts: ['www.bergencountyclerk.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-29' },
  fields: [...BERGEN_FIELDS],
  notes:
    'Official Bergen County Clerk June 2, 2026 Primary Election sample ballots (P26-<Municipality>.pdf). Emits only unopposed Democratic County Committee candidates (district count <= seats); holds all contested districts and skips NO PETITION FILED entries without emitting personal contact fields.',
};

export const NJ_BERGEN_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NJ',
  name: 'Bergen County Republican County Committee Sample Ballots (2026)',
  publisher: 'Bergen County Clerk',
  url: BERGEN_LISTING_URL,
  hosts: ['www.bergencountyclerk.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-29' },
  fields: [...BERGEN_FIELDS],
  notes:
    'Official Bergen County Clerk June 2, 2026 Primary Election sample ballots (P26-<Municipality>.pdf). Emits only unopposed Republican County Committee candidates (district count <= seats); holds all contested districts and skips NO PETITION FILED entries without emitting personal contact fields.',
};

export const NJ_BERGEN_BALLOT_SOURCES: readonly DirectorySource[] = [
  NJ_BERGEN_DEMOCRATIC_COMMITTEE,
  NJ_BERGEN_REPUBLICAN_COMMITTEE,
] as const;

/**
 * Active window for the 2026 Bergen County sample ballot committee rosters: from the June 2, 2026
 * primary until 60 days after the June 6, 2028 primary (`2028-08-05`), when unrenewed 2026 names
 * drop automatically.
 */
export function njBergenBallotsPeriod(day: string): boolean {
  return validIsoDay(day) && day >= BERGEN_2026_PRIMARY_DATE && day < BERGEN_2026_DROP_DATE;
}

/**
 * Pre-primary sample ballot monitoring window (April 20 through June 10 of each year), used to
 * check for new primary ballot publications (May 2027 odd-year committees and May 2028 Bergen).
 */
export function njSampleBallotPrePrimaryWindow(day: string): boolean {
  if (!validIsoDay(day)) return false;
  const md = day.slice(5);
  return md >= '04-20' && md <= '06-10';
}

export function bergenBallotPdfUrl(townStem: string, year = 2026): string {
  const shortYear = String(year).slice(-2);
  return `https://www.bergencountyclerk.gov/_Content/pdf/voting/sample-ballots/${String(year)}-primary/P${shortYear}-${townStem}.pdf`;
}

export type BergenDistrictParse = {
  readonly party: 'democratic' | 'republican' | null;
  readonly seat: string | null;
  readonly seats: number;
  readonly candidates: readonly HolderName[];
  readonly noPetitionSeats: number;
  readonly contested: boolean;
};

export type BergenBallotStats = {
  readonly districts: number;
  readonly soleCandidates: number;
  readonly noPetitionSeats: number;
  readonly contestedDistricts: number;
  readonly contestedSeats: number;
  readonly missingHeaderPages: number;
  readonly seatAccountingOk: boolean;
};

export type BergenBallotParseResult = {
  readonly read: DirectoryRead;
  readonly stats: BergenBallotStats;
};

const VOTE_FOR_WORD: Readonly<Record<string, number>> = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
};

const BALLOT_SLOGAN_OR_BOILERPLATE =
  /\b(?:bergen\s+county\s+(?:democratic|republican)|democrats?\s+for|republicans?\s+for|regular\s+(?:democratic|republican)|organization|committee\s+of|official\s+(?:primary|sample)|sample\s+ballot|vote\s+for|for\s+members?\s+of|county\s+committee|personal\s+choice|write[-\s]?in|column\s+[a-z0-9]|line\s+[a-z0-9]|district\s+\d+|ward\s+\d+|term\s+\d|two\s+year|2\s+year|unexpired|full\s+term|municipality|precinct|general\s+assembly|state\s+senate|board\s+of\s+county|commissioners?|sheriff|surrogate|clerk|mayor|council|house\s+of\s+representatives|united\s+states|presidential|primary\s+election|june\s+\d|may\s+\d|polling\s+place|voters?\s+may)\b/iu;

const STREET_OR_CONTACT_LINE =
  /(?:@|https?:\/\/|www\.|\b\d{3}[-.)\s]\d{3}[-.\s]?\d{4}\b|\b\d{1,5}\s+[A-Za-z][A-Za-z.'-]*\s+(?:St\.?|Street|Ave\.?|Avenue|Rd\.?|Road|Dr\.?|Drive|Ln\.?|Lane|Blvd\.?|Boulevard|Ct\.?|Court|Pl\.?|Place|Way|Ter\.?|Terrace|Cir\.?|Circle|Pkwy\.?|Parkway)\b|\bNJ\s+\d{5}\b)/iu;

const NO_PETITION_RE = /\bno\s+petition(?:\s+filed)?\b/iu;

type LineGroup = {
  readonly y: number;
  readonly minX: number;
  readonly maxX: number;
  readonly text: string;
  readonly items: readonly PdfItem[];
};

function groupPageLines(items: readonly PdfItem[], yTol = 4.5): LineGroup[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: PdfItem[][] = [];
  for (const it of sorted) {
    if (!words(it.str)) continue;
    const last = groups.at(-1);
    if (last !== undefined && last[0] !== undefined && Math.abs(it.y - last[0].y) <= yTol) {
      last.push(it);
    } else {
      groups.push([it]);
    }
  }
  return groups.map((group) => {
    const ordered = [...group].sort((a, b) => a.x - b.x);
    const minX = Math.min(...ordered.map((it) => it.x));
    const maxX = Math.max(...ordered.map((it) => it.x + it.width));
    return {
      y: ordered[0]?.y ?? 0,
      minX,
      maxX,
      text: words(ordered.map((it) => it.str).join(' ')),
      items: ordered,
    };
  });
}

function parseVoteForSeats(text: string): number | null {
  const m = /\bVOTE\s+FOR\s+(ONE|TWO|THREE|FOUR|[1-4])\b/iu.exec(text);
  if (!m?.[1]) return null;
  const token = m[1].toUpperCase();
  return VOTE_FOR_WORD[token] ?? Number.parseInt(token, 10);
}

const DEM_HEADER_RE =
  /\b(?:OFFICIAL\s+)?DEMOCRATIC(?:\s+PARTY)?\s+(?:PRIMARY\s+)?(?:SAMPLE\s+)?BALLOT\b|^\s*DEMOCRATIC(?:\s+PARTY)?\s*$|\bDEMOCRATIC\s+COUNTY\s+COMMITTEE\b/iu;
const REP_HEADER_RE =
  /\b(?:OFFICIAL\s+)?REPUBLICAN(?:\s+PARTY)?\s+(?:PRIMARY\s+)?(?:SAMPLE\s+)?BALLOT\b|^\s*REPUBLICAN(?:\s+PARTY)?\s*$|\bREPUBLICAN\s+COUNTY\s+COMMITTEE\b/iu;

function detectPartyFromPage(lines: readonly LineGroup[]): 'democratic' | 'republican' | null {
  // Search across all lines (widened vertical scan so pages shifted lower, such as Haworth, still
  // resolve their party band reliably).
  let hasDem = false;
  let hasRep = false;
  for (const line of lines) {
    if (DEM_HEADER_RE.test(line.text)) hasDem = true;
    if (REP_HEADER_RE.test(line.text)) hasRep = true;
  }
  if (hasDem && !hasRep) return 'democratic';
  if (hasRep && !hasDem) return 'republican';
  return null;
}

export type DualPartyPagePanel = {
  readonly party: 'democratic' | 'republican' | null;
  readonly items: readonly PdfItem[];
};

function anchorCenter(items: readonly PdfItem[]): { readonly x: number; readonly y: number } {
  const xs = items.map((it) => it.x + it.width / 2);
  const ys = items.map((it) => it.y);
  const avgX = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const avgY = ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length);
  return { x: avgX, y: avgY };
}

/**
 * Splits a dual-party sample ballot page at the Democratic and Republican party headings into
 * two independent panels (either side-by-side left/right or stacked top/bottom). Single-party
 * pages return as a single panel unchanged.
 */
export function splitDualPartyPagePanels(page: readonly PdfItem[]): readonly DualPartyPagePanel[] {
  if (page.length === 0) return [];
  const lines = groupPageLines(page);
  const demItems = page.filter((it) => DEM_HEADER_RE.test(words(it.str)));
  const repItems = page.filter((it) => REP_HEADER_RE.test(words(it.str)));
  const demLines = lines.filter((line) => DEM_HEADER_RE.test(line.text));
  const repLines = lines.filter((line) => REP_HEADER_RE.test(line.text));
  const hasDem = demItems.length > 0 || demLines.length > 0;
  const hasRep = repItems.length > 0 || repLines.length > 0;
  if (!hasDem || !hasRep) {
    return [{ party: hasDem ? 'democratic' : hasRep ? 'republican' : null, items: page }];
  }

  const demAnchor =
    demItems.length > 0
      ? anchorCenter(demItems)
      : anchorCenter(demLines.flatMap((line) => line.items));
  const repAnchor =
    repItems.length > 0
      ? anchorCenter(repItems)
      : anchorCenter(repLines.flatMap((line) => line.items));

  const dx = Math.abs(demAnchor.x - repAnchor.x);
  const dy = Math.abs(demAnchor.y - repAnchor.y);

  if (dx >= dy && dx >= 60) {
    const midX = (demAnchor.x + repAnchor.x) / 2;
    const demIsLeft = demAnchor.x < repAnchor.x;
    const leftItems = page.filter((it) => it.x + it.width / 2 < midX);
    const rightItems = page.filter((it) => it.x + it.width / 2 >= midX);
    return [
      { party: demIsLeft ? 'democratic' : 'republican', items: leftItems },
      { party: demIsLeft ? 'republican' : 'democratic', items: rightItems },
    ];
  }

  // Stacked vertical panels: split cleanly at the lower party heading boundary so items sitting
  // below the upper heading stay in the upper panel and items from the lower heading down stay in
  // the lower panel.
  const demIsTop = demAnchor.y >= repAnchor.y;
  const lowerHeadingY = demIsTop ? repAnchor.y : demAnchor.y;
  const splitY = lowerHeadingY + 6;
  const topItems = page.filter((it) => it.y > splitY);
  const bottomItems = page.filter((it) => it.y <= splitY);
  return [
    { party: demIsTop ? 'democratic' : 'republican', items: topItems },
    { party: demIsTop ? 'republican' : 'democratic', items: bottomItems },
  ];
}

function townLabelFromStem(townStem: string): {
  readonly town: string;
  readonly ward: string | null;
} {
  const wardMatch = /^(.+)-W(\d+)$/iu.exec(townStem);
  if (wardMatch?.[1] && wardMatch[2]) {
    return {
      town: titleCasePlace(wardMatch[1].replaceAll('-', ' ')),
      ward: String(Number.parseInt(wardMatch[2], 10)),
    };
  }
  return { town: titleCasePlace(townStem.replaceAll('-', ' ')), ward: null };
}

function detectDistrictLabel(lines: readonly LineGroup[], defaultTownStem?: string): string | null {
  const fallback = defaultTownStem ? townLabelFromStem(defaultTownStem) : null;
  let detectedTown: string | null = fallback?.town ?? null;
  let detectedWard: string | null = fallback?.ward ?? null;
  let detectedDistrict: string | null = null;

  for (const line of lines) {
    const text = line.text;
    const wardDist =
      /\b(?:([A-Z][A-Za-z.\s'-]{1,40}?)\s+)?WARD\s+0*(\d+)\s*[-,]?\s*(?:ELECTION\s+)?DIST(?:RICT)?\.?\s*#?\s*0*(\d+)\b/iu.exec(
        text,
      );
    if (wardDist?.[2] && wardDist[3]) {
      const prefix = words(wardDist[1] ?? '');
      if (
        prefix &&
        !/\b(?:OFFICIAL|PRIMARY|SAMPLE|BALLOT|COUNTY|DEMOCRATIC|REPUBLICAN|BERGEN)\b/iu.test(prefix)
      ) {
        detectedTown = titleCasePlace(prefix);
      }
      detectedWard = String(Number.parseInt(wardDist[2], 10));
      detectedDistrict = String(Number.parseInt(wardDist[3], 10));
      break;
    }
    const muniDist =
      /\b([A-Z][A-Za-z.\s'-]{1,40}?)\s*[-,]?\s*(?:ELECTION\s+)?DIST(?:RICT)?\.?\s*#?\s*0*(\d+)\b/iu.exec(
        text,
      );
    if (muniDist?.[1] && muniDist[2]) {
      const prefix = words(muniDist[1]);
      if (
        prefix &&
        !/\b(?:CONGRESSIONAL|LEGISLATIVE|ASSEMBLY|SENATE|SCHOOL|FIRE|COUNTY|OFFICIAL|PRIMARY|SAMPLE|BALLOT)\b/iu.test(
          prefix,
        )
      ) {
        if (!/\b(?:DEMOCRATIC|REPUBLICAN|BERGEN)\b/iu.test(prefix) && detectedTown === null) {
          detectedTown = titleCasePlace(prefix);
        }
        detectedDistrict = String(Number.parseInt(muniDist[2], 10));
        if (detectedTown !== null) break;
      }
    }
    if (detectedWard === null) {
      const wardOnly = /\bWARD\s+0*(\d+)\b/iu.exec(text);
      if (wardOnly?.[1]) detectedWard = String(Number.parseInt(wardOnly[1], 10));
    }
    if (detectedDistrict === null) {
      const distOnly = /\b(?:ELECTION\s+)?DIST(?:RICT)?\.?\s*#?\s*0*(\d+)\b/iu.exec(text);
      if (
        distOnly?.[1] &&
        !/\b(?:CONGRESSIONAL|LEGISLATIVE|ASSEMBLY|SENATE|SCHOOL|FIRE)\b/iu.test(text)
      ) {
        detectedDistrict = String(Number.parseInt(distOnly[1], 10));
      }
    }
  }

  if (detectedTown === null || detectedDistrict === null) return null;
  return detectedWard !== null
    ? `${detectedTown} Ward ${detectedWard} District ${detectedDistrict}`
    : `${detectedTown} District ${detectedDistrict}`;
}

function parseSingleSampleBallotPanel(
  page: readonly PdfItem[],
  opts?: {
    readonly townStem?: string;
    readonly defaultSeats?: number;
    readonly partyOverride?: 'democratic' | 'republican' | null;
    readonly seatFallback?: string | null;
  },
): BergenDistrictParse | null {
  if (page.length === 0) return null;
  const lines = groupPageLines(page);

  // Locate the County Committee column header anywhere on the panel (handles rotated/lower layouts).
  const headerItem = page.find((it) =>
    /\b(?:FOR\s+)?MEMBERS?\s+OF\s+(?:THE\s+)?COUNTY\s+COMMITTEE\b|\bCOUNTY\s+COMMITTEE\b/iu.test(
      words(it.str),
    ),
  );
  const headerLine = lines.find((line) =>
    /\b(?:FOR\s+)?MEMBERS?\s+OF\s+(?:THE\s+)?COUNTY\s+COMMITTEE\b|\bCOUNTY\s+COMMITTEE\b/iu.test(
      line.text,
    ),
  );
  if (headerItem === undefined && headerLine === undefined) return null;

  const party = opts?.partyOverride ?? detectPartyFromPage(lines);
  const seat = detectDistrictLabel(lines, opts?.townStem) ?? opts?.seatFallback ?? null;

  // Determine the horizontal column bounds for the County Committee contest.
  const colCenterX = headerItem
    ? headerItem.x + headerItem.width / 2
    : ((headerLine?.minX ?? 0) + (headerLine?.maxX ?? 0)) / 2;
  const colHeaderY = headerItem ? headerItem.y : (headerLine?.y ?? 0);
  const headerHalfWidth = Math.max(headerItem ? headerItem.width / 2 + 25 : 85, 85);
  const minColX = colCenterX - headerHalfWidth;
  const maxColX = colCenterX + headerHalfWidth;

  // Detect whether PDF y-axis increases upward (standard PDF) or downward by looking at items in
  // the column band relative to the header.
  const columnItems = page.filter((it) => {
    const cx = it.x + it.width / 2;
    return cx >= minColX && cx <= maxColX && words(it.str) !== '';
  });
  const belowStandard = columnItems.filter((it) => it.y < colHeaderY - 2);
  const aboveStandard = columnItems.filter((it) => it.y > colHeaderY + 2);
  const descendingY = belowStandard.length >= aboveStandard.length;

  const contestItems = (descendingY ? belowStandard : aboveStandard).sort((a, b) =>
    descendingY ? b.y - a.y || a.x - b.x : a.y - b.y || a.x - b.x,
  );
  const contestLines = groupPageLines(contestItems);
  const orderedLines = descendingY ? contestLines : [...contestLines].sort((a, b) => a.y - b.y);

  let seats = opts?.defaultSeats ?? 2;
  let foundVoteFor = false;
  const candidates: HolderName[] = [];
  let noPetitionSeats = 0;

  for (const line of orderedLines) {
    const text = line.text;
    const vf = parseVoteForSeats(text);
    if (vf !== null) {
      seats = vf;
      foundVoteFor = true;
      continue;
    }
    if (NO_PETITION_RE.test(text)) {
      noPetitionSeats += 1;
      continue;
    }
    if (STREET_OR_CONTACT_LINE.test(text) || BALLOT_SLOGAN_OR_BOILERPLATE.test(text)) {
      continue;
    }
    const stripped = words(text.replace(/^\s*(?:\d+[.)]\s*|\([A-Z0-9]+\)\s*)/u, ''));
    if (
      !stripped ||
      STREET_OR_CONTACT_LINE.test(stripped) ||
      BALLOT_SLOGAN_OR_BOILERPLATE.test(stripped)
    ) {
      continue;
    }
    const holder = cleanPartyHolder(stripped);
    if (holder !== null) {
      candidates.push(holder);
    }
  }

  // Also check near the header line itself for `VOTE FOR TWO`.
  if (!foundVoteFor && headerLine !== undefined) {
    const vf = parseVoteForSeats(headerLine.text);
    if (vf !== null) seats = vf;
  }

  // Deduplicate exact full names within the same district only — NEVER deduplicate by surname
  // alone so relatives sharing a district and surname are both preserved.
  const uniqueCandidates: HolderName[] = [];
  const seenExact = new Set<string>();
  for (const c of candidates) {
    const exactKey = partyPersonId(c);
    if (seenExact.has(exactKey)) continue;
    seenExact.add(exactKey);
    uniqueCandidates.push(c);
  }

  const contested = uniqueCandidates.length > seats;
  // When a page prints a single "NO PETITION FILED" line covering an empty 2-seat contest (or one
  // candidate plus one "NO PETITION FILED"), clamp accounted empty seats to remaining open seats.
  const accountedNoPetition = contested
    ? 0
    : noPetitionSeats === 1 && uniqueCandidates.length === 0
      ? seats
      : Math.min(seats - uniqueCandidates.length, noPetitionSeats);

  return {
    party,
    seat,
    seats,
    candidates: contested ? [] : uniqueCandidates,
    noPetitionSeats: accountedNoPetition,
    contested,
  };
}

/**
 * Parses all party panels on a sample ballot district page (one panel for single-party pages, or
 * two panels when both Democratic and Republican ballots stand on the same page).
 */
export function parseNjSampleBallotDistrictPanels(
  page: readonly PdfItem[],
  opts?: { readonly townStem?: string; readonly defaultSeats?: number },
): readonly BergenDistrictParse[] {
  if (page.length === 0) return [];
  const fullLines = groupPageLines(page);
  const sharedSeat = detectDistrictLabel(fullLines, opts?.townStem);
  const panels = splitDualPartyPagePanels(page);
  const out: BergenDistrictParse[] = [];
  for (const panel of panels) {
    const parsed = parseSingleSampleBallotPanel(panel.items, {
      ...(opts?.townStem === undefined ? {} : { townStem: opts.townStem }),
      ...(opts?.defaultSeats === undefined ? {} : { defaultSeats: opts.defaultSeats }),
      partyOverride: panel.party,
      seatFallback: sharedSeat,
    });
    if (parsed !== null) out.push(parsed);
  }
  return out;
}

/**
 * Parses one sample ballot district page for its County Committee column (`For Members of the
 * County Committee`, `VOTE FOR TWO`), applying the unopposed-only rule (`candidates <= seats`)
 * and counting `NO PETITION FILED` entries explicitly without marking them vacant.
 */
export function parseNjSampleBallotDistrictPage(
  page: readonly PdfItem[],
  opts?: { readonly townStem?: string; readonly defaultSeats?: number },
): BergenDistrictParse | null {
  return parseNjSampleBallotDistrictPanels(page, opts)[0] ?? null;
}

/**
 * Parses one or more Bergen County primary sample ballot PDFs (grouped by town) for a single party.
 * Emits only unopposed candidates (`candidates.length <= seats`), holds all contested districts,
 * drops all private contact fields, and reports completeness / seat-accounting stats.
 */
export function parseNjBergenBallotTowns(
  towns: readonly {
    readonly townStem: string;
    readonly url: string;
    readonly pages: readonly (readonly PdfItem[])[];
  }[],
  party: 'democratic' | 'republican',
  day: string,
): BergenBallotParseResult {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const emptyStats: BergenBallotStats = {
    districts: 0,
    soleCandidates: 0,
    noPetitionSeats: 0,
    contestedDistricts: 0,
    contestedSeats: 0,
    missingHeaderPages: 0,
    seatAccountingOk: false,
  };
  const invalid = {
    read: { kind: 'format', directory: key, url: BERGEN_LISTING_URL } as const,
    stats: emptyStats,
  };
  if (!njBergenBallotsPeriod(day) || towns.length === 0) return invalid;

  let districts = 0;
  let soleCandidates = 0;
  let noPetitionSeats = 0;
  let contestedDistricts = 0;
  let contestedSeats = 0;
  let missingHeaderPages = 0;
  let totalExpectedSeats = 0;

  const rows: DirectoryRow[] = [];
  const seenSeatPerson = new Set<string>();

  for (const town of towns) {
    for (const page of town.pages) {
      const panels = parseNjSampleBallotDistrictPanels(page, {
        townStem: town.townStem,
        defaultSeats: 2,
      });
      for (const parsed of panels) {
        if (parsed.party === null || parsed.seat === null) {
          missingHeaderPages += 1;
          continue;
        }
        if (parsed.party !== party) continue;

        districts += 1;
        totalExpectedSeats += parsed.seats;
        if (parsed.contested) {
          contestedDistricts += 1;
          contestedSeats += parsed.seats;
          continue;
        }

        noPetitionSeats += parsed.noPetitionSeats;
        for (const holder of parsed.candidates) {
          const dedupKey = `${parsed.seat.toLowerCase()}|${partyPersonId(holder)}`;
          if (seenSeatPerson.has(dedupKey)) continue;
          seenSeatPerson.add(dedupKey);
          const row = directoryRow({
            directory: key,
            unit: {
              state: 'NJ',
              kind: null,
              name: `Bergen County ${partyLabel} Party`,
              county: 'Bergen County',
            },
            officeTitle: 'County Committee Member',
            bodyName: `Bergen County ${partyLabel} County Committee`,
            seat: parsed.seat,
            holder,
            party,
            selection: 'elected',
            termStart: BERGEN_2026_PRIMARY_DATE,
            termEnd: BERGEN_2028_PRIMARY_DATE,
            bodyPage: BERGEN_LISTING_URL,
            sourceUrl: town.url,
            quote: [
              'Bergen County Clerk 2026 Primary Sample Ballot',
              `${partyLabel} County Committee`,
              parsed.seat,
              holder.full,
              'unopposed on ballot',
            ].join(PARTY_SEP),
            readOn: day,
            asOf: BERGEN_2026_PRIMARY_DATE,
          });
          if (!rowCarriesContact(row)) {
            rows.push(row);
            soleCandidates += 1;
          }
        }
      }
    }
  }

  const stats: BergenBallotStats = {
    districts,
    soleCandidates,
    noPetitionSeats,
    contestedDistricts,
    contestedSeats,
    missingHeaderPages,
    seatAccountingOk:
      districts > 0 &&
      missingHeaderPages === 0 &&
      soleCandidates + noPetitionSeats + contestedSeats === totalExpectedSeats,
  };

  if (rows.length === 0) {
    return {
      read: { kind: 'format', directory: key, url: BERGEN_LISTING_URL },
      stats,
    };
  }

  return {
    read: finalizePartyRead(key, BERGEN_LISTING_URL, rows, 0),
    stats,
  };
}

async function readBergen(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  if (!njBergenBallotsPeriod(ctx.today)) {
    return { kind: 'format', directory: key, url: BERGEN_LISTING_URL };
  }
  const towns: {
    readonly townStem: string;
    readonly url: string;
    readonly pages: readonly (readonly PdfItem[])[];
  }[] = [];
  let zeroDistrictTowns = 0;
  let fetchFailures = 0;

  for (const townStem of NJ_BERGEN_BALLOT_TOWNS) {
    const url = bergenBallotPdfUrl(townStem, 2026);
    const fetched = await fetchPdfPages(ctx, key, 'NJ', url);
    if (!fetched.ok) {
      fetchFailures += 1;
      continue;
    }
    const single = parseNjBergenBallotTowns(
      [{ townStem, url, pages: fetched.pages }],
      party,
      ctx.today,
    );
    if (single.stats.districts === 0) {
      zeroDistrictTowns += 1;
    }
    towns.push({ townStem, url, pages: fetched.pages });
  }

  if (towns.length === 0) {
    return { kind: 'fetch_error', directory: key, url: BERGEN_LISTING_URL };
  }

  const parsed = parseNjBergenBallotTowns(towns, party, ctx.today);
  if (
    !parsed.stats.seatAccountingOk ||
    zeroDistrictTowns > 0 ||
    parsed.stats.missingHeaderPages > 0
  ) {
    ctx.log.warn('local.nj_bergen_ballot_check', {
      directory: key,
      townsRead: towns.length,
      fetchFailures,
      zeroDistrictTowns,
      districts: parsed.stats.districts,
      soleCandidates: parsed.stats.soleCandidates,
      noPetitionSeats: parsed.stats.noPetitionSeats,
      contestedDistricts: parsed.stats.contestedDistricts,
      missingHeaderPages: parsed.stats.missingHeaderPages,
      seatAccountingOk: parsed.stats.seatAccountingOk,
    });
  }
  return parsed.read;
}

export const readNjBergenDemocraticCommittee = (ctx: RunContext) => readBergen(ctx, 'democratic');
export const readNjBergenRepublicanCommittee = (ctx: RunContext) => readBergen(ctx, 'republican');
