// Official certified May 19, 2026 Pennsylvania primary party-office rosters from county portals:
// 1. Bucks County, PA — Certified Final Primary County & State Committee (ClearVote PDF)
// 2. Lycoming County, PA — Official Primary County Committee (ClearVote PDF)
// 3. Blair County, PA — Official Summary Primary Democratic County & Party State Committee (PDF)
// 4. Lebanon County, PA — Official Precinct Summary Primary Democratic County Committee (PDF)
// 5. Monroe County, PA — Official Primary Democratic & Republican County Committee (HTML)
// Emits only deterministic ballot-listed winners strictly outvoting unresolved write-in totals
// and omitting boundary ties; zero personal contact fields and zero Clarity Elections endpoints.
import { load } from 'cheerio';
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
  'pa-bucks-county-committee',
  'pa-lycoming-county-committee',
  'pa-blair-county-committee',
  'pa-lebanon-county-committee',
  'pa-monroe-county-committee',
] as const;

const SEP = ' … ';
const MAX_HTML_BYTES = 4_000_000;
const MAX_PDF_BYTES = 12_000_000;

const BUCKS_URL = 'https://www.buckscounty.gov/DocumentCenter/View/27504';
const LYCOMING_URL =
  'https://www.lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/PreviousResults/2026GPOfficial.pdf?t=202605261547490';
const BLAIR_URL =
  'https://www.blaircountypa.gov/getmedia/654a1d13-f837-4ff3-8f5c-cfe1534dfb7e/Official-Summary-Results-Report.pdf';
const LEBANON_URL =
  'https://www.lebanoncountypa.gov/getmedia/cbb56397-88fb-4c88-bab7-505c66bd32f8/Precinct_Summary_Report_5.pdf';
const MONROE_DEM_URL =
  'https://agencies2.monroecountypa.gov/ElectionResults/Committee?party=Democratic&id=9';
const MONROE_REP_URL =
  'https://agencies2.monroecountypa.gov/ElectionResults/Committee?party=Republican&id=9';
const MONROE_SITE = 'https://agencies2.monroecountypa.gov/ElectionResults/Primary';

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

export const PA_BUCKS_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Bucks County Party Committee Members Elected May 19, 2026',
  publisher: 'Bucks County Board of Elections',
  url: BUCKS_URL,
  hosts: ['www.buckscounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Certified Final Bucks County May 19, 2026 General Primary Statement of Votes Cast PDF (Second Signing EMS Report). Emits deterministic Democratic and Republican County Committee and State Committee ballot winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
};

export const PA_LYCOMING_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'PA',
  name: 'Lycoming County Party Committee Members Elected May 19, 2026',
  publisher: 'Lycoming County Voter Services',
  url: LYCOMING_URL,
  hosts: ['www.lycomingcountypa.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Lycoming County May 19, 2026 General Primary Official Results PDF (80 of 80 precincts reporting). Emits deterministic Democratic and Republican County Committee (M/F) ballot winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
};

export const PA_BLAIR_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'PA',
  name: 'Blair County Party Committee Members Elected May 19, 2026',
  publisher: 'Blair County Elections and Voter Registration',
  url: BLAIR_URL,
  hosts: ['www.blaircountypa.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Blair County May 19, 2026 General Primary Summary Results Report PDF (93 of 93 precincts reporting). Emits deterministic Democratic County Committee and Democratic/Republican State Committee ballot winners strictly outvoting write-in totals and omitting ties; zero personal contact fields.',
};

export const PA_LEBANON_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'PA',
  name: 'Lebanon County Democratic Committee Members Elected May 19, 2026',
  publisher: 'Lebanon County Voter Registration and Elections',
  url: LEBANON_URL,
  hosts: ['www.lebanoncountypa.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Lebanon County May 19, 2026 General Primary Precinct Summary Results Report PDF. Emits deterministic Democratic County Committee ballot winners across precincts strictly outvoting write-in totals and omitting ties; zero personal contact fields.',
};

export const PA_MONROE_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'PA',
  name: 'Monroe County Party Committee Members Elected May 19, 2026',
  publisher: 'Monroe County Elections and Voter Registration',
  url: MONROE_SITE,
  hosts: ['agencies2.monroecountypa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Monroe County May 19, 2026 General Primary HTML Committee Results reports for Democratic and Republican County Committees. Emits deterministic ballot winners strictly outvoting write-in totals and omitting ties; zero personal contact fields.',
};

export const COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES: readonly DirectorySource[] = [
  PA_BUCKS_COUNTY_COMMITTEE,
  PA_LYCOMING_COUNTY_COMMITTEE,
  PA_BLAIR_COUNTY_COMMITTEE,
  PA_LEBANON_COUNTY_COMMITTEE,
  PA_MONROE_COUNTY_COMMITTEE,
] as const;

export function paPrimaryBatch22Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-06-01' && day < '2030-06-01';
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
  documents: number = 1,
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
    counts: countsOf(sorted, documents, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

async function fetchPdfPages(
  ctx: RunContext,
  directory: string,
  url: string,
  readItems: PdfItemsReader,
): Promise<
  { readonly pages: readonly (readonly PdfItem[])[]; readonly finalUrl: string } | DirectoryRead
> {
  const res = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_PDF_BYTES, state: 'PA' });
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

// --- 1. Bucks County, PA (ClearVote Final Primary PDF) ---

export function parseBucksPaCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!paPrimaryBatch22Period(day)) return invalid;
  const head = lines.slice(0, 15).join(' ');
  if (
    !/May 19,\s*2026/iu.test(head) ||
    !/Gen Pri 5\/26 Final/iu.test(head) ||
    /UNOFFICIAL/iu.test(head)
  ) {
    return invalid;
  }
  const isoMatch = /\b(2026-\d{2}-\d{2})\b/u.exec(head);
  const asOf = isoMatch?.[1] && validIsoDay(isoMatch[1]) ? isoMatch[1] : '2026-05-19';

  interface ContestState {
    readonly party: PartyKind;
    readonly officeTitle: string;
    readonly isState: boolean;
    readonly seat: string;
    readonly rawTitle: string;
    readonly voteFor: number;
    readonly tallies: CandidateTally[];
    writeIns: number;
  }

  let cur: ContestState | null = null;
  let vacant = 0;
  const countyWinners: {
    readonly party: PartyKind;
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  const stateWinners: {
    readonly party: PartyKind;
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!cur) return;
    const picked = pickDeterministicWinners(cur.tallies, cur.voteFor, cur.writeIns);
    if (!picked.length) {
      vacant++;
    } else {
      const target = cur.isState ? stateWinners : countyWinners;
      for (const w of picked) {
        target.push({
          party: cur.party,
          officeTitle: cur.officeTitle,
          seat: cur.seat,
          rawTitle: cur.rawTitle,
          winner: w,
        });
      }
    }
    cur = null;
  };

  const stateRe =
    /^(DEMOCRATIC|REPUBLICAN)\s+STATE\s+COMMITTEE\s+\((Dem|Rep)\)\s+\(Vote for (\d+)\)$/iu;
  const countyRe = /^(.+?)\s+COMMITTEE(PERSON|MAN|WOMAN)\s+\((Dem|Rep)\)\s+\(Vote for (\d+)\)$/iu;

  for (const line of lines) {
    const sm = stateRe.exec(line);
    if (sm?.[1] && sm[3]) {
      flush();
      const party: PartyKind = sm[1].toUpperCase() === 'DEMOCRATIC' ? 'democratic' : 'republican';
      cur = {
        party,
        officeTitle: 'State Committee Member',
        isState: true,
        seat: 'Bucks County',
        rawTitle: line,
        voteFor: Number(sm[3]),
        tallies: [],
        writeIns: 0,
      };
      continue;
    }
    const cm = countyRe.exec(line);
    if (cm?.[1] && cm[2] && cm[3] && cm[4]) {
      flush();
      const party: PartyKind = cm[3].toLowerCase() === 'dem' ? 'democratic' : 'republican';
      const roleWord = cm[2].toLowerCase();
      const officeTitle =
        roleWord === 'woman'
          ? 'Committeewoman'
          : roleWord === 'man'
            ? 'Committeeman'
            : 'Committeeperson';
      cur = {
        party,
        officeTitle,
        isState: false,
        seat: titleCasePlace(cm[1]),
        rawTitle: line,
        voteFor: Number(cm[4]),
        tallies: [],
        writeIns: 0,
      };
      continue;
    }
    if (/\((?:Dem|Rep)\)\s+\(Vote for \d+\)/iu.test(line)) {
      flush();
      continue;
    }
    if (!cur) continue;
    if (/^Total\s+[\d,]+/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:Statement of Votes|Jurisdiction Wide|All Precincts|Total Ballots|Choice Votes|Page:)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const wiMatch = /^Write-in\s+([\d,]+)\s+[\d,]+\s+[\d,]+\s+[\d,]+$/iu.exec(line);
    if (wiMatch?.[1]) {
      cur.writeIns += parseIntVotes(wiMatch[1]);
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+[\d,]+\s+[\d,]+\s+[\d,]+$/u.exec(line);
    if (candMatch?.[1] && candMatch[2]) {
      const nameRaw = words(candMatch[1]);
      if (isWriteInLabel(nameRaw) || isNoCandidateLabel(nameRaw)) continue;
      const holder = cleanPartyHolder(nameRaw);
      if (holder) {
        cur.tallies.push({ holder, votes: parseIntVotes(candMatch[2]), rawName: nameRaw });
      }
    }
  }
  flush();

  const rows: DirectoryRow[] = [];
  for (const w of dedupeWithinParty(countyWinners)) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: `Bucks County ${partyLabel} Party`,
        county: 'Bucks County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Bucks County ${partyLabel} Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2030-05-21',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Bucks County Board of Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  for (const w of dedupeWithinParty(stateWinners)) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: `Pennsylvania ${partyLabel} Party`,
        county: 'Bucks County',
      },
      officeTitle: w.officeTitle,
      bodyName: `${partyLabel} State Committee of Pennsylvania`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2030-05-21',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Bucks County Board of Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readPaBucksCountyCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[0], BUCKS_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseBucksPaCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

// --- 2. Lycoming County, PA (ClearVote Official Results PDF) ---

export function parseLycomingPaCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!paPrimaryBatch22Period(day)) return invalid;
  const head = lines.slice(0, 12).join(' ');
  if (
    !/Official Results/iu.test(head) ||
    /Unofficial/iu.test(head) ||
    !/May 19,\s*2026/iu.test(head) ||
    !/Lycoming County/iu.test(head)
  ) {
    return invalid;
  }
  const isoMatch = /\b(2026-\d{2}-\d{2})\b/u.exec(head);
  const asOf = isoMatch?.[1] && validIsoDay(isoMatch[1]) ? isoMatch[1] : '2026-05-19';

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

  const contestRe =
    /^(.+?)\s+(Dem|Rep)\s+Committee\s+\(([MF])\)\s+\((Dem|Rep)\)\s+\(Vote for (\d+)\)/iu;

  for (const line of lines) {
    const m = contestRe.exec(line);
    if (m?.[1] && m[2] && m[3] && m[5]) {
      flush();
      curParty = m[2].toLowerCase() === 'dem' ? 'democratic' : 'republican';
      curOffice = m[3].toUpperCase() === 'F' ? 'Committeewoman' : 'Committeeman';
      curSeat = titleCasePlace(m[1]);
      curTitle = line.split(',')[0] ?? line;
      curVoteFor = Number(m[5]);
      continue;
    }
    if (/\((?:Dem|Rep)\)\s+\(Vote for \d+\)/iu.test(line)) {
      flush();
      continue;
    }
    if (!curSeat) continue;
    if (/^Total\s+[\d,]+/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:Official Results|May 19,\s*2026|Lycoming County|All Precincts|Total Ballots|80 precincts|Choice Votes|Page:)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const wiMatch = /^Write-in\s+([\d,]+)\s+\d+(?:\.\d+)?%/iu.exec(line);
    if (wiMatch?.[1]) {
      curWriteIns += parseIntVotes(wiMatch[1]);
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+\d+(?:\.\d+)?%\s+[\d,]+\s+[\d,]+\s+[\d,]+$/u.exec(line);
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
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: `Lycoming County ${partyLabel} Party`,
        county: 'Lycoming County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Lycoming County ${partyLabel} Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2030-05-21',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Lycoming County Voter Services', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readPaLycomingCountyCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[1], LYCOMING_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseLycomingPaCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

// --- 3. Blair County, PA (Electionware Official Summary Results PDF) ---

export function parseBlairPaCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!paPrimaryBatch22Period(day)) return invalid;
  const head = lines.slice(0, 15).join(' ');
  if (
    !/OFFICIAL RESULTS/u.test(head) ||
    /UNOFFICIAL/iu.test(head) ||
    !/May 19,\s*2026/iu.test(head) ||
    !/BLAIR COUNTY/iu.test(head)
  ) {
    return invalid;
  }
  const stampMatch = /Election Summary\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(lines.join(' '));
  const asOf = (stampMatch?.[1] ? parseClarityUsDate(stampMatch[1]) : null) ?? '2026-05-19';

  let curParty: PartyKind | null = null;
  let curIsState = false;
  let curSeat: string | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteIns = 0;
  let vacant = 0;
  const countyWinners: {
    readonly party: PartyKind;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  const stateWinners: {
    readonly party: PartyKind;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!curParty || !curSeat) return;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
    if (!picked.length) {
      vacant++;
    } else {
      const target = curIsState ? stateWinners : countyWinners;
      for (const w of picked) {
        target.push({ party: curParty, seat: curSeat, rawTitle: curTitle, winner: w });
      }
    }
    curParty = null;
    curIsState = false;
    curSeat = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
  };

  for (const line of lines) {
    const stateM = /^(DEM|REP)\s+MEMBER OF (?:DEMOCRATIC|REPUBLICAN) STATE COMMITTEE$/iu.exec(line);
    if (stateM?.[1]) {
      flush();
      curParty = stateM[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      curIsState = true;
      curSeat = 'Blair County';
      curTitle = line;
      continue;
    }
    const countyM = /^DEM\s+DEMOCRATIC\s+COUNTY\s+COMMITTEE\s+(.+)$/iu.exec(line);
    if (countyM?.[1]) {
      flush();
      curParty = 'democratic';
      curIsState = false;
      curSeat = titleCasePlace(countyM[1]);
      curTitle = line;
      continue;
    }
    if (/^(?:DEM|REP)\s+/u.test(line)) {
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
      /^(?:Write-In:|Not Assigned|Overvotes|Undervotes|TOTAL|Day Votes|Summary Results|General Primary|May 19,|Election Summary|Report generated|Page )/iu.test(
        line,
      )
    ) {
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+[\d,]+\s+[\d,]+\s+[\d,]+$/u.exec(line);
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
  for (const w of dedupeWithinParty(countyWinners)) {
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Blair County Democratic Party',
        county: 'Blair County',
      },
      officeTitle: 'County Committee Member',
      bodyName: 'Blair County Democratic Committee',
      seat: w.seat,
      holder: w.winner.holder,
      party: 'democratic',
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2030-05-21',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Blair County Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  for (const w of dedupeWithinParty(stateWinners)) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: `Pennsylvania ${partyLabel} Party`,
        county: 'Blair County',
      },
      officeTitle: 'State Committee Member',
      bodyName: `${partyLabel} State Committee of Pennsylvania`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2030-05-21',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Blair County Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readPaBlairCountyCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[2], BLAIR_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseBlairPaCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

// --- 4. Lebanon County, PA (Electionware Official Precinct Summary PDF) ---

export function parseLebanonPaCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!paPrimaryBatch22Period(day)) return invalid;
  const head = lines.slice(0, 15).join(' ');
  if (
    !/Lebanon County Official Results/iu.test(head) ||
    /Unofficial/iu.test(head) ||
    !/May 19,\s*2026/iu.test(head)
  ) {
    return invalid;
  }
  const stampMatch = /Precinct Summary\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(lines.join(' '));
  const asOf = (stampMatch?.[1] ? parseClarityUsDate(stampMatch[1]) : null) ?? '2026-05-19';

  let curSeat: string | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteIns = 0;
  let vacant = 0;
  const winners: {
    readonly party: PartyKind;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!curSeat) return;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({ party: 'democratic', seat: curSeat, rawTitle: curTitle, winner: w });
    }
    curSeat = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
  };

  for (const line of lines) {
    const m = /^DEM\s+MEMBER OF DEMOCRATIC COUNTY COMMITTEE\s+(.+)$/iu.exec(line);
    if (m?.[1]) {
      flush();
      curSeat = titleCasePlace(m[1]);
      curTitle = line;
      continue;
    }
    if (/^(?:DEM|REP)\s+/u.test(line)) {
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
    if (/^Overvotes|^Undervotes|^Total Votes Cast/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:Write-In:|Not Assigned|TOTAL|Day In|ee$|Precinct Summary|2026l? Primary|Report generated)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+[\d,]+\s+[\d,]+\s+[\d,]+$/u.exec(line);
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
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Lebanon County Democratic Party',
        county: 'Lebanon County',
      },
      officeTitle: 'County Committee Member',
      bodyName: 'Lebanon County Democratic Committee',
      seat: w.seat,
      holder: w.winner.holder,
      party: 'democratic',
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2030-05-21',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Lebanon County Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readPaLebanonCountyCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[3], LEBANON_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseLebanonPaCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

// --- 5. Monroe County, PA (Official May 19, 2026 HTML Committee Reports) ---

export function parseMonroePaCommitteeHtml(
  docs: readonly { readonly party: PartyKind; readonly html: string; readonly url: string }[],
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[4];
  const invalid = { kind: 'format', directory: key, url: MONROE_SITE } as const;
  if (!paPrimaryBatch22Period(day) || docs.length === 0) return invalid;

  const winners: {
    readonly party: PartyKind;
    readonly seat: string;
    readonly rawTitle: string;
    readonly pageUrl: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const doc of docs) {
    if (
      !/Results are OFFICIAL/u.test(doc.html) ||
      /UNOFFICIAL/iu.test(doc.html.slice(0, 12_000)) ||
      !/2026 General Primary/iu.test(doc.html)
    ) {
      return invalid;
    }
    const $ = load(doc.html);
    $('table.table').each((_, tbl) => {
      const heading = words($(tbl).find('thead th a').first().text());
      const m = /^MEMBER OF (DEMOCRATIC|REPUBLICAN) COUNTY COMMITTEE\s+(.+)$/iu.exec(heading);
      if (!m?.[1] || !m[2]) return;
      const party: PartyKind = m[1].toUpperCase() === 'DEMOCRATIC' ? 'democratic' : 'republican';
      const seat = titleCasePlace(m[2]);

      let voteFor = 1;
      let writeIns = 0;
      const tallies: CandidateTally[] = [];

      $(tbl)
        .find('tbody tr')
        .each((__, tr) => {
          const text = words($(tr).text());
          const vf = /Vote for not more than (\d+)/iu.exec(text);
          if (vf?.[1]) {
            voteFor = Number(vf[1]);
            return;
          }
          const tds = $(tr).find('td');
          if (tds.length < 2) return;
          const rawName = words(tds.eq(0).text());
          const rawVotes = words(tds.eq(1).text());
          if (!rawName || !/^[\d,]+$/u.test(rawVotes)) return;
          const votes = parseIntVotes(rawVotes);
          if (isWriteInLabel(rawName)) {
            writeIns += votes;
            return;
          }
          if (isNoCandidateLabel(rawName)) return;
          const holder = cleanPartyHolder(rawName);
          if (holder) tallies.push({ holder, votes, rawName });
        });

      const picked = pickDeterministicWinners(tallies, voteFor, writeIns);
      if (!picked.length) {
        vacant++;
        return;
      }
      for (const w of picked) {
        winners.push({ party, seat, rawTitle: heading, pageUrl: doc.url, winner: w });
      }
    });
  }

  const rows: DirectoryRow[] = [];
  for (const w of dedupeWithinParty(winners)) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: `Monroe County ${partyLabel} Party`,
        county: 'Monroe County',
      },
      officeTitle: 'County Committee Member',
      bodyName: `Monroe County ${partyLabel} Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2030-05-21',
      bodyPage: w.pageUrl,
      sourceUrl: MONROE_SITE,
      quote: ['Monroe County Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf: '2026-05-19',
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, MONROE_SITE, rows, vacant, docs.length);
}

export async function readPaMonroeCountyCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[4];
  const [demRes, repRes] = await Promise.all([
    fetchBody(ctx, MONROE_DEM_URL, { class: 'adapter', maxBytes: MAX_HTML_BYTES, state: 'PA' }),
    fetchBody(ctx, MONROE_REP_URL, { class: 'adapter', maxBytes: MAX_HTML_BYTES, state: 'PA' }),
  ]);
  if (demRes.kind !== 'ok') return readFailure(key, demRes);
  if (repRes.kind !== 'ok') return readFailure(key, repRes);
  return parseMonroePaCommitteeHtml(
    [
      {
        party: 'democratic',
        html: Buffer.from(demRes.bytes).toString('utf8'),
        url: demRes.finalUrl,
      },
      {
        party: 'republican',
        html: Buffer.from(repRes.bytes).toString('utf8'),
        url: repRes.finalUrl,
      },
    ],
    ctx.today,
  );
}
