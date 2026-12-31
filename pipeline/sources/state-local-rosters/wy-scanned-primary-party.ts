// Scanned August 18, 2026 Wyoming county primary election summary readers for precinct
// committeemen and committeewomen (W.S. 22-4-101(b), (e); two-year term starting the first
// Monday in January following the primary: 2027-01-04 through 2029-01-01):
// 1. Albany County — Official 2026 Primary Election Summary PDF (scan)
// 2. Fremont County — Official 2026 Primary Results Abstract PDF (scan)
// 3. Washakie County — Official 2026 Primary Results Summary PDF (scan)
// 4. Hot Springs County — Official 2026 Primary Election Summary PDF (scan)
// 5. Weston County — Official 2026 Primary Precinct Results PDF (sideways-table scan)
//
// Big Horn County is explicitly excluded: its published copyright notice at
// https://www.bighorncountywy.gov/privacy-policy bars reproduction without prior written
// permission (recorded as refused in data/crawl-registries/terms-decisions.yaml).
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  finalizePartyRead,
  partyPersonId,
  pdfPagesToLines,
  pickDeterministicWinners,
  streamDocumentBytes,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItemsReader } from './va.ts';
import { ocrScannedCertificatePdf } from './ct-town-committee-certificates.ts';

export const SOURCE_IDS = [
  'wy-albany-precinct-committee',
  'wy-fremont-precinct-committee',
  'wy-washakie-precinct-committee',
  'wy-hot-springs-precinct-committee',
  'wy-weston-precinct-committee',
] as const;

/** Wyoming counties excluded from automated primary scan collection on published terms grounds. */
export const WY_TERMS_REFUSED_COUNTIES = ['Big Horn'] as const;

const ALBANY_URL = 'https://www.albanycountywy.gov/DocumentCenter/View/8370';
const FREMONT_URL =
  'https://fremontcountywy.gov/Government/Clerk/Elections/2026%20Election%20Results/Primary/2026%20Official%20Primary%20Results.pdf';
const WASHAKIE_URL = 'https://www.washakiecountywy.gov/DocumentCenter/View/605';
const HOT_SPRINGS_URL =
  'https://hscounty.com/component/edocman/2026-hot-springs-co-primary-election-official-results/viewdocument/1373?Itemid=';
const WESTON_URL =
  'https://www.westongov.com/wp-content/uploads/2026/08/2026-Official-Primary-Precinct-Results.pdf';

const WY_FIELDS = [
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

export const WY_ALBANY_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WY',
  name: 'Albany County Precinct Committee Members Elected August 18, 2026',
  publisher: 'Albany County Clerk',
  url: ALBANY_URL,
  hosts: ['www.albanycountywy.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...WY_FIELDS],
  notes:
    'Official Albany County Clerk August 18, 2026 Primary Election Summary PDF (image scan; requires OCR text layer). Emits deterministic top-N Republican and Democratic Precinct Committeeman and Committeewoman winners for the 2027-2029 term (W.S. 22-4-101(e)), skips Candidate Withdrew stamps, and drops all contact PII.',
};

export const WY_FREMONT_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'WY',
  name: 'Fremont County Precinct Committee Members Elected August 18, 2026',
  publisher: 'Fremont County Clerk',
  url: FREMONT_URL,
  hosts: ['fremontcountywy.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...WY_FIELDS],
  notes:
    'Official Fremont County Clerk August 18, 2026 Primary Official Abstract PDF (image scan; requires OCR text layer). Emits deterministic top-N Republican and Democratic Precinct Committeeman and Committeewoman winners for the 2027-2029 term (W.S. 22-4-101(e)), strictly outvoting write-in totals with zero contact PII.',
};

export const WY_WASHAKIE_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'WY',
  name: 'Washakie County Precinct Committee Members Elected August 18, 2026',
  publisher: 'Washakie County Clerk',
  url: WASHAKIE_URL,
  hosts: ['www.washakiecountywy.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...WY_FIELDS],
  notes:
    'Official Washakie County Clerk August 18, 2026 Primary Election Official Results PDF (image scan; requires OCR text layer). Emits deterministic top-N Republican and Democratic Precinct Committeeman and Committeewoman winners for the 2027-2029 term (W.S. 22-4-101(e)); zero contact PII.',
};

export const WY_HOT_SPRINGS_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'WY',
  name: 'Hot Springs County Precinct Committee Members Elected August 18, 2026',
  publisher: 'Hot Springs County Clerk',
  url: HOT_SPRINGS_URL,
  hosts: ['hscounty.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...WY_FIELDS],
  notes:
    'Official Hot Springs County Clerk August 18, 2026 Primary Election Official Results PDF (image scan; requires OCR text layer). Emits deterministic top-N Republican and Democratic PCM/PCW winners for the 2027-2029 term (W.S. 22-4-101(e)); zero contact PII.',
};

export const WY_WESTON_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'WY',
  name: 'Weston County Precinct Committee Members Elected August 18, 2026',
  publisher: 'Weston County Clerk',
  url: WESTON_URL,
  hosts: ['www.westongov.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...WY_FIELDS],
  notes:
    'Official Weston County Clerk August 18, 2026 Primary Precinct Results PDF (rotated-column image scan; requires vision/OCR table extraction). Emits deterministic top-N Republican and Democratic Precinct Committeeman and Committeewoman winners for the 2027-2029 term (W.S. 22-4-101(e)); zero contact PII.',
};

export const WY_SCANNED_PRIMARY_PARTY_SOURCES: readonly DirectorySource[] = [
  WY_ALBANY_PRECINCT_COMMITTEE,
  WY_FREMONT_PRECINCT_COMMITTEE,
  WY_WASHAKIE_PRECINCT_COMMITTEE,
  WY_HOT_SPRINGS_PRECINCT_COMMITTEE,
  WY_WESTON_PRECINCT_COMMITTEE,
] as const;

export type OcrLinesReader = (bytes: Uint8Array) => Promise<readonly string[]>;

type PartyCode = 'democratic' | 'republican';

type WyCountyParseConfig = {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly headingRe: RegExp;
  readonly allowPrecinctSummaryHeader?: boolean;
};

const COUNTY_CONFIGS: Readonly<Record<(typeof SOURCE_IDS)[number], WyCountyParseConfig>> = {
  'wy-albany-precinct-committee': {
    key: 'wy-albany-precinct-committee',
    county: 'Albany',
    headingRe: /^(REP|DEM)\s+PRECINCT\s+COMMITTEE(MAN|WOMAN)\s+([0-9]+-[0-9]+)/iu,
  },
  'wy-fremont-precinct-committee': {
    key: 'wy-fremont-precinct-committee',
    county: 'Fremont',
    headingRe: /^(REP|DEM)\s+PCT\s+C([MW])\s+([0-9]+-[0-9]+)/iu,
  },
  'wy-washakie-precinct-committee': {
    key: 'wy-washakie-precinct-committee',
    county: 'Washakie',
    headingRe: /^(REP|DEM)\s+PRECINCT\s+COMMITTEE(MAN|WOMAN)\s+([0-9]+-[0-9]+)/iu,
  },
  'wy-hot-springs-precinct-committee': {
    key: 'wy-hot-springs-precinct-committee',
    county: 'Hot Springs',
    headingRe: /^(REP|DEM)\s+PC([MW])\s+([0-9]+-[0-9]+)/iu,
  },
  'wy-weston-precinct-committee': {
    key: 'wy-weston-precinct-committee',
    county: 'Weston',
    headingRe:
      /^(REP|DEM)\s+PCT\s+COMMITTEE(MAN|WOMAN)(?:\s+(?:REPUBLICAN|DEMOCRATIC))?\s+([0-9]+-[0-9]+)/iu,
    allowPrecinctSummaryHeader: true,
  },
};

// W.S. 22-4-101(e): two-year term starting the first Monday in January following the primary
// (2027-01-04 through 2029-01-01).
export function wyScannedPrimaryPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-25' && day < '2029-01-02';
}

const NON_PARTY_CONTEST_RE =
  /\b(?:COUNCIL|MAYOR|TRUSTEE|DIRECTOR|COMMISSIONER|SHERIFF|ASSESSOR|CORONER|TREASURER|CLERK|ATTORNEY|MAGISTRATE|SENATOR|GOVERNOR|REPRESENTATIVE|AUDITOR)\b/iu;

const WRITE_IN_TOTALS_RE = /^W[a-z]{2,6}[- ]?[iIl]{1,2}n\s+Tota\w*\s+([\d,]+)(?:\s+[\d.,]+%?)?/iu;
const WRITE_IN_LABEL_RE = /^(?:W[a-z]{2,6}[- ]?[iIl]{0,2}n\s+Tota|Write-?In\b|Not Assigned\b)/iu;
const CHROME_LINE_RE =
  /^(?:Overvotes|Undervotes|Jndervotes|TOTAL\b|===|Summary\b|OFFICIAL\b|Election Summary|August\s+18|WY\s+|HOT SPRINGS|PRIMARY\b|County-|Fremont\b|2026\s+Primary|2026\s*-\s*Primary|Page\s+\d+|Statistics\b|Ballots Cast|Registered Voters|Voter Turnout|Precincts Complete|Custom Table Report)/iu;

export function parseWyScannedPrimaryLines(
  lines: readonly string[],
  config: WyCountyParseConfig,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: config.key, url: sourceUrl } as const;
  if (!wyScannedPrimaryPeriod(day) || !lines.length) return invalid;

  const head = lines.slice(0, 40).join(' ');
  const hasOfficial =
    /OFFICIAL\s+RESULTS/iu.test(head) ||
    (config.allowPrecinctSummaryHeader === true &&
      /2026\s*-\s*Primary\s+Election\s+Precinct\s+Summary/iu.test(head));
  if (
    !hasOfficial ||
    /UNOFFICIAL/iu.test(head) ||
    !/August\s+18,\s*2026/iu.test(head) ||
    !new RegExp(config.county, 'iu').test(head)
  ) {
    return invalid;
  }

  let curParty: PartyCode | null = null;
  let curOffice: string | null = null;
  let curSeat: string | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteIns = 0;
  let curIncomplete = false;
  let vacant = 0;

  const winners: {
    readonly party: PartyCode;
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!curParty || !curOffice || !curSeat) return;
    const picked = curIncomplete
      ? []
      : pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({
        party: curParty,
        officeTitle: curOffice,
        seat: curSeat,
        rawTitle: curTitle,
        winner: w,
      });
    }
    curParty = null;
    curOffice = null;
    curSeat = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
    curIncomplete = false;
  };

  for (const raw of lines) {
    const line = words(raw).replace(/^[.,:;\s-]+/u, '');
    if (!line) continue;

    const hm = config.headingRe.exec(line);
    if (hm?.[1] && hm[2] && hm[3]) {
      flush();
      curParty = /^DEM/iu.test(hm[1]) ? 'democratic' : 'republican';
      curOffice = /W/iu.test(hm[2]) ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      curSeat = `Precinct ${hm[3].replace(/\s+/gu, '-')}`;
      curTitle = line;
      continue;
    }

    if (
      (/^(?:REP|DEM|LIB|CONST|NONPARTISAN)\s+/iu.test(line) && !/Ballots Cast/iu.test(line)) ||
      NON_PARTY_CONTEST_RE.test(line)
    ) {
      flush();
      continue;
    }

    if (!curSeat) continue;

    const vf = /^Vote\s+For\s*(\d+)/iu.exec(line);
    if (vf?.[1]) {
      curVoteFor = Number(vf[1]);
      continue;
    }

    if (
      /^(?:Contest Totals|Total Votes Cast|Precincts Reporting|Precinets Reporting)/iu.test(line)
    ) {
      flush();
      continue;
    }

    if (/Candidate\s+Withdrew/iu.test(line)) {
      continue;
    }

    const wi = WRITE_IN_TOTALS_RE.exec(line);
    if (wi?.[1]) {
      curWriteIns = Math.max(curWriteIns, Number(wi[1].replaceAll(',', '')));
      continue;
    }
    if (WRITE_IN_LABEL_RE.test(line) || CHROME_LINE_RE.test(line)) {
      continue;
    }

    // Require both integer vote count and percentage (tolerating trailing handwritten clerk marks)
    // so scrambled horizontal OCR from rotated table layouts never matches stray column numbers.
    const cm = /^(.+?)\s+([\d,]+)\s+\d+[.,]\d+%.*$/u.exec(line);
    if (cm?.[1] && cm[2]) {
      const nameRaw = words(cm[1]);
      const votes = Number(cm[2].replaceAll(',', ''));
      const holder = cleanPartyHolder(nameRaw);
      if (holder) {
        curTallies.push({ holder, votes, rawName: nameRaw });
      }
      continue;
    }

    // If a non-withdrawn candidate line has a percentage but OCR dropped its integer vote count,
    // mark the contest incomplete so we never emit an unverified winner or runner-up.
    const missingVotes = /^(.+?)\s+\d+[.,]\d+%.*$/u.exec(line);
    if (missingVotes?.[1] && cleanPartyHolder(words(missingVotes[1]))) {
      curIncomplete = true;
    }
  }
  flush();

  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const w of winners) {
    const k = `${w.party}|${partyPersonId(w.winner.holder)}`;
    if (seen.has(k)) dups.add(k);
    seen.add(k);
  }

  const rows: DirectoryRow[] = [];
  for (const w of winners) {
    if (dups.has(`${w.party}|${partyPersonId(w.winner.holder)}`)) continue;
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: config.key,
      unit: {
        state: 'WY',
        kind: null,
        name: `${config.county} County ${partyLabel} Party`,
        county: `${config.county} County`,
      },
      officeTitle: w.officeTitle,
      bodyName: `${config.county} County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2027-01-04',
      termEnd: '2029-01-01',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: [`${config.county} County Clerk`, w.rawTitle, w.winner.holder.full].join(PARTY_SEP),
      readOn: day,
      asOf: '2026-08-18',
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }

  const sorted = [...rows].sort((a, b) => {
    const ka = `${a.unit.name}|${a.seat ?? ''}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`;
    const kb = `${b.unit.name}|${b.seat ?? ''}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return finalizePartyRead(config.key, sourceUrl, sorted, vacant);
}

export function parseAlbanyWyPrimaryLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseWyScannedPrimaryLines(
    lines,
    COUNTY_CONFIGS['wy-albany-precinct-committee'],
    sourceUrl,
    day,
  );
}

export function parseFremontWyPrimaryLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseWyScannedPrimaryLines(
    lines,
    COUNTY_CONFIGS['wy-fremont-precinct-committee'],
    sourceUrl,
    day,
  );
}

export function parseWashakieWyPrimaryLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseWyScannedPrimaryLines(
    lines,
    COUNTY_CONFIGS['wy-washakie-precinct-committee'],
    sourceUrl,
    day,
  );
}

export function parseHotSpringsWyPrimaryLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseWyScannedPrimaryLines(
    lines,
    COUNTY_CONFIGS['wy-hot-springs-precinct-committee'],
    sourceUrl,
    day,
  );
}

export function parseWestonWyPrimaryLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseWyScannedPrimaryLines(
    lines,
    COUNTY_CONFIGS['wy-weston-precinct-committee'],
    sourceUrl,
    day,
  );
}

async function readWyScannedCounty(
  ctx: RunContext,
  key: (typeof SOURCE_IDS)[number],
  url: string,
  deps: { readonly ocrLines?: OcrLinesReader; readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  if (!wyScannedPrimaryPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url };
  }
  const streamed = await streamDocumentBytes(ctx, key, 'WY', url, 15_000_000);
  if (!streamed.ok) return streamed.read;
  if (Buffer.from(streamed.bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
    return { kind: 'format', directory: key, url };
  }
  let lines: readonly string[];
  try {
    if (deps.ocrLines) {
      lines = await deps.ocrLines(streamed.bytes);
    } else {
      const pages = await (deps.pdfItems ?? pdfItems)(streamed.bytes);
      lines = pdfPagesToLines(pages);
      if (lines.length === 0 && deps.pdfItems === undefined) {
        const ocr = await ocrScannedCertificatePdf(streamed.bytes, undefined);
        if (ocr !== null) lines = ocr;
      }
    }
  } catch {
    return { kind: 'format', directory: key, url };
  }
  return parseWyScannedPrimaryLines(lines, COUNTY_CONFIGS[key], url, ctx.today);
}

export async function readWyAlbanyPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly ocrLines?: OcrLinesReader; readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  return readWyScannedCounty(ctx, SOURCE_IDS[0], ALBANY_URL, deps);
}

export async function readWyFremontPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly ocrLines?: OcrLinesReader; readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  return readWyScannedCounty(ctx, SOURCE_IDS[1], FREMONT_URL, deps);
}

export async function readWyWashakiePrecinctCommittee(
  ctx: RunContext,
  deps: { readonly ocrLines?: OcrLinesReader; readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  return readWyScannedCounty(ctx, SOURCE_IDS[2], WASHAKIE_URL, deps);
}

export async function readWyHotSpringsPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly ocrLines?: OcrLinesReader; readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  return readWyScannedCounty(ctx, SOURCE_IDS[3], HOT_SPRINGS_URL, deps);
}

export async function readWyWestonPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly ocrLines?: OcrLinesReader; readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  return readWyScannedCounty(ctx, SOURCE_IDS[4], WESTON_URL, deps);
}
