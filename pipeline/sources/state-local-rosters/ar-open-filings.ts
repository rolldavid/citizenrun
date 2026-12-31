// Open-access Arkansas municipal, county, justice-of-the-peace, and constable filing-list reader
// and off-ballot unopposed winner derivation.
//
// Under Ark. Code § 7-5-207, an unopposed candidate below mayor is declared elected without
// appearing on the general election ballot, while mayors generally remain on the ballot and
// circuit clerks appear on county ballots. This module:
//   - Reads ONLY verified open-access hosts (explicitly refusing subscriber-only/paywalled feeds).
//   - Parses all four verified open page shapes (southeast election guide, CSV-style municipal list,
//     municipal filing table, and regional television election guide) plus WordPress JSON posts.
//   - Matches candidates against certified ballot contests by canonical SEAT key
//     `(county, place, officeKind, seatNumbers)` rather than raw name or exact title text.
//   - Wraps `deriveUnopposedBySetSubtraction` with strict guards for mayors, circuit clerks,
//     early/pre-deadline lists needing a second proof, two-filer withdrawals, zero-filer vacancies,
//     January 1 term-start holds, and December runoff thresholds.
//   - Scrubs all personal contact data (home addresses, phones, emails, PO boxes) in memory before
//     parsing and preserves last-good rows whenever a host fails or refuses.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';
import { containsPii, deriveUnopposedBySetSubtraction, scrubPiiText } from './unopposed-winners.ts';
import type { QualifiedFilerInput, RejectedContest, VacancySignal } from './unopposed-winners.ts';

export const SOURCE_IDS = ['ar-open-municipal-filings', 'ar-open-county-filings'] as const;

/** Arkansas Secretary of State Ethics Disclosures public campaign account endpoint. */
export const AR_CAMPAIGN_ACCOUNTS_URL =
  'https://api-ethics-disclosures.sos.arkansas.gov/api/PublicFilerDetails/GetCandidateCommitteDetails';

export type ArOpenFilingPageKind = 'guide' | 'city' | 'table' | 'tv';

export type ArOfficeKind =
  | 'mayor'
  | 'council'
  | 'city_clerk'
  | 'recorder_treasurer'
  | 'city_treasurer'
  | 'city_attorney'
  | 'county_judge'
  | 'county_clerk'
  | 'circuit_clerk'
  | 'sheriff'
  | 'collector'
  | 'assessor'
  | 'treasurer'
  | 'coroner'
  | 'surveyor'
  | 'jp'
  | 'constable';

/** Subscriber-only or forbidden hosts that must never be fetched or parsed for filing lists. */
export const BLOCKED_AR_SUBSCRIBER_HOSTS: ReadonlySet<string> = new Set([
  'jonesborosun.com',
  'www.jonesborosun.com',
  'whitecountycitizen.com',
  'www.whitecountycitizen.com',
  'couriernews.com',
  'www.couriernews.com',
  'paragoulddailypress.com',
  'www.paragoulddailypress.com',
  'malvern-online.com',
  'www.malvern-online.com',
  'guardonline.com',
  'www.guardonline.com',
  'lebanondemocrat.com',
  'www.lebanondemocrat.com',
  'ballotpedia.org',
  'www.ballotpedia.org',
]);

/** Verified open-access Arkansas filing and election-guide hosts. */
export const ALLOWED_AR_OPEN_HOSTS: ReadonlySet<string> = new Set([
  'jonesbororightnow.com',
  'www.jonesbororightnow.com',
  'mysaline.com',
  'www.mysaline.com',
  'deltaplexnews.com',
  'www.deltaplexnews.com',
  'wreg.com',
  'www.wreg.com',
  'baxterbulletin.com',
  'www.baxterbulletin.com',
  'harrisondaily.com',
  'www.harrisondaily.com',
  'southwestarkansasradio.com',
  'www.southwestarkansasradio.com',
  'swarkansasnews.com',
  'www.swarkansasnews.com',
  'arkadelphian.com',
  'www.arkadelphian.com',
  'hopeprescott.com',
  'www.hopeprescott.com',
  'kvom.com',
  'www.kvom.com',
  'magnoliareporter.com',
  'www.magnoliareporter.com',
  'api-ethics-disclosures.sos.arkansas.gov',
  'www.garlandcountyvote.org',
  'www.stonecountyar.gov',
  'carrollcounty.us',
  'www.sebastiancountyar.gov',
  'craigheadcountyar.gov',
  'www.votefaulknerar.gov',
]);

/** Faulkner County Election Commission two-column municipal & county candidate notice PDF (Sept 2026). */
export const AR_FAULKNER_CANDIDATES_PDF_URL =
  'https://www.votefaulknerar.gov/wp-content/uploads/2026/09/Candidates.pdf';

export const AR_OPEN_MUNICIPAL_FILINGS: DirectorySource = {
  key: 'ar-open-municipal-filings',
  state: 'AR',
  name: 'Arkansas Open Municipal Candidate Filing Lists',
  publisher: 'Open-access Arkansas local newsrooms and county clerks',
  url: 'https://jonesbororightnow.com/news/268862-candidates-continue-filing-for-craighead-county-municipal-races/',
  hosts: [
    'jonesbororightnow.com',
    'www.mysaline.com',
    'www.deltaplexnews.com',
    'baxterbulletin.com',
    'harrisondaily.com',
    'southwestarkansasradio.com',
    'arkadelphian.com',
    'hopeprescott.com',
    'www.kvom.com',
    'www.magnoliareporter.com',
    'www.votefaulknerar.gov',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'selection'],
  notes:
    'Reads openly published Arkansas municipal filing lists for seats below mayor, subtracting certified contested ballots by canonical seat key, dropping home addresses on read, and holding new winners until January 1.',
};

export const AR_OPEN_COUNTY_FILINGS: DirectorySource = {
  key: 'ar-open-county-filings',
  state: 'AR',
  name: 'Arkansas Open County, Justice of the Peace, and Constable Filing Guides',
  publisher: 'Open-access Arkansas local election guides and county clerks',
  url: 'https://wreg.com/news/your-local-election-headquarters/election-guide-nov-3-2026-tn-ms-and-ar/',
  hosts: ['wreg.com', 'jonesbororightnow.com', 'www.deltaplexnews.com', 'hopeprescott.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'selection'],
  notes:
    'Reads openly published Arkansas county, quorum court justice-of-the-peace, surveyor, and township constable guides, skipping circuit clerks printed on ballots and holding early lists that lack post-deadline confirmation.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const NUMBER_WORDS: Readonly<Record<string, string>> = Object.freeze({
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
});

const NUMBER_WORD_RE = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'giu');

const PARTY_TAG_RE =
  /\((R|D|I|L|NP|Ind\.?|Republican|Democrat(?:ic)?|Nonpartisan|Independent|Libertarian)[^)]*\)\.?$/iu;

const NON_LOCAL_BALLOT_RE =
  /\b(?:issue|tax|bond|ordinance|millage|amendment|u\.s\.|united states|governor|attorney general|secretary of state|state senate|state representative|state treasurer|state auditor|commissioner of state lands|supreme court|court of appeals|circuit judge|district judge|prosecuting attorney)\b/iu;

const BLOCKED_CANDIDATE_RE =
  /\b(?:no\s+candidate|no\s+filers?|none\s+filed|vacant|vacancy|unfilled|tbd|pending|write[\s-]*in)\b/iu;

const EXTRA_PII_RESIDENCE_RE =
  /(?:,\s*|\s+)(?:\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Blvd|Boulevard|Dr(?:ive)?|Ln|Lane|Ct|Court|Pl(?:ace)?|Way|Cir(?:cle)?|Pkwy|Parkway|Hwy|Highway|Trl|Trail|Loop|Cove|Cv|Ter(?:race)?)\b\.?(?:,\s*[A-Za-z .'-]+,?\s*(?:AR|Arkansas)?\s*\d{5}(?:-\d{4})?)?)/giu;

const TRAILING_CITY_STATE_ZIP_RE =
  /,\s*[A-Za-z .'-]{2,35},?\s*(?:AR|Arkansas)\s+\d{5}(?:-\d{4})?\b/giu;

/** Checks whether a URL belongs to a verified open-access Arkansas host and is not paywalled. */
export function isAllowedArOpenUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_AR_SUBSCRIBER_HOSTS.has(host)) return false;
  return ALLOWED_AR_OPEN_HOSTS.has(host);
}

/** Normalizes a county or municipality name for canonical seat-key comparison. */
export function normalizeArPlace(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\b(?:city|town|village)\s+of\b/gu, '')
    .replace(/\bcounty\b/gu, '')
    .replace(/[^a-z0-9]+/gu, '')
    .trim();
}

/** Extracts ordered numeric seat components (ward, position, district) from an office label. */
export function extractSeatNumbers(raw: string): readonly number[] {
  const expanded = raw
    .toLowerCase()
    .replace(NUMBER_WORD_RE, (_, word: string) => NUMBER_WORDS[word.toLowerCase()] ?? word);
  const matches = expanded.match(/\d+/gu) ?? [];
  return matches
    .map((token) => Number(token))
    .filter((n) => Number.isInteger(n) && n > 0 && n < 500);
}

/** Classifies an Arkansas local office title into its canonical `ArOfficeKind`. */
export function normalizeArOfficeKind(
  rawOffice: string,
  scope: 'county' | 'municipality' = 'municipality',
): ArOfficeKind | null {
  const s = words(rawOffice).toLowerCase();
  if (s === '') return null;
  if (/\bmayor\b/u.test(s)) return 'mayor';
  if (/\b(?:justice\s+of\s+the\s+peace|quorum\s+court|\bjp\b)\b/u.test(s)) return 'jp';
  if (/\bconstables?\b/u.test(s)) return 'constable';
  if (
    /\b(?:council|alderm\w*|ald\b|director|city\s+director|ward|pos(?:ition)?)\b/u.test(s) ||
    /^ward\b|^pos\b/u.test(s)
  ) {
    return 'council';
  }
  if (/\bcircuit\s+clerk\b/u.test(s) || (scope === 'county' && /\bcircuit\b/u.test(s))) {
    return 'circuit_clerk';
  }
  if (/\bcounty\s+judge\b/u.test(s) || (scope === 'county' && /^judge$/u.test(s))) {
    return 'county_judge';
  }
  if (/\bcounty\s+clerk\b/u.test(s) || (scope === 'county' && /^clerk$/u.test(s))) {
    return 'county_clerk';
  }
  if (/\bsheriff\b/u.test(s)) return 'sheriff';
  if (/\b(?:tax\s+)?collector\b/u.test(s)) return 'collector';
  if (/\bassessor\b/u.test(s)) return 'assessor';
  if (/\bcoroner\b/u.test(s)) return 'coroner';
  if (/\bsurveyor\b/u.test(s)) return 'surveyor';
  if (/\b(?:city\s+|town\s+)?attorney\b/u.test(s)) return 'city_attorney';
  if (/\brecorder\b/u.test(s)) return 'recorder_treasurer';
  if (/\bclerk[\s/-]*treasurer\b/u.test(s)) return 'recorder_treasurer';
  if (/\bcity\s+clerk\b|\btown\s+clerk\b/u.test(s)) return 'city_clerk';
  if (/\btreasurer\b/u.test(s)) return scope === 'county' ? 'treasurer' : 'city_treasurer';
  if (/\bclerk\b/u.test(s)) return scope === 'county' ? 'county_clerk' : 'city_clerk';
  return null;
}

export type ArSeatDescriptor = {
  readonly county: string;
  readonly place: string; // 'county' for county/township offices, else town/city name
  readonly officeKind: ArOfficeKind;
  readonly seatNumbers: readonly number[];
  readonly township: string | null;
  readonly canonicalKey: string;
};

/**
 * Extracts a township identifier for township-scoped constable contests so different townships
 * in the same county never collide under a single seat key.
 */
function extractTownshipSlug(rawOffice: string): string | null {
  const cleaned = words(rawOffice)
    .replace(/\b(?:township\s+)?constables?\b/giu, '')
    .replace(/\b(?:district|dist\.?|ward|pos(?:ition)?)\s*#?\d+\b/giu, '')
    .replace(/\b(?:township|twp\.?)\b/giu, '')
    .replace(/[^A-Za-z0-9 ]+/gu, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, '-');
  return cleaned === '' ? null : cleaned;
}

/** Builds a canonical Arkansas seat key matching county, place, office kind, and seat numbers. */
export function buildArSeatDescriptor(input: {
  readonly county: string;
  readonly place: string;
  readonly rawOffice: string;
}): ArSeatDescriptor | null {
  const countyNorm = normalizeArPlace(input.county);
  if (countyNorm === '') return null;
  const isCountyScope = input.place.toLowerCase() === 'county';
  const placeNorm = isCountyScope ? 'county' : normalizeArPlace(input.place);
  if (placeNorm === '') return null;
  const officeKind = normalizeArOfficeKind(
    input.rawOffice,
    isCountyScope ? 'county' : 'municipality',
  );
  if (officeKind === null) return null;
  const seatNumbers = extractSeatNumbers(input.rawOffice);
  const township =
    officeKind === 'constable' && seatNumbers.length === 0
      ? extractTownshipSlug(input.rawOffice)
      : null;
  const numPart =
    seatNumbers.length > 0
      ? seatNumbers.join('-')
      : township !== null
        ? `twp:${township}`
        : 'at-large';
  return {
    county: countyNorm,
    place: placeNorm,
    officeKind,
    seatNumbers,
    township,
    canonicalKey: `${countyNorm}|${placeNorm}|${officeKind}|${numPart}`,
  };
}

export type CertifiedArBallotContest = {
  readonly contestName: string;
  readonly counties: readonly string[];
};

/**
 * Returns true when a certified Arkansas ballot file contains a contest for this exact SEAT
 * (comparing county, place, office kind, and trailing seat numbers — never matching by candidate
 * name alone).
 */
export function arSeatMatchesBallot(
  seat: ArSeatDescriptor,
  ballotContests: readonly CertifiedArBallotContest[],
): boolean {
  for (const contest of ballotContests) {
    const contestCounties = contest.counties.map((c) => normalizeArPlace(c));
    if (!contestCounties.includes(seat.county)) continue;
    if (NON_LOCAL_BALLOT_RE.test(contest.contestName)) continue;

    if (seat.place !== 'county') {
      const contestPlaceNorm = normalizeArPlace(contest.contestName);
      if (!contestPlaceNorm.includes(seat.place)) continue;
    }

    const scope = seat.place === 'county' ? 'county' : 'municipality';
    const contestKind = normalizeArOfficeKind(contest.contestName, scope);
    const kindMatches =
      contestKind === seat.officeKind ||
      (seat.officeKind === 'recorder_treasurer' &&
        (contestKind === 'city_clerk' || contestKind === 'city_treasurer')) ||
      (seat.officeKind === 'city_clerk' && contestKind === 'recorder_treasurer');
    if (!kindMatches) continue;

    if (seat.officeKind === 'constable' && seat.township !== null) {
      const ballotTownship = extractTownshipSlug(contest.contestName);
      if (ballotTownship !== null && ballotTownship !== seat.township) continue;
    }

    if (seat.seatNumbers.length === 0) return true;
    const contestNums = extractSeatNumbers(contest.contestName);
    if (contestNums.length === 0) continue;
    const tail = contestNums.slice(-seat.seatNumbers.length);
    if (
      tail.length === seat.seatNumbers.length &&
      tail.every((n, i) => n === seat.seatNumbers[i])
    ) {
      return true;
    }
  }
  return false;
}

export type ArParsedFilingRow = {
  readonly county: string;
  readonly place: string; // 'county' or municipality name
  readonly rawOffice: string;
  readonly candidateName: string | null; // null indicates an explicit empty / no-filer seat
  readonly party: string | null;
  readonly status: string;
  readonly seat: ArSeatDescriptor;
};

export type ArParsedListResult = {
  readonly rows: readonly ArParsedFilingRow[];
  readonly strippedPiiCount: number;
  readonly unreadLines: readonly string[];
};

function parsePartyCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = words(raw).toLowerCase();
  if (/^(?:r|rep|republican)\b/u.test(cleaned)) return 'Republican';
  if (/^(?:d|dem|democrat|democratic)\b/u.test(cleaned)) return 'Democratic';
  if (/^(?:l|lib|libertarian)\b/u.test(cleaned)) return 'Libertarian';
  if (/^(?:i|ind|independent)\b/u.test(cleaned)) return 'Independent';
  if (/^(?:np|nonpartisan)\b/u.test(cleaned)) return 'Nonpartisan';
  return null;
}

function scrubArLine(raw: string): { readonly line: string; readonly stripped: number } {
  const base = scrubPiiText(raw);
  let stripped = base.strippedCount;
  let line = base.text;
  for (const pattern of [EXTRA_PII_RESIDENCE_RE, TRAILING_CITY_STATE_ZIP_RE]) {
    pattern.lastIndex = 0;
    line = line.replace(pattern, () => {
      stripped += 1;
      return ' ';
    });
  }
  line = line.replace(/(?:,\s*){2,}/gu, ', ').replace(/,\s*(?=\()/gu, ' ');
  return { line: words(line), stripped };
}

function cleanArCandidateLine(raw: string): {
  readonly name: string | null;
  readonly party: string | null;
  readonly status: string;
  readonly isEmptySeat: boolean;
} {
  const withoutBullet = raw.replace(/^[*•\-–—]+\s*/u, '').trim();
  if (BLOCKED_CANDIDATE_RE.test(withoutBullet)) {
    return { name: null, party: null, status: 'No Candidate Filed', isEmptySeat: true };
  }
  const withdrawn = /\b(?:withdrew|withdrawn|disqualified|removed)\b/iu.test(withoutBullet);
  let text = withoutBullet
    .replace(/\b(?:incumbent|\(i\)|\(inc\.?\))\b/giu, '')
    .replace(/\b(?:withdrew|withdrawn|disqualified|removed)\b/giu, '')
    .trim();
  let party: string | null = null;
  const partyMatch = PARTY_TAG_RE.exec(text);
  if (partyMatch?.[1]) {
    party = parsePartyCode(partyMatch[1]);
    text = text.slice(0, partyMatch.index).trim();
  }
  text = words(text).replace(/^[,;.\s-]+|[,;.\s-]+$/gu, '');
  if (text === '' || containsPii(text) || looksPersonal(text)) {
    return { name: null, party, status: withdrawn ? 'Withdrawn' : 'Invalid', isEmptySeat: false };
  }
  const parsed = holderName(text);
  if (parsed === null || parsed.first === null || parsed.last === null) {
    return { name: null, party, status: withdrawn ? 'Withdrawn' : 'Invalid', isEmptySeat: false };
  }
  return {
    name: parsed.full,
    party,
    status: withdrawn ? 'Withdrawn' : 'Qualified',
    isEmptySeat: false,
  };
}

/**
 * Parses openly published Arkansas filing lists in any of the four verified page formats:
 *   - `guide`: county/town/office hierarchy (`deltaplexnews.com` October election guide)
 *   - `city`: comma-separated municipal list (`mysaline.com`: `Town, City Council, 2/1, Incumbent, Name, 8/4/26`)
 *   - `table`: tabular municipal filing list (`jonesbororightnow.com`: `Name Town Alderman 2 1`)
 *   - `tv`: regional election guide (`wreg.com`: `CROSS COUNTY CORONER` / `* Name (R)`)
 *
 * Strips home addresses, phones, emails, and PO boxes immediately in memory before extraction.
 */
export function parseArOpenListText(
  kind: ArOpenFilingPageKind,
  rawText: string,
  opts?: { readonly defaultCounty?: string | null },
): ArParsedListResult {
  const rows: ArParsedFilingRow[] = [];
  const unreadLines: string[] = [];
  let strippedPiiCount = 0;

  let text = rawText.replace(/\r\n?/gu, '\n');
  if (kind === 'tv') {
    const marker = text.search(/\nARKANSAS\n/u);
    if (marker >= 0) text = text.slice(marker);
  }

  let county = opts?.defaultCounty ? words(opts.defaultCounty).replace(/\s+County$/iu, '') : null;
  let place: string | null = null;
  let office: string | null = null;
  let groupPrefix = '';

  const emitRow = (
    rowCounty: string,
    rowPlace: string,
    rowOffice: string,
    rawCand: string,
  ): void => {
    const seat = buildArSeatDescriptor({
      county: rowCounty,
      place: rowPlace,
      rawOffice: rowOffice,
    });
    if (seat === null) {
      unreadLines.push(`${rowCounty}|${rowPlace}|${rowOffice}`);
      return;
    }
    const cand = cleanArCandidateLine(rawCand);
    if (cand.isEmptySeat) {
      rows.push({
        county: `${rowCounty} County`,
        place: rowPlace,
        rawOffice: words(rowOffice),
        candidateName: null,
        party: null,
        status: 'No Candidate Filed',
        seat,
      });
      return;
    }
    if (cand.name === null) {
      unreadLines.push(rowOffice);
      return;
    }
    rows.push({
      county: `${rowCounty} County`,
      place: rowPlace,
      rawOffice: words(rowOffice),
      candidateName: cand.name,
      party: cand.party,
      status: cand.status,
      seat,
    });
  };

  for (const rawLine of text.split('\n')) {
    const { line, stripped } = scrubArLine(rawLine);
    strippedPiiCount += stripped;
    if (line === '') continue;

    if (kind === 'guide') {
      const countyMatch = /^([A-Z][A-Za-z. ]+)\s+County$/u.exec(line);
      if (countyMatch?.[1]) {
        county = words(countyMatch[1]);
        place = 'county';
        office = null;
        groupPrefix = '';
        continue;
      }
      if (county === null) continue;
      if (/^County\s+offices$/iu.test(line)) {
        place = 'county';
        office = null;
        groupPrefix = '';
        continue;
      }
      if (/^Municipal\s+elections$/iu.test(line)) {
        place = null;
        office = null;
        groupPrefix = '';
        continue;
      }
      if (PARTY_TAG_RE.test(line) || BLOCKED_CANDIDATE_RE.test(line)) {
        if (place !== null && office !== null) {
          emitRow(county, place, `${groupPrefix} ${office}`.trim(), line);
        }
        continue;
      }
      if (place === 'county') {
        if (/^(?:Justices?\s+of\s+the\s+Peace|(?:Township\s+)?Constables?)$/iu.test(line)) {
          groupPrefix = line;
          office = null;
          continue;
        }
        if (!/\b(?:District|Township)\b/iu.test(line)) groupPrefix = '';
        office = line;
      } else if (normalizeArOfficeKind(line, 'municipality') !== null) {
        office = line;
      } else if (/^[A-Z][A-Za-z .'-]{1,40}$/u.test(line)) {
        place = line;
        office = null;
      }
      continue;
    }

    if (kind === 'city') {
      if (county === null) continue;
      const parts = line.split(',').map((p) => words(p));
      if (parts.length >= 5 && /\d{1,2}\/\d{1,2}\/(?:20)?2\d/u.test(line)) {
        const town = parts[0] ?? '';
        const offBase = parts[1] ?? '';
        const seatToken = parts.find((p) => /^\d+\/\d+$/u.test(p)) ?? '';
        const candidateCell = parts[4] ?? '';
        const offTitle = seatToken ? `${offBase} ${seatToken.replace('/', ' ')}` : offBase;
        if (town !== '' && offTitle !== '') {
          emitRow(county, town, offTitle, candidateCell);
        }
      }
      continue;
    }

    if (kind === 'table') {
      if (county === null) continue;
      const m =
        /^(.+?)\s+([A-Z][a-z]+(?:\s+(?:Oak|City|Bay|Ridge|Lake|Springs|Grove|Hill))?)\s+(Alderman|Council(?:\s+Member)?|Mayor|City\s+Clerk\/Treasurer|Recorder\/Treasurer|City\s+Clerk|Treasurer|City\s+Attorney)\s*([\d ]*)$/u.exec(
          line,
        );
      if (m?.[1] && m[2] && m[3]) {
        const offTitle = `${m[3]} ${(m[4] ?? '').trim()}`.trim();
        emitRow(county, m[2], offTitle, m[1]);
      }
      continue;
    }

    const heading = /^([A-Z. ]+?)\s+COUNTY\s+(.+)$/u.exec(line);
    if (heading?.[1] && heading[2]) {
      county = words(heading[1])
        .toLowerCase()
        .replace(/\b\w/gu, (c) => c.toUpperCase());
      const rawOff = words(heading[2]);
      office = /^JUDGE$/iu.test(rawOff)
        ? 'County Judge'
        : /^CLERK$/iu.test(rawOff)
          ? 'County Clerk'
          : rawOff;
      continue;
    }
    if (/^[A-Z. ]+\s+COUNTY$/u.test(line)) {
      office = null;
      continue;
    }
    if (county !== null && office !== null && (PARTY_TAG_RE.test(line) || line.startsWith('*'))) {
      emitRow(county, 'county', office, line);
    }
  }

  return { rows, strippedPiiCount, unreadLines: withoutContact(unreadLines) };
}

/** Extracts clean plain text lines from a WordPress REST API post object (`content.rendered`). */
export function extractWordPressPostText(html: string): string {
  const $ = load(html);
  $('script, style, nav, footer').remove();
  const lines: string[] = [];
  $('p, li, tr, h1, h2, h3, h4, h5, div').each((_, el) => {
    if ($(el).children('p, li, tr, div').length > 0) return;
    const text = words($(el).text());
    if (text !== '') lines.push(text);
  });
  return lines.join('\n');
}

export type ArUnopposedDerivationInput = {
  readonly directory: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly pageKind: ArOpenFilingPageKind;
  readonly electionDate: string;
  /** ISO date when the filing list was published. */
  readonly snapshotDate: string;
  /** ISO date when the final filing & withdrawal window closed. */
  readonly finalDeadlineDate: string;
  /** Statutory term start date (`YYYY-MM-DD`, e.g. `2027-01-01`). Winners are held until `today >= termStartDate`. */
  readonly termStartDate: string;
  /** Current evaluation date (`YYYY-MM-DD`). */
  readonly today: string;
  /** Set true for early odd-year or mid-window lists that have not yet been confirmed by a final guide or clerk. */
  readonly needsSecondProof?: boolean;
  /**
   * Optional Arkansas Secretary of State campaign account records used strictly as a second
   * corroborating proof alongside an open filing list (one campaign account alone is never proof).
   */
  readonly campaignAccountSecondProof?: readonly ArCampaignAccountRecord[];
  readonly parsedRows: readonly ArParsedFilingRow[];
  readonly ballotContests: readonly CertifiedArBallotContest[];
};

export type ArUnopposedDerivationResult = {
  /** Active `DirectoryRow` records (only emitted once `today >= termStartDate`). */
  readonly activeRows: readonly DirectoryRow[];
  /** Verified winners held pending `termStartDate` (`today < termStartDate`). */
  readonly pendingTermStartRows: readonly DirectoryRow[];
  /** Explicit zero-filer vacancy signals ("empty is not unknown"). */
  readonly vacancies: readonly VacancySignal[];
  /** Seats rejected or held (mayors, circuit clerks, ballot-present seats, multi-filer withdrawals, early lists). */
  readonly rejected: readonly RejectedContest[];
};

function canonicalOfficeTitle(seat: ArSeatDescriptor, rawOffice: string): string {
  switch (seat.officeKind) {
    case 'council':
      return 'City Council';
    case 'city_clerk':
      return 'City Clerk';
    case 'recorder_treasurer':
      return 'Recorder-Treasurer';
    case 'city_treasurer':
      return 'City Treasurer';
    case 'city_attorney':
      return 'City Attorney';
    case 'county_judge':
      return 'County Judge';
    case 'county_clerk':
      return 'County Clerk';
    case 'circuit_clerk':
      return 'Circuit Clerk';
    case 'sheriff':
      return 'Sheriff';
    case 'collector':
      return 'Tax Collector';
    case 'assessor':
      return 'Assessor';
    case 'treasurer':
      return 'Treasurer';
    case 'coroner':
      return 'Coroner';
    case 'surveyor':
      return 'Surveyor';
    case 'jp':
      return 'Justice of the Peace';
    case 'constable':
      return 'Constable';
    case 'mayor':
      return words(rawOffice);
  }
}

function formatSeatLabel(seat: ArSeatDescriptor): string | null {
  if (seat.officeKind === 'council' && seat.seatNumbers.length === 2) {
    return `Ward ${String(seat.seatNumbers[0])} Position ${String(seat.seatNumbers[1])}`;
  }
  if (seat.officeKind === 'jp' && seat.seatNumbers.length >= 1) {
    return `District ${String(seat.seatNumbers[0])}`;
  }
  if (seat.officeKind === 'constable') {
    if (seat.seatNumbers.length >= 1) return `District ${String(seat.seatNumbers[0])}`;
    if (seat.township !== null) {
      return `${seat.township
        .split('-')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ')} Township`;
    }
  }
  if (seat.seatNumbers.length === 1) {
    return `Position ${String(seat.seatNumbers[0])}`;
  }
  return null;
}

/**
 * Derives off-ballot unopposed Arkansas winners by seat-level subtraction against the certified
 * ballot contests, enforcing every safety guard:
 *   - Rejects mayors (which stay on the ballot even when unopposed).
 *   - Skips circuit clerks on regional TV guides (which are printed on county ballots).
 *   - Holds early lists marked `needsSecondProof` or published on/before `finalDeadlineDate`.
 *   - Leaves multi-filer seats with no ballot contest unseated (never guesses around withdrawals).
 *   - Emits explicit `VacancySignal` records for zero-filer seats.
 *   - Holds winners until `today >= termStartDate` (January 1 following election).
 */
export function deriveArUnopposedWinners(
  input: ArUnopposedDerivationInput,
): ArUnopposedDerivationResult {
  const rejected: RejectedContest[] = [];
  const vacancies: VacancySignal[] = [];

  if (
    !IsoDateSchema.safeParse(input.readOn).success ||
    !IsoDateSchema.safeParse(input.termStartDate).success ||
    !IsoDateSchema.safeParse(input.today).success
  ) {
    return { activeRows: [], pendingTermStartRows: [], vacancies: [], rejected: [] };
  }

  // Group rows by canonical seat key
  const bySeat = new Map<string, ArParsedFilingRow[]>();
  for (const row of input.parsedRows) {
    const list = bySeat.get(row.seat.canonicalKey) ?? [];
    list.push(row);
    bySeat.set(row.seat.canonicalKey, list);
  }

  // Build lookup of sole active campaign accounts by canonical seat key when supplied as second proof.
  const soleAccountNameBySeat = new Map<string, string>();
  if (
    input.campaignAccountSecondProof !== undefined &&
    input.campaignAccountSecondProof.length > 0
  ) {
    const accountsBySeat = new Map<string, Set<string>>();
    for (const account of input.campaignAccountSecondProof) {
      if (account.seat === null || account.noWardSeat || account.noTownshipSeat) continue;
      const set = accountsBySeat.get(account.seat.canonicalKey) ?? new Set<string>();
      set.add(normalizeArPersonName(account.candidateName));
      accountsBySeat.set(account.seat.canonicalKey, set);
    }
    for (const [seatKey, names] of accountsBySeat) {
      if (names.size === 1) {
        const [only] = names;
        if (only !== undefined) soleAccountNameBySeat.set(seatKey, only);
      }
    }
  }

  const filers: QualifiedFilerInput[] = [];
  const contestedBallotKeys = new Set<string>();
  const seatMeta = new Map<string, ArParsedFilingRow>();

  for (const [key, group] of bySeat) {
    const sample = group[0];
    if (!sample) continue;

    // Mayors remain on the ballot in Arkansas even when unopposed.
    if (sample.seat.officeKind === 'mayor') {
      rejected.push({
        contestKey: key,
        officeTitle: sample.rawOffice,
        reason: 'policy_blocked_on_ballot',
        detail: 'Arkansas mayor contests appear on the ballot even with one filer.',
      });
      continue;
    }

    // Regional TV guides include circuit clerks, which are printed on the ballot.
    if (input.pageKind === 'tv' && sample.seat.officeKind === 'circuit_clerk') {
      rejected.push({
        contestKey: key,
        officeTitle: sample.rawOffice,
        reason: 'policy_blocked_on_ballot',
        detail: 'Circuit clerk contests are printed on the ballot and skipped from TV guides.',
      });
      continue;
    }

    if (input.needsSecondProof === true) {
      const namedInGroup = group.filter((r) => r.candidateName !== null);
      const soleFiler = namedInGroup.length === 1 ? namedInGroup[0] : undefined;
      const accountName = soleAccountNameBySeat.get(key);
      const corroborated =
        soleFiler?.candidateName !== null &&
        soleFiler?.candidateName !== undefined &&
        accountName !== undefined &&
        normalizeArPersonName(soleFiler.candidateName) === accountName;
      if (!corroborated) {
        rejected.push({
          contestKey: key,
          officeTitle: sample.rawOffice,
          reason: 'pre_deadline_snapshot',
          detail:
            'Early Arkansas filing list held pending second proof from final guide, county clerk, or corroborating campaign account.',
        });
        continue;
      }
    }

    const onBallot = arSeatMatchesBallot(sample.seat, input.ballotContests);
    if (onBallot) {
      contestedBallotKeys.add(key);
    }

    const namedFilers = group.filter((r) => r.candidateName !== null);
    const hasExplicitEmpty = group.some((r) => r.candidateName === null);

    // Zero-filer proof: emit explicit VacancySignal and do not seat anyone.
    if (namedFilers.length === 0 && hasExplicitEmpty && !onBallot) {
      vacancies.push({
        state: 'AR',
        jurisdiction: sample.place === 'county' ? sample.county : sample.place,
        officeTitle: canonicalOfficeTitle(sample.seat, sample.rawOffice),
        seat: formatSeatLabel(sample.seat),
        electionDate: input.electionDate,
        magnitude: 1,
        qualifiedCount: 0,
        unfilledSeats: 1,
        reason: 'no_qualified_candidates',
        sourceFormat: 'set-subtraction',
        sourceUrl: input.sourceUrl,
      });
      continue;
    }

    // Two or more filers listed with no ballot contest signals an unresolved withdrawal: hold empty.
    if (namedFilers.length > 1 && !onBallot) {
      rejected.push({
        contestKey: key,
        officeTitle: sample.rawOffice,
        reason: 'contested_exceeds_magnitude',
        detail:
          'Multiple filers listed for a seat absent from the ballot; possible withdrawal — hold until clerk confirms.',
      });
      continue;
    }

    seatMeta.set(key, sample);
    for (const row of namedFilers) {
      if (row.candidateName === null) continue;
      filers.push({
        contestKey: key,
        officeTitle: canonicalOfficeTitle(row.seat, row.rawOffice),
        jurisdiction: row.place === 'county' ? row.county : row.place,
        seat: formatSeatLabel(row.seat),
        magnitude: 1,
        candidateName: row.candidateName,
        party: row.party,
        status: row.status,
      });
    }
  }

  const engine = deriveUnopposedBySetSubtraction({
    state: 'AR',
    policy: 'off_ballot_declared',
    snapshotDate: input.snapshotDate,
    finalDeadlineDate: input.finalDeadlineDate,
    electionDate: input.electionDate,
    sourceUrl: input.sourceUrl,
    statutoryBasis: 'Ark. Code § 7-5-207 (Unopposed Off-Ballot Declaration)',
    filers,
    contestedBallotKeys,
  });

  rejected.push(...engine.rejected);
  vacancies.push(...engine.vacancies);

  const builtRows: DirectoryRow[] = [];
  for (const winner of engine.winners) {
    // Locate canonical seat metadata by matching office/jurisdiction/seat
    const meta = [...seatMeta.values()].find(
      (m) =>
        canonicalOfficeTitle(m.seat, m.rawOffice) === winner.officeTitle &&
        (m.place === 'county' ? m.county : m.place) === winner.jurisdiction &&
        formatSeatLabel(m.seat) === winner.seat,
    );
    if (!meta || !winner.holder) continue;
    const isCounty = meta.place === 'county';
    const unitKind: DirectoryUnitKind = isCounty ? 'county' : 'municipality';
    const unitName = isCounty ? meta.county : meta.place;
    const unitCounty = isCounty ? null : meta.county;
    builtRows.push(
      directoryRow({
        directory: input.directory,
        unit: { state: 'AR', name: unitName, kind: unitKind, county: unitCounty },
        officeTitle: winner.officeTitle,
        seat: winner.seat,
        holder: winner.holder,
        party: winner.party,
        termStart: input.termStartDate,
        selection: 'elected',
        sourceUrl: input.sourceUrl,
        quote: winner.quote,
        readOn: input.readOn,
      }),
    );
  }

  const { rows: clean } = cleanRows(builtRows);
  const isTermActive = input.today >= input.termStartDate;

  return {
    activeRows: isTermActive ? clean : [],
    pendingTermStartRows: isTermActive ? [] : clean,
    vacancies,
    rejected,
  };
}

// --- Arkansas December Runoff Guard -------------------------------------------------------------

export type ArRunoffCandidateVotes = {
  readonly name: string;
  readonly votes: number;
};

export type ArRunoffRule = 'majority' | 'municipal_40_20';

export type ArRunoffEvaluation =
  | {
      readonly status: 'decided';
      readonly winner: string;
      readonly share: number;
      readonly lead: number;
    }
  | {
      readonly status: 'runoff_required';
      readonly topTwo: readonly [string, string];
      readonly leaderShare: number;
      readonly lead: number;
      readonly reason: string;
    }
  | {
      readonly status: 'invalid';
      readonly reason: string;
    };

/**
 * Evaluates whether an Arkansas November general election contest decided a winner outright or
 * triggered a December runoff (Ark. Code § 7-5-106).
 *
 * - `majority`: winner requires strictly more than 50% of votes cast.
 * - `municipal_40_20`: winner requires >50% OR at least 40% with at least a 20-percentage-point
 *   lead over the second-place finisher (applicable to qualifying municipal races).
 *
 * Prevents seating a November plurality leader when a December runoff is required.
 */
export function evaluateArGeneralRunoff(
  candidates: readonly ArRunoffCandidateVotes[],
  rule: ArRunoffRule = 'majority',
): ArRunoffEvaluation {
  const valid = candidates.filter(
    (c) => Number.isFinite(c.votes) && c.votes >= 0 && words(c.name) !== '',
  );
  const total = valid.reduce((sum, c) => sum + c.votes, 0);
  if (valid.length === 0 || total <= 0) {
    return { status: 'invalid', reason: 'No positive vote totals available.' };
  }
  const sorted = [...valid].sort((a, b) => b.votes - a.votes);
  const first = sorted[0];
  const second = sorted[1];
  if (!first) return { status: 'invalid', reason: 'No candidates present.' };
  if (!second) {
    return { status: 'decided', winner: words(first.name), share: 1, lead: 1 };
  }
  if (first.votes === second.votes) {
    return {
      status: 'runoff_required',
      topTwo: [words(first.name), words(second.name)],
      leaderShare: first.votes / total,
      lead: 0,
      reason: 'Top two candidates are tied; runoff required.',
    };
  }
  const share = first.votes / total;
  const secondShare = second.votes / total;
  const lead = share - secondShare;

  if (share > 0.5) {
    return { status: 'decided', winner: words(first.name), share, lead };
  }
  if (rule === 'municipal_40_20' && share >= 0.4 && lead >= 0.2) {
    return { status: 'decided', winner: words(first.name), share, lead };
  }
  return {
    status: 'runoff_required',
    topTwo: [words(first.name), words(second.name)],
    leaderShare: share,
    lead,
    reason:
      rule === 'municipal_40_20'
        ? 'Leader did not reach 50%+1 or 40% with a 20-point margin; December runoff required.'
        : 'No candidate reached a majority (>50%); December runoff required.',
  };
}

/** Preserves last-good directory rows whenever a live read fails, refuses, or yields zero rows. */
export function preserveLastGoodArRows(
  previousRows: readonly DirectoryRow[],
  latestRead: DirectoryRead,
): readonly DirectoryRow[] {
  if (latestRead.kind !== 'ok' || latestRead.rows.length === 0) {
    return previousRows;
  }
  return latestRead.rows;
}

/** Resolves an Arkansas open-filing row to its canonical template office title for stage wiring. */
export function arOpenFilingTitle(
  unitName: string,
  officeTitle: string,
  seat: string | null,
): string | null {
  const unit = words(unitName);
  const office = words(officeTitle);
  if (unit === '' || office === '') return null;
  if (unit.endsWith(' County')) {
    if (office === 'Justice of the Peace' && seat !== null) {
      return `${unit} Justice of the Peace, ${words(seat)}`;
    }
    if (
      office === 'County Judge' ||
      office === 'County Clerk' ||
      office === 'Sheriff' ||
      office === 'Tax Collector' ||
      office === 'Assessor' ||
      office === 'Treasurer' ||
      office === 'Coroner' ||
      office === 'Surveyor' ||
      office === 'Constable'
    ) {
      const short = office.replace(/^County\s+/u, '');
      return `${unit} ${short}`;
    }
    return null;
  }
  if (
    office === 'City Council' ||
    office === 'City Clerk' ||
    office === 'Recorder-Treasurer' ||
    office === 'City Treasurer' ||
    office === 'City Attorney'
  ) {
    return `${unit} ${office}`;
  }
  return null;
}

export type ReadArOpenFilingOptions = {
  readonly directory: string;
  readonly url: string;
  readonly pageKind: ArOpenFilingPageKind;
  readonly defaultCounty?: string | null;
  readonly electionDate: string;
  readonly snapshotDate: string;
  readonly finalDeadlineDate: string;
  readonly termStartDate: string;
  readonly needsSecondProof?: boolean;
  readonly ballotContests: readonly CertifiedArBallotContest[];
};

/**
 * Fetches one verified open-access Arkansas filing page through `ctx.fetcher`, refuses any
 * subscriber-only host without making a network request, parses seats, subtracts contested
 * ballots, and returns a `DirectoryRead` (active rows only once `ctx.today >= termStartDate`).
 */
export async function readArOpenFilingPage(
  ctx: RunContext,
  opts: ReadArOpenFilingOptions,
): Promise<DirectoryRead> {
  if (!isAllowedArOpenUrl(opts.url)) {
    return {
      kind: 'terms_refused',
      directory: opts.directory,
      sentence: 'Host is subscriber-only or outside the verified open Arkansas filing allowlist.',
    };
  }
  const fetched = await fetchBody(ctx, opts.url, {
    class: 'adapter',
    state: 'AR',
    maxBytes: MAX_BYTES,
  });
  if (fetched.kind !== 'ok') return readFailure(opts.directory, fetched);

  const rawText = Buffer.from(fetched.bytes).toString('utf8');
  const plainText = /<html|<body|<p\b|<div\b/iu.test(rawText)
    ? extractWordPressPostText(rawText)
    : rawText;
  const parsed = parseArOpenListText(opts.pageKind, plainText, {
    defaultCounty: opts.defaultCounty ?? null,
  });
  const derived = deriveArUnopposedWinners({
    directory: opts.directory,
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    pageKind: opts.pageKind,
    electionDate: opts.electionDate,
    snapshotDate: opts.snapshotDate,
    finalDeadlineDate: opts.finalDeadlineDate,
    termStartDate: opts.termStartDate,
    today: ctx.today,
    ...(opts.needsSecondProof === undefined ? {} : { needsSecondProof: opts.needsSecondProof }),
    parsedRows: parsed.rows,
    ballotContests: opts.ballotContests,
  });

  const { rows, droppedContact } = cleanRows(derived.activeRows);
  return {
    kind: 'ok',
    directory: opts.directory,
    rows,
    counts: countsOf(rows, 1, droppedContact + parsed.strippedPiiCount, parsed.unreadLines.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unreadLines,
  };
}

// --- Arkansas Campaign Accounts as Second Proof -------------------------------------------------

const GENERATIONAL_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu;

const AR_COUNTY_ONLY_ACCOUNT_KINDS: ReadonlySet<ArOfficeKind> = new Set([
  'county_judge',
  'county_clerk',
  'circuit_clerk',
  'sheriff',
  'collector',
  'assessor',
  'treasurer',
  'coroner',
  'surveyor',
  'jp',
  'constable',
]);

export type ArCampaignAccountRecord = {
  readonly filingYear: string;
  readonly candidateName: string;
  readonly party: string | null;
  readonly jurisdiction: string;
  readonly rawOffice: string;
  readonly district: string | null;
  readonly officeKind: ArOfficeKind | null;
  readonly seat: ArSeatDescriptor | null;
  /** True for municipal council accounts that carry no ward/position identifier. */
  readonly noWardSeat: boolean;
  /** True for constable accounts that carry no township/district identifier. */
  readonly noTownshipSeat: boolean;
};

export type ArCampaignAccountParseResult = {
  readonly totalRows: number;
  readonly yearRows: number;
  readonly records: readonly ArCampaignAccountRecord[];
  readonly skippedTerminated: number;
  readonly skippedNonLocal: number;
  readonly wardlessCouncilCount: number;
  readonly townshiplessConstableCount: number;
};

function normalizeArPersonName(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/[^a-z ]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function cleanAccountCandidateName(item: {
  readonly firstName?: string | null | undefined;
  readonly lastName?: string | null | undefined;
  readonly suffix?: string | null | undefined;
  readonly filerName?: string | null | undefined;
}): string | null {
  const first = words(item.firstName ?? '');
  const last = words(item.lastName ?? '');
  const rawSuffix = words(item.suffix ?? '');
  const suffix = GENERATIONAL_SUFFIX_RE.test(rawSuffix) ? rawSuffix : '';
  if (first !== '' && last !== '') {
    const assembled = [first, last, suffix].filter(Boolean).join(' ');
    const parsed = holderName(assembled);
    if (parsed !== null && parsed.first !== null && parsed.last !== null) {
      return parsed.full;
    }
  }
  const fallback = words(item.filerName ?? '');
  if (fallback === '' || containsPii(fallback) || looksPersonal(fallback)) return null;
  const commaParts = fallback.split(',').map((p) => words(p));
  if (commaParts.length >= 2 && commaParts[0] && commaParts[1]) {
    const rearranged = `${commaParts[1]} ${commaParts[0]}`;
    const parsed = holderName(rearranged);
    if (parsed !== null && parsed.first !== null && parsed.last !== null) {
      return parsed.full;
    }
  }
  return null;
}

const RawArAccountItemSchema = z.looseObject({
  filerName: z.string().nullable().optional(),
  firstName: z.string().nullable().optional(),
  lastName: z.string().nullable().optional(),
  suffix: z.string().nullable().optional(),
  office: z.string().nullable().optional(),
  officeDistrictName: z.string().nullable().optional(),
  jurisdictionName: z.string().nullable().optional(),
  politicalParty: z.string().nullable().optional(),
  filerStatus: z.string().nullable().optional(),
  filingYear: z.union([z.string(), z.number()]).nullable().optional(),
});

const RawArAccountPayloadSchema = z.looseObject({
  data: z.looseObject({
    items: z.array(RawArAccountItemSchema),
  }),
});

/**
 * Parses the Arkansas Secretary of State Ethics Disclosures `GetCandidateCommitteDetails` JSON
 * payload into strictly PII-free local candidate account records for a target filing year.
 *
 * Strips honorifics and stray non-generational suffix strings, discards financial/private columns,
 * and flags wardless municipal council accounts and township-less constable accounts so they never
 * invent a seat.
 */
export function parseArCampaignAccountsPayload(
  raw: unknown,
  opts?: { readonly filingYear?: string },
): ArCampaignAccountParseResult {
  const targetYear = opts?.filingYear ?? '2026';
  let parsedJson: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return {
        totalRows: 0,
        yearRows: 0,
        records: [],
        skippedTerminated: 0,
        skippedNonLocal: 0,
        wardlessCouncilCount: 0,
        townshiplessConstableCount: 0,
      };
    }
  }
  const validated = RawArAccountPayloadSchema.safeParse(parsedJson);
  if (!validated.success) {
    return {
      totalRows: 0,
      yearRows: 0,
      records: [],
      skippedTerminated: 0,
      skippedNonLocal: 0,
      wardlessCouncilCount: 0,
      townshiplessConstableCount: 0,
    };
  }

  const items = validated.data.data.items;
  const records: ArCampaignAccountRecord[] = [];
  let yearRows = 0;
  let skippedTerminated = 0;
  let skippedNonLocal = 0;
  let wardlessCouncilCount = 0;
  let townshiplessConstableCount = 0;

  for (const item of items) {
    const filingYear =
      item.filingYear === null || item.filingYear === undefined
        ? ''
        : String(item.filingYear).trim();
    if (filingYear !== targetYear) continue;
    yearRows += 1;

    const status = words(item.filerStatus ?? '');
    if (/^(?:terminated|inactive|withdrawn)$/iu.test(status)) {
      skippedTerminated += 1;
      continue;
    }

    const rawOffice = words(item.office ?? '');
    const jurisdiction = words(item.jurisdictionName ?? '');
    if (rawOffice === '' || jurisdiction === '' || NON_LOCAL_BALLOT_RE.test(rawOffice)) {
      skippedNonLocal += 1;
      continue;
    }
    if (/\bschool\s+board\b/iu.test(rawOffice)) {
      skippedNonLocal += 1;
      continue;
    }

    const candidateName = cleanAccountCandidateName(item);
    if (candidateName === null) continue;

    const district = item.officeDistrictName ? words(item.officeDistrictName) : null;
    const combinedOffice =
      district !== null && district !== '' ? `${rawOffice} ${district}` : rawOffice;
    const isCountyScope =
      /\b(?:county|justice\s+of\s+the\s+peace|constable|sheriff|assessor|coroner|collector|circuit\s+clerk)\b/iu.test(
        rawOffice,
      );
    const officeKind = normalizeArOfficeKind(
      combinedOffice,
      isCountyScope ? 'county' : 'municipality',
    );
    if (officeKind === null) {
      skippedNonLocal += 1;
      continue;
    }

    const seatNumbers = extractSeatNumbers(combinedOffice);
    const noWardSeat = officeKind === 'council' && seatNumbers.length === 0;
    const noTownshipSeat =
      officeKind === 'constable' &&
      seatNumbers.length === 0 &&
      (district === null || district === '');
    if (noWardSeat) wardlessCouncilCount += 1;
    if (noTownshipSeat) townshiplessConstableCount += 1;

    // Combined county offices (e.g. "County Clerk/County Circuit Clerk" or "County Collector/County Sheriff")
    // and standard county offices map to county scope; municipal offices carry their municipality name.
    const seat =
      !noWardSeat && !noTownshipSeat
        ? buildArSeatDescriptor({
            county: jurisdiction,
            place: AR_COUNTY_ONLY_ACCOUNT_KINDS.has(officeKind) ? 'county' : jurisdiction,
            rawOffice: combinedOffice,
          })
        : null;

    records.push({
      filingYear,
      candidateName,
      party: parsePartyCode(item.politicalParty),
      jurisdiction,
      rawOffice,
      district: district !== null && district !== '' ? district : null,
      officeKind,
      seat,
      noWardSeat,
      noTownshipSeat,
    });
  }

  return {
    totalRows: items.length,
    yearRows,
    records,
    skippedTerminated,
    skippedNonLocal,
    wardlessCouncilCount,
    townshiplessConstableCount,
  };
}

export type ArSecondProofRow = {
  readonly seat: ArSeatDescriptor;
  readonly candidateName: string;
  readonly sourceUrl: string;
  readonly sourceLabel: string;
};

export type ArAccountCorroborationResult = {
  /** Seats where a sole active campaign account AND an agreeing second source confirm the same person. */
  readonly corroborated: readonly {
    readonly seat: ArSeatDescriptor;
    readonly account: ArCampaignAccountRecord;
    readonly secondProof: ArSecondProofRow;
  }[];
  /**
   * Seats where only one active campaign account exists and the seat is absent from the ballot,
   * but NO second source has corroborated it yet. These are signals only — NEVER seated alone.
   */
  readonly uncorroboratedSignals: readonly {
    readonly seat: ArSeatDescriptor;
    readonly account: ArCampaignAccountRecord;
  }[];
  /** Seats skipped because they appeared on a contested ballot, had >1 active account, or are mayor/circuit clerk. */
  readonly excludedSeats: readonly {
    readonly canonicalKey: string;
    readonly reason:
      | 'mayor_on_ballot'
      | 'circuit_clerk_on_ballot'
      | 'present_on_ballot'
      | 'multiple_accounts'
      | 'second_proof_name_mismatch';
  }[];
};

/**
 * Evaluates Arkansas campaign accounts against certified ballot contests and an independent
 * second source (open filing list, county officer page, or county election notice).
 *
 * Enforces the safety rule that a single campaign account is a sign, never standalone proof:
 * uncorroborated single-account seats are returned strictly in `uncorroboratedSignals` and never
 * promoted to `corroborated`.
 */
export function corroborateArCampaignAccounts(input: {
  readonly accounts: readonly ArCampaignAccountRecord[];
  readonly secondProofRows: readonly ArSecondProofRow[];
  readonly ballotContests: readonly CertifiedArBallotContest[];
}): ArAccountCorroborationResult {
  const bySeat = new Map<string, ArCampaignAccountRecord[]>();
  for (const account of input.accounts) {
    if (account.seat === null || account.noWardSeat || account.noTownshipSeat) continue;
    const list = bySeat.get(account.seat.canonicalKey) ?? [];
    list.push(account);
    bySeat.set(account.seat.canonicalKey, list);
  }

  const proofBySeat = new Map<string, ArSecondProofRow[]>();
  for (const row of input.secondProofRows) {
    const list = proofBySeat.get(row.seat.canonicalKey) ?? [];
    list.push(row);
    proofBySeat.set(row.seat.canonicalKey, list);
  }

  const corroborated: {
    readonly seat: ArSeatDescriptor;
    readonly account: ArCampaignAccountRecord;
    readonly secondProof: ArSecondProofRow;
  }[] = [];
  const uncorroboratedSignals: {
    readonly seat: ArSeatDescriptor;
    readonly account: ArCampaignAccountRecord;
  }[] = [];
  const excludedSeats: {
    readonly canonicalKey: string;
    readonly reason:
      | 'mayor_on_ballot'
      | 'circuit_clerk_on_ballot'
      | 'present_on_ballot'
      | 'multiple_accounts'
      | 'second_proof_name_mismatch';
  }[] = [];

  for (const [key, group] of bySeat) {
    const sample = group[0];
    if (!sample?.seat) continue;
    const seat = sample.seat;

    if (seat.officeKind === 'mayor') {
      excludedSeats.push({ canonicalKey: key, reason: 'mayor_on_ballot' });
      continue;
    }
    if (seat.officeKind === 'circuit_clerk') {
      excludedSeats.push({ canonicalKey: key, reason: 'circuit_clerk_on_ballot' });
      continue;
    }
    if (arSeatMatchesBallot(seat, input.ballotContests)) {
      excludedSeats.push({ canonicalKey: key, reason: 'present_on_ballot' });
      continue;
    }

    const uniqueByPerson = new Map<string, ArCampaignAccountRecord>();
    for (const acc of group) {
      uniqueByPerson.set(normalizeArPersonName(acc.candidateName), acc);
    }
    if (uniqueByPerson.size !== 1) {
      excludedSeats.push({ canonicalKey: key, reason: 'multiple_accounts' });
      continue;
    }
    const [solePersonKey, soleAccount] = [...uniqueByPerson.entries()][0] ?? [];
    if (solePersonKey === undefined || soleAccount === undefined) continue;

    const proofs = proofBySeat.get(key) ?? [];
    if (proofs.length === 0) {
      uncorroboratedSignals.push({ seat, account: soleAccount });
      continue;
    }

    const matchingProof = proofs.find(
      (proof) => normalizeArPersonName(proof.candidateName) === solePersonKey,
    );
    if (matchingProof !== undefined) {
      corroborated.push({ seat, account: soleAccount, secondProof: matchingProof });
    } else {
      excludedSeats.push({ canonicalKey: key, reason: 'second_proof_name_mismatch' });
    }
  }

  return { corroborated, uncorroboratedSignals, excludedSeats };
}

/** Fetches the Arkansas Ethics Disclosures campaign account list through `ctx.fetcher`. */
export async function fetchArCampaignAccounts(
  ctx: RunContext,
  opts?: { readonly filingYear?: string; readonly pageSize?: number },
): Promise<ArCampaignAccountParseResult | null> {
  if (!isAllowedArOpenUrl(AR_CAMPAIGN_ACCOUNTS_URL)) return null;
  const body = Buffer.from(
    JSON.stringify({
      filerTypeCode: 'CAN',
      pageNumber: 1,
      pageSize: opts?.pageSize ?? 5000,
    }),
    'utf8',
  );
  const outcome = await ctx.fetcher.fetch({
    url: AR_CAMPAIGN_ACCOUNTS_URL,
    class: 'api',
    state: 'AR',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    maxBytes: 10_000_000,
  });
  if (outcome.kind !== 'ok') return null;
  const bytes = await ctx.bucket.getBytes(outcome.cacheKey);
  if (bytes === null) return null;
  return parseArCampaignAccountsPayload(Buffer.from(bytes).toString('utf8'), {
    ...(opts?.filingYear === undefined ? {} : { filingYear: opts.filingYear }),
  });
}

export {
  AR_COUNTY_NOTICE_URLS,
  AR_COUNTY_UNOPPOSED_NOTICES,
  arCountyUnopposedTitle,
  readArCountyUnopposedNotices,
} from './ar-county-unopposed-notices.ts';

const FAULKNER_PLACE_HEADER_RE =
  /^(?:CITY|TOWN)\s+OF\s+([A-Z][A-Za-z .'-]{1,40})$|^([A-Z][A-Za-z .'-]{1,40})\s+(?:CITY|TOWN)\s+OFFICES?$/iu;
const FAULKNER_VACANT_RE = /^(?:VACANT|NO\s+CANDIDATE(?:\s+FILED)?|NONE\s+FILED)$/iu;
const FAULKNER_OFFICE_SPLIT_RE =
  /^((?:Mayor|City\s+Council|Town\s+Council|Alderm\w+|Council\s+Member|Ward\s+\d+\s*,?\s*Pos(?:ition)?\.?\s*\d+|City\s+Clerk(?:\/Treasurer)?|Recorder(?:\/|-)Treasurer|City\s+Treasurer|City\s+Attorney|Town\s+Attorney)[^|\t]{0,45}?)(?:\s{2,}|\t|\s*[:|]\s*)(.+)$/iu;

export type ArFaulknerCandidateNoticeResult = {
  readonly rows: readonly ArParsedFilingRow[];
  readonly vacantSeats: readonly ArParsedFilingRow[];
  readonly strippedPiiCount: number;
  readonly unreadLines: readonly string[];
  readonly snapshotNote: string;
};

/**
 * Parses Faulkner County's two-column `Candidates.pdf` text layout where each municipal office
 * (including seats with zero filers printed as `VACANT`) appears on the left and candidates appear
 * on the right, with a second candidate standing on a continuation line without a repeated seat
 * label. Keeps `Recorder/Treasurer` as one combined office and emits `VACANT` rows as explicit
 * open-to-appointment (`No Candidate Filed`) rows rather than blank unknowns.
 */
export function parseArFaulknerCandidatesText(
  rawText: string,
  opts?: { readonly snapshotDate?: string },
): ArFaulknerCandidateNoticeResult {
  const rows: ArParsedFilingRow[] = [];
  const vacantSeats: ArParsedFilingRow[] = [];
  const unreadLines: string[] = [];
  let strippedPiiCount = 0;

  let currentPlace: string | null = null;
  let currentOffice: string | null = null;

  for (const rawLine of rawText.replace(/\r\n?/gu, '\n').split('\n')) {
    const { line, stripped } = scrubArLine(rawLine);
    strippedPiiCount += stripped;
    if (line === '') continue;

    // Preserve multi-space/tab column separator from rawLine before collapsing spaces inside cells.
    const rawScrubbed = scrubPiiText(rawLine).text.trim();
    if (/^(?:FAULKNER\s+COUNTY|CANDIDATE\s+LIST|OFFICE\s+CANDIDATE|PAGE\s+\d+)/iu.test(line)) {
      continue;
    }

    const placeHeader = FAULKNER_PLACE_HEADER_RE.exec(line);
    if (placeHeader !== null) {
      const placeName = words(placeHeader[1] ?? placeHeader[2] ?? '');
      if (placeName !== '') {
        currentPlace = placeName.toLowerCase().replace(/\b\w/gu, (c) => c.toUpperCase());
        currentOffice = null;
        continue;
      }
    }

    if (currentPlace === null) continue;

    const split = FAULKNER_OFFICE_SPLIT_RE.exec(rawScrubbed);
    if (split?.[1] !== undefined && split[2] !== undefined) {
      const officeCell = words(split[1]);
      const rightCell = words(split[2]);
      const seat = buildArSeatDescriptor({
        county: 'Faulkner',
        place: currentPlace,
        rawOffice: officeCell,
      });
      if (seat === null) {
        unreadLines.push(`${currentPlace}|${officeCell}`);
        currentOffice = null;
        continue;
      }
      currentOffice = officeCell;
      if (FAULKNER_VACANT_RE.test(rightCell)) {
        const vacantRow: ArParsedFilingRow = {
          county: 'Faulkner County',
          place: currentPlace,
          rawOffice: officeCell,
          candidateName: null,
          party: null,
          status: 'No Candidate Filed (open to appointment)',
          seat,
        };
        rows.push(vacantRow);
        vacantSeats.push(vacantRow);
        continue;
      }
      const cand = cleanArCandidateLine(rightCell);
      if (cand.isEmptySeat) {
        const vacantRow: ArParsedFilingRow = {
          county: 'Faulkner County',
          place: currentPlace,
          rawOffice: officeCell,
          candidateName: null,
          party: null,
          status: 'No Candidate Filed (open to appointment)',
          seat,
        };
        rows.push(vacantRow);
        vacantSeats.push(vacantRow);
      } else if (cand.name !== null) {
        rows.push({
          county: 'Faulkner County',
          place: currentPlace,
          rawOffice: officeCell,
          candidateName: cand.name,
          party: cand.party,
          status: cand.status,
          seat,
        });
      } else {
        unreadLines.push(`${currentPlace}|${officeCell}`);
      }
      continue;
    }

    // Continuation line: second (or additional) candidate standing under the active seat without a label.
    if (currentOffice !== null) {
      const cand = cleanArCandidateLine(line);
      if (cand.name !== null) {
        const seat = buildArSeatDescriptor({
          county: 'Faulkner',
          place: currentPlace,
          rawOffice: currentOffice,
        });
        if (seat !== null) {
          rows.push({
            county: 'Faulkner County',
            place: currentPlace,
            rawOffice: currentOffice,
            candidateName: cand.name,
            party: cand.party,
            status: cand.status,
            seat,
          });
          continue;
        }
      }
    }

    unreadLines.push(`${currentPlace}|${line}`);
  }

  const snap = opts?.snapshotDate ?? '2026-09';
  return {
    rows,
    vacantSeats,
    strippedPiiCount,
    unreadLines: withoutContact(unreadLines),
    snapshotNote: `Faulkner County candidate notice (${snap}): VACANT seats indicate no candidate filed and are open to council appointment following term start.`,
  };
}

export type VerifiedVacancyCoverageSummary = {
  readonly totalSeats: number;
  readonly namedSeats: number;
  readonly verifiedVacantSeats: number;
  /** Coverage percent counting ONLY seats with a named sitting holder. */
  readonly namedPct: number;
  /** Answered percent counting named holders PLUS verified Position Vacant records with paper provenance. */
  readonly answeredWithVacantPct: number;
};

/**
 * Computes transparent coverage percentages both WITH and WITHOUT verified `Position Vacant`
 * seats so vacant answers are never conflated with named holders.
 */
export function summarizeVerifiedVacancyCoverage(input: {
  readonly totalSeats: number;
  readonly namedSeats: number;
  readonly verifiedVacantSeats: number;
}): VerifiedVacancyCoverageSummary {
  const total = Math.max(0, input.totalSeats);
  const named = Math.max(0, Math.min(total, input.namedSeats));
  const vacant = Math.max(0, Math.min(total - named, input.verifiedVacantSeats));
  const namedPct = total === 0 ? 0 : Math.round((named / total) * 1000) / 10;
  const answeredWithVacantPct =
    total === 0 ? 0 : Math.round(((named + vacant) / total) * 1000) / 10;
  return {
    totalSeats: total,
    namedSeats: named,
    verifiedVacantSeats: vacant,
    namedPct,
    answeredWithVacantPct,
  };
}
