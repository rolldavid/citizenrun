// Pennsylvania certified May 19, 2026 General Primary County Committee rosters
// (25 P.S. § 2837) across four county election offices publishing official Dominion
// and ES&S Summary/Precinct Results Report PDFs directly on county websites:
// 1. Montgomery County Voter Services — Democratic & Republican County Committee
// 2. Beaver County Bureau of Elections — Democratic County Committee
// 3. Lawrence County Voter Services — Democratic County Committee
// 4. Mercer County Election Office — Democratic & Republican County Committee
// Excludes PA State Committee contests; emits only deterministic ballot winners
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
  'pa-montgomery-county-committee',
  'pa-beaver-democratic-committee',
  'pa-lawrence-democratic-committee',
  'pa-mercer-county-committee',
] as const;

const MONTGOMERY_PDF =
  'https://webapp07.montcopa.org/election/2026UnofficialPrimaryElectionSummaryReport.pdf';
const BEAVER_PDF =
  'https://www.beavercountypa.gov/getmedia/e72824a5-d3a3-4ef7-ab27-43b3e8106f5c/2026-General-Primary-Beaver-County-Precinct-Report-Upload6_Certified.pdf';
const LAWRENCE_PDF =
  'https://lawrencecountypa.gov/getmedia/3d25417a-f64d-4304-becf-e572dbef658a/2026-Primary-Election-Official-Results.pdf';
const MERCER_PDF =
  'https://www.mercercountypa.gov/election/Election.Results/2026/Primary/SUMMARY.pdf';

const PA_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'asOf',
  'bodyPage',
] as const;

type PaParty = 'democratic' | 'republican';

export const PA_MONTGOMERY_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Montgomery County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Montgomery County Voter Services',
  url: MONTGOMERY_PDF,
  hosts: ['webapp07.montcopa.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.montgomerycountypa.gov/your-government/administration/solicitor/disclaimer',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PA_FIELDS],
  notes:
    'Official Montgomery County May 19, 2026 Closed Primary Election Summary Report PDF (certified June 8, 2026, OFFICIAL RESULTS inside document). Emits deterministic Democratic and Republican County Committeeperson winners across 428 precincts strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
};

export const PA_BEAVER_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'PA',
  name: 'Beaver County Democratic County Committee Elected May 19, 2026',
  publisher: 'Beaver County Bureau of Elections',
  url: BEAVER_PDF,
  hosts: ['www.beavercountypa.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PA_FIELDS],
  notes:
    'Official Beaver County May 19, 2026 General Primary Certified Precinct Level Results Report PDF (OFFICIAL RESULTS, 129 precincts). Emits deterministic Democratic Committeeman and Committeewoman winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
};

export const PA_LAWRENCE_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'PA',
  name: 'Lawrence County Democratic County Committee Elected May 19, 2026',
  publisher: 'Lawrence County Voter Services',
  url: LAWRENCE_PDF,
  hosts: ['lawrencecountypa.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PA_FIELDS],
  notes:
    'Official Lawrence County May 19, 2026 Primary ES&S Summary Results Report PDF (OFFICIAL RESULTS certified June 5, 2026, 74 of 74 precincts). Emits deterministic Democratic County Committee Member (Male and Female) winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
};

export const PA_MERCER_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'PA',
  name: 'Mercer County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Mercer County Election Office',
  url: MERCER_PDF,
  hosts: ['www.mercercountypa.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PA_FIELDS],
  notes:
    'Official Mercer County May 19, 2026 Primary Election ES&S Summary Results Report PDF (OFFICIAL RESULTS, 90 of 90 precincts). Emits deterministic Democratic and Republican Precinct Committeeman and Committeewoman winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
};

export const PA_PARTY_BATCH21_SOURCES: readonly DirectorySource[] = [
  PA_MONTGOMERY_COUNTY_COMMITTEE,
  PA_BEAVER_DEMOCRATIC_COMMITTEE,
  PA_LAWRENCE_DEMOCRATIC_COMMITTEE,
  PA_MERCER_COUNTY_COMMITTEE,
] as const;

export function paPartyBatch21Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-06-01' && day < '2030-06-01';
}

function parseIntCount(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

type WinnerEntry = {
  readonly party: PaParty;
  readonly seat: string;
  readonly rawTitle: string;
  readonly winner: CandidateTally;
};

function emitPaCountyRows(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly publisher: string;
  readonly url: string;
  readonly asOf: string;
  readonly day: string;
  readonly winners: readonly WinnerEntry[];
  readonly vacant: number;
}): DirectoryRead {
  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const item of input.winners) {
    const pid = `${item.party}|${partyPersonId(item.winner.holder)}`;
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of input.winners) {
    const pid = `${item.party}|${partyPersonId(item.winner.holder)}`;
    if (duplicatePeople.has(pid)) continue;
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: input.key,
      unit: {
        state: 'PA',
        kind: null,
        name: `${input.county} County ${partyLabel} Party`,
        county: `${input.county} County`,
      },
      officeTitle: `County Committee Member, Precinct ${item.seat}`,
      bodyName: `${input.county} County ${partyLabel} Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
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

/**
 * Parses Montgomery County's Dominion Election Summary Report PDF (OFFICIAL RESULTS).
 */
export function parsePaMontgomeryLines(lines: readonly string[], day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: MONTGOMERY_PDF } as const;
  if (!paPartyBatch21Period(day)) return invalid;
  if (
    !lines.some((l) => /\bOFFICIAL RESULTS\b/u.test(l)) ||
    lines.some((l) => /\bUNOFFICIAL RESULTS\b/u.test(l))
  ) {
    return invalid;
  }
  if (!lines.some((l) => /May 19, 2026/iu.test(l))) return invalid;

  let asOf = '2026-05-19';
  for (const l of lines.slice(0, 20)) {
    const d = parseUsDate(l);
    if (d) {
      asOf = d;
      break;
    }
  }

  const winners: WinnerEntry[] = [];
  let vacant = 0;

  for (let i = 0; i < lines.length; i++) {
    const header = lines[i] ?? '';
    if (/\bSTATE COMMITTEE\b/iu.test(header)) continue;
    const hm = /^(.+?)\s+(Democratic|Republican)\s+Committeeperson\s+\(Vote for\s+(\d+)\)$/iu.exec(
      header,
    );
    if (!hm?.[1] || !hm[2] || !hm[3]) continue;

    const seat = titleCasePlace(words(hm[1]));
    const party: PaParty = hm[2].toLowerCase() === 'democratic' ? 'democratic' : 'republican';
    const voteFor = Number(hm[3]);
    if (!seat || voteFor <= 0) continue;

    const tallies: CandidateTally[] = [];
    let writeInCeiling = 0;

    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j] ?? '';
      if (/\(Vote for\s+\d+\)$/iu.test(line)) break;
      const wiM = /^(?:Write-in|Unresolved Write-In)\s+(?:\d[\d,]*\s+){2,4}(\d[\d,]*)$/iu.exec(
        line,
      );
      if (wiM?.[1]) {
        writeInCeiling = Math.max(writeInCeiling, parseIntCount(wiM[1]));
        continue;
      }
      const candM = /^(.+?)\s+(?:DEM|REP)\s+\d[\d,]*\s+\d[\d,]*\s+\d[\d,]*\s+(\d[\d,]*)$/u.exec(
        line,
      );
      if (candM?.[1] && candM[2]) {
        const holder = cleanPartyHolder(candM[1]);
        if (!holder) continue;
        tallies.push({ holder, votes: parseIntCount(candM[2]), rawName: candM[1] });
      }
    }

    const picked = pickDeterministicWinners(tallies, voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party, seat, rawTitle: header, winner: w });
    }
  }

  return emitPaCountyRows({
    key,
    county: 'Montgomery',
    publisher: 'Montgomery County Voter Services',
    url: MONTGOMERY_PDF,
    asOf,
    day,
    winners,
    vacant,
  });
}

const ESS_LINE_SKIP =
  /^(?:Summary Results Report|Precinct Level Results Report|Election Summary\b|ELECTION SUMMARY\b|Report generated with Electionware|OFFICIAL RESULTS|UNOFFICIAL RESULTS|STATISTICS|Statistics|TOTAL\b|Election\b|ELECTION\b|Day\b|DAY\b|Mail\b|Provisional\b|PROVISION|Absentee\b|Registered Voters|Ballots Cast|Voter Turnout|Precincts\b|Overvotes\b|Undervotes\b|Contest Totals|Total Votes Cast|Page \d+ of \d+|2026 PRIMARY|2026 Primary|2026 General Primary|JUNE \d+|May,?\s+19,?\s+2026|No Valid Petition|No Candidate|Lawrence County|Mercer\b|Beaver County)/iu;

function parsePaEssContestBlock(
  lines: readonly string[],
  voteForIndex: number,
): {
  readonly tallies: readonly CandidateTally[];
  readonly writeInCeiling: number;
  readonly nextIndex: number;
} {
  const tallies: CandidateTally[] = [];
  let writeInTotals = 0;
  let writeInSubSum = 0;
  let j = voteForIndex + 1;

  while (j < lines.length) {
    const next = lines[j] ?? '';
    if (j + 1 < lines.length && /^Vote For\s+\d+$/iu.test(lines[j + 1] ?? '')) break;
    if (/^Vote For\s+\d+$/iu.test(next)) break;
    if (ESS_LINE_SKIP.test(next) || /^\d{1,3}\.\d{2}%$/u.test(next)) {
      j++;
      continue;
    }
    // Supports both `Name 48 100.00% 36 8 4 0` and `Name 48 36 8 4`
    const rowMatch = /^(.+?)\s+(\d[\d,]*)(?:\s+\d[\d,.]*%?){1,6}$/u.exec(next);
    if (rowMatch?.[1] && rowMatch[2]) {
      const label = words(rowMatch[1]);
      const totalVotes = parseIntCount(rowMatch[2]);
      if (/^Write-In Totals$/iu.test(label)) {
        writeInTotals = Math.max(writeInTotals, totalVotes);
      } else if (/^Write-In\s*:/iu.test(label) || /^Not Assigned$/iu.test(label)) {
        writeInSubSum += totalVotes;
      } else if (
        !ESS_LINE_SKIP.test(label) &&
        !/^(?:Total Votes|Overvotes|Undervotes|Contest Totals|Precincts)/iu.test(label)
      ) {
        const holder = cleanPartyHolder(label);
        if (holder) tallies.push({ holder, votes: totalVotes, rawName: label });
      }
    }
    j++;
  }

  return {
    tallies,
    writeInCeiling: Math.max(writeInTotals, writeInSubSum),
    nextIndex: j,
  };
}

function parsePaEssGeneric(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly publisher: string;
  readonly url: string;
  readonly lines: readonly string[];
  readonly day: string;
  readonly matchTitle: (title: string) => { readonly party: PaParty; readonly seat: string } | null;
}): DirectoryRead {
  const invalid = { kind: 'format', directory: input.key, url: input.url } as const;
  if (!paPartyBatch21Period(input.day)) return invalid;
  if (
    !input.lines.some((l) => /\bOFFICIAL RESULTS\b/iu.test(l)) ||
    input.lines.some((l) => /\bUNOFFICIAL RESULTS\b/iu.test(l))
  ) {
    return invalid;
  }
  if (!input.lines.some((l) => /May,?\s+19,?\s+2026/iu.test(l))) return invalid;

  let asOf = '2026-05-19';
  for (const l of input.lines) {
    if (/Election Summary/iu.test(l)) {
      const d = parseUsDate(l);
      if (d) {
        asOf = d;
        break;
      }
    }
  }

  const winners: WinnerEntry[] = [];
  let vacant = 0;

  for (let i = 1; i < input.lines.length; i++) {
    const vf = /^Vote For\s+(\d+)$/iu.exec(input.lines[i] ?? '');
    if (!vf?.[1]) continue;
    const title = words(input.lines[i - 1] ?? '');
    const matched = input.matchTitle(title);
    if (!matched) continue;
    const voteFor = Number(vf[1]);
    const block = parsePaEssContestBlock(input.lines, i);
    const picked = pickDeterministicWinners(block.tallies, voteFor, block.writeInCeiling);
    if (!picked.length) {
      vacant++;
    } else {
      for (const w of picked) {
        winners.push({ party: matched.party, seat: matched.seat, rawTitle: title, winner: w });
      }
    }
    i = Math.max(i, block.nextIndex - 1);
  }

  return emitPaCountyRows({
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

export function parsePaBeaverLines(lines: readonly string[], day: string): DirectoryRead {
  return parsePaEssGeneric({
    key: SOURCE_IDS[1],
    county: 'Beaver',
    publisher: 'Beaver County Bureau of Elections',
    url: BEAVER_PDF,
    lines,
    day,
    matchTitle: (title) => {
      if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
      const m = /^DEMOCRATIC\s+COMMITTEE(?:MAN|WOMAN|PERSON)\s+(.+)$/iu.exec(title);
      if (!m?.[1]) return null;
      const seat = titleCasePlace(words(m[1]));
      return seat ? { party: 'democratic', seat } : null;
    },
  });
}

export function parsePaLawrenceLines(lines: readonly string[], day: string): DirectoryRead {
  return parsePaEssGeneric({
    key: SOURCE_IDS[2],
    county: 'Lawrence',
    publisher: 'Lawrence County Voter Services',
    url: LAWRENCE_PDF,
    lines,
    day,
    matchTitle: (title) => {
      if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
      const m =
        /^DEM\s+MEMBER\s+OF\s+DEMOCRATIC\s+COUNTY\s+COMMITTEE\s*-\s*(?:MALE|FEMALE)\s+(.+)$/iu.exec(
          title,
        );
      if (!m?.[1]) return null;
      const seat = titleCasePlace(words(m[1]));
      return seat ? { party: 'democratic', seat } : null;
    },
  });
}

export function parsePaMercerLines(lines: readonly string[], day: string): DirectoryRead {
  return parsePaEssGeneric({
    key: SOURCE_IDS[3],
    county: 'Mercer',
    publisher: 'Mercer County Election Office',
    url: MERCER_PDF,
    lines,
    day,
    matchTitle: (title) => {
      if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
      const m = /^(DEM|REP)\s+PRECINCT\s+COMMITTEE(?:MAN|WOMAN|PERSON)\s+(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party: PaParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      const seat = titleCasePlace(words(m[2]));
      return seat ? { party, seat } : null;
    },
  });
}

export async function readPaMontgomeryCountyCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[0], 'PA', MONTGOMERY_PDF);
  if (!fetched.ok) return fetched.read;
  return parsePaMontgomeryLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readPaBeaverDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[1], 'PA', BEAVER_PDF);
  if (!fetched.ok) return fetched.read;
  return parsePaBeaverLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readPaLawrenceDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[2], 'PA', LAWRENCE_PDF);
  if (!fetched.ok) return fetched.read;
  return parsePaLawrenceLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readPaMercerCountyCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[3], 'PA', MERCER_PDF);
  if (!fetched.ok) return fetched.read;
  return parsePaMercerLines(pdfPagesToLines(fetched.pages), ctx.today);
}
