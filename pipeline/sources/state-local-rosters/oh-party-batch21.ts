// Ohio certified May 5, 2026 Primary County Central Committee rosters
// (Ohio R.C. § 3517.03, 2026-2028 term) across four county boards of elections
// publishing official canvass summary PDFs directly on county websites:
// 1. Mahoning County Board of Elections — Democratic & Republican Central Committees
// 2. Stark County Board of Elections — Democratic Precinct Central Committee
// 3. Sandusky County Board of Elections — Democratic & Republican Central Committees
// 4. Ottawa County Board of Elections — Democratic & Republican Central Committees
// Excludes State Central Committee contests; emits only deterministic ballot winners
// strictly outvoting cutoff ties and all write-in totals; zero personal contact fields.
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  parseUsDate,
  partyPersonId,
  pdfPagesToLines,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'oh-mahoning-central-committee',
  'oh-stark-democratic-central-committee',
  'oh-sandusky-central-committee',
  'oh-ottawa-central-committee',
] as const;

const MAHONING_PDF =
  'https://vote.mahoningcountyoh.gov/DocumentCenter/View/2629/2026-Primary-Official-Canvass?bidId=';
const STARK_PDF =
  'https://www.starkcountyohio.gov/Board%20of%20Elections/Election%20Results/2026/Primary/ElectionSummaryReportRPT_Official.pdf?t=202611021101090';
const SANDUSKY_PDF =
  'https://sanduskycountyoh.gov/uploads/board%20of%20elections/2026/Sandusky%27s%20Official%20Canvass%205.5.26.pdf';
const OTTAWA_PDF = 'https://boe.ottawa.oh.gov/wp-content/uploads/2026/05/Election-Summary.pdf';

const OH_FIELDS = [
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

type OhParty = 'democratic' | 'republican';

export const OH_MAHONING_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'Mahoning County Democratic and Republican Central Committees Elected May 5, 2026',
  publisher: 'Mahoning County Board of Elections',
  url: MAHONING_PDF,
  hosts: ['vote.mahoningcountyoh.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://vote.mahoningcountyoh.gov/site/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...OH_FIELDS],
  notes:
    'Official Mahoning County Board of Elections May 5, 2026 Primary Official Canvass PDF (OFFICIAL RESULTS, 212 of 212 precincts). Emits deterministic Democratic and Republican County Central Committee winners strictly outvoting cutoff ties and all write-in totals; excludes State Central Committee contests and carries zero personal contact fields.',
};

export const OH_STARK_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'OH',
  name: 'Stark County Democratic Central Committee Elected May 5, 2026',
  publisher: 'Stark County Board of Elections',
  url: STARK_PDF,
  hosts: ['www.starkcountyohio.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...OH_FIELDS],
  notes:
    'Official Stark County Board of Elections May 5, 2026 Closed Primary Election Summary Report PDF (Official Results). Emits deterministic Democratic Precinct Central Committee winners strictly outvoting cutoff ties and all write-in totals; excludes State Central Committee contests and carries zero personal contact fields.',
};

export const OH_SANDUSKY_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'OH',
  name: 'Sandusky County Democratic and Republican Central Committees Elected May 5, 2026',
  publisher: 'Sandusky County Board of Elections',
  url: SANDUSKY_PDF,
  hosts: ['sanduskycountyoh.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://sanduskycountyoh.gov/index.php?page=public-record-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...OH_FIELDS],
  notes:
    'Official Sandusky County Board of Elections May 5, 2026 Primary Official Canvass PDF (Official Results). Emits deterministic Democratic and Republican County Central Committee winners strictly outvoting cutoff ties and all write-in totals; excludes State Central Committee contests and carries zero personal contact fields.',
};

export const OH_OTTAWA_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'OH',
  name: 'Ottawa County Democratic and Republican Central Committees Elected May 5, 2026',
  publisher: 'Ottawa County Board of Elections',
  url: OTTAWA_PDF,
  hosts: ['boe.ottawa.oh.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...OH_FIELDS],
  notes:
    'Official Ottawa County Board of Elections May 5, 2026 Primary Official Canvass Summary PDF (36 of 36 precincts). Emits deterministic Democratic and Republican County Central Committee winners strictly outvoting cutoff ties and all write-in totals; excludes State Central Committee contests and carries zero personal contact fields.',
};

export const OH_PARTY_BATCH21_SOURCES: readonly DirectorySource[] = [
  OH_MAHONING_CENTRAL_COMMITTEE,
  OH_STARK_DEMOCRATIC_CENTRAL_COMMITTEE,
  OH_SANDUSKY_CENTRAL_COMMITTEE,
  OH_OTTAWA_CENTRAL_COMMITTEE,
] as const;

export function ohPartyBatch21Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-05-25' && day < '2028-06-01';
}

function parseIntCount(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

type OhWinner = {
  readonly party: OhParty;
  readonly seat: string;
  readonly rawTitle: string;
  readonly winner: CandidateTally;
};

function emitOhRows(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly publisher: string;
  readonly url: string;
  readonly asOf: string;
  readonly day: string;
  readonly winners: readonly OhWinner[];
  readonly vacant: number;
}): DirectoryRead {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of input.winners) {
    const pid = `${item.party}|${partyPersonId(item.winner.holder)}`;
    if (seen.has(pid)) duplicates.add(pid);
    seen.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of input.winners) {
    const pid = `${item.party}|${partyPersonId(item.winner.holder)}`;
    if (duplicates.has(pid)) continue;
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: input.key,
      unit: {
        state: 'OH',
        kind: null,
        name: `${input.county} County ${partyLabel} Party`,
        county: `${input.county} County`,
      },
      officeTitle: `County Central Committee Member, Precinct ${item.seat}`,
      bodyName: `${input.county} County ${partyLabel} Central Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
      termStart: '2026-05-05',
      termEnd: '2028-05-02',
      bodyPage: input.url,
      sourceUrl: input.url,
      quote: [input.publisher, item.rawTitle, item.winner.holder.full].join(PARTY_SEP),
      readOn: input.day,
      asOf: input.asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(input.key, input.url, candidates, input.vacant);
}

const OH_ESS_SKIP =
  /^(?:Summary Results Report|Election Summary\b|OFFICIAL RESULTS|Official Results|Official Canvass|UNOFFICIAL|STATISTICS|Statistics|TOTAL\b|Election\b|Day\b|In Office|Absentee\b|Provisional\b|Registered Voters|Ballots Cast|Voter Turnout|Precincts\b|Overvotes\b|Undervotes\b|Contest Totals|Total Votes Cast|Page \d+ of \d+|2026 Primary|May 5, 2026|No Valid Petition|No Candidate|CANDIDATE WITHDREW|Mahoning County|Sandusky County|Ottawa County)/iu;

function parseOhEssLines(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly publisher: string;
  readonly url: string;
  readonly lines: readonly string[];
  readonly day: string;
  readonly matchTitle: (title: string) => { readonly party: OhParty; readonly seat: string } | null;
}): DirectoryRead {
  const invalid = { kind: 'format', directory: input.key, url: input.url } as const;
  if (!ohPartyBatch21Period(input.day)) return invalid;
  if (
    !input.lines.some((l) => /\bOFFICIAL\s+(?:RESULTS|CANVASS)\b/iu.test(l)) ||
    input.lines.some((l) => /\bUNOFFICIAL\b/iu.test(l))
  ) {
    return invalid;
  }
  if (!input.lines.some((l) => /May\s+0?5,\s+2026/iu.test(l))) return invalid;

  let asOf = '2026-05-05';
  for (const l of input.lines) {
    if (/Election Summary/iu.test(l)) {
      const d = parseUsDate(l);
      if (d) {
        asOf = d;
        break;
      }
    }
  }

  const winners: OhWinner[] = [];
  let vacant = 0;

  for (let i = 1; i < input.lines.length; i++) {
    const vf = /^Vote For\s+(\d+)$/iu.exec(input.lines[i] ?? '');
    if (!vf?.[1]) continue;
    const title = words(input.lines[i - 1] ?? '');
    const matched = input.matchTitle(title);
    if (!matched) continue;
    const voteFor = Number(vf[1]);

    const tallies: CandidateTally[] = [];
    let writeInTotals = 0;
    let writeInSubSum = 0;
    let j = i + 1;

    while (j < input.lines.length) {
      const next = input.lines[j] ?? '';
      if (j + 1 < input.lines.length && /^Vote For\s+\d+$/iu.test(input.lines[j + 1] ?? '')) {
        break;
      }
      if (/^Vote For\s+\d+$/iu.test(next)) break;
      if (OH_ESS_SKIP.test(next)) {
        j++;
        continue;
      }
      const rowMatch = /^(.+?)\s+(\d[\d,]*)(?:\s+\d[\d,.]*%?){1,6}$/u.exec(next);
      if (rowMatch?.[1] && rowMatch[2]) {
        const label = words(rowMatch[1]);
        const votes = parseIntCount(rowMatch[2]);
        if (/^Write-In Totals$/iu.test(label)) {
          writeInTotals = Math.max(writeInTotals, votes);
        } else if (/^Write-In\s*:/iu.test(label) || /^Not Assigned$/iu.test(label)) {
          writeInSubSum += votes;
        } else if (
          !OH_ESS_SKIP.test(label) &&
          !/^(?:Total Votes|Overvotes|Undervotes|Contest Totals|Precincts)/iu.test(label)
        ) {
          const holder = cleanPartyHolder(label);
          if (holder) tallies.push({ holder, votes, rawName: label });
        }
      }
      j++;
    }

    const picked = pickDeterministicWinners(
      tallies,
      voteFor,
      Math.max(writeInTotals, writeInSubSum),
    );
    if (!picked.length) {
      vacant++;
    } else {
      for (const w of picked) {
        winners.push({ party: matched.party, seat: matched.seat, rawTitle: title, winner: w });
      }
    }
    i = Math.max(i, j - 1);
  }

  return emitOhRows({
    key: input.key,
    county: input.county,
    publisher: input.publisher,
    url: input.url,
    asOf,
    day: input.day,
    winners,
    vacant,
  });
}

export function parseOhMahoningLines(lines: readonly string[], day: string): DirectoryRead {
  return parseOhEssLines({
    key: SOURCE_IDS[0],
    county: 'Mahoning',
    publisher: 'Mahoning County Board of Elections',
    url: MAHONING_PDF,
    lines,
    day,
    matchTitle: (title) => {
      if (/\bSTATE CENTRAL COMMITTEE\b/iu.test(title)) return null;
      const m = /^(DEM|REP)\s+For\s+Member\s+of\s+County\s+Central\s+Committee\s+(.+)$/iu.exec(
        title,
      );
      if (!m?.[1] || !m[2]) return null;
      const party: OhParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      const seat = titleCasePlace(words(m[2]));
      return seat ? { party, seat } : null;
    },
  });
}

export function parseOhStarkLines(lines: readonly string[], day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: STARK_PDF } as const;
  if (!ohPartyBatch21Period(day)) return invalid;
  if (
    !lines.some((l) => /\bOfficial Results\b/iu.test(l)) ||
    lines.some((l) => /\bUnofficial\b/iu.test(l))
  ) {
    return invalid;
  }
  if (!lines.some((l) => /May\s+0?5,\s+2026/iu.test(l))) return invalid;

  let asOf = '2026-05-05';
  for (const l of lines.slice(0, 10)) {
    const d = parseUsDate(l);
    if (d) {
      asOf = d;
      break;
    }
  }

  const winners: OhWinner[] = [];
  let vacant = 0;

  for (let i = 0; i < lines.length; i++) {
    const header = lines[i] ?? '';
    if (/\bState Central Committee\b/iu.test(header)) continue;
    const hm = /^Dem\.\s+Precinct\s+Central\s+Committee,\s+(.+?)\s+\(Vote for\s+(\d+)\)$/iu.exec(
      header,
    );
    if (!hm?.[1] || !hm[2]) continue;

    const seat = titleCasePlace(words(hm[1]));
    const voteFor = Number(hm[2]);
    if (!seat || voteFor <= 0) continue;

    const tallies: CandidateTally[] = [];
    let writeInCeiling = 0;

    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j] ?? '';
      if (/\(Vote for\s+\d+\)$/iu.test(line)) break;
      const wiM = /^(?:Write-in|Unresolved Write-In)\s+(\d[\d,]*)$/iu.exec(line);
      if (wiM?.[1]) {
        writeInCeiling = Math.max(writeInCeiling, parseIntCount(wiM[1]));
        continue;
      }
      if (
        /^(?:DEM|REP|Total|Total Votes|Candidate|Page:|Election Summary|Closed Primary|Stark County|May 0?5|Summary for:|Official Results)/iu.test(
          line,
        )
      ) {
        continue;
      }
      const candM = /^(.+?)\s+(\d[\d,]*)$/u.exec(line);
      if (candM?.[1] && candM[2]) {
        const holder = cleanPartyHolder(candM[1]);
        if (holder) tallies.push({ holder, votes: parseIntCount(candM[2]), rawName: candM[1] });
      }
    }

    const picked = pickDeterministicWinners(tallies, voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
    } else {
      for (const w of picked) {
        winners.push({ party: 'democratic', seat, rawTitle: header, winner: w });
      }
    }
  }

  return emitOhRows({
    key,
    county: 'Stark',
    publisher: 'Stark County Board of Elections',
    url: STARK_PDF,
    asOf,
    day,
    winners,
    vacant,
  });
}

export function parseOhSanduskyLines(lines: readonly string[], day: string): DirectoryRead {
  return parseOhEssLines({
    key: SOURCE_IDS[2],
    county: 'Sandusky',
    publisher: 'Sandusky County Board of Elections',
    url: SANDUSKY_PDF,
    lines,
    day,
    matchTitle: (title) => {
      if (/\bState Central Committee\b/iu.test(title)) return null;
      const m = /^(Dem|Rep)\s+Member\s+of\s+County\s+Central\s+Committee\s+(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party: OhParty = m[1].toLowerCase() === 'dem' ? 'democratic' : 'republican';
      const seat = titleCasePlace(words(m[2]));
      return seat ? { party, seat } : null;
    },
  });
}

export function parseOhOttawaLines(lines: readonly string[], day: string): DirectoryRead {
  return parseOhEssLines({
    key: SOURCE_IDS[3],
    county: 'Ottawa',
    publisher: 'Ottawa County Board of Elections',
    url: OTTAWA_PDF,
    lines,
    day,
    matchTitle: (title) => {
      if (/\bState Central Committee\b/iu.test(title)) return null;
      const m = /^(Dem|Rep)\s+Member\s+of\s+County\s+Central\s+Committee\s+(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party: OhParty = m[1].toLowerCase() === 'dem' ? 'democratic' : 'republican';
      const seat = titleCasePlace(words(m[2]));
      return seat ? { party, seat } : null;
    },
  });
}

export async function readOhMahoningCentralCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[0], 'OH', MAHONING_PDF);
  if (!fetched.ok) return fetched.read;
  return parseOhMahoningLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readOhStarkDemocraticCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[1], 'OH', STARK_PDF);
  if (!fetched.ok) return fetched.read;
  return parseOhStarkLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readOhSanduskyCentralCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[2], 'OH', SANDUSKY_PDF);
  if (!fetched.ok) return fetched.read;
  return parseOhSanduskyLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readOhOttawaCentralCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[3], 'OH', OTTAWA_PDF);
  if (!fetched.ok) return fetched.read;
  return parseOhOttawaLines(pdfPagesToLines(fetched.pages), ctx.today);
}
