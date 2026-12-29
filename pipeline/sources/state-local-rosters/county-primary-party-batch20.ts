// Official certified 2026 primary party-office rosters from county election portals and PDFs:
// 1. Dauphin County, PA — May 19, 2026 Official Primary Democratic & Republican County Committee (HTML)
// 2. Franklin County, OH — May 5, 2026 Official Canvass Republican County Central Committee (PDF)
// 3-4. Jackson County, OR — 2026-2028 Sitting Democratic & Republican PCP Rosters (PDFs)
// 5. Yamhill County, OR — May 19, 2026 Official Cumulative PCP Results (PDF, ORS 248.015 >=3 votes)
// 6-7. Laramie County, WY — August 18, 2026 Official Republican & Democratic Precinct Committee (PDFs)
// 8. Saline County, KS — August 4, 2026 Official Primary Precinct Committee (PDF)
// 9. Jefferson County, KS — August 4, 2026 Official Canvassed Primary Precinct Committee (PDF)
// 10. Cumberland County, PA — May 19, 2026 Amended Official Primary State Committee (PDF)
// 11. Northampton County, PA — May 19, 2026 Official Primary County & State Committee (PDF)
// Drops all contact details at parse time; zero Clarity Elections endpoints.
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
  'pa-dauphin-county-committee',
  'oh-franklin-republican-central-committee',
  'or-jackson-democratic-pcp',
  'or-jackson-republican-pcp',
  'or-yamhill-pcp',
  'wy-laramie-republican-precinct-committee',
  'wy-laramie-democratic-precinct-committee',
  'ks-saline-precinct-committee',
  'ks-jefferson-precinct-committee',
  'pa-cumberland-state-committee',
] as const;

const SEP = ' … ';
const MAX_HTML_BYTES = 8_000_000;
const MAX_PDF_BYTES = 12_000_000;

const DAUPHIN_URL = 'https://elections.dauphincounty.gov/Precinct?key=41';
const FRANKLIN_URL =
  'https://vote.franklincountyohio.gov/getmedia/8f366b7c-bc97-4f5c-8d15-659b0e35283d/Franklin-s-Official-Canvass-Summary-with-Group-Detail';
const JACKSON_DEM_URL =
  'https://www.jacksoncountyor.gov/Document%20Center/Departments/Clerk/Elections/Election%20Forms/PCP%20List-Democratic.pdf';
const JACKSON_REP_URL =
  'https://www.jacksoncountyor.gov/Document%20Center/Departments/Clerk/Elections/Election%20Forms/PCP%20List-Republican.pdf';
const YAMHILL_URL = 'https://hhs.co.yamhill.or.us/DocumentCenter/View/20414';
const LARAMIE_REP_URL =
  'https://www.laramiecountywy.gov/files/sharedassets/public/v/1/clerk/documents/election-results/2026-primary/republican-precinct-committee-people.pdf';
const LARAMIE_DEM_URL =
  'https://www.laramiecountywy.gov/files/sharedassets/public/v/1/clerk/documents/election-results/2026-primary/democratic-precinct-committee-people.pdf';
const SALINE_URL =
  'https://www.salinecountyks.gov/media/Election%20Office/election-results/2026%20Primary.pdf';
const JEFFERSON_URL =
  'https://www.jfcountyks.com/DocumentCenter/View/7242/Official-Canvassed-Aug-2026-Primary-Election-Results';
const CUMBERLAND_URL = 'https://www.cumberlandcountypa.gov/DocumentCenter/View/55352';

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

export const PA_DAUPHIN_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Dauphin County Party Committee Members Elected May 19, 2026',
  publisher: 'Dauphin County Bureau of Elections and Voter Registration',
  url: DAUPHIN_URL,
  hosts: ['elections.dauphincounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Dauphin County May 19, 2026 Primary Election HTML results report. Emits deterministic Democratic and Republican Committeeman and Committeewoman ballot winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
};

export const OH_FRANKLIN_REPUBLICAN_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'OH',
  name: 'Franklin County Republican Central Committee Elected May 5, 2026',
  publisher: 'Franklin County Board of Elections',
  url: FRANKLIN_URL,
  hosts: ['vote.franklincountyohio.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Franklin County Board of Elections May 5, 2026 Primary Canvass Summary PDF. Emits deterministic Republican County Central Committee winners (including declared named write-in winners) strictly outvoting unresolved write-ins and omitting ties; zero personal contact fields.',
};

export const OR_JACKSON_DEMOCRATIC_PCP: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'OR',
  name: 'Jackson County 2026-2028 Democratic Precinct Committeeperson List',
  publisher: 'Jackson County Clerk',
  url: JACKSON_DEM_URL,
  hosts: ['www.jacksoncountyor.gov', 'cms2.revize.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Jackson County Clerk 2026-2028 sitting Democratic Precinct Committeeperson roster PDF. Reads only precinct, Elected/Appointed selection, and member name; discards mailing address, phone, and email at parse time.',
};

export const OR_JACKSON_REPUBLICAN_PCP: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'OR',
  name: 'Jackson County 2026-2028 Republican Precinct Committeeperson List',
  publisher: 'Jackson County Clerk',
  url: JACKSON_REP_URL,
  hosts: ['www.jacksoncountyor.gov', 'cms2.revize.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Jackson County Clerk 2026-2028 sitting Republican Precinct Committeeperson roster PDF. Reads only precinct, Elected/Appointed selection, and member name; discards mailing address, phone, and email at parse time.',
};

export const OR_YAMHILL_PCP: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'OR',
  name: 'Yamhill County Official May 19, 2026 Primary Precinct Committeeperson Results',
  publisher: 'Yamhill County Clerk',
  url: YAMHILL_URL,
  hosts: ['hhs.co.yamhill.or.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Yamhill County Clerk May 19, 2026 Primary Cumulative Results - PCP PDF. Emits deterministic Democratic and Republican Precinct Committeeperson ballot winners meeting ORS 248.015 (>=3 votes) and strictly outvoting write-ins; zero personal contact fields.',
};

export const WY_LARAMIE_REPUBLICAN_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'WY',
  name: 'Laramie County Republican Precinct Committee People Elected August 18, 2026',
  publisher: 'Laramie County Clerk',
  url: LARAMIE_REP_URL,
  hosts: ['www.laramiecountywy.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Laramie County Clerk August 18, 2026 Primary Republican Precinct Committee People Summary Results PDF. Emits deterministic top-N Committeeman and Committeewoman ballot winners strictly outvoting write-ins; zero personal contact fields.',
};

export const WY_LARAMIE_DEMOCRATIC_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[6],
  state: 'WY',
  name: 'Laramie County Democratic Precinct Committee People Elected August 18, 2026',
  publisher: 'Laramie County Clerk',
  url: LARAMIE_DEM_URL,
  hosts: ['www.laramiecountywy.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Laramie County Clerk August 18, 2026 Primary Democratic Precinct Committee People Summary Results PDF. Emits deterministic top-N Committeeman and Committeewoman ballot winners strictly outvoting write-ins; zero personal contact fields.',
};

export const KS_SALINE_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[7],
  state: 'KS',
  name: 'Saline County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Saline County Clerk',
  url: SALINE_URL,
  hosts: ['www.salinecountyks.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Saline County Clerk August 4, 2026 Primary Election Results PDF. Emits deterministic Democratic and Republican Precinct Committeeman and Committeewoman winners strictly outvoting write-ins; zero personal contact fields.',
};

export const KS_JEFFERSON_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[8],
  state: 'KS',
  name: 'Jefferson County Precinct Committee Members Elected August 4, 2026',
  publisher: 'Jefferson County Clerk',
  url: JEFFERSON_URL,
  hosts: ['www.jfcountyks.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Canvassed Jefferson County Clerk August 4, 2026 Primary Election Summary Results PDF. Emits deterministic Democratic and Republican Precinct Committeeman and Committeewoman ballot winners strictly outvoting write-ins; zero personal contact fields.',
};

export const PA_CUMBERLAND_STATE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[9],
  state: 'PA',
  name: 'Cumberland County Party State Committee Members Elected May 19, 2026',
  publisher: 'Cumberland County Bureau of Elections',
  url: CUMBERLAND_URL,
  hosts: ['www.cumberlandcountypa.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PRIMARY_FIELDS],
  notes:
    'Official Amended Cumberland County May 19, 2026 General Primary Summary Results PDF. Emits deterministic top-N Democratic and Republican State Committee winners strictly outvoting write-ins; zero personal contact fields.',
};

export const COUNTY_PRIMARY_PARTY_BATCH20_SOURCES: readonly DirectorySource[] = [
  PA_DAUPHIN_COUNTY_COMMITTEE,
  OH_FRANKLIN_REPUBLICAN_CENTRAL_COMMITTEE,
  OR_JACKSON_DEMOCRATIC_PCP,
  OR_JACKSON_REPUBLICAN_PCP,
  OR_YAMHILL_PCP,
  WY_LARAMIE_REPUBLICAN_PRECINCT_COMMITTEE,
  WY_LARAMIE_DEMOCRATIC_PRECINCT_COMMITTEE,
  KS_SALINE_PRECINCT_COMMITTEE,
  KS_JEFFERSON_PRECINCT_COMMITTEE,
  PA_CUMBERLAND_STATE_COMMITTEE,
] as const;

export function countyPrimaryBatch20Period(state: string, day: string): boolean {
  if (!validIsoDay(day)) return false;
  switch (state) {
    case 'PA':
      return day >= '2026-06-01' && day < '2030-06-01';
    case 'OH':
      return day >= '2026-05-15' && day < '2028-06-01';
    case 'OR':
      return day >= '2026-06-01' && day < '2028-06-30';
    case 'WY':
      return day >= '2026-08-25' && day < '2028-09-01';
    case 'KS':
      return day >= '2026-08-15' && day < '2028-09-01';
    default:
      return false;
  }
}

type PartyKind = 'democratic' | 'republican';

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

function parseVoteForLine(line: string): number | null {
  const num = /\bvote\s+for\s+(?:up\s+to\s+)?(\d{1,3})\b/iu.exec(line);
  if (num?.[1]) return Number(num[1]);
  const wordMatch = /\bvote\s+for\s+([a-z]+)\b/iu.exec(line);
  if (wordMatch?.[1]) {
    const val = NUMBER_WORDS[wordMatch[1].toLowerCase()];
    if (val !== undefined) return val;
  }
  return null;
}

function parseIntVotes(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

export function pdfPagesToLines(pages: readonly (readonly PdfItem[])[]): string[] {
  const all: string[] = [];
  for (const page of pages) {
    const rows: { y: number; items: PdfItem[] }[] = [];
    for (const item of page) {
      let bucket = rows.find((r) => Math.abs(r.y - item.y) <= 2);
      if (!bucket) {
        bucket = { y: item.y, items: [] };
        rows.push(bucket);
      }
      bucket.items.push(item);
    }
    rows.sort((a, b) => b.y - a.y);
    for (const row of rows) {
      row.items.sort((a, b) => a.x - b.x);
      const line = words(row.items.map((i) => i.str).join(' '));
      if (line) all.push(line);
    }
  }
  return all;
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

// --- 1. Dauphin County, PA (HTML) ---

export function parseDauphinPaCommitteeHtml(
  html: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!countyPrimaryBatch20Period('PA', day)) return invalid;
  if (/unofficial\s+results/iu.test(html.slice(0, 25_000))) return invalid;

  const $ = load(html);
  const winners: {
    readonly party: PartyKind;
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  $('a[href*="/Races?key=41&race="]').each((_, anchor) => {
    const rawTitle = words($(anchor).text());
    const m =
      /^\(([DR])\)\s+(DEMOCRATIC|REPUBLICAN)\s+COMMITTEE(MAN|WOMAN)\s*-\s*(.+?)\s*\((?:DEM|REP)\)$/iu.exec(
        rawTitle,
      );
    if (!m?.[1] || !m[3] || !m[4]) return;
    const party: PartyKind = m[1].toUpperCase() === 'D' ? 'democratic' : 'republican';
    const officeTitle = m[3].toUpperCase() === 'WOMAN' ? 'Committeewoman' : 'Committeeman';
    const seat = titleCasePlace(m[4]);
    const table = $(anchor).closest('table');
    let writeIns = 0;
    const tallies: CandidateTally[] = [];
    table.find('tr.bg-white').each((__, tr) => {
      const text = words($(tr).text().replaceAll('\u00a0', ' '));
      const rowMatch =
        /^(?:(?:DEM|REP)\s*\.\s*)?(.+?)\s+([\d,]+)\s+\d+(?:\.\d+)?(?:\s+\d+(?:\.\d+)?\s*%)?$/iu.exec(
          text,
        );
      if (!rowMatch?.[1] || !rowMatch[2]) return;
      const candRaw = words(rowMatch[1]);
      const votes = parseIntVotes(rowMatch[2]);
      if (isWriteInLabel(candRaw)) {
        writeIns += votes;
        return;
      }
      if (isNoCandidateLabel(candRaw)) return;
      const holder = cleanPartyHolder(candRaw);
      if (!holder) return;
      tallies.push({ holder, votes, rawName: candRaw });
    });
    const picked = pickDeterministicWinners(tallies, 1, writeIns);
    if (!picked.length) {
      vacant++;
      return;
    }
    for (const w of picked) {
      winners.push({ party, officeTitle, seat, rawTitle, winner: w });
    }
  });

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
        state: 'PA',
        kind: null,
        name: `Dauphin County ${partyLabel} Party`,
        county: 'Dauphin County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Dauphin County ${partyLabel} Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2030-05-21',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Dauphin County Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf: '2026-05-19',
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readPaDauphinCountyCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, DAUPHIN_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'PA',
  });
  if (res.kind !== 'ok') return readFailure(SOURCE_IDS[0], res);
  return parseDauphinPaCommitteeHtml(
    Buffer.from(res.bytes).toString('utf8'),
    res.finalUrl,
    ctx.today,
  );
}

// --- 2. Franklin County, OH Republican Central Committee (PDF) ---

export function parseFranklinOhCentralCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!countyPrimaryBatch20Period('OH', day)) return invalid;
  const headerText = lines.slice(0, 20).join(' ');
  if (!/OFFICIAL RESULTS/iu.test(headerText) || !/May 5,\s*2026/iu.test(headerText)) return invalid;

  const asOfMatch = /Report\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(lines.join(' '));
  const asOf = (asOfMatch?.[1] ? parseClarityUsDate(asOfMatch[1]) : null) ?? '2026-05-05';

  let curSeat: string | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteInTotals = 0;
  let curUnnamedWriteIns = 0;
  let curHasWriteInBreakdown = false;
  let vacant = 0;
  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!curSeat) return;
    const unresolvedWriteIns = curHasWriteInBreakdown
      ? curUnnamedWriteIns
      : curWriteInTotals + curUnnamedWriteIns;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, unresolvedWriteIns);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({ seat: curSeat, rawTitle: curTitle, winner: w });
    }
    curSeat = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteInTotals = 0;
    curUnnamedWriteIns = 0;
    curHasWriteInBreakdown = false;
  };

  for (const line of lines) {
    const startMatch =
      /^Rep\s+For\s+Member\s+of\s+County\s+Central\s+Committee\s+(?:\(write-ins?\)\s+)?(.+)$/iu.exec(
        line,
      );
    if (startMatch?.[1]) {
      flush();
      curTitle = line;
      curSeat = titleCasePlace(startMatch[1]);
      continue;
    }
    if (/^(?:Dem|Rep|Lib)\s+For\s+/iu.test(line) || /^Issue\s+/iu.test(line)) {
      flush();
      continue;
    }
    if (!curSeat) continue;
    const vf = parseVoteForLine(line);
    if (vf !== null) {
      curVoteFor = vf;
      continue;
    }
    const wiTotalsMatch = /^Write-In\s+Totals\s+([\d,]+)/iu.exec(line);
    if (wiTotalsMatch?.[1]) {
      curWriteInTotals += parseIntVotes(wiTotalsMatch[1]);
      continue;
    }
    const notAssignedMatch = /^Not\s+Assigned\s+([\d,]+)/iu.exec(line);
    if (notAssignedMatch?.[1]) {
      curHasWriteInBreakdown = true;
      curUnnamedWriteIns += parseIntVotes(notAssignedMatch[1]);
      continue;
    }
    const bareWiMatch = /^Write-In\s+([\d,]+)/iu.exec(line);
    if (bareWiMatch?.[1]) {
      curUnnamedWriteIns += parseIntVotes(bareWiMatch[1]);
      continue;
    }
    if (
      /^(?:TOTAL|Absentee|Overvotes|Undervotes|Precincts Reporting|Summary |OFFICIAL RESULTS|2026 Primary|Franklin County|May 5,)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const candMatch = /^(.+?)\s+([\d,]+)\s+\d+(?:\.\d+)?%(?:\s|$)/u.exec(line);
    if (candMatch?.[1] && candMatch[2]) {
      const nameRaw = words(candMatch[1]);
      const votes = parseIntVotes(candMatch[2]);
      const namedWriteIn = /^Write-In\s*:\s*(.+)$/iu.exec(nameRaw);
      if (namedWriteIn?.[1]) {
        curHasWriteInBreakdown = true;
        const wiName = words(namedWriteIn[1]);
        // Explicitly disqualified/invalid write-in votes (R.C. 3513.041) are not valid votes for any candidate.
        if (
          /^[-–—\s]*invalid[-–—\s]*$/iu.test(wiName) ||
          /\b(?:invalid|unqualified|disqualified)\b/iu.test(wiName)
        ) {
          continue;
        }
        if (isNoCandidateLabel(wiName)) continue;
        if (
          isWriteInLabel(wiName) ||
          /\b(?:scattered|scattering|unassigned|unresolved|other|misc)\b/iu.test(wiName)
        ) {
          curUnnamedWriteIns += votes;
          continue;
        }
        const holder = cleanPartyHolder(wiName);
        if (holder) {
          curTallies.push({ holder, votes, rawName: wiName });
        } else {
          curUnnamedWriteIns += votes;
        }
        continue;
      }
      if (isWriteInLabel(nameRaw) || /\b(?:scattered|scattering|unresolved)\b/iu.test(nameRaw)) {
        curUnnamedWriteIns += votes;
        continue;
      }
      if (isNoCandidateLabel(nameRaw)) continue;
      const holder = cleanPartyHolder(nameRaw);
      if (holder) {
        curTallies.push({ holder, votes, rawName: nameRaw });
      }
    }
  }
  flush();

  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const w of winners) {
    const k = partyPersonId(w.winner.holder);
    if (seen.has(k)) dups.add(k);
    seen.add(k);
  }

  const rows: DirectoryRow[] = [];
  for (const w of winners) {
    if (dups.has(partyPersonId(w.winner.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'OH',
        kind: null,
        name: 'Franklin County Republican Party',
        county: 'Franklin County',
      },
      officeTitle: 'Member of County Central Committee',
      bodyName: 'Franklin County Republican Central Committee',
      seat: w.seat,
      holder: w.winner.holder,
      party: 'republican',
      selection: 'elected',
      termStart: '2026-05-05',
      termEnd: '2028-05-02',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Franklin County Board of Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readOhFranklinRepublicanCentralCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[1],
    'OH',
    FRANKLIN_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseFranklinOhCentralCommitteeLines(
    pdfPagesToLines(fetched.pages),
    fetched.finalUrl,
    ctx.today,
  );
}

// --- 3-4. Jackson County, OR Sitting PCP Lists (PDFs, drops contact fields at parse time) ---

export function parseJacksonOrPcpLines(
  lines: readonly string[],
  party: PartyKind,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!countyPrimaryBatch20Period('OR', day)) return invalid;

  const head = lines.slice(0, 10).join(' ');
  if (!new RegExp(`2026-2028\\s+${partyLabel}\\s+Precinct\\s+Committeeperson`, 'iu').test(head)) {
    return invalid;
  }
  const updatedMatch = /last updated on\s+(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(head);
  const asOf = (updatedMatch?.[1] ? parseClarityUsDate(updatedMatch[1]) : null) ?? '2026-06-23';

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  for (const line of lines) {
    const m = /^\d+\.\s+Precinct\s+([A-Za-z0-9-]+)\s+[–-]\s+(Elected|Appointed),\s*(.+)$/iu.exec(
      line,
    );
    if (!m?.[1] || !m[2] || !m[3]) continue;
    const seat = `Precinct ${m[1]}`;
    const selection = m[2].toLowerCase() === 'appointed' ? 'appointed' : 'elected';
    // Split on comma and retain ONLY the person's name (plus generational suffix if separated by comma).
    const parts = m[3].split(',').map((p) => words(p));
    let rawName = parts[0] ?? '';
    if (parts[1] && /^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(parts[1])) {
      rawName = `${rawName}, ${parts[1]}`;
    }
    const holder = cleanPartyHolder(rawName);
    if (!holder) continue;
    const dedupe = `${seat}|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'OR',
        kind: null,
        name: `Jackson County ${partyLabel} Party`,
        county: 'Jackson County',
      },
      officeTitle: 'Precinct Committeeperson',
      bodyName: `Jackson County ${partyLabel} Central Committee`,
      seat,
      holder,
      party,
      selection,
      termStart: '2026-06-23',
      termEnd: '2028-06-20',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Jackson County Clerk', `${seat} - ${m[2]}`, holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, 0);
}

export async function readOrJacksonDemocraticPcp(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[2],
    'OR',
    JACKSON_DEM_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseJacksonOrPcpLines(
    pdfPagesToLines(fetched.pages),
    'democratic',
    fetched.finalUrl,
    ctx.today,
  );
}

export async function readOrJacksonRepublicanPcp(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[3],
    'OR',
    JACKSON_REP_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseJacksonOrPcpLines(
    pdfPagesToLines(fetched.pages),
    'republican',
    fetched.finalUrl,
    ctx.today,
  );
}

// --- 5. Yamhill County, OR Official May 19, 2026 PCP Cumulative Results (PDF) ---

export function parseYamhillOrPcpLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[4];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!countyPrimaryBatch20Period('OR', day)) return invalid;
  const head = lines.slice(0, 20).join(' ');
  if (
    !/Official Results/iu.test(head) ||
    !/Yamhill County/iu.test(head) ||
    !/5\/19\/2026|May 19,\s*2026/iu.test(head)
  ) {
    return invalid;
  }
  const runDateMatch =
    /Run Date\s+(\d{2}\/\d{2}\/2026)|(\d{2}\/\d{2}\/2026)\s+\d{1,2}:\d{2}/iu.exec(head);
  const asOf =
    (runDateMatch?.[1] || runDateMatch?.[2]
      ? parseClarityUsDate(runDateMatch[1] ?? runDateMatch[2] ?? '')
      : null) ?? '2026-05-19';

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
    // ORS 248.015 requires at least 3 votes for election as Precinct Committeeperson.
    const eligible = curTallies.filter((t) => t.votes >= 3);
    const picked = pickDeterministicWinners(eligible, curVoteFor, curWriteIns);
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
    const contestMatch =
      /^Precinct\s+(\d+[A-Za-z0-9-]*)\s+Committee\s+Person\s*-\s*(Democrat|Republican)\b/iu.exec(
        line,
      );
    if (contestMatch?.[1] && contestMatch[2]) {
      flush();
      curParty = contestMatch[2].toLowerCase().startsWith('dem') ? 'democratic' : 'republican';
      curSeat = `Precinct ${contestMatch[1]}`;
      curTitle = line;
      const vfInline = parseVoteForLine(line);
      if (vfInline !== null) curVoteFor = vfInline;
      continue;
    }
    if (!curSeat) continue;
    const vf = parseVoteForLine(line);
    if (vf !== null) {
      curVoteFor = vf;
      continue;
    }
    const wiMatch = /^(?:Misc\.\s*)?Write-?in:?\s+([\d,]+)/iu.exec(line);
    if (wiMatch?.[1]) {
      curWriteIns += parseIntVotes(wiMatch[1]);
      continue;
    }
    if (
      /^(?:Cast Votes:|Undervotes:|Overvotes:|Precincts|Counted|Voters|Ballots|Choice|Cumulative|May 19|Run |Yamhill|Primary Election|Page \d|Official Results|Registered)/iu.test(
        line,
      )
    ) {
      continue;
    }
    // Candidate row: "Alex Thurber 101 100.00% 101 100.00%"
    const candMatch = /^(.+?)\s+([\d,]+)\s+\d+\.\d+%\s+([\d,]+)\s+\d+\.\d+%$/u.exec(line);
    if (candMatch?.[1] && candMatch[3]) {
      const nameRaw = words(candMatch[1]);
      if (isWriteInLabel(nameRaw) || isNoCandidateLabel(nameRaw)) continue;
      const holder = cleanPartyHolder(nameRaw);
      if (holder) {
        curTallies.push({ holder, votes: parseIntVotes(candMatch[3]), rawName: nameRaw });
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
        state: 'OR',
        kind: null,
        name: `Yamhill County ${partyLabel} Party`,
        county: 'Yamhill County',
      },
      officeTitle: 'Precinct Committeeperson',
      bodyName: `Yamhill County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-06-23',
      termEnd: '2028-06-20',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Yamhill County Clerk', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readOrYamhillPcp(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[4],
    'OR',
    YAMHILL_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseYamhillOrPcpLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

// --- 6-7. Laramie County, WY Official August 18, 2026 Precinct Committee (PDFs) ---

export function parseLaramieWyCommitteeLines(
  lines: readonly string[],
  party: PartyKind,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'republican' ? SOURCE_IDS[5] : SOURCE_IDS[6];
  const partyLabel = party === 'republican' ? 'Republican' : 'Democratic';
  const partyTag = party === 'republican' ? 'REP' : 'DEM';
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!countyPrimaryBatch20Period('WY', day)) return invalid;
  const head = lines.slice(0, 20).join(' ');
  if (
    !/Official Results/iu.test(head) ||
    !/August 18,\s*2026/iu.test(head) ||
    !/Laramie County/iu.test(head)
  ) {
    return invalid;
  }

  let curOffice: string | null = null;
  let curSeat: string | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteIns = 0;
  let vacant = 0;
  const winners: {
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!curSeat || !curOffice) return;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({ officeTitle: curOffice, seat: curSeat, rawTitle: curTitle, winner: w });
    }
    curOffice = null;
    curSeat = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
  };

  const headingRe = new RegExp(`^${partyTag}\\s+COMMITTEE(MEN|WOMEN)\\s+([0-9-]+)$`, 'iu');

  for (const line of lines) {
    const m = headingRe.exec(line);
    if (m?.[1] && m[2]) {
      flush();
      curOffice =
        m[1].toUpperCase() === 'WOMEN' ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      curSeat = `Precinct ${m[2]}`;
      curTitle = line;
      continue;
    }
    if (!curSeat) continue;
    const vf = parseVoteForLine(line);
    if (vf !== null) {
      curVoteFor = vf;
      continue;
    }
    const wiMatch = /^Write-In Totals\s+([\d,]+)/iu.exec(line);
    if (wiMatch?.[1]) {
      curWriteIns += parseIntVotes(wiMatch[1]);
      continue;
    }
    if (/^Total Votes Cast|^Contest Totals/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:TOTAL|Election|Day|Overvotes|Undervotes|Laramie County|Official Results|Summary Results|Primary Election|August 18|Statistics|Registered|Ballots|Voter Turnout|Page )/iu.test(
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

  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const w of winners) {
    const k = partyPersonId(w.winner.holder);
    if (seen.has(k)) dups.add(k);
    seen.add(k);
  }

  const rows: DirectoryRow[] = [];
  for (const w of winners) {
    if (dups.has(partyPersonId(w.winner.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'WY',
        kind: null,
        name: `Laramie County ${partyLabel} Party`,
        county: 'Laramie County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Laramie County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party,
      selection: 'elected',
      termStart: '2026-08-18',
      termEnd: '2028-08-22',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Laramie County Clerk', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf: '2026-08-18',
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readWyLaramieRepublicanPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[5],
    'WY',
    LARAMIE_REP_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseLaramieWyCommitteeLines(
    pdfPagesToLines(fetched.pages),
    'republican',
    fetched.finalUrl,
    ctx.today,
  );
}

export async function readWyLaramieDemocraticPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[6],
    'WY',
    LARAMIE_DEM_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseLaramieWyCommitteeLines(
    pdfPagesToLines(fetched.pages),
    'democratic',
    fetched.finalUrl,
    ctx.today,
  );
}

// --- 8. Saline County, KS Official August 4, 2026 Primary Precinct Committee (PDF) ---

export function parseSalineKsCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[7];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!countyPrimaryBatch20Period('KS', day)) return invalid;
  const head = lines.slice(0, 20).join(' ');
  if (
    !/\bOFFICIAL\b/u.test(head) ||
    !/\bELECTION RESULTS\b/u.test(head) ||
    /UNOFFICIAL/iu.test(head) ||
    !/August 4,\s*2026/iu.test(head) ||
    !/Saline County/iu.test(head)
  ) {
    return invalid;
  }
  const stampMatch = /Election Summary\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(head);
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
    const m = /^(DEM|REP)\s+For\s+Precinct\s+Committee(man|woman)\s+(.+)$/iu.exec(line);
    if (m?.[1] && m[2] && m[3]) {
      flush();
      curParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      curOffice =
        m[2].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      curSeat = titleCasePlace(m[3]);
      curTitle = line;
      continue;
    }
    if (/^(?:DEM|REP)\s+For\s+/iu.test(line)) {
      flush();
      continue;
    }
    if (!curSeat) continue;
    const vf = parseVoteForLine(line);
    if (vf !== null) {
      curVoteFor = vf;
      continue;
    }
    const wiMatch = /^Write-In Totals\s+([\d,]+)/iu.exec(line);
    if (wiMatch?.[1]) {
      curWriteIns += parseIntVotes(wiMatch[1]);
      continue;
    }
    if (/^Total Votes Cast/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:TOTAL|Election|Day|Advance|Canvass|Write-In:|Not Assigned|Overvotes|Undervotes|Contest|Precincts|Summary Results|2026 Primary|August 4|OFFICIAL|Saline County|Page )/iu.test(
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
        state: 'KS',
        kind: null,
        name: `Saline County ${partyLabel} Party`,
        county: 'Saline County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Saline County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-08-05',
      termEnd: '2028-08-02',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Saline County Clerk', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readKsSalinePrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[7],
    'KS',
    SALINE_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseSalineKsCommitteeLines(pdfPagesToLines(fetched.pages), fetched.finalUrl, ctx.today);
}

// --- 9. Jefferson County, KS Official Canvassed August 4, 2026 Primary (PDF) ---

export function parseJeffersonKsCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[8];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!countyPrimaryBatch20Period('KS', day)) return invalid;
  const head = lines.slice(0, 20).join(' ');
  if (
    !/Official Canvassed Results/iu.test(head) ||
    !/August 4,\s*2026/iu.test(head) ||
    !/Jefferson County/iu.test(head)
  ) {
    return invalid;
  }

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
    const m = /^(DEM|REP)\s+For\s+(.+?)\s+Pct\.?\s+Committee(man|woman)$/iu.exec(line);
    if (m?.[1] && m[2] && m[3]) {
      flush();
      curParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      curOffice =
        m[3].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      curSeat = titleCasePlace(m[2]);
      curTitle = line;
      continue;
    }
    if (/^(?:DEM|REP)\s+For\s+/iu.test(line)) {
      flush();
      continue;
    }
    if (!curSeat) continue;
    const vf = parseVoteForLine(line);
    if (vf !== null) {
      curVoteFor = vf;
      continue;
    }
    const wiMatch = /^Write-In Totals\s+([\d,]+)/iu.exec(line);
    if (wiMatch?.[1]) {
      curWriteIns += parseIntVotes(wiMatch[1]);
      continue;
    }
    if (/^Total Votes Cast/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:TOTAL|Write-In:|Not Assigned|Overvotes|Undervotes|Contest|Precincts|Official Canvassed|Election Summary|2026 Primary|Jefferson County|August 4|Page )/iu.test(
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
        state: 'KS',
        kind: null,
        name: `Jefferson County ${partyLabel} Party`,
        county: 'Jefferson County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Jefferson County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-08-05',
      termEnd: '2028-08-02',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Jefferson County Clerk', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf: '2026-08-04',
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readKsJeffersonPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[8],
    'KS',
    JEFFERSON_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseJeffersonKsCommitteeLines(
    pdfPagesToLines(fetched.pages),
    fetched.finalUrl,
    ctx.today,
  );
}

// --- 10. Cumberland County, PA Official May 19, 2026 State Committee (PDF) ---

export function parseCumberlandPaStateCommitteeLines(
  lines: readonly string[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[9];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!countyPrimaryBatch20Period('PA', day)) return invalid;
  const head = lines.slice(0, 20).join(' ');
  if (
    /UNOFFICIAL/iu.test(head) ||
    !/May 19,\s*2026/iu.test(head) ||
    !/Cumberland County/iu.test(head)
  ) {
    return invalid;
  }
  const stampMatch = /-\s*(\d{2}\/\d{2}\/2026)\s+\d{1,2}:\d{2}/iu.exec(lines.join(' '));
  const asOf = (stampMatch?.[1] ? parseClarityUsDate(stampMatch[1]) : null) ?? '2026-05-19';

  let curParty: PartyKind | null = null;
  let curTitle = '';
  let curVoteFor = 1;
  let curTallies: CandidateTally[] = [];
  let curWriteIns = 0;
  let vacant = 0;
  const winners: {
    readonly party: PartyKind;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];

  const flush = (): void => {
    if (!curParty) return;
    const picked = pickDeterministicWinners(curTallies, curVoteFor, curWriteIns);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({ party: curParty, rawTitle: curTitle, winner: w });
    }
    curParty = null;
    curTitle = '';
    curVoteFor = 1;
    curTallies = [];
    curWriteIns = 0;
  };

  for (const line of lines) {
    const m =
      /^(DEM|REP)\s+MEMBER\s+OF\s+THE\s+(DEMOCRATIC|REPUBLICAN)\s+STATE\s+COMMITTEE\b/iu.exec(line);
    if (m?.[1]) {
      flush();
      curParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      curTitle = line;
      continue;
    }
    if (/^(?:DEM|REP)\s+(?:GOVERNOR|LIEUTENANT|REPRESENTATIVE|SENATOR|JUDGE)/iu.test(line)) {
      flush();
      continue;
    }
    if (!curParty) continue;
    const vf = parseVoteForLine(line);
    if (vf !== null) {
      curVoteFor = vf;
      continue;
    }
    const wiMatch = /^Write-In Totals\s+([\d,]+)/iu.exec(line);
    if (wiMatch?.[1]) {
      curWriteIns += parseIntVotes(wiMatch[1]);
      continue;
    }
    if (/^Not Assigned\b|^Result Book Summary|^Summary Results Report/iu.test(line)) {
      if (/^Not Assigned\b/iu.test(line)) flush();
      continue;
    }
    if (/^(?:Provisional|Mail|Election|TOTAL|Write-In:|Overvotes|Undervotes|Page )/iu.test(line)) {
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
  for (const w of winners) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: `Cumberland County ${partyLabel} Party`,
        county: 'Cumberland County',
      },
      officeTitle: `Member of ${partyLabel} State Committee`,
      bodyName: `Pennsylvania ${partyLabel} State Committee`,
      seat: 'Cumberland County',
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2030-05-21',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Cumberland County Bureau of Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows, vacant);
}

export async function readPaCumberlandStateCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(
    ctx,
    SOURCE_IDS[9],
    'PA',
    CUMBERLAND_URL,
    deps.pdfItems ?? pdfItems,
  );
  if (!('pages' in fetched)) return fetched;
  return parseCumberlandPaStateCommitteeLines(
    pdfPagesToLines(fetched.pages),
    fetched.finalUrl,
    ctx.today,
  );
}
