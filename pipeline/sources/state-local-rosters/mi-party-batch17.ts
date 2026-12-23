// Michigan County Clerk certified August 4, 2026 Primary Election Precinct Delegate rosters
// (MCL 168.623a, 2026-2028 term) from Bay County Clerk's official ES&S Summary Results Report PDF:
// 1. Bay County Democratic Precinct Delegates
// 2. Bay County Republican Precinct Delegates
// Reads only precinct contest labels, vote-for seat counts, ballot candidate names, and vote totals;
// source PDF contains zero personal contact fields.
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  parseEssSummaryLines,
  partyPersonId,
  pdfPagesToLines,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mi-bay-democratic-delegates', 'mi-bay-republican-delegates'] as const;

const BAY_PDF =
  'https://www.baycountymi.gov/Documents/Departments/Clerk/Elections/Election%20Results/August%204,%202026%20Primary%20Summary%20Official.pdf';

const MI_FIELDS = [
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

export const MI_BAY_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'Bay County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Bay County Clerk',
  url: BAY_PDF,
  hosts: ['www.baycountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_FIELDS],
  notes:
    'Official Bay County Clerk August 4, 2026 Primary Election ES&S Summary Results Report PDF. Emits deterministic ballot-listed Democratic Precinct Delegate winners strictly outvoting cutoff ties and all write-in totals; zero personal contact fields.',
};

export const MI_BAY_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MI',
  name: 'Bay County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Bay County Clerk',
  url: BAY_PDF,
  hosts: ['www.baycountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_FIELDS],
  notes:
    'Official Bay County Clerk August 4, 2026 Primary Election ES&S Summary Results Report PDF. Emits deterministic ballot-listed Republican Precinct Delegate winners strictly outvoting cutoff ties and all write-in totals; zero personal contact fields.',
};

export const MI_PARTY_BATCH17_SOURCES: readonly DirectorySource[] = [
  MI_BAY_DEMOCRATIC_DELEGATES,
  MI_BAY_REPUBLICAN_DELEGATES,
] as const;

export function miPartyBatch17Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-15' && day < '2028-09-01';
}

export function parseMiBayDelegatesLines(
  lines: readonly string[],
  party: 'democratic' | 'republican',
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: BAY_PDF } as const;
  if (!miPartyBatch17Period(day)) return invalid;
  if (!lines.some((l) => /August 4, 2026/iu.test(l))) return invalid;

  const parsed = parseEssSummaryLines(lines);
  if (!parsed.official) return invalid;

  const prefix =
    party === 'democratic'
      ? /^DEM\s+Delegate\s+to\s+County\s+Convention\s+(.+)$/iu
      : /^REP\s+Delegate\s+to\s+County\s+Convention\s+(.+)$/iu;

  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const contest of parsed.contests) {
    const m = prefix.exec(contest.title);
    if (!m?.[1]) continue;
    const seat = titleCasePlace(words(m[1].replace(/,\s*/gu, ' ')));
    if (!seat) continue;

    const tallies: CandidateTally[] = [];
    for (const ch of contest.candidates) {
      const holder = cleanPartyHolder(ch.name);
      if (!holder) continue;
      tallies.push({ holder, votes: ch.totalVotes, rawName: ch.name });
    }
    const picked = pickDeterministicWinners(tallies, contest.voteFor, contest.writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ seat, rawTitle: contest.title, winner: w });
    }
  }

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const item of winners) {
    const pid = partyPersonId(item.winner.holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const candidates: DirectoryRow[] = [];
  for (const item of winners) {
    if (duplicatePeople.has(partyPersonId(item.winner.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MI',
        kind: null,
        name: `Bay County ${partyLabel} Party`,
        county: 'Bay County',
      },
      officeTitle: 'Precinct Delegate',
      bodyName: `Bay County ${partyLabel} Convention`,
      seat: item.seat,
      holder: item.winner.holder,
      party,
      selection: 'elected',
      termStart: '2026-08-04',
      termEnd: '2028-08-08',
      bodyPage: BAY_PDF,
      sourceUrl: BAY_PDF,
      quote: ['Bay County Clerk', item.rawTitle, item.winner.holder.full].join(PARTY_SEP),
      readOn: day,
      asOf: parsed.asOf ?? '2026-08-04',
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, BAY_PDF, candidates, vacant);
}

async function readBay(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const fetched = await fetchPdfPages(ctx, key, 'MI', BAY_PDF);
  if (!fetched.ok) return fetched.read;
  return parseMiBayDelegatesLines(pdfPagesToLines(fetched.pages), party, ctx.today);
}

export const readMiBayDemocraticDelegates = (ctx: RunContext) => readBay(ctx, 'democratic');
export const readMiBayRepublicanDelegates = (ctx: RunContext) => readBay(ctx, 'republican');
