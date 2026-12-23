// Illinois certified March 17, 2026 General Primary Precinct Committeeperson rosters
// (10 ILCS 5/7-8(b), 2026-2028 term) from two county clerk websites:
// 1-2. Williamson County Clerk — Official EL52 Numbered Key Canvass TXT (Democratic & Republican)
// 3.   Tazewell County Clerk — Final Results Democratic Precinct Committeeperson PDF
// Excludes State Central Committeeperson races; emits only deterministic winners strictly
// outvoting ties and write-ins; source documents contain zero personal contact fields.
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  parseShortUsDate,
  parseUsDate,
  partyPersonId,
  pickDeterministicWinners,
  streamDocumentBytes,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'il-williamson-democratic-committeepersons',
  'il-williamson-republican-committeepersons',
  'il-tazewell-democratic-committeepersons',
] as const;

const WILLIAMSON_TXT =
  'https://www.williamsoncountyil.gov/wp-content/uploads/2026/11/NUMBER-KEY-CANVASS-002.txt';
const TAZEWELL_DEM_PDF =
  'https://tazewell-il.gov/wp-content/uploads/2026/04/2026-GP-Finail-DEM-PC.pdf';

const IL_FIELDS = [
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

export const IL_WILLIAMSON_DEMOCRATIC_COMMITTEEPERSONS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'Williamson County Democratic Precinct Committeepersons Elected March 17, 2026',
  publisher: 'Williamson County Clerk',
  url: WILLIAMSON_TXT,
  hosts: ['www.williamsoncountyil.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...IL_FIELDS],
  notes:
    'Official Williamson County Clerk March 17, 2026 General Primary EL52 Numbered Key Canvass plain-text report. Emits deterministic Democratic Precinct Committeeperson winners strictly outvoting ties and write-ins; zero personal contact fields.',
};

export const IL_WILLIAMSON_REPUBLICAN_COMMITTEEPERSONS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'IL',
  name: 'Williamson County Republican Precinct Committeepersons Elected March 17, 2026',
  publisher: 'Williamson County Clerk',
  url: WILLIAMSON_TXT,
  hosts: ['www.williamsoncountyil.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...IL_FIELDS],
  notes:
    'Official Williamson County Clerk March 17, 2026 General Primary EL52 Numbered Key Canvass plain-text report. Emits deterministic Republican Precinct Committeeperson winners strictly outvoting ties and write-ins; zero personal contact fields.',
};

export const IL_TAZEWELL_DEMOCRATIC_COMMITTEEPERSONS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'IL',
  name: 'Tazewell County Democratic Precinct Committeepersons Elected March 17, 2026',
  publisher: 'Tazewell County Clerk & Recorder of Deeds',
  url: TAZEWELL_DEM_PDF,
  hosts: ['tazewell-il.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...IL_FIELDS],
  notes:
    'Official Tazewell County Clerk March 17, 2026 General Primary Final Results Democratic Precinct Committeeperson PDF (82 of 82 precincts reporting). Emits deterministic Democratic Precinct Committeeperson winners strictly outvoting ties and write-ins; zero personal contact fields.',
};

export const IL_PARTY_BATCH17_SOURCES: readonly DirectorySource[] = [
  IL_WILLIAMSON_DEMOCRATIC_COMMITTEEPERSONS,
  IL_WILLIAMSON_REPUBLICAN_COMMITTEEPERSONS,
  IL_TAZEWELL_DEMOCRATIC_COMMITTEEPERSONS,
] as const;

export function ilPartyBatch17Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-04-01' && day < '2028-04-01';
}

function makeIlRow(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly publisher: string;
  readonly party: 'democratic' | 'republican';
  readonly seat: string;
  readonly holder: NonNullable<ReturnType<typeof cleanPartyHolder>>;
  readonly url: string;
  readonly rawTitle: string;
  readonly readOn: string;
  readonly asOf: string | null;
}): DirectoryRow {
  const partyLabel = input.party === 'democratic' ? 'Democratic' : 'Republican';
  return directoryRow({
    directory: input.key,
    unit: {
      state: 'IL',
      kind: null,
      name: `${input.county} County ${partyLabel} Party`,
      county: `${input.county} County`,
    },
    officeTitle: `Precinct Committeeperson, ${input.seat}`,
    bodyName: `${input.county} County ${partyLabel} Central Committee`,
    seat: input.seat,
    holder: input.holder,
    party: input.party,
    selection: 'elected',
    termStart: '2026-03-17',
    termEnd: '2028-03-21',
    bodyPage: input.url,
    sourceUrl: input.url,
    quote: [input.publisher, input.rawTitle, input.holder.full].join(PARTY_SEP),
    readOn: input.readOn,
    asOf: input.asOf,
  });
}

// --- 1-2. Williamson County, IL (EL52 Numbered Key Canvass TXT) ---

export function parseIlWilliamsonCanvassText(
  rawText: string,
  party: 'democratic' | 'republican',
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: WILLIAMSON_TXT } as const;
  if (!ilPartyBatch17Period(day)) return invalid;

  // Strip PCL printer escape codes from the top of the EL52 canvass text.
  const esc = String.fromCharCode(27);
  const lines = rawText
    .split(/\r?\n/u)
    .map((l) => (l.includes(esc) ? l.slice(0, l.indexOf(esc)) : l));
  if (!lines.some((l) => /NUMBERED KEY CANVASS/iu.test(l) && /\bOFFICIAL\b/u.test(l))) {
    return invalid;
  }

  let asOf: string | null = null;
  for (const l of lines) {
    if (/RUN DATE:/iu.test(l)) {
      asOf = parseShortUsDate(l);
      if (asOf) break;
    }
  }
  if (!asOf || !asOf.startsWith('2026-')) return invalid;

  const wantSection = party === 'democratic' ? 'DEMOCRATIC' : 'REPUBLICAN';
  let currentSection = '';

  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const hdr = /NUMBERED KEY CANVASS\s+(DEMOCRATIC|REPUBLICAN)\s+OFFICIAL/iu.exec(line);
    if (hdr?.[1]) {
      currentSection = hdr[1].toUpperCase();
      i++;
      continue;
    }

    const pcMatch = /^PCT\.\s*COMMITTEEPERSON\s+(.+)$/iu.exec(line.trim());
    if (!pcMatch?.[1] || currentSection !== wantSection) {
      i++;
      continue;
    }

    const rawTitle = words(line);
    const seat = titleCasePlace(words(pcMatch[1]));
    let voteFor = 1;
    let writeIns = 0;
    const tallies: CandidateTally[] = [];
    let j = i + 1;

    while (j < lines.length) {
      const sub = lines[j] ?? '';
      if (/^={10,}/u.test(sub.trim()) || /^\s*-{6,}/u.test(sub)) break;
      const vf = /\(VOTE FOR\)\s+(\d+)/iu.exec(sub);
      if (vf?.[1]) {
        voteFor = Number(vf[1]);
        j++;
        continue;
      }
      // EL52 lines may hold one or two `NN = LABEL  VOTES  [PCT]` pairs side by side.
      const pairs = sub.split(/\s{2,}(?=\d{2}\s*=)/u);
      for (const pair of pairs) {
        const m = /^\s*\d{2}\s*=\s*(.+?)\s+(\d[\d,]*)(?:\s+\d*\.\d+)?\s*$/u.exec(pair);
        if (!m?.[1] || !m[2]) continue;
        const label = words(m[1]);
        const votes = Number(m[2].replaceAll(',', ''));
        if (/\bWRITE[- ]?IN\b/iu.test(label)) {
          writeIns += votes;
          continue;
        }
        if (/^(?:NO CANDIDATE|OVER VOTES|UNDER VOTES|TOTAL VOTES)$/iu.test(label)) continue;
        const holder = cleanPartyHolder(label);
        if (!holder) continue;
        tallies.push({ holder, votes, rawName: label });
      }
      j++;
    }

    const picked = pickDeterministicWinners(tallies, voteFor, writeIns);
    if (!picked.length) {
      vacant++;
    } else {
      for (const w of picked) {
        winners.push({ seat, rawTitle, winner: w });
      }
    }
    i = j + 1;
  }

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const item of winners) {
    const pid = partyPersonId(item.winner.holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of winners) {
    if (duplicatePeople.has(partyPersonId(item.winner.holder))) continue;
    const row = makeIlRow({
      key,
      county: 'Williamson',
      publisher: 'Williamson County Clerk',
      party,
      seat: item.seat,
      holder: item.winner.holder,
      url: WILLIAMSON_TXT,
      rawTitle: item.rawTitle,
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, WILLIAMSON_TXT, candidates, vacant);
}

// --- 3. Tazewell County, IL (Final Results Democratic Precinct Committeeperson PDF) ---

export function extractTazewellColumnLines(pages: readonly (readonly PdfItem[])[]): string[] {
  const lines: string[] = [];
  for (const pg of pages) {
    // Capture page header items (y > 700) first for election verification, then
    // read left column (x < 300) followed by right column (x >= 300).
    const topByY = new Map<number, PdfItem[]>();
    for (const it of pg) {
      if (it.y <= 700) continue;
      const yk = Math.round(it.y / 3) * 3;
      const b = topByY.get(yk);
      if (b) b.push(it);
      else topByY.set(yk, [it]);
    }
    for (const yk of [...topByY.keys()].sort((a, b) => b - a)) {
      const joined = words(
        (topByY.get(yk) ?? [])
          .sort((a, b) => a.x - b.x)
          .map((i) => i.str)
          .join(' '),
      );
      if (joined) lines.push(joined);
    }

    for (const side of [0, 1] as const) {
      const col = pg.filter((it) => it.y <= 700 && (side === 0 ? it.x < 300 : it.x >= 300));
      const byY = new Map<number, PdfItem[]>();
      for (const it of col) {
        const yk = Math.round(it.y / 3) * 3;
        const b = byY.get(yk);
        if (b) b.push(it);
        else byY.set(yk, [it]);
      }
      for (const yk of [...byY.keys()].sort((a, b) => b - a)) {
        const joined = words(
          (byY.get(yk) ?? [])
            .sort((a, b) => a.x - b.x)
            .map((i) => i.str)
            .join(' '),
        );
        if (joined) lines.push(joined);
      }
    }
  }
  return lines;
}

export function parseIlTazewellDemocraticLines(
  lines: readonly string[],
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: TAZEWELL_DEM_PDF } as const;
  if (!ilPartyBatch17Period(day)) return invalid;
  if (
    !lines.some((l) => /TAZEWELL COUNTY, ILLINOIS/iu.test(l)) ||
    !lines.some((l) => /MARCH 17, 2026/iu.test(l)) ||
    !lines.some((l) => /\bFINAL RESULTS\b/iu.test(l))
  ) {
    return invalid;
  }

  let asOf: string | null = null;
  for (const l of lines) {
    if (/^Date:/iu.test(l)) {
      asOf = parseUsDate(l);
      if (asOf) break;
    }
  }

  const contestRe = /^D\s+(.+?)\s+COMMITTEEPERSON$/iu;
  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const m = contestRe.exec(line);
    if (!m?.[1] || /\bSTATE CENTRAL\b/iu.test(line)) {
      i++;
      continue;
    }
    const rawTitle = words(line);
    const seat = titleCasePlace(words(m[1]));
    let voteFor = 1;
    let writeIns = 0;
    const tallies: CandidateTally[] = [];
    let j = i + 1;

    while (j < lines.length) {
      const sub = lines[j] ?? '';
      if (contestRe.test(sub)) break;
      if (/^(?:Election Summary Report|GENERAL PRIMARY|TUESDAY, MARCH|Page \d+\/\d+)/iu.test(sub)) {
        j++;
        continue;
      }
      const vf = /^Vote For\s+(\d+)$/iu.exec(sub);
      if (vf?.[1]) {
        voteFor = Number(vf[1]);
        j++;
        continue;
      }
      if (
        /^(?:\(DEMOCRATIC\)|Number of Precincts|Precincts Reporting|Total Votes|No Candidate|Registered Voters|Party Distribution|NONPARTISAN|DEMOCRATIC|REPUBLICAN|Date:|Time:|TAZEWELL|March 17|FINAL RESULTS|\d+ of \d+ Precincts)/iu.test(
          sub,
        )
      ) {
        j++;
        continue;
      }
      const candMatch = /^(.+?)\s+(\d[\d,]*)\s+\d+(?:\.\d+)?%$/u.exec(sub);
      if (candMatch?.[1] && candMatch[2]) {
        const label = words(candMatch[1]);
        const votes = Number(candMatch[2].replaceAll(',', ''));
        if (/\bWRITE[- ]?IN\b/iu.test(label)) {
          writeIns += votes;
        } else {
          const holder = cleanPartyHolder(label);
          if (holder) tallies.push({ holder, votes, rawName: label });
        }
      }
      j++;
    }

    const picked = pickDeterministicWinners(tallies, voteFor, writeIns);
    if (!picked.length) {
      vacant++;
    } else {
      for (const w of picked) {
        winners.push({ seat, rawTitle, winner: w });
      }
    }
    i = j;
  }

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const item of winners) {
    const pid = partyPersonId(item.winner.holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of winners) {
    if (duplicatePeople.has(partyPersonId(item.winner.holder))) continue;
    const row = makeIlRow({
      key,
      county: 'Tazewell',
      publisher: 'Tazewell County Clerk & Recorder of Deeds',
      party: 'democratic',
      seat: item.seat,
      holder: item.winner.holder,
      url: TAZEWELL_DEM_PDF,
      rawTitle: item.rawTitle,
      readOn: day,
      asOf: asOf ?? '2026-03-17',
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, TAZEWELL_DEM_PDF, candidates, vacant);
}

// --- Live Readers ---

async function readWilliamson(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const fetched = await streamDocumentBytes(ctx, key, 'IL', WILLIAMSON_TXT, 2_000_000);
  if (!fetched.ok) return fetched.read;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
  return parseIlWilliamsonCanvassText(text, party, ctx.today);
}

export const readIlWilliamsonDemocraticCommitteepersons = (ctx: RunContext) =>
  readWilliamson(ctx, 'democratic');
export const readIlWilliamsonRepublicanCommitteepersons = (ctx: RunContext) =>
  readWilliamson(ctx, 'republican');

export async function readIlTazewellDemocraticCommitteepersons(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[2], 'IL', TAZEWELL_DEM_PDF, 2_000_000);
  if (!fetched.ok) return fetched.read;
  return parseIlTazewellDemocraticLines(extractTazewellColumnLines(fetched.pages), ctx.today);
}
