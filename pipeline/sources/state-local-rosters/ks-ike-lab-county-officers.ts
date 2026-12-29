// Kansas county commissioners and county row officers from the Wichita State University
// Insight Kansas Election Lab (IKE Lab) county-and-township general election pages
// (`https://www.ike-lab.com/complete_elex_2024_gen_cotwp_list.html` and the matching November
// 2026 general list once published on `electionresults.html`).
//
// Reads ONLY the `County Races` section of each county page and stops at `Township Races` (or the
// end of the county block) so township offices are never mixed with county offices. Emits:
//   - County Commission district winners (`District 1`..`District 6`, plus Johnson County Chair
//     when on the ballot)
//   - County Clerk, County Treasurer, Register of Deeds, Sheriff, and County Attorney winners
//   - Ballot party label (`R`, `D`, `I`, `L`) where printed; write-in and nonpartisan rows keep
//     `party: null`
//
// Statutory term dates:
//   - Commissioners, Clerks, Registers of Deeds, Sheriffs, and County Attorneys take office on
//     the second Monday in January following election (K.S.A. 19-202(d), K.S.A. 25-313(a)):
//     `2025-01-13`..`2029-01-08` for full 2024 four-year terms, `2027-01-11`..`2031-01-13` for
//     full 2026 four-year terms.
//   - County Treasurers take office on the second Tuesday in October following election
//     (K.S.A. 19-501): `2025-10-14`..`2029-10-09` for full 2024 four-year terms.
//   - Any 2024 seat that also stood on the November 2026 county ballot (two-year transition seats
//     on expanded five-district boards such as Reno District 4 and Russell Districts 4-5, or
//     unexpired county seats such as Atchison District 2) carries `termEnd: '2027-01-11'` and is
//     retired on or after `2027-01-11` unless replaced by a verified November 2026 general winner.
//
// Attribution: Insight Kansas Election Lab (IKE Lab), Wichita State University, CC BY 4.0.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ks-ike-lab-county-officers'] as const;

export const KS_IKE_LAB_RESULTS_INDEX_URL = 'https://www.ike-lab.com/electionresults.html';
export const KS_IKE_LAB_2024_LIST_URL =
  'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_list.html';
export const KS_IKE_LAB_2026_GEN_LIST_URL =
  'https://www.ike-lab.com/complete_elex_2026_gen_cotwp_list.html';

/** Statutory handover date for November 2026 county winners (second Monday in January 2027, K.S.A. 19-202(d), 25-313(a)). */
export const KS_COUNTY_2026_HANDOVER_DATE = '2027-01-11';
const KS_2024_JAN_TERM_START = '2025-01-13';
const KS_2024_JAN_TERM_END = '2029-01-08';
const KS_2024_TREASURER_TERM_START = '2025-10-14';
const KS_2024_TREASURER_TERM_END = '2029-10-09';
const KS_2026_JAN_TERM_END = '2031-01-13';

/** Minimum number of county pages expected on an IKE Lab statewide county list (105 counties). */
export const KS_IKE_LAB_MIN_COUNTY_LINKS = 100;
/** Minimum number of parsed county winner rows expected from a full statewide 2024 read. */
export const KS_IKE_LAB_MIN_ROWS = 600;

export const KS_IKE_LAB_COUNTY_OFFICERS: DirectorySource = {
  key: 'ks-ike-lab-county-officers',
  state: 'KS',
  name: 'Insight Kansas Election Lab (IKE Lab) County General Election Winners',
  publisher: 'Insight Kansas Election Lab (IKE Lab), Wichita State University',
  url: KS_IKE_LAB_2024_LIST_URL,
  hosts: ['www.ike-lab.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ike-lab.com/about_ike.html',
    sentence:
      'The data here are released on a CC-BY license. You may use it as you please, as long as you give IKE Lab credit.',
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'termStart',
    'termEnd',
    'termYears',
  ],
  notes:
    'Reads county commission districts and county row officers (clerk, treasurer, register of deeds, sheriff, county attorney) from IKE Lab county general election pages across all 105 Kansas counties, stopping at Township Races. Applies K.S.A. 19-501 October terms for treasurers, retires 2024 seats re-elected in 2026 on 2027-01-11, and loads 2026 general winners automatically once published.',
};

/**
 * Verified 2024 county offices and commission districts that also appeared on the 2026 Kansas
 * county ballot (two-year transition districts on expanded five-member boards or unexpired county
 * terms). Their 2024 winners serve only until `KS_COUNTY_2026_HANDOVER_DATE` (`2027-01-11`).
 */
export const KS_2024_OFFICES_RE_ELECTED_IN_2026: ReadonlySet<string> = new Set([
  'Atchison County|County Clerk|',
  'Atchison County|County Commissioner|District 2',
  'Atchison County|County Treasurer|',
  'Bourbon County|County Commissioner|District 1',
  'Bourbon County|County Commissioner|District 3',
  'Brown County|Register of Deeds|',
  'Cherokee County|County Clerk|',
  'Cloud County|County Commissioner|District 1',
  'Comanche County|County Clerk|',
  'Decatur County|County Clerk|',
  'Douglas County|County Commissioner|District 4',
  'Douglas County|County Commissioner|District 5',
  'Graham County|County Treasurer|',
  'Gray County|County Attorney|',
  'Harper County|County Attorney|',
  'Hodgeman County|County Commissioner|District 5',
  'Hodgeman County|Register of Deeds|',
  'Lincoln County|County Commissioner|District 3',
  'Linn County|County Clerk|',
  'Linn County|Register of Deeds|',
  'McPherson County|County Commissioner|District 2',
  'Meade County|Register of Deeds|',
  'Neosho County|County Attorney|',
  'Neosho County|County Clerk|',
  'Neosho County|County Treasurer|',
  'Pawnee County|County Commissioner|District 2',
  'Pottawatomie County|County Commissioner|District 4',
  'Pottawatomie County|County Commissioner|District 5',
  'Reno County|County Commissioner|District 4',
  'Rice County|County Clerk|',
  'Rooks County|County Commissioner|District 1',
  'Russell County|County Commissioner|District 4',
  'Russell County|County Commissioner|District 5',
  'Sheridan County|County Commissioner|District 1',
]);

const MAX_PAGE_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_LINK_2024_RE = /^complete_elex_2024_gen_cotwp_([A-Za-z]+)\.html$/u;
const COUNTY_LINK_2026_GEN_RE = /^complete_elex_2026_gen_cotwp_([A-Za-z]+)\.html$/u;
const COUNTY_SEGMENT_RE = /^([A-Za-z][A-Za-z .'-]{1,35}\s+County)$/u;

const COMMISSION_DISTRICT_RE = /^County\s+Commission\s*-\s*District\s+0*(\d{1,2})$/iu;
const COMMISSION_CHAIR_RE =
  /^County\s+Commission\s*-\s*Chair(?:man|person)?(?:\s*-\s*Nonpartisan)?$/iu;

const SKIP_CANDIDATE_LINE_RE =
  /^(?:other\s*\(write-in\)|no\s+votes\s+cast|no\s+candidates\s+filed|coming\s+soon\.?|back\s+to\s+election\s+results|write-?ins?)$/iu;
const CANDIDATE_LINE_RE = /^(.+?):\s*(-?[\d,]+)\s*(\*?)$/u;
const TRAILING_PARTY_RE = /\s*\((R|D|I|L|write-in)\)\s*$/iu;

const ROW_OFFICE_TITLES: Readonly<Record<string, string>> = Object.freeze({
  attorney: 'County Attorney',
  clerk: 'County Clerk',
  'register of deeds': 'Register of Deeds',
  sheriff: 'Sheriff',
  treasurer: 'County Treasurer',
});

export type KsIkeLabCountyLink = {
  readonly county: string;
  readonly url: string;
};

type ParsedRaceHeading = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Decodes IKE Lab HTML bytes, falling back to windows-1252 when legacy Latin-1 characters appear. */
export function decodeKsIkeLabHtml(bytes: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return utf8.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(bytes) : utf8;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gu, '&')
    .replace(/&apos;|&#39;|&#x27;/gu, "'")
    .replace(/&quot;/gu, '"')
    .replace(/&nbsp;/gu, ' ')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>');
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/gu, ' '))
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+unified\s+government$/iu, '')
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

/** Cohort key matching one county office or commissioner district across election cycles. */
export function ksIkeLabCohortKey(
  countyName: string,
  officeTitle: string,
  seat: string | null,
): string {
  return `${countyName}|${officeTitle}|${seat ?? ''}`;
}

/**
 * Maps a Kansas IKE Lab county row to its exact canonical office title from
 * `data/templates/ks/counties.yaml`.
 */
export function ksIkeLabCountyTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  const county = normalizeCountyName(unitName);
  if (county === null) return null;
  if (role === 'County Commissioner') {
    if (seat === null || !/^District [1-9]\d?$/u.test(seat)) return null;
    return `${county} Commissioner, ${seat}`;
  }
  if (role === 'County Commission Chair') {
    return county === 'Johnson County'
      ? 'Johnson County Board of County Commissioners Chair'
      : null;
  }
  if (seat !== null) return null;
  if (role === 'County Clerk') return `${county} Clerk`;
  if (role === 'County Treasurer') return `${county} Treasurer`;
  if (role === 'Register of Deeds') return `${county} Register of Deeds`;
  if (role === 'Sheriff') return `${county} Sheriff`;
  if (role === 'County Attorney') return `${county} Attorney`;
  return null;
}

/**
 * Discovers the November 2026 general county-and-township list URL from `electionresults.html`
 * once IKE Lab publishes it. Ignores `2026_pri` primary candidate lists.
 */
export function discoverKsIkeLab2026GeneralListUrl(
  indexHtml: string,
  baseUrl: string = KS_IKE_LAB_RESULTS_INDEX_URL,
): string | null {
  const $ = load(indexHtml);
  for (const el of $('a[href]').toArray()) {
    const href = words($(el).attr('href') ?? '');
    if (/^complete_elex_2026_gen_cotwp_list\.html$/iu.test(href)) {
      return new URL(href, baseUrl).href;
    }
  }
  return null;
}

/** Extracts unique county detail page links from an IKE Lab county-and-township list page. */
export function parseKsIkeLabCountyList(
  html: string,
  electionYear: 2024 | 2026,
  baseUrl: string = electionYear === 2024 ? KS_IKE_LAB_2024_LIST_URL : KS_IKE_LAB_2026_GEN_LIST_URL,
): readonly KsIkeLabCountyLink[] {
  const $ = load(html);
  const linkRe = electionYear === 2024 ? COUNTY_LINK_2024_RE : COUNTY_LINK_2026_GEN_RE;
  const seen = new Set<string>();
  const links: KsIkeLabCountyLink[] = [];

  $('a[href]').each((_, el) => {
    const href = words($(el).attr('href') ?? '');
    if (!linkRe.test(href)) return;
    const county = normalizeCountyName(words($(el).text()));
    if (county === null) return;
    const url = new URL(href, baseUrl).href;
    if (seen.has(county.toLowerCase())) return;
    seen.add(county.toLowerCase());
    links.push({ county, url });
  });

  links.sort((a, b) => byteOrder(a.county.toLowerCase(), b.county.toLowerCase()));
  return links;
}

function parseCountyRaceHeading(rawHeading: string): ParsedRaceHeading | null {
  const heading = words(rawHeading).replace(/:+$/u, '');
  if (heading === '') return null;

  const commMatch = COMMISSION_DISTRICT_RE.exec(heading);
  if (commMatch?.[1] !== undefined) {
    const distNum = Number(commMatch[1]);
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > 15) return null;
    return {
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      seat: `District ${String(distNum)}`,
    };
  }

  if (COMMISSION_CHAIR_RE.test(heading)) {
    return {
      officeTitle: 'County Commission Chair',
      bodyName: 'Board of County Commissioners',
      seat: null,
    };
  }

  const rowTitle = ROW_OFFICE_TITLES[heading.toLowerCase()];
  if (rowTitle !== undefined) {
    return {
      officeTitle: rowTitle,
      bodyName: null,
      seat: null,
    };
  }

  return null;
}

function termDatesForRace(
  officeTitle: string,
  electionYear: 2024 | 2026,
  reElectedIn2026: boolean,
): {
  readonly termStart: string;
  readonly termEnd: string | null;
  readonly termYears: number | null;
} {
  if (electionYear === 2024) {
    if (reElectedIn2026) {
      const termStart =
        officeTitle === 'County Treasurer' ? KS_2024_TREASURER_TERM_START : KS_2024_JAN_TERM_START;
      return {
        termStart,
        termEnd: KS_COUNTY_2026_HANDOVER_DATE,
        termYears: 2,
      };
    }
    if (officeTitle === 'County Treasurer') {
      return {
        termStart: KS_2024_TREASURER_TERM_START,
        termEnd: KS_2024_TREASURER_TERM_END,
        termYears: 4,
      };
    }
    return {
      termStart: KS_2024_JAN_TERM_START,
      termEnd: KS_2024_JAN_TERM_END,
      termYears: 4,
    };
  }

  // November 2026 general election winner (taking office 2027-01-11).
  if (reElectedIn2026) {
    // Could be either a full 4-year term after a 2024 transition term or a 2-year unexpired term;
    // leave termEnd null rather than guessing when the ballot page does not print term length.
    return {
      termStart: KS_COUNTY_2026_HANDOVER_DATE,
      termEnd: null,
      termYears: null,
    };
  }
  return {
    termStart: KS_COUNTY_2026_HANDOVER_DATE,
    termEnd: KS_2026_JAN_TERM_END,
    termYears: 4,
  };
}

/**
 * Parses one IKE Lab county general election HTML page (`complete_elex_<year>_gen_cotwp_<County>.html`).
 * Reads strictly inside `<h2>County Races</h2>` and stops at the next `<h2>` (`Township Races`).
 */
export function parseKsIkeLabCountyHtml(
  html: string,
  opts: {
    readonly county?: string;
    readonly electionYear: 2024 | 2026;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly reElectedIn2026?: ReadonlySet<string>;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], unread: [] };
  }

  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/iu.exec(html);
  const h1LastSegment =
    h1Match?.[1] !== undefined
      ? (stripTags(h1Match[1])
          .split(/\s+-\s+/u)
          .at(-1) ?? '')
      : '';
  const h1County = COUNTY_SEGMENT_RE.exec(h1LastSegment)?.[1] ?? null;
  const county = normalizeCountyName(opts.county ?? h1County ?? '');
  if (county === null) {
    return { rows: [], unread: ['unknown | missing_county_heading'] };
  }

  const countyRacesMatch =
    /<h2\b[^>]*>\s*County\s+Races\s*<\/h2>([\s\S]*?)(?:<h2\b|Back\s+to\s+election\s+results|$)/iu.exec(
      html,
    );
  if (countyRacesMatch?.[1] === undefined) {
    // Wyandotte County holds county elections in odd years and publishes Township Races only here.
    return { rows: [], unread: [] };
  }

  const section = countyRacesMatch[1];
  const headingMatches = [...section.matchAll(/<h4\b[^>]*>([\s\S]*?)<\/h4>/giu)];
  if (headingMatches.length === 0) {
    return { rows: [], unread: [] };
  }

  const reElectedSet = opts.reElectedIn2026 ?? KS_2024_OFFICES_RE_ELECTED_IN_2026;
  const asOf = opts.electionYear === 2024 ? '2024-11-05' : '2026-11-03';
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < headingMatches.length; i += 1) {
    const match = headingMatches[i];
    if (match === undefined) continue;
    const rawHeading = stripTags(match[1] ?? '');
    const parsedHeading = parseCountyRaceHeading(rawHeading);
    if (parsedHeading === null) continue;

    const blockStart = match.index + match[0].length;
    const blockEnd = headingMatches[i + 1]?.index ?? section.length;
    const block = section.slice(blockStart, blockEnd);
    const lines = block
      .split(/<br\s*\/?>|\r?\n/iu)
      .map((line) => stripTags(line))
      .filter((line) => line !== '');

    type Cand = {
      readonly rawName: string;
      readonly cleanName: string;
      readonly party: string | null;
      readonly votes: number;
      readonly starred: boolean;
    };
    const candidates: Cand[] = [];
    let hasHiddenVotes = false;

    for (const line of lines) {
      if (SKIP_CANDIDATE_LINE_RE.test(line)) continue;
      const m = CANDIDATE_LINE_RE.exec(line);
      if (m === null) continue;
      const rawCandidate = words(m[1] ?? '');
      if (SKIP_CANDIDATE_LINE_RE.test(rawCandidate)) continue;
      const votes = Number((m[2] ?? '').replaceAll(',', ''));
      if (!Number.isFinite(votes)) continue;
      if (votes < 0) {
        hasHiddenVotes = true;
        continue;
      }

      let namePart = rawCandidate;
      let party: string | null = null;
      const partyMatch = TRAILING_PARTY_RE.exec(rawCandidate);
      if (partyMatch?.[1] !== undefined) {
        const tag = partyMatch[1].toUpperCase();
        party = tag === 'WRITE-IN' ? null : tag;
        namePart = words(rawCandidate.slice(0, partyMatch.index));
      }
      if (namePart === '' || SKIP_CANDIDATE_LINE_RE.test(namePart)) continue;

      candidates.push({
        rawName: rawCandidate,
        cleanName: namePart,
        party,
        votes,
        starred: (m[3] ?? '') === '*',
      });
    }

    if (hasHiddenVotes || candidates.length === 0) continue;
    const starred = candidates.filter((c) => c.starred);
    if (starred.length !== 1) continue;
    const winner = starred[0];
    if (winner === undefined) continue;

    // Require at least 3 votes and a strict lead over all non-winners (no cutoff ties).
    if (winner.votes < 3) continue;
    const nonWinners = candidates.filter((c) => !c.starred);
    if (nonWinners.some((c) => c.votes >= winner.votes)) continue;

    const holder = holderName(winner.cleanName);
    if (holder === null || hasUnsafeComma(winner.cleanName, holder)) {
      unread.push(`${county} | ${rawHeading} | ${winner.cleanName}`);
      continue;
    }

    const cohort = ksIkeLabCohortKey(county, parsedHeading.officeTitle, parsedHeading.seat);
    if (seen.has(cohort)) continue;
    seen.add(cohort);

    const reElected = reElectedSet.has(cohort);
    // A 4-year county row office (clerk, treasurer, attorney, register of deeds) that stood on the
    // 2026 ballot again means the 2024 winner left mid-term; omit the departed 2024 winner while
    // retaining 2-year transition County Commissioner districts.
    if (
      opts.electionYear === 2024 &&
      reElected &&
      parsedHeading.officeTitle !== 'County Commissioner'
    ) {
      continue;
    }

    const { termStart, termEnd, termYears } = termDatesForRace(
      parsedHeading.officeTitle,
      opts.electionYear,
      reElected,
    );

    const partySuffix = winner.party !== null ? ` (${winner.party})` : '';
    rows.push(
      directoryRow({
        directory: KS_IKE_LAB_COUNTY_OFFICERS.key,
        unit: { state: 'KS', name: county, kind: 'county', county: null },
        officeTitle: parsedHeading.officeTitle,
        bodyName: parsedHeading.bodyName,
        seat: parsedHeading.seat,
        holder,
        party: winner.party,
        termStart,
        termEnd,
        termYears,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} — ${rawHeading}: ${holder.full}${partySuffix} (${String(winner.votes)}*)`,
        readOn: opts.readOn,
        asOf,
      }),
    );
  }

  return { rows, unread };
}

/**
 * Merges November 2024 and November 2026 IKE Lab county winner rows across the statutory
 * `2027-01-11` handover (`KS_COUNTY_2026_HANDOVER_DATE`):
 * - Before `2027-01-11`: emits November 2024 holders only (holding 2026 winners until inauguration).
 * - On or after `2027-01-11`: seats verified November 2026 winners, retains 2024 holders whose
 *   terms continue through 2029, and retires any 2024 holder whose office/district ended on
 *   `2027-01-11` (even if the 2026 general page has not published yet).
 */
export function mergeKsIkeLabCountyHolders(
  holders2024: readonly DirectoryRow[],
  winners2026: readonly DirectoryRow[],
  today: string,
  reElectedIn2026: ReadonlySet<string> = KS_2024_OFFICES_RE_ELECTED_IN_2026,
): readonly DirectoryRow[] {
  if (today < KS_COUNTY_2026_HANDOVER_DATE) {
    return [...holders2024].sort(
      (a, b) =>
        byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
        byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
        byteOrder(a.seat ?? '', b.seat ?? ''),
    );
  }

  const out: DirectoryRow[] = [];
  const seenCohorts = new Set<string>();

  for (const row of winners2026) {
    const key = ksIkeLabCohortKey(row.unit.name, row.officeTitle ?? '', row.seat);
    if (seenCohorts.has(key)) continue;
    seenCohorts.add(key);
    out.push(row);
  }

  for (const row of holders2024) {
    const key = ksIkeLabCohortKey(row.unit.name, row.officeTitle ?? '', row.seat);
    if (seenCohorts.has(key)) continue;
    if (reElectedIn2026.has(key)) continue;
    if (isTermEndBeyondReaderFloor(row.termEnd, today)) continue;
    seenCohorts.add(key);
    out.push(row);
  }

  out.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? ''),
  );
  return out;
}

async function readElectionCyclePages(
  ctx: RunContext,
  listUrl: string,
  electionYear: 2024 | 2026,
  reElectedIn2026: ReadonlySet<string>,
): Promise<
  | {
      readonly kind: 'ok';
      readonly rows: readonly DirectoryRow[];
      readonly documents: number;
      readonly refused: readonly string[];
      readonly failed: readonly string[];
      readonly unreadLines: readonly string[];
    }
  | { readonly kind: 'failed'; readonly failure: DirectoryRead }
> {
  const listFile = await fetchBody(ctx, listUrl, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'KS',
  });
  if (listFile.kind !== 'ok') {
    return { kind: 'failed', failure: readFailure(KS_IKE_LAB_COUNTY_OFFICERS.key, listFile) };
  }

  const listHtml = decodeKsIkeLabHtml(listFile.bytes);
  const links = parseKsIkeLabCountyList(listHtml, electionYear, listFile.finalUrl);
  if (links.length < KS_IKE_LAB_MIN_COUNTY_LINKS) {
    return {
      kind: 'failed',
      failure: {
        kind: 'format',
        directory: KS_IKE_LAB_COUNTY_OFFICERS.key,
        url: listFile.finalUrl,
      },
    };
  }

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 1;

  for (const link of links) {
    const page = await fetchBody(ctx, link.url, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'KS',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'refused') refused.push(link.url);
      else failed.push(link.url);
      continue;
    }
    documents += 1;
    const html = decodeKsIkeLabHtml(page.bytes);
    const parsed = parseKsIkeLabCountyHtml(html, {
      county: link.county,
      electionYear,
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
      reElectedIn2026,
    });
    rows.push(...parsed.rows);
    unreadLines.push(...parsed.unread);
  }

  return { kind: 'ok', rows, documents, refused, failed, unreadLines };
}

/**
 * Fetches all 105 Kansas county general election pages from IKE Lab (2024 general, plus 2026
 * general automatically when discovered on `electionresults.html` on or after `2027-01-11`).
 */
export async function readKsIkeLabCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = KS_IKE_LAB_COUNTY_OFFICERS.key;
  const reElected = new Set<string>(KS_2024_OFFICES_RE_ELECTED_IN_2026);

  const read2024 = await readElectionCyclePages(ctx, KS_IKE_LAB_2024_LIST_URL, 2024, reElected);
  if (read2024.kind !== 'ok') return read2024.failure;

  const cohorts2024 = new Set<string>(reElected);
  for (const row of read2024.rows) {
    cohorts2024.add(ksIkeLabCohortKey(row.unit.name, row.officeTitle ?? '', row.seat));
  }

  let winners2026: readonly DirectoryRow[] = [];
  let documents = read2024.documents;
  const refused: string[] = [...read2024.refused];
  const failed: string[] = [...read2024.failed];
  const unreadLines: string[] = [...read2024.unreadLines];

  if (ctx.today >= KS_COUNTY_2026_HANDOVER_DATE) {
    const indexFile = await fetchBody(ctx, KS_IKE_LAB_RESULTS_INDEX_URL, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'KS',
    });
    if (indexFile.kind === 'ok') {
      documents += 1;
      const list2026Url = discoverKsIkeLab2026GeneralListUrl(
        decodeKsIkeLabHtml(indexFile.bytes),
        indexFile.finalUrl,
      );
      if (list2026Url !== null) {
        const read2026 = await readElectionCyclePages(ctx, list2026Url, 2026, cohorts2024);
        if (read2026.kind === 'ok') {
          winners2026 = read2026.rows;
          documents += read2026.documents;
          refused.push(...read2026.refused);
          failed.push(...read2026.failed);
          unreadLines.push(...read2026.unreadLines);
          for (const row of read2026.rows) {
            reElected.add(ksIkeLabCohortKey(row.unit.name, row.officeTitle ?? '', row.seat));
          }
        }
      }
    }
  }

  const merged = mergeKsIkeLabCountyHolders(read2024.rows, winners2026, ctx.today, reElected);
  const clean = cleanRows(merged);
  if (clean.rows.length < KS_IKE_LAB_MIN_ROWS) {
    return { kind: 'format', directory, url: KS_IKE_LAB_2024_LIST_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
