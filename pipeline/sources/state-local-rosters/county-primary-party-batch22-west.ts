// Official certified 2026 primary party-office rosters across Wyoming and Kansas counties:
// 1. Campbell County, WY — Official August 18, 2026 Primary Precinct Committee (PDF)
// 2. Carbon County, WY — Official August 18, 2026 Primary Precinct Committee (PDF)
// 3. Teton County, WY — Official Clerk Democratic Precinct Committee Roster (PDF)
// 4. Teton County, WY — Official Clerk Republican Precinct Committee Roster (PDF)
// 5. Cowley County, KS — Official August 4, 2026 Democratic Primary Abstract Precinct Committee (PDF)
// 6. Cowley County, KS — Official August 4, 2026 Republican Primary Abstract Precinct Committee (PDF)
// 7. Crawford County, KS — Official August 4, 2026 Primary Summary Precinct Committee (PDF)
// 8. Franklin County, KS — Official August 4, 2026 Primary Precinct Summary Committee (PDF)
// Emits only deterministic winners / officially certified committee rosters; zero personal contact
// fields and zero Clarity Elections endpoints.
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
  'wy-campbell-precinct-committee',
  'wy-carbon-precinct-committee',
  'wy-teton-democratic-precinct-committee',
  'wy-teton-republican-precinct-committee',
  'ks-cowley-democratic-precinct-committee',
  'ks-cowley-republican-precinct-committee',
  'ks-crawford-precinct-committee',
  'ks-franklin-precinct-committee',
] as const;

const SEP = ' … ';
const MAX_PDF_BYTES = 12_000_000;

const CAMPBELL_URL =
  'https://www.campbellcountywy.gov/DocumentCenter/View/28020/2026-Primary-Summary-Results-Report';
const CARBON_URL =
  'https://www.carboncountywy.gov/DocumentCenter/View/8623/Carbon-County-2026-Primary-Official-Election-Summary-Report---with-write-ins';
const TETON_DEM_URL =
  'https://www.tetoncountywy.gov/DocumentCenter/View/42019/2026-Democrat-Precinct-Committee-Men-and-Committee-Women';
const TETON_REP_URL =
  'https://www.tetoncountywy.gov/DocumentCenter/View/42020/2026-Republican-Precinct-Committee-Men-and-Committee-Women';
const COWLEY_DEM_URL =
  'https://www.cowleycountyks.gov/DocumentCenter/View/3743/PR26-Official-Democratic-Canvass';
const COWLEY_REP_URL =
  'https://www.cowleycountyks.gov/DocumentCenter/View/3744/PR26-Official-Republican-Canvass';
const CRAWFORD_KS_URL =
  'https://www.crawfordcountykansas.org/uploads/6/2/7/8/62784259/pr2026_official_results_summary.pdf';
const FRANKLIN_KS_URL =
  'https://www.franklincountyks.gov/DocumentCenter/View/36665/2026-Primary-Precint-Level-Results';

const PRIMARY_FIELDS = [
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

export const WY_CAMPBELL_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WY',
  name: 'Campbell County Precinct Committee Members Elected August 18, 2026',
  publisher: 'Campbell County Clerk',
  url: CAMPBELL_URL,
  hosts: ['www.campbellcountywy.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Campbell County Clerk August 18, 2026 Primary Summary Results Report PDF (37 of 37 precincts reporting). Emits deterministic top-N Republican and Democratic Precinct Committeeman and Committeewoman ballot winners strictly outvoting write-ins; zero personal contact fields.',
};

export const WY_CARBON_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'WY',
  name: 'Carbon County Precinct Committee Members Elected August 18, 2026',
  publisher: 'Carbon County Clerk',
  url: CARBON_URL,
  hosts: ['www.carboncountywy.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Carbon County Clerk August 18, 2026 Primary Summary Results Report PDF (19 of 19 precincts reporting). Emits deterministic top-N Republican and Democratic Precinct Committeeman and Committeewoman ballot winners strictly outvoting write-ins; zero personal contact fields.',
};

export const WY_TETON_DEMOCRATIC_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'WY',
  name: 'Teton County Democratic Precinct Committee Members (2026 Primary)',
  publisher: 'Teton County Clerk',
  url: TETON_DEM_URL,
  hosts: ['www.tetoncountywy.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Teton County Clerk roster of Democratic Precinct Committee Men and Women elected in the 2026 primary. Lists only precinct codes, precinct labels, and member names; zero personal contact fields.',
};

export const WY_TETON_REPUBLICAN_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'WY',
  name: 'Teton County Republican Precinct Committee Members (2026 Primary)',
  publisher: 'Teton County Clerk',
  url: TETON_REP_URL,
  hosts: ['www.tetoncountywy.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Teton County Clerk roster of Republican Precinct Committee Men and Women elected in the 2026 primary. Lists only precinct codes, precinct labels, and member names; zero personal contact fields.',
};

export const KS_COWLEY_DEMOCRATIC_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'KS',
  name: 'Cowley County Democratic Precinct Committee Members Elected August 4, 2026',
  publisher: 'Cowley County Clerk',
  url: COWLEY_DEM_URL,
  hosts: ['www.cowleycountyks.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Cowley County Clerk August 4, 2026 Democratic Primary Abstract of Votes Cast PDF. Reads office, candidate name, and total vote columns by x-coordinate and emits deterministic Precinct Committeeman and Committeewoman winners; zero personal contact fields.',
};

export const KS_COWLEY_REPUBLICAN_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'KS',
  name: 'Cowley County Republican Precinct Committee Members Elected August 4, 2026',
  publisher: 'Cowley County Clerk',
  url: COWLEY_REP_URL,
  hosts: ['www.cowleycountyks.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Cowley County Clerk August 4, 2026 Republican Primary Abstract of Votes Cast PDF. Reads office, candidate name, and total vote columns by x-coordinate and emits deterministic Precinct Committeeman and Committeewoman winners; zero personal contact fields.',
};

export const KS_CRAWFORD_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[6],
  state: 'KS',
  name: 'Crawford County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Crawford County Clerk',
  url: CRAWFORD_KS_URL,
  hosts: ['www.crawfordcountykansas.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Crawford County Clerk August 4, 2026 Statewide Primary Summary Results Report PDF (56 of 56 precincts reporting). Emits deterministic Democratic and Republican Precinct Committeeman and Committeewoman ballot winners strictly outvoting write-in totals; zero personal contact fields.',
};

export const KS_FRANKLIN_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[7],
  state: 'KS',
  name: 'Franklin County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Franklin County Clerk',
  url: FRANKLIN_KS_URL,
  hosts: ['www.franklincountyks.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Franklin County Clerk August 4, 2026 Primary Summary Precinct Results Report PDF. Emits deterministic Democratic and Republican Precinct Committeeman and Committeewoman ballot winners strictly outvoting write-in totals; zero personal contact fields.',
};

export const COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES: readonly DirectorySource[] = [
  WY_CAMPBELL_PRECINCT_COMMITTEE,
  WY_CARBON_PRECINCT_COMMITTEE,
  WY_TETON_DEMOCRATIC_PRECINCT_COMMITTEE,
  WY_TETON_REPUBLICAN_PRECINCT_COMMITTEE,
  KS_COWLEY_DEMOCRATIC_PRECINCT_COMMITTEE,
  KS_COWLEY_REPUBLICAN_PRECINCT_COMMITTEE,
  KS_CRAWFORD_PRECINCT_COMMITTEE,
  KS_FRANKLIN_PRECINCT_COMMITTEE,
] as const;

export function westPrimaryBatch22Period(state: string, day: string): boolean {
  if (!validIsoDay(day)) return false;
  if (state === 'WY') return day >= '2026-08-25' && day < '2028-09-01';
  if (state === 'KS') return day >= '2026-08-15' && day < '2028-09-01';
  return false;
}

type PartyKind = 'democratic' | 'republican';

function parseIntVotes(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

function finalizeRows(
  directory: string,
  url: string,
  candidates: readonly DirectoryRow[],
  vacant: number,
): DirectoryRead {
  const { rows, droppedContact } = cleanRows(candidates);
  const sorted = [...rows].sort((a, b) => {
    const ka = `${a.unit.name}|${a.party ?? ''}|${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`;
    const kb = `${b.unit.name}|${b.party ?? ''}|${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  if (sorted.length === 0) return { kind: 'format', directory, url };
  const unreadLines =
    vacant > 0 ? [`${String(vacant)} contests had no deterministic ballot winner`] : [];
  return {
    kind: 'ok',
    directory,
    rows: sorted,
    counts: countsOf(sorted, 1, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

async function fetchPdfPages(
  ctx: RunContext,
  directory: string,
  state: string,
  url: string,
  readItems: PdfItemsReader,
): Promise<
  { readonly pages: readonly (readonly PdfItem[])[]; readonly finalUrl: string } | DirectoryRead
> {
  const res = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_PDF_BYTES, state });
  if (res.kind !== 'ok') return readFailure(directory, res);
  if (Buffer.from(res.bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
    return { kind: 'format', directory, url: res.finalUrl };
  }
  try {
    const pages = await readItems(res.bytes);
    return { pages, finalUrl: res.finalUrl };
  } catch {
    return { kind: 'format', directory, url: res.finalUrl };
  }
}

function dedupeWithinParty<
  T extends { readonly party: PartyKind; readonly winner: CandidateTally },
>(winners: readonly T[]): readonly T[] {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const w of winners) {
    const k = `${w.party}|${partyPersonId(w.winner.holder)}`;
    if (seen.has(k)) dups.add(k);
    seen.add(k);
  }
  return winners.filter((w) => !dups.has(`${w.party}|${partyPersonId(w.winner.holder)}`));
}

// --- 1-2. Campbell County & Carbon County, WY (Electionware Official Primary PDFs) ---

function parseWyElectionwareLines(
  lines: readonly string[],
  opts: {
    readonly key: string;
    readonly county: string;
    readonly headingRe: RegExp;
    readonly sourceUrl: string;
    readonly day: string;
  },
): DirectoryRead {
  const invalid = { kind: 'format', directory: opts.key, url: opts.sourceUrl } as const;
  if (!westPrimaryBatch22Period('WY', opts.day)) return invalid;
  const head = lines.slice(0, 15).join(' ');
  if (
    !/OFFICIAL RESULTS/u.test(head) ||
    /UNOFFICIAL/iu.test(head) ||
    !/August 18,\s*2026/iu.test(head) ||
    !new RegExp(opts.county, 'iu').test(head)
  ) {
    return invalid;
  }
  const stampMatch = /Election Summary\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(lines.join(' '));
  const asOf = (stampMatch?.[1] ? parseClarityUsDate(stampMatch[1]) : null) ?? '2026-08-18';

  let curParty: PartyKind | null = null;
  let curOffice: string | null = null;
  let curSeat: string | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteIns = 0;
  let vacant = 0;
  const winners: {
    readonly party: PartyKind;
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!curParty || !curOffice || !curSeat) return;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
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
  };

  for (const line of lines) {
    const m = opts.headingRe.exec(line);
    if (m?.[1] && m[2] && m[3]) {
      flush();
      curParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      curOffice =
        m[2].toUpperCase() === 'WOMAN' ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      const pctCode = words(m[3]).split(/\s+/u)[0] ?? words(m[3]);
      curSeat = `Precinct ${pctCode}`;
      curTitle = line;
      continue;
    }
    if (/^(?:REP|DEM|LIB)\s+/u.test(line)) {
      flush();
      continue;
    }
    if (!curSeat) continue;
    const vf = /^Vote For (\d+)$/iu.exec(line);
    if (vf?.[1]) {
      curVoteFor = Number(vf[1]);
      continue;
    }
    const wiTot = /^Write-In Totals\s+([\d,]+)/iu.exec(line);
    if (wiTot?.[1]) {
      curWriteIns += parseIntVotes(wiTot[1]);
      continue;
    }
    if (/^Total Votes Cast|^Contest Totals/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:TOTAL|Overvotes|Undervotes|Write-In:|Not Assigned|Precinct Summary|Summary Results|PRIMARY ELECTION|Carbon Primary|August 18,|Election Summary|Report generated|Statistics|Registered|Ballots|Voter Turnout|Page )/iu.test(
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
      if (holder) {
        curTallies.push({ holder, votes: parseIntVotes(candMatch[2]), rawName: nameRaw });
      }
    }
  }
  flush();

  const rows: DirectoryRow[] = [];
  for (const w of dedupeWithinParty(winners)) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: opts.key,
      unit: {
        state: 'WY',
        kind: null,
        name: `${opts.county} County ${partyLabel} Party`,
        county: `${opts.county} County`,
      },
      officeTitle: w.officeTitle,
      bodyName: `${opts.county} County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-08-18',
      termEnd: '2028-08-22',
      bodyPage: opts.sourceUrl,
      sourceUrl: opts.sourceUrl,
      quote: [`${opts.county} County Clerk`, w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: opts.day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(opts.key, opts.sourceUrl, rows, vacant);
}

export function parseCampbellWyCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseWyElectionwareLines(lines, {
    key: SOURCE_IDS[0],
    county: 'Campbell',
    headingRe: /^(REP|DEM)\s+PRECINCT\s+COMMITTEE(MAN|WOMAN)\s+([0-9-]+)$/iu,
    sourceUrl,
    day,
  });
}

export async function readWyCampbellPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[0],
    'WY',
    CAMPBELL_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseCampbellWyCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

export function parseCarbonWyCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseWyElectionwareLines(lines, {
    key: SOURCE_IDS[1],
    county: 'Carbon',
    headingRe:
      /^(REP|DEM)\s+(?:REP|DEM)\s+PCT\s+COMMITTEE(MAN|WOMAN)\s+([0-9-]+(?:\s+[0-9-]+)?)$/iu,
    sourceUrl,
    day,
  });
}

export async function readWyCarbonPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[1],
    'WY',
    CARBON_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseCarbonWyCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

// --- 3-4. Teton County, WY (Official Clerk Sitting Precinct Committee Rosters) ---

export function parseTetonWyCommitteeLines(
  lines: readonly string[],
  party: PartyKind,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!westPrimaryBatch22Period('WY', day)) return invalid;

  const head = lines.slice(0, 6).join(' ');
  const partyTitleRe =
    party === 'democratic'
      ? /Democrat(?:ic)?\s+Precinct\s+Committee/iu
      : /Republican\s+Precinct\s+Committee/iu;
  if (!partyTitleRe.test(head) || !/2027-2029|2026/u.test(head)) return invalid;

  // Join wrapped continuation lines onto the preceding precinct entry.
  const entries: string[] = [];
  for (const raw of lines) {
    const line = words(raw);
    if (!line) continue;
    if (/^\d+-\d+\s+\(/u.test(line)) {
      entries.push(line);
    } else if (entries.length > 0 && !/^202\d-202\d$/u.test(line) && !partyTitleRe.test(line)) {
      const prev = entries[entries.length - 1] ?? '';
      entries[entries.length - 1] = `${prev} ${line}`;
    }
  }

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  for (const entry of entries) {
    const m = /^(\d+-\d+)\s+\([^)]+\)\s*([^–-]+?)\s*[–-]\s*(.*)$/u.exec(entry);
    if (!m?.[1] || !m[3]) continue;
    const seat = `Precinct ${m[1]}`;
    const namesRaw = words(m[3]);
    if (!namesRaw) continue;
    for (const part of namesRaw.split('/')) {
      const cleaned = words(part.replace(/[“”"][^“”"]+[“”"]/gu, ''));
      if (!cleaned) continue;
      const holder = cleanPartyHolder(cleaned);
      if (!holder) continue;
      const dedupe = `${seat}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = directoryRow({
        directory: key,
        unit: {
          state: 'WY',
          kind: null,
          name: `Teton County ${partyLabel} Party`,
          county: 'Teton County',
        },
        officeTitle: 'Precinct Committeeperson',
        bodyName: `Teton County ${partyLabel} Central Committee`,
        seat,
        holder,
        party,
        selection: 'elected',
        termStart: '2026-08-18',
        termEnd: '2028-08-22',
        bodyPage: sourceUrl,
        sourceUrl,
        quote: ['Teton County Clerk', seat, holder.full].join(SEP),
        readOn: day,
        asOf: '2026-08-18',
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, sourceUrl, rows, 0);
}

export async function readWyTetonDemocraticPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[2],
    'WY',
    TETON_DEM_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseTetonWyCommitteeLines(
    pdfPagesToLines(fetched.pages),
    'democratic',
    fetched.finalUrl,
    ctx.today,
  );
}

export async function readWyTetonRepublicanPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[3],
    'WY',
    TETON_REP_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseTetonWyCommitteeLines(
    pdfPagesToLines(fetched.pages),
    'republican',
    fetched.finalUrl,
    ctx.today,
  );
}

// --- 5-6. Cowley County, KS (Official August 4, 2026 Abstract PDFs, parsed by x-coordinate) ---

export function parseCowleyKsAbstractPages(
  pages: readonly (readonly PdfItem[])[],
  party: PartyKind,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[4] : SOURCE_IDS[5];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!westPrimaryBatch22Period('KS', day) || pages.length === 0) return invalid;

  const firstPageText = pdfPagesToLines([pages[0] ?? []])
    .slice(0, 12)
    .join(' ');
  const partyCheckRe = party === 'democratic' ? /DEMOCRATIC/iu : /REPUBLICAN/iu;
  if (
    !/OFFICIAL ABSTRACT OF VOTES CAST/iu.test(firstPageText) ||
    !/AUGUST 4,\s*2026/iu.test(firstPageText) ||
    !partyCheckRe.test(firstPageText)
  ) {
    return invalid;
  }

  let curOffice: string | null = null;
  let curSeat: string | null = null;
  let curTitle = '';
  let curTallies: CandidateTally[] = [];
  let vacant = 0;
  const winners: {
    readonly party: PartyKind;
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!curOffice || !curSeat) return;
    const picked = pickDeterministicWinners(curTallies, 1, 0);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({
        party,
        officeTitle: curOffice,
        seat: curSeat,
        rawTitle: curTitle,
        winner: w,
      });
    }
    curOffice = null;
    curSeat = null;
    curTitle = '';
    curTallies = [];
  };

  for (const page of pages) {
    const rowBuckets: { y: number; items: PdfItem[] }[] = [];
    for (const item of page) {
      let bucket = rowBuckets.find((r) => Math.abs(r.y - item.y) <= 2);
      if (!bucket) {
        bucket = { y: item.y, items: [] };
        rowBuckets.push(bucket);
      }
      bucket.items.push(item);
    }
    rowBuckets.sort((a, b) => b.y - a.y);

    // Dynamically locate NAME OF PERSON VOTED FOR and TOTAL/VOTES column x-coordinates on each page.
    let nameColX = party === 'democratic' ? 280 : 234;
    let votesColX = party === 'democratic' ? 455 : 390;
    for (const r of rowBuckets.slice(0, 8)) {
      for (const it of r.items) {
        if (/^NAME OF PERSON VOTED FOR$/iu.test(words(it.str))) nameColX = it.x;
        if (/^(?:TOTAL|VOTES)$/iu.test(words(it.str)) && it.x > nameColX + 60) {
          votesColX = Math.min(votesColX, it.x);
        }
      }
    }

    for (const r of rowBuckets) {
      r.items.sort((a, b) => a.x - b.x);
      const officeCell = words(
        r.items
          .filter((i) => i.x < nameColX - 6)
          .map((i) => i.str)
          .join(' '),
      );
      const nameCell = words(
        r.items
          .filter((i) => i.x >= nameColX - 6 && i.x < votesColX - 6)
          .map((i) => i.str)
          .join(' '),
      );
      const votesCell = words(
        r.items
          .filter((i) => i.x >= votesColX - 6 && i.x < votesColX + 42)
          .map((i) => i.str)
          .join(' '),
      );

      if (officeCell) {
        const commM = /^(.+?)\s+Committee(man|woman)$/iu.exec(officeCell);
        if (commM?.[1] && commM[2]) {
          flush();
          curOffice =
            commM[2].toLowerCase() === 'woman'
              ? 'Precinct Committeewoman'
              : 'Precinct Committeeman';
          curSeat = titleCasePlace(commM[1]);
          curTitle = officeCell;
        } else if (
          !/^(?:OFFICIAL ABSTRACT|NAME OF OFFICE|\*|REPUBLICAN PRIMARY|DEMOCRATIC PRIMARY|Only those)/iu.test(
            officeCell,
          )
        ) {
          flush();
          continue;
        } else {
          continue;
        }
      }
      if (!curSeat) continue;
      if (!nameCell || !/^[\d,]+$/u.test(votesCell)) continue;
      const votes = parseIntVotes(votesCell);
      if (votes <= 0) continue;
      // Certified write-in winners meeting Kansas K.S.A. 25-3801 threshold (>=5 votes) are prefixed with *.
      const cleanedName = words(nameCell.replace(/^\*+/u, ''));
      if (isWriteInLabel(cleanedName) || isNoCandidateLabel(cleanedName)) continue;
      const holder = cleanPartyHolder(cleanedName);
      if (holder) {
        curTallies.push({ holder, votes, rawName: cleanedName });
      }
    }
  }
  flush();

  const rows: DirectoryRow[] = [];
  for (const w of dedupeWithinParty(winners)) {
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'KS',
        kind: null,
        name: `Cowley County ${partyLabel} Party`,
        county: 'Cowley County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Cowley County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party,
      selection: 'elected',
      termStart: '2026-08-04',
      termEnd: '2028-08-01',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Cowley County Clerk', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf: '2026-08-04',
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readKsCowleyDemocraticPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[4],
    'KS',
    COWLEY_DEM_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseCowleyKsAbstractPages(fetched.pages, 'democratic', fetched.finalUrl, ctx.today);
}

export async function readKsCowleyRepublicanPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[5],
    'KS',
    COWLEY_REP_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseCowleyKsAbstractPages(fetched.pages, 'republican', fetched.finalUrl, ctx.today);
}

// --- 7-8. Crawford County & Franklin County, KS (Electionware Official Primary PDFs) ---

function parseKsElectionwareLines(
  lines: readonly string[],
  opts: {
    readonly key: string;
    readonly county: string;
    readonly headingRe: RegExp;
    readonly sourceUrl: string;
    readonly day: string;
  },
): DirectoryRead {
  const invalid = { kind: 'format', directory: opts.key, url: opts.sourceUrl } as const;
  if (!westPrimaryBatch22Period('KS', opts.day)) return invalid;
  const head = lines.slice(0, 15).join(' ');
  if (
    !/OFFICIAL RESULTS/u.test(head) ||
    /UNOFFICIAL/iu.test(head) ||
    !/August 4,\s*2026/iu.test(head) ||
    !new RegExp(opts.county, 'iu').test(head)
  ) {
    return invalid;
  }
  const stampMatch = /(?:Election|Precinct) Summary\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(
    lines.join(' '),
  );
  const asOf = (stampMatch?.[1] ? parseClarityUsDate(stampMatch[1]) : null) ?? '2026-08-04';

  let curParty: PartyKind | null = null;
  let curOffice: string | null = null;
  let curSeat: string | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteIns = 0;
  let vacant = 0;
  const winners: {
    readonly party: PartyKind;
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!curParty || !curOffice || !curSeat) return;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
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
  };

  for (const line of lines) {
    const m = opts.headingRe.exec(line);
    if (m?.[1] && m[2] && m[3]) {
      flush();
      curParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      curOffice =
        m[2].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      curSeat = titleCasePlace(m[3]);
      curTitle = line;
      continue;
    }
    if (/^(?:DEM|REP|LIB)\s+/u.test(line)) {
      flush();
      continue;
    }
    if (!curSeat) continue;
    const vf = /^Vote For (\d+)$/iu.exec(line);
    if (vf?.[1]) {
      curVoteFor = Number(vf[1]);
      continue;
    }
    const wiTot = /^Write-In Totals\s+([\d,]+)/iu.exec(line);
    if (wiTot?.[1]) {
      curWriteIns += parseIntVotes(wiTot[1]);
      continue;
    }
    if (/^Total Votes Cast|^Contest Totals|^Overvotes|^Undervotes/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:TOTAL|Election|Day |Write-In:|Not Assigned|Summary |Kansas Primary|2026 Statewide|August 4,|Report generated|Statistics|Registered|Ballots|Voter Turnout|Precinct Summary|Page )/iu.test(
        line,
      )
    ) {
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)(?:\s+[\d,]+){2,}$/u.exec(line);
    if (candMatch?.[1] && candMatch[2]) {
      const nameRaw = words(candMatch[1]);
      if (isWriteInLabel(nameRaw) || isNoCandidateLabel(nameRaw)) continue;
      const holder = cleanPartyHolder(nameRaw);
      if (holder) {
        curTallies.push({ holder, votes: parseIntVotes(candMatch[2]), rawName: nameRaw });
      }
    }
  }
  flush();

  const rows: DirectoryRow[] = [];
  for (const w of dedupeWithinParty(winners)) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: opts.key,
      unit: {
        state: 'KS',
        kind: null,
        name: `${opts.county} County ${partyLabel} Party`,
        county: `${opts.county} County`,
      },
      officeTitle: w.officeTitle,
      bodyName: `${opts.county} County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-08-04',
      termEnd: '2028-08-01',
      bodyPage: opts.sourceUrl,
      sourceUrl: opts.sourceUrl,
      quote: [`${opts.county} County Clerk`, w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: opts.day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(opts.key, opts.sourceUrl, rows, vacant);
}

export function parseCrawfordKsCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseKsElectionwareLines(lines, {
    key: SOURCE_IDS[6],
    county: 'Crawford',
    headingRe: /^(DEM|REP)\s+For\s+Precinct\s+Committee(man|woman)\s+(.+)$/iu,
    sourceUrl,
    day,
  });
}

export async function readKsCrawfordPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[6],
    'KS',
    CRAWFORD_KS_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseCrawfordKsCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

export function parseFranklinKsCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  return parseKsElectionwareLines(lines, {
    key: SOURCE_IDS[7],
    county: 'Franklin',
    headingRe: /^(DEM|REP)\s+Committee(man|woman)\s+(.+)$/iu,
    sourceUrl,
    day,
  });
}

export async function readKsFranklinPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[7],
    'KS',
    FRANKLIN_KS_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseFranklinKsCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}
