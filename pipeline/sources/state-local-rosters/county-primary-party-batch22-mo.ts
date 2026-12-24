// Official certified August 4, 2026 Missouri primary County Central Committee rosters:
// 1. Jackson County, MO (JCEB) — Official August 4, 2026 Primary Election Summary (2-column PDF)
// 2. Greene County, MO — Official August 4, 2026 Primary Election Summary (Electionware PDF)
// Emits only deterministic Democratic and Republican Committeeman and Committeewoman winners
// strictly outvoting unresolved write-in totals and omitting ties; zero personal contact fields
// and zero Clarity Elections endpoints.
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

export const SOURCE_IDS = ['mo-jackson-central-committee', 'mo-greene-central-committee'] as const;

const SEP = ' … ';
const MAX_PDF_BYTES = 10_000_000;

const JACKSON_URL = 'https://jcebmo.org/wp-content/uploads/Election-Summary08.04.26.pdf';
const GREENE_URL =
  'https://vote.greenecountymo.gov/wp-content/uploads/2026/08/Election-Summary-Official.pdf';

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

export const MO_JACKSON_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MO',
  name: 'Jackson County Central Committee Members Elected August 4, 2026',
  publisher: 'Jackson County Board of Election Commissioners',
  url: JACKSON_URL,
  hosts: ['jcebmo.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Jackson County Board of Election Commissioners August 4, 2026 Primary Election Summary Report PDF (126 of 126 precincts reporting). Splits two-column layout by x-coordinate and emits deterministic Democratic and Republican Central Committeeman and Committeewoman ballot winners strictly outvoting write-ins; zero personal contact fields.',
};

export const MO_GREENE_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MO',
  name: 'Greene County Central Committee Members Elected August 4, 2026',
  publisher: 'Greene County Clerk',
  url: GREENE_URL,
  hosts: ['vote.greenecountymo.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Greene County Clerk August 4, 2026 Primary Summary Results Report PDF (81 of 81 precincts reporting). Emits deterministic Democratic and Republican Central Committeeman and Committeewoman ballot winners strictly outvoting write-in totals; zero personal contact fields.',
};

export const COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES: readonly DirectorySource[] = [
  MO_JACKSON_CENTRAL_COMMITTEE,
  MO_GREENE_CENTRAL_COMMITTEE,
] as const;

export function moPrimaryBatch22Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-15' && day < '2028-09-01';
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
  url: string,
  readItems: PdfItemsReader,
): Promise<
  { readonly pages: readonly (readonly PdfItem[])[]; readonly finalUrl: string } | DirectoryRead
> {
  const res = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_PDF_BYTES, state: 'MO' });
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

function columnLines(items: readonly PdfItem[]): string[] {
  const rows: { y: number; items: PdfItem[] }[] = [];
  for (const item of items) {
    let bucket = rows.find((r) => Math.abs(r.y - item.y) <= 2);
    if (!bucket) {
      bucket = { y: item.y, items: [] };
      rows.push(bucket);
    }
    bucket.items.push(item);
  }
  rows.sort((a, b) => b.y - a.y);
  const out: string[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    const line = words(row.items.map((i) => i.str).join(' '));
    if (line) out.push(line);
  }
  return out;
}

// --- 1. Jackson County, MO (JCEB Two-Column Election Summary PDF) ---

export function parseJacksonMoCentralCommitteePages(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!moPrimaryBatch22Period(day) || pages.length === 0) return invalid;

  const firstPageHeader = pdfPagesToLines([pages[0] ?? []])
    .slice(0, 12)
    .join(' ');
  if (
    !/JACKSON COUNTY,\s*MISSOURI/iu.test(firstPageHeader) ||
    !/AUGUST 4,\s*2026/iu.test(firstPageHeader) ||
    !/\bOFFICIAL\b/u.test(firstPageHeader) ||
    /UNOFFICIAL/iu.test(firstPageHeader)
  ) {
    return invalid;
  }
  const dateMatch = /Date:\s*(\d{1,2}\/\d{1,2}\/2026)/iu.exec(firstPageHeader);
  const asOf = (dateMatch?.[1] ? parseClarityUsDate(dateMatch[1]) : null) ?? '2026-08-04';

  // Split every page below the header band into left column (x < 305) and right column (x >= 305).
  const stream: string[] = [];
  for (const page of pages) {
    const headerFloorY = page
      .filter((it) => /Registered Voters|OFFICIAL/u.test(it.str))
      .reduce((min, it) => Math.min(min, it.y), 9999);
    const body = headerFloorY < 9999 ? page.filter((it) => it.y < headerFloorY - 4) : page;
    const left = columnLines(body.filter((it) => it.x < 305));
    const right = columnLines(body.filter((it) => it.x >= 305));
    stream.push(...left, ...right);
  }

  let curOffice: string | null = null;
  let curSeat: string | null = null;
  let curParty: PartyKind | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteIns = 0;
  let pendingContest = false;
  let vacant = 0;
  const winners: {
    readonly party: PartyKind;
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (curParty && curOffice && curSeat) {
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
    }
    curOffice = null;
    curSeat = null;
    curParty = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
    pendingContest = false;
  };

  for (const line of stream) {
    const commM = /^(.+?)\s+COMMITTEE(MAN|WOMAN)$/iu.exec(line);
    if (commM?.[1] && commM[2]) {
      flush();
      curSeat = titleCasePlace(commM[1]);
      curOffice =
        commM[2].toUpperCase() === 'WOMAN' ? 'Central Committeewoman' : 'Central Committeeman';
      curTitle = line;
      pendingContest = true;
      continue;
    }
    if (pendingContest) {
      const pm = /^\((DEMOCRATIC|REPUBLICAN|LIBERTARIAN)\)$/iu.exec(line);
      if (pm?.[1]) {
        pendingContest = false;
        const p = pm[1].toUpperCase();
        if (p === 'DEMOCRATIC') curParty = 'democratic';
        else if (p === 'REPUBLICAN') curParty = 'republican';
        else {
          curOffice = null;
          curSeat = null;
        }
        continue;
      }
    }
    if (/^\((?:DEMOCRATIC|REPUBLICAN|LIBERTARIAN)\)$/iu.test(line)) {
      flush();
      continue;
    }
    if (!curParty || !curSeat) continue;
    const vf = /^Vote For (\d+)$/iu.exec(line);
    if (vf?.[1]) {
      curVoteFor = Number(vf[1]);
      continue;
    }
    if (
      /^(?:Number of Precincts|Precincts Reporting|Total Votes|No Candidate Filed)/iu.test(line)
    ) {
      continue;
    }
    const wiMatch = /^Write-in\s+([\d,]+)\s+\d+(?:\.\d+)?%$/iu.exec(line);
    if (wiMatch?.[1]) {
      curWriteIns += parseIntVotes(wiMatch[1]);
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+\d+(?:\.\d+)?%$/u.exec(line);
    if (candMatch?.[1] && candMatch[2]) {
      const nameRaw = words(candMatch[1]);
      if (isWriteInLabel(nameRaw)) {
        curWriteIns += parseIntVotes(candMatch[2]);
        continue;
      }
      if (isNoCandidateLabel(nameRaw)) continue;
      const holder = cleanPartyHolder(nameRaw);
      if (holder) {
        curTallies.push({ holder, votes: parseIntVotes(candMatch[2]), rawName: nameRaw });
      }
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
      directory: key,
      unit: {
        state: 'MO',
        kind: null,
        name: `Jackson County ${partyLabel} Party`,
        county: 'Jackson County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Jackson County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-08-04',
      termEnd: '2028-08-08',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Jackson County Election Board', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readMoJacksonCentralCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[0], JACKSON_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseJacksonMoCentralCommitteePages(fetched.pages, fetched.finalUrl, ctx.today);
}

// --- 2. Greene County, MO (Electionware Official Summary PDF) ---

export function parseGreeneMoCentralCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!moPrimaryBatch22Period(day)) return invalid;
  const head = lines.slice(0, 15).join(' ');
  if (
    !/OFFICIAL RESULTS/u.test(head) ||
    /UNOFFICIAL/iu.test(head) ||
    !/August 4,\s*2026/iu.test(head) ||
    !/Greene County/iu.test(head)
  ) {
    return invalid;
  }
  const stampMatch = /Election Summary\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(lines.join(' '));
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
    const m = /^(REP|DEM)\s+For\s+Committee(man|woman)\s*-\s*(.+)$/iu.exec(line);
    if (m?.[1] && m[2] && m[3]) {
      flush();
      curParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      curOffice =
        m[2].toLowerCase() === 'woman' ? 'Central Committeewoman' : 'Central Committeeman';
      curSeat = titleCasePlace(m[3]);
      curTitle = line;
      continue;
    }
    if (/^(?:REP|DEM|LIB)\s+For\s+/iu.test(line)) {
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
      /^(?:TOTAL|Overvotes|Undervotes|Precincts|Summary Results|MO Greene|August 4,|Election Summary|Not Assigned|Write-In:|Report generated)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+\d+(?:\.\d+)?%$/u.exec(line);
    if (candMatch?.[1] && candMatch[2]) {
      const nameRaw = words(candMatch[1]);
      if (isWriteInLabel(nameRaw)) {
        curWriteIns += parseIntVotes(candMatch[2]);
        continue;
      }
      if (isNoCandidateLabel(nameRaw)) continue;
      const holder = cleanPartyHolder(nameRaw);
      if (holder) {
        curTallies.push({ holder, votes: parseIntVotes(candMatch[2]), rawName: nameRaw });
      }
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
      directory: key,
      unit: {
        state: 'MO',
        kind: null,
        name: `Greene County ${partyLabel} Party`,
        county: 'Greene County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Greene County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-08-04',
      termEnd: '2028-08-08',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Greene County Clerk', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readMoGreeneCentralCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[1], GREENE_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseGreeneMoCentralCommitteeLines(
    pdfPagesToLines(fetched.pages),
    fetched.finalUrl,
    ctx.today,
  );
}
