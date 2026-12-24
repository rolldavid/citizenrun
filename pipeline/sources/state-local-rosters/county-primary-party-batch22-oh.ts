// Official certified May 5, 2026 Ohio primary County Central Committee rosters from county BOEs:
// 1. Clermont County, OH — Official Group Detail Primary Democratic & Republican Central Committee
// 2. Trumbull County, OH — Official Summary Primary Democratic & Republican Central Committee
// 3. Wood County, OH — Official Primary Democratic County Central Committee
// 4. Wood County, OH — Official Primary Republican County Central Committee
// Emits only deterministic ballot-listed winners strictly outvoting unresolved write-in totals
// and omitting ties; zero personal contact fields and zero Clarity Elections endpoints.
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
  'oh-clermont-central-committee',
  'oh-trumbull-central-committee',
  'oh-wood-democratic-central-committee',
  'oh-wood-republican-central-committee',
] as const;

const SEP = ' … ';
const MAX_PDF_BYTES = 12_000_000;

const CLERMONT_URL = 'https://boe.clermontcountyohio.gov/OfficialGroupDetail.pdf?t=202605201226100';
const TRUMBULL_URL = 'https://boe.co.trumbull.oh.gov/pdfs/Election%20Summary050526.pdf';
const WOOD_DEM_URL = 'https://boe.woodcountyohio.gov/DocumentCenter/View/731/2026-May-Dem-CC';
const WOOD_REP_URL = 'https://boe.woodcountyohio.gov/DocumentCenter/View/732/2026-May-Rep-CC';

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

export const OH_CLERMONT_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'Clermont County Party Central Committee Members Elected May 5, 2026',
  publisher: 'Clermont County Board of Elections',
  url: CLERMONT_URL,
  hosts: ['boe.clermontcountyohio.gov', 'cms2.revize.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Clermont County Board of Elections May 5, 2026 Primary Group Detail Summary PDF (168 of 168 precincts reporting). Emits deterministic Democratic and Republican County Central Committee winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
};

export const OH_TRUMBULL_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'OH',
  name: 'Trumbull County Party Central Committee Members Elected May 5, 2026',
  publisher: 'Trumbull County Board of Elections',
  url: TRUMBULL_URL,
  hosts: ['boe.co.trumbull.oh.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Trumbull County Board of Elections May 5, 2026 Primary Summary Results Report PDF (158 of 158 precincts reporting). Emits deterministic Democratic and Republican County Central Committee winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
};

export const OH_WOOD_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'OH',
  name: 'Wood County Democratic Central Committee Elected May 5, 2026',
  publisher: 'Wood County Board of Elections',
  url: WOOD_DEM_URL,
  hosts: ['boe.woodcountyohio.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Wood County Board of Elections May 5, 2026 Primary Democratic County Central Committee Results PDF (99 of 99 precincts reporting). Emits deterministic ballot winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
};

export const OH_WOOD_REPUBLICAN_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'OH',
  name: 'Wood County Republican Central Committee Elected May 5, 2026',
  publisher: 'Wood County Board of Elections',
  url: WOOD_REP_URL,
  hosts: ['boe.woodcountyohio.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Wood County Board of Elections May 5, 2026 Primary Republican County Central Committee Results PDF (99 of 99 precincts reporting). Emits deterministic ballot winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
};

export const COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES: readonly DirectorySource[] = [
  OH_CLERMONT_CENTRAL_COMMITTEE,
  OH_TRUMBULL_CENTRAL_COMMITTEE,
  OH_WOOD_DEMOCRATIC_CENTRAL_COMMITTEE,
  OH_WOOD_REPUBLICAN_CENTRAL_COMMITTEE,
] as const;

export function ohPrimaryBatch22Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-05-15' && day < '2028-06-01';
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
    const ka = `${a.unit.name}|${a.party ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`;
    const kb = `${b.unit.name}|${b.party ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`;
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
  const res = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_PDF_BYTES, state: 'OH' });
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

// --- 1. Clermont County, OH ---

export function parseClermontOhCentralCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!ohPrimaryBatch22Period(day)) return invalid;
  const head = lines.slice(0, 15).join(' ');
  if (
    !/OFFICIAL RESULTS/u.test(head) ||
    /UNOFFICIAL/iu.test(head) ||
    !/May 5,\s*2026/iu.test(head) ||
    !/Clermont County/iu.test(head)
  ) {
    return invalid;
  }
  const stampMatch = /Election Summary\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(lines.join(' '));
  const asOf = (stampMatch?.[1] ? parseClarityUsDate(stampMatch[1]) : null) ?? '2026-05-05';

  let curParty: PartyKind | null = null;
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
    if (!curParty || !curSeat) return;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({ party: curParty, seat: curSeat, rawTitle: curTitle, winner: w });
    }
    curParty = null;
    curSeat = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
  };

  for (const line of lines) {
    const m = /^(Dem|Rep)\s+For Member of County Central Committee\s+(.+)$/iu.exec(line);
    if (m?.[1] && m[2]) {
      flush();
      curParty = m[1].toLowerCase() === 'dem' ? 'democratic' : 'republican';
      curSeat = titleCasePlace(m[2]);
      curTitle = line;
      continue;
    }
    if (/^(?:Dem|Rep|Lib)\s+For\s+/iu.test(line) || /^Issue\s+/iu.test(line)) {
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
      /^(?:TOTAL|Election|Day Mail|Overvotes|Undervotes|Precincts|Summary Results|2026 Primary|May 5,|Write-In:|Not Assigned|Report generated)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+\d+(?:\.\d+)?%(?:\s|$)/u.exec(line);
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

  const rows: DirectoryRow[] = [];
  for (const w of dedupeWithinParty(winners)) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'OH',
        kind: null,
        name: `Clermont County ${partyLabel} Party`,
        county: 'Clermont County',
      },
      officeTitle: 'Member of County Central Committee',
      bodyName: `Clermont County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-05',
      termEnd: '2028-05-02',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Clermont County Board of Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readOhClermontCentralCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[0], CLERMONT_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseClermontOhCentralCommitteeLines(
    pdfPagesToLines(fetched.pages),
    fetched.finalUrl,
    ctx.today,
  );
}

// --- 2. Trumbull County, OH ---

export function parseTrumbullOhCentralCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!ohPrimaryBatch22Period(day)) return invalid;
  const head = lines.slice(0, 15).join(' ');
  if (
    !/OFFICIAL RESULTS/u.test(head) ||
    /UNOFFICIAL/iu.test(head) ||
    !/MAY 5,\s*2026/iu.test(head) ||
    !/TRUMBULL COUNTY/iu.test(head)
  ) {
    return invalid;
  }
  const stampMatch = /Election Summary\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(lines.join(' '));
  const asOf = (stampMatch?.[1] ? parseClarityUsDate(stampMatch[1]) : null) ?? '2026-05-05';

  let curParty: PartyKind | null = null;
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
    if (!curParty || !curSeat) return;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({ party: curParty, seat: curSeat, rawTitle: curTitle, winner: w });
    }
    curParty = null;
    curSeat = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
  };

  for (const line of lines) {
    const m = /^(Dem|Rep)-County Central Committee\s+(.+)$/iu.exec(line);
    if (m?.[1] && m[2]) {
      flush();
      curParty = m[1].toLowerCase() === 'dem' ? 'democratic' : 'republican';
      curSeat = words(m[2]);
      curTitle = line;
      continue;
    }
    if (/^(?:Dem|Rep|Lib)-/iu.test(line) || /^Issue\s+/iu.test(line)) {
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
      /^(?:TOTAL|Overvotes|Undervotes|Precincts|SUMMARY RESULTS|PRIMARY\/SPECIAL|MAY 5,|Election Summary|Write-In:|Not Assigned|No Valid Petition)/iu.test(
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

  const rows: DirectoryRow[] = [];
  for (const w of dedupeWithinParty(winners)) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'OH',
        kind: null,
        name: `Trumbull County ${partyLabel} Party`,
        county: 'Trumbull County',
      },
      officeTitle: 'Member of County Central Committee',
      bodyName: `Trumbull County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-05',
      termEnd: '2028-05-02',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Trumbull County Board of Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readOhTrumbullCentralCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[1], TRUMBULL_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseTrumbullOhCentralCommitteeLines(
    pdfPagesToLines(fetched.pages),
    fetched.finalUrl,
    ctx.today,
  );
}

// --- 3-4. Wood County, OH (Democratic & Republican Official Primary PDFs) ---

export function parseWoodOhCentralCommitteeLines(
  lines: readonly string[],
  party: PartyKind,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const partyTag = party === 'democratic' ? 'DEM' : 'REP';
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!ohPrimaryBatch22Period(day)) return invalid;
  const head = lines.slice(0, 12).join(' ');
  const partyHeadRe =
    party === 'democratic'
      ? /Official Election Results\s*-\s*Democra(?:c)?tic County Central Committee/iu
      : /Official Election Results\s*-\s*Republican County Central Committee/iu;
  if (
    !partyHeadRe.test(head) ||
    /Unofficial/iu.test(head) ||
    !/May 5,\s*2026/iu.test(head) ||
    !/Wood County,\s*Ohio/iu.test(head)
  ) {
    return invalid;
  }
  const stampMatch = /(\d{1,2}\/\d{1,2}\/2026)/u.exec(head);
  const asOf = (stampMatch?.[1] ? parseClarityUsDate(stampMatch[1]) : null) ?? '2026-05-05';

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
      winners.push({ party, seat: curSeat, rawTitle: curTitle, winner: w });
    }
    curSeat = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
  };

  const contestRe = new RegExp(
    `^County Central Committee\\s+([A-Za-z0-9-]+)\\s+\\(${partyTag}\\)\\s+\\(Vote for (\\d+)\\)$`,
    'iu',
  );

  for (const line of lines) {
    const m = contestRe.exec(line);
    if (m?.[1] && m[2]) {
      flush();
      curSeat = `Precinct ${m[1]}`;
      curTitle = line;
      curVoteFor = Number(m[2]);
      continue;
    }
    if (!curSeat) continue;
    if (
      /^(?:DEM|REP|Candidate Total|No Valid Petition Filed|Precincts Reported|Total Votes|Page:|Official Election Results|Primary Election|May 5,|Wood County)/iu.test(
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

  const rows: DirectoryRow[] = [];
  for (const w of dedupeWithinParty(winners)) {
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'OH',
        kind: null,
        name: `Wood County ${partyLabel} Party`,
        county: 'Wood County',
      },
      officeTitle: 'Member of County Central Committee',
      bodyName: `Wood County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party,
      selection: 'elected',
      termStart: '2026-05-05',
      termEnd: '2028-05-02',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Wood County Board of Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readOhWoodDemocraticCentralCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[2], WOOD_DEM_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseWoodOhCentralCommitteeLines(
    pdfPagesToLines(fetched.pages),
    'democratic',
    fetched.finalUrl,
    ctx.today,
  );
}

export async function readOhWoodRepublicanCentralCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[3], WOOD_REP_URL, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseWoodOhCentralCommitteeLines(
    pdfPagesToLines(fetched.pages),
    'republican',
    fetched.finalUrl,
    ctx.today,
  );
}
