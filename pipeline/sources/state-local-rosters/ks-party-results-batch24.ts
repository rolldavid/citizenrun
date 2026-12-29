// Official certified August 4, 2026 Kansas Primary precinct committee results PDFs across seven
// Kansas counties (K.S.A. 25-3801, 2026-2028 term; K.S.A. 25-213(d) five-vote write-in rule):
// 1. Lyon County, KS — Final Precinct Committee Results Electionware PDF
// 2. Pawnee County, KS — 2026 Primary Official Results Summary Electionware PDF
// 3. Geary County, KS — Official Results Primary 2026 Electionware PDF
// 4. Seward County, KS — 2026 Primary Election Summary Official Canvass (two-column Unisyn PDF)
// 5. Wabaunsee County, KS — 2026 Primary Final Official Results (two-column Unisyn PDF)
// 6. Rice County, KS — August 4, 2026 Primary Election Summary Report (Dominion RTR PDF)
// 7. Cloud County, KS — 2026 Primary Official Results Summary Report PDF
//
// Zero personal contact fields exist in official county election result PDFs. Rejects unofficial
// and pre-2026 files; enforces K.S.A. 25-213(d) (>=5 votes for named write-in winners).
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanPartyHolder,
  isNoCandidateLabel,
  isWriteInLabel,
  parseClarityUsDate,
  partyPersonId,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './clarity-party-shared.ts';
import type { CandidateTally } from './clarity-party-shared.ts';
import { pdfPagesToLines } from './county-primary-party-batch20.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = [
  'ks-lyon-precinct-committee',
  'ks-pawnee-precinct-committee',
  'ks-geary-precinct-committee',
  'ks-seward-precinct-committee',
  'ks-wabaunsee-precinct-committee',
  'ks-rice-precinct-committee',
  'ks-cloud-precinct-committee',
] as const;

export type KsResultsBatch24Key = (typeof SOURCE_IDS)[number];

const MAX_PDF_BYTES = 12_000_000;
const SEP = ' … ';
const KS_WRITE_IN_MIN_VOTES = 5;

const FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

const LYON_URL = 'https://www.lyoncountyks.gov/DocumentCenter/View/2359';
const PAWNEE_URL =
  'https://www.pawneecountykansas.com/DocumentCenter/View/2124/2026-Primary-Official-Results-Summary';
const GEARY_URL = 'https://www.gearycounty.gov/DocumentCenter/View/3135';
const SEWARD_URL = 'https://sewardcountyks.org/DocumentCenter/View/6273';
const WABAUNSEE_URL = 'https://www.wbcounty.org/DocumentCenter/View/963';
const RICE_URL = 'https://www.ricecounty.us/News/ElectionSummaryReportRPT-AugPrimary2026.pdf';
const CLOUD_URL =
  'https://cloudcountyks.org/Document%20Center/Elected/Clerk/Election%20Office/2026%20Election%20Info/26%20Primary%20Info/2026%20Primary%20Results.pdf';

export const KS_LYON_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'KS',
  name: 'Lyon County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Lyon County Clerk',
  url: LYON_URL,
  hosts: ['www.lyoncountyks.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Final Precinct Committee Results Electionware PDF for the August 4, 2026 Kansas Primary in Lyon County (K.S.A. 25-3801, 2026-2028 term). Applies K.S.A. 25-213(d) five-vote write-in rule; zero personal contact fields.',
};

export const KS_PAWNEE_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'KS',
  name: 'Pawnee County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Pawnee County Clerk',
  url: PAWNEE_URL,
  hosts: ['www.pawneecountykansas.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official August 4, 2026 Primary Election Results Summary Electionware PDF for Pawnee County, KS (K.S.A. 25-3801, 2026-2028 term). Applies K.S.A. 25-213(d) five-vote write-in rule; zero personal contact fields.',
};

export const KS_GEARY_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'KS',
  name: 'Geary County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Geary County Clerk',
  url: GEARY_URL,
  hosts: ['www.gearycounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Results Group Detail Electionware PDF for the August 4, 2026 Kansas Primary in Geary County (K.S.A. 25-3801, 2026-2028 term). Emits deterministic ballot winners strictly outvoting write-ins; zero personal contact fields.',
};

export const KS_SEWARD_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'KS',
  name: 'Seward County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Seward County Clerk',
  url: SEWARD_URL,
  hosts: ['sewardcountyks.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Canvass Election Summary Report two-column PDF for the August 4, 2026 Kansas Primary in Seward County (K.S.A. 25-3801, 2026-2028 term). Emits deterministic ballot winners strictly outvoting write-ins; zero personal contact fields.',
};

export const KS_WABAUNSEE_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'KS',
  name: 'Wabaunsee County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Wabaunsee County Clerk',
  url: WABAUNSEE_URL,
  hosts: ['www.wbcounty.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Final Official Results two-column Election Summary Report PDF for the August 4, 2026 Kansas Primary in Wabaunsee County (K.S.A. 25-3801, 2026-2028 term). Emits deterministic ballot winners strictly outvoting write-ins; zero personal contact fields.',
};

export const KS_RICE_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'KS',
  name: 'Rice County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Rice County Clerk',
  url: RICE_URL,
  hosts: ['www.ricecounty.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official August 4, 2026 Closed Primary Election Summary Report PDF for Rice County, KS (K.S.A. 25-3801, 2026-2028 term). Emits deterministic ballot winners strictly outvoting unresolved write-ins; zero personal contact fields.',
};

export const KS_CLOUD_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[6],
  state: 'KS',
  name: 'Cloud County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Cloud County Clerk',
  url: CLOUD_URL,
  hosts: ['cloudcountyks.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official August 4, 2026 Primary Election Results Summary Report PDF for Cloud County, KS (K.S.A. 25-3801, 2026-2028 term). Applies K.S.A. 25-213(d) five-vote write-in rule; zero personal contact fields.',
};

export const KS_RESULTS_BATCH24_SOURCES: readonly DirectorySource[] = [
  KS_LYON_PRECINCT_COMMITTEE,
  KS_PAWNEE_PRECINCT_COMMITTEE,
  KS_GEARY_PRECINCT_COMMITTEE,
  KS_SEWARD_PRECINCT_COMMITTEE,
  KS_WABAUNSEE_PRECINCT_COMMITTEE,
  KS_RICE_PRECINCT_COMMITTEE,
  KS_CLOUD_PRECINCT_COMMITTEE,
] as const;

export function ksResultsBatch24Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-05' && day < '2028-09-01';
}

type PartyKind = 'democratic' | 'republican';

type WinnerRecord = {
  readonly party: PartyKind;
  readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman';
  readonly seat: string;
  readonly rawTitle: string;
  readonly winner: CandidateTally;
};

function parseIntVotes(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function finalizeWinners(input: {
  readonly key: KsResultsBatch24Key;
  readonly county: string;
  readonly sourceUrl: string;
  readonly day: string;
  readonly asOf: string;
  readonly winners: readonly WinnerRecord[];
  readonly vacant: number;
}): DirectoryRead {
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  for (const w of input.winners) {
    const dedupe = `${w.party}|${w.role}|${w.seat.toLowerCase()}|${partyPersonId(w.winner.holder)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: input.key,
      unit: {
        state: 'KS',
        kind: null,
        name: `${input.county} County ${partyLabel} Party`,
        county: `${input.county} County`,
      },
      officeTitle: `${partyLabel} ${w.role}`,
      bodyName: `${input.county} County ${partyLabel} Party Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      role: w.role,
      party: w.party,
      selection: 'elected',
      termStart: '2026-08-05',
      termEnd: '2028-08-02',
      asOf: input.asOf,
      bodyPage: input.sourceUrl,
      sourceUrl: input.sourceUrl,
      quote: [
        `${input.county} County Clerk`,
        w.rawTitle,
        `${w.winner.holder.full} (${String(w.winner.votes)} votes)`,
      ].join(SEP),
      readOn: input.day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  const clean = cleanRows(rows);
  if (clean.rows.length === 0) {
    return { kind: 'format', directory: input.key, url: input.sourceUrl };
  }
  clean.rows.sort((a, b) =>
    byteOrder(
      `${a.party ?? ''}|${a.seat ?? ''}|${a.role ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.party ?? ''}|${b.seat ?? ''}|${b.role ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  const unreadLines =
    input.vacant > 0 ? [`${String(input.vacant)} contests had no deterministic ballot winner`] : [];
  return {
    kind: 'ok',
    directory: input.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

/** Splits a two-column PDF page at `splitX` and returns left-column lines then right-column lines. */
export function pdfTwoColumnLines(
  pages: readonly (readonly PdfItem[])[],
  splitX: number = 305,
): string[] {
  const out: string[] = [];
  for (const page of pages) {
    const left = page.filter((i) => i.x < splitX);
    const right = page.filter((i) => i.x >= splitX);
    out.push(...pdfPagesToLines([left]), ...pdfPagesToLines([right]));
  }
  return out;
}

// --- 1-3. Electionware Official 2026 Primary PDFs: Lyon, Pawnee, Geary ---

type ElectionwareSpec = {
  readonly key: KsResultsBatch24Key;
  readonly county: string;
  readonly headingParse: (line: string) => {
    readonly party: PartyKind;
    readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman';
    readonly seat: string;
  } | null;
  readonly multiColVotes: boolean;
  readonly namedWriteIns: boolean;
};

function parseKsElectionwareBatch24(
  spec: ElectionwareSpec,
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: spec.key, url: sourceUrl } as const;
  if (!ksResultsBatch24Period(day)) return invalid;
  const head = lines.slice(0, 25).join(' ');
  if (
    !/OFFICIAL/iu.test(head) ||
    /UNOFFICIAL/iu.test(head) ||
    !/August\s+0?4,\s*2026/iu.test(head) ||
    !new RegExp(spec.county, 'iu').test(head)
  ) {
    return invalid;
  }
  const stampMatch = /Election Summary\s*-\s*(\d{1,2}\/\d{1,2}\/2026)/iu.exec(lines.join(' '));
  const asOf = (stampMatch?.[1] ? parseClarityUsDate(stampMatch[1]) : null) ?? '2026-08-04';

  let cur: {
    readonly party: PartyKind;
    readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman';
    readonly seat: string;
    readonly rawTitle: string;
    readonly ballotTallies: CandidateTally[];
    readonly namedWriteIns: CandidateTally[];
    namedWriteInSum: number;
    writeInTotals: number;
    notAssigned: number;
  } | null = null;
  const winners: WinnerRecord[] = [];
  let vacant = 0;

  const flush = (): void => {
    if (!cur) return;
    // Unresolved write-ins = Not Assigned + any write-in total above named write-in rows.
    const unresolvedWriteIns = spec.namedWriteIns
      ? Math.max(cur.notAssigned, cur.writeInTotals - cur.namedWriteInSum)
      : cur.writeInTotals;
    const qualifyingWriteIns = spec.namedWriteIns
      ? cur.namedWriteIns.filter((w) => w.votes >= KS_WRITE_IN_MIN_VOTES)
      : [];
    const pool = [...cur.ballotTallies, ...qualifyingWriteIns];
    const picked = pickDeterministicWinners(pool, 1, Math.max(0, unresolvedWriteIns));
    if (picked.length === 0) {
      vacant++;
    } else {
      for (const w of picked) {
        winners.push({
          party: cur.party,
          role: cur.role,
          seat: cur.seat,
          rawTitle: cur.rawTitle,
          winner: w,
        });
      }
    }
    cur = null;
  };

  for (const line of lines) {
    const parsed = spec.headingParse(line);
    if (parsed) {
      flush();
      cur = {
        ...parsed,
        rawTitle: line,
        ballotTallies: [],
        namedWriteIns: [],
        namedWriteInSum: 0,
        writeInTotals: 0,
        notAssigned: 0,
      };
      continue;
    }
    if (
      /^(?:DEM|REP|LIB)\s+(?:For\s+|US\s|Governor|Secretary|Attorney|State|County)/iu.test(line)
    ) {
      flush();
      continue;
    }
    if (!cur) continue;
    if (/^Total Votes Cast|^Contest Totals/iu.test(line)) {
      flush();
      continue;
    }
    const wiTot = /^Write-In Totals\s+([\d,]+)/iu.exec(line);
    if (wiTot?.[1]) {
      cur.writeInTotals = parseIntVotes(wiTot[1]);
      continue;
    }
    const naMatch = /^Not Assigned\s+([\d,]+)/iu.exec(line);
    if (naMatch?.[1]) {
      cur.notAssigned = parseIntVotes(naMatch[1]);
      continue;
    }
    const namedWi = /^Write-In:\s*(.+?)\s+([\d,]+)(?:\s+[\d,]+)*$/iu.exec(line);
    if (namedWi?.[1] && namedWi[2]) {
      const rawName = words(namedWi[1]);
      const votes = parseIntVotes(namedWi[2]);
      if (/Not a Valid Candidate|Scattered|Invalid|Unqualified/iu.test(rawName)) {
        cur.namedWriteInSum += votes;
        continue;
      }
      if (spec.namedWriteIns) {
        cur.namedWriteInSum += votes;
        const holder = cleanPartyHolder(rawName);
        if (holder && votes > 0) {
          cur.namedWriteIns.push({ holder, votes, rawName });
        }
      }
      continue;
    }
    if (
      /^(?:Vote For|TOTAL|Election|Day |Advance|Provisional|Overvotes|Undervotes|Precincts|Summary Results|Primary Election|August 4|OFFICIAL|Report generated|Statistics|Registered|Ballots|Voter Turnout|Page )/iu.test(
        line,
      )
    ) {
      continue;
    }
    const candMatch = spec.multiColVotes
      ? /^(.+?)\s+([\d,]+)(?:\s+[\d,]+){2,}$/u.exec(line)
      : /^(.+?)\s+([\d,]+)$/u.exec(line);
    if (candMatch?.[1] && candMatch[2]) {
      const nameRaw = words(candMatch[1]);
      if (isWriteInLabel(nameRaw) || isNoCandidateLabel(nameRaw)) continue;
      const votes = parseIntVotes(candMatch[2]);
      const holder = cleanPartyHolder(nameRaw);
      if (holder && votes > 0) {
        cur.ballotTallies.push({ holder, votes, rawName: nameRaw });
      }
    }
  }
  flush();

  return finalizeWinners({
    key: spec.key,
    county: spec.county,
    sourceUrl,
    day,
    asOf,
    winners,
    vacant,
  });
}

export function parseLyonKsCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseKsElectionwareBatch24(
    {
      key: SOURCE_IDS[0],
      county: 'Lyon',
      multiColVotes: false,
      namedWriteIns: true,
      headingParse: (line) => {
        const m = /^(Dem|Rep)\s+For\s+Precinct\s+Committee(man|woman)\s+(.+)$/iu.exec(line);
        if (!m?.[1] || !m[2] || !m[3]) return null;
        return {
          party: m[1].toLowerCase() === 'dem' ? 'democratic' : 'republican',
          role:
            m[2].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman',
          seat: titleCasePlace(m[3]),
        };
      },
    },
    lines,
    sourceUrl,
    day,
  );
}

export function parsePawneeKsCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseKsElectionwareBatch24(
    {
      key: SOURCE_IDS[1],
      county: 'Pawnee',
      multiColVotes: false,
      namedWriteIns: true,
      headingParse: (line) => {
        const m = /^(DEM|REP)\s+(.+?)\s+COMMITTEE(MAN|WOMAN)$/iu.exec(line);
        if (!m?.[1] || !m[2] || !m[3]) return null;
        return {
          party: m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican',
          role:
            m[3].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman',
          seat: titleCasePlace(m[2]),
        };
      },
    },
    lines,
    sourceUrl,
    day,
  );
}

export function parseGearyKsCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseKsElectionwareBatch24(
    {
      key: SOURCE_IDS[2],
      county: 'Geary',
      multiColVotes: true,
      namedWriteIns: false,
      headingParse: (line) => {
        const m = /^(Dem|Rep)\s+(?:Pct\.?|Precinct)\s+Committee(man|woman)\s+(.+)$/iu.exec(line);
        if (!m?.[1] || !m[2] || !m[3]) return null;
        return {
          party: m[1].toLowerCase() === 'dem' ? 'democratic' : 'republican',
          role:
            m[2].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman',
          seat: titleCasePlace(m[3]),
        };
      },
    },
    lines,
    sourceUrl,
    day,
  );
}

// --- 4-5. Two-column Unisyn/GEMS Official 2026 Primary PDFs: Seward & Wabaunsee ---

function parseKsUnisynTwoCol(
  key: (typeof SOURCE_IDS)[3] | (typeof SOURCE_IDS)[4],
  county: 'Seward' | 'Wabaunsee',
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!ksResultsBatch24Period(day) || pages.length === 0) return invalid;

  const firstPage = pdfPagesToLines([pages[0] ?? []]).join(' ');
  if (
    !/Official/iu.test(firstPage) ||
    /Unofficial/iu.test(firstPage) ||
    !/August\s+4,\s*2026/iu.test(firstPage)
  ) {
    return invalid;
  }
  const dateMatch = /Date:\s*(\d{1,2}\/\d{1,2}\/2026)/iu.exec(firstPage);
  const asOf = (dateMatch?.[1] ? parseClarityUsDate(dateMatch[1]) : null) ?? '2026-08-04';

  const colLines = pdfTwoColumnLines(pages, 305);

  let cur: {
    party: PartyKind | null;
    readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman';
    readonly seat: string;
    readonly rawTitle: string;
    readonly tallies: CandidateTally[];
    writeIns: number;
  } | null = null;
  const winners: WinnerRecord[] = [];
  let vacant = 0;

  const flush = (): void => {
    if (!cur || !cur.party) {
      cur = null;
      return;
    }
    const picked = pickDeterministicWinners(cur.tallies, 1, cur.writeIns);
    if (picked.length === 0) {
      vacant++;
    } else {
      for (const w of picked) {
        winners.push({
          party: cur.party,
          role: cur.role,
          seat: cur.seat,
          rawTitle: cur.rawTitle,
          winner: w,
        });
      }
    }
    cur = null;
  };

  for (const line of colLines) {
    if (
      /^(?:Election Summary|Date:|Time:|Page \d|State of Kansas|OFFICIAL BALLOT|Tuesday,|County of|Canvass|Official Totals|FINAL OFFICIAL|Election Results|Registered Voters|Write-in Ballots|Precinct Committee Persons require|Township Offices require|\d+\s+of\s+\d+\s+Precincts)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const commMatch = /^(?:FOR\s+)?(.+?)\s+(?:PRECINCT\s+)?COMMITTEE(MAN|WOMAN)$/iu.exec(line);
    if (commMatch?.[1] && commMatch[2]) {
      flush();
      cur = {
        party: null,
        role:
          commMatch[2].toLowerCase() === 'woman'
            ? 'Precinct Committeewoman'
            : 'Precinct Committeeman',
        seat: titleCasePlace(commMatch[1]),
        rawTitle: line,
        tallies: [],
        writeIns: 0,
      };
      continue;
    }
    if (!cur) continue;
    const partyMatch = /^\((Democratic|Democrat|Republican)\)$/iu.exec(line);
    if (partyMatch?.[1] && cur.party === null) {
      cur.party = partyMatch[1].toLowerCase().startsWith('dem') ? 'democratic' : 'republican';
      continue;
    }
    if (
      /^(?:Number of Precincts|Precincts Reporting|Vote For|Total Votes|Undervote)/iu.test(line)
    ) {
      continue;
    }
    if (/^Overvote\b/iu.test(line)) {
      flush();
      continue;
    }
    const wiMatch = /^(?:or\s+)?write-?in:?\s+([\d,]+)\s+[\d.]+%$/iu.exec(line);
    if (wiMatch?.[1]) {
      cur.writeIns += parseIntVotes(wiMatch[1]);
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+[\d.]+%$/u.exec(line);
    if (candMatch?.[1] && candMatch[2]) {
      // Strip optional `, City` residence suffix printed on Wabaunsee ballots (e.g. `Jane Doe, Alma`).
      const rawName = words(candMatch[1].split(',')[0] ?? '');
      if (isWriteInLabel(rawName) || isNoCandidateLabel(rawName)) {
        cur.writeIns += parseIntVotes(candMatch[2]);
        continue;
      }
      const holder = cleanPartyHolder(rawName);
      const votes = parseIntVotes(candMatch[2]);
      if (holder && votes > 0) {
        cur.tallies.push({ holder, votes, rawName });
      }
    }
  }
  flush();

  return finalizeWinners({
    key,
    county,
    sourceUrl,
    day,
    asOf,
    winners,
    vacant,
  });
}

export function parseSewardKsCommitteePages(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseKsUnisynTwoCol(SOURCE_IDS[3], 'Seward', pages, sourceUrl, day);
}

export function parseWabaunseeKsCommitteePages(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseKsUnisynTwoCol(SOURCE_IDS[4], 'Wabaunsee', pages, sourceUrl, day);
}

// --- 6. Rice County, KS Dominion/RTR Election Summary PDF ---

export function parseRiceKsCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[5];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!ksResultsBatch24Period(day)) return invalid;
  const head = lines.slice(0, 15).join(' ');
  if (/Unofficial/iu.test(head) || !/Rice/iu.test(head) || !/August\s+0?4,\s*2026/iu.test(head)) {
    return invalid;
  }
  const dateMatch = /(\d{1,2}\/\d{1,2}\/2026)/u.exec(head);
  const asOf = (dateMatch?.[1] ? parseClarityUsDate(dateMatch[1]) : null) ?? '2026-08-17';

  let cur: {
    readonly party: PartyKind;
    readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman';
    readonly seat: string;
    readonly rawTitle: string;
    readonly tallies: CandidateTally[];
    writeIns: number;
  } | null = null;
  const winners: WinnerRecord[] = [];
  let vacant = 0;

  const flush = (): void => {
    if (!cur) return;
    const picked = pickDeterministicWinners(cur.tallies, 1, cur.writeIns);
    if (picked.length === 0) vacant++;
    else {
      for (const w of picked) {
        winners.push({
          party: cur.party,
          role: cur.role,
          seat: cur.seat,
          rawTitle: cur.rawTitle,
          winner: w,
        });
      }
    }
    cur = null;
  };

  for (const line of lines) {
    const m =
      /^Precinct\s+Committee(man|woman)\s+for\s+(.+?)\s+\((DEM|REP)\)\s+\(Vote\s+for\s+\d+\)$/iu.exec(
        line,
      );
    if (m?.[1] && m[2] && m[3]) {
      flush();
      cur = {
        party: m[3].toUpperCase() === 'DEM' ? 'democratic' : 'republican',
        role: m[1].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman',
        seat: titleCasePlace(m[2]),
        rawTitle: line,
        tallies: [],
        writeIns: 0,
      };
      continue;
    }
    if (!cur) continue;
    const wiMatch = /^Unresolved Write-In\s+([\d,]+)$/iu.exec(line);
    if (wiMatch?.[1]) {
      cur.writeIns += parseIntVotes(wiMatch[1]);
      flush();
      continue;
    }
    if (
      /^(?:DEM|REP|Total|Times Cast|Candidate Party|Total Votes|Page:|Election Summary|Closed Primary|Rice$|August 04|Summary for)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)$/u.exec(line);
    if (candMatch?.[1] && candMatch[2]) {
      const nameRaw = words(candMatch[1]);
      if (isWriteInLabel(nameRaw) || isNoCandidateLabel(nameRaw)) continue;
      const holder = cleanPartyHolder(nameRaw);
      const votes = parseIntVotes(candMatch[2]);
      if (holder && votes > 0) {
        cur.tallies.push({ holder, votes, rawName: nameRaw });
      }
    }
  }
  flush();

  return finalizeWinners({ key, county: 'Rice', sourceUrl, day, asOf, winners, vacant });
}

// --- 7. Cloud County, KS Official 2026 Primary Results PDF ---

export function parseCloudKsCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[6];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!ksResultsBatch24Period(day)) return invalid;
  const head = lines.slice(0, 12).join(' ');
  if (
    !/2026 Primary/iu.test(head) ||
    !/Official Results/iu.test(head) ||
    /Unofficial/iu.test(head)
  ) {
    return invalid;
  }

  let cur: {
    readonly party: PartyKind;
    readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman';
    readonly seat: string;
    readonly rawTitle: string;
    inWriteInSection: boolean;
    readonly ballotTallies: CandidateTally[];
    readonly writeInTallies: CandidateTally[];
  } | null = null;
  const winners: WinnerRecord[] = [];
  let vacant = 0;

  const flush = (): void => {
    if (!cur) return;
    const qualifyingWi = cur.writeInTallies.filter((w) => w.votes >= KS_WRITE_IN_MIN_VOTES);
    const pool = [...cur.ballotTallies, ...qualifyingWi];
    const picked = pickDeterministicWinners(pool, 1, 0);
    if (picked.length === 0) vacant++;
    else {
      for (const w of picked) {
        winners.push({
          party: cur.party,
          role: cur.role,
          seat: cur.seat,
          rawTitle: cur.rawTitle,
          winner: w,
        });
      }
    }
    cur = null;
  };

  for (const line of lines) {
    const m =
      /^(Democratic|Republican)\s*-\s*Committee(man|woman)\s+(.+?)(?:\s+(?:Democratic|Republican)\s*-\s*.*)?$/iu.exec(
        line,
      );
    if (m?.[1] && m[2] && m[3]) {
      flush();
      cur = {
        party: m[1].toLowerCase() === 'democratic' ? 'democratic' : 'republican',
        role: m[2].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman',
        seat: titleCasePlace(m[3]),
        rawTitle: `${m[1]} - Committee${m[2]} ${words(m[3])}`,
        inWriteInSection: false,
        ballotTallies: [],
        writeInTallies: [],
      };
      continue;
    }
    if (/^(?:Democratic|Republican)\s*-\s+/iu.test(line)) {
      flush();
      continue;
    }
    if (!cur) continue;
    if (/^Write-in\s+Votes\s+Vote%/iu.test(line)) {
      cur.inWriteInSection = true;
      continue;
    }
    if (/^(?:Candidate\s+Votes\s+Vote%|Votes\s+Vote%)/iu.test(line)) {
      cur.inWriteInSection = false;
      continue;
    }
    if (
      /^(?:Total Votes|Times Over|Times Under|2026 Primary|Official Results|Election Results|Page |End of |- 0\.00%)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+[\d.]+%(?:\s+Elected)?$/iu.exec(line);
    if (candMatch?.[1] && candMatch[2]) {
      const nameRaw = words(candMatch[1]);
      if (
        isWriteInLabel(nameRaw) ||
        isNoCandidateLabel(nameRaw) ||
        nameRaw === '-' ||
        /\b(?:blank|none|n\/a|not sure|you)\b/iu.test(nameRaw)
      ) {
        continue;
      }
      const holder = cleanPartyHolder(nameRaw);
      const votes = parseIntVotes(candMatch[2]);
      if (holder && votes > 0) {
        if (cur.inWriteInSection) cur.writeInTallies.push({ holder, votes, rawName: nameRaw });
        else cur.ballotTallies.push({ holder, votes, rawName: nameRaw });
      }
    }
  }
  flush();

  return finalizeWinners({
    key,
    county: 'Cloud',
    sourceUrl,
    day,
    asOf: '2026-08-20',
    winners,
    vacant,
  });
}

async function fetchPdfPages(
  ctx: RunContext,
  directory: KsResultsBatch24Key,
  url: string,
  readItems: PdfItemsReader,
): Promise<
  { readonly pages: readonly (readonly PdfItem[])[]; readonly finalUrl: string } | DirectoryRead
> {
  if (!ksResultsBatch24Period(ctx.today)) {
    return { kind: 'not_found', directory, url };
  }
  const res = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_PDF_BYTES, state: 'KS' });
  if (res.kind !== 'ok') return readFailure(directory, res);
  if (Buffer.from(res.bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
    return { kind: 'format', directory, url: res.finalUrl };
  }
  try {
    return { pages: await readItems(res.bytes), finalUrl: res.finalUrl };
  } catch {
    return { kind: 'format', directory, url: res.finalUrl };
  }
}

export async function readKsLyonPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[0], LYON_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseLyonKsCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

export async function readKsPawneePrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[1], PAWNEE_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parsePawneeKsCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

export async function readKsGearyPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[2], GEARY_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseGearyKsCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

export async function readKsSewardPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[3], SEWARD_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseSewardKsCommitteePages(fetched.pages, fetched.finalUrl, ctx.today);
}

export async function readKsWabaunseePrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[4], WABAUNSEE_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseWabaunseeKsCommitteePages(fetched.pages, fetched.finalUrl, ctx.today);
}

export async function readKsRicePrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[5], RICE_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseRiceKsCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

export async function readKsCloudPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[6], CLOUD_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseCloudKsCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}
