// Pennsylvania certified May 19, 2026 General Primary County Committee rosters
// (25 P.S. § 2837) for two high-population counties via official Clarity ENR exports:
// 1. Allegheny County Elections Division — Republican County Committee (Democratic covered separately)
// 2-3. Erie County Board of Elections — Democratic & Republican County Committee (ballot winners only)
// Excludes PA State Committee races and low-vote/unqualified write-ins; zero personal contact fields.
import type { RunContext } from '../../lib/runner.ts';
import {
  CLARITY_HOST,
  CLARITY_SEP,
  cleanPartyHolder,
  fetchClarityArchiveText,
  finalizeClarityRead,
  isNoCandidateLabel,
  isWriteInLabel,
  parseClarityDetailXml,
  partyPersonId,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './clarity-party-shared.ts';
import type { CandidateTally } from './clarity-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'pa-allegheny-republican-committee',
  'pa-erie-democratic-committee',
  'pa-erie-republican-committee',
] as const;

const ALLEGHENY_SITE = 'https://results.enr.clarityelections.com/PA/Allegheny/126196/';
const ERIE_SITE = 'https://results.enr.clarityelections.com/PA/Erie/126273/';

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

export const PA_ALLEGHENY_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Allegheny County Republican County Committee Elected May 19, 2026',
  publisher: 'Allegheny County Elections Division',
  url: ALLEGHENY_SITE,
  hosts: [CLARITY_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PA_FIELDS],
  notes:
    'Official Allegheny County Elections Division May 19, 2026 General Primary Clarity detail XML archive. Emits deterministic ballot-listed Republican County Committee winners strictly outvoting write-ins and omitting cutoff ties; excludes State Committee contests and carries zero personal contact fields.',
};

export const PA_ERIE_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'PA',
  name: 'Erie County Democratic County Committee Elected May 19, 2026',
  publisher: 'Erie County Board of Elections',
  url: ERIE_SITE,
  hosts: [CLARITY_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PA_FIELDS],
  notes:
    'Official Erie County Board of Elections May 19, 2026 General Primary Clarity detail XML archive. Emits deterministic ballot-listed Democratic Committee winners (choices carrying party="DEM") strictly outvoting all write-in lines and omitting cutoff ties; excludes State Committee contests and carries zero personal contact fields.',
};

export const PA_ERIE_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'PA',
  name: 'Erie County Republican County Committee Elected May 19, 2026',
  publisher: 'Erie County Board of Elections',
  url: ERIE_SITE,
  hosts: [CLARITY_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PA_FIELDS],
  notes:
    'Official Erie County Board of Elections May 19, 2026 General Primary Clarity detail XML archive. Emits deterministic ballot-listed Republican Committee winners (choices carrying party="REP") strictly outvoting all write-in lines and omitting cutoff ties; excludes State Committee contests and carries zero personal contact fields.',
};

export const PA_PARTY_BATCH16_SOURCES: readonly DirectorySource[] = [
  PA_ALLEGHENY_REPUBLICAN_COMMITTEE,
  PA_ERIE_DEMOCRATIC_COMMITTEE,
  PA_ERIE_REPUBLICAN_COMMITTEE,
] as const;

export function paPartyBatch16Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-06-01' && day < '2030-06-01';
}

function makePaCommitteeRow(input: {
  readonly key: string;
  readonly county: string;
  readonly party: 'democratic' | 'republican';
  readonly seat: string;
  readonly holder: NonNullable<ReturnType<typeof cleanPartyHolder>>;
  readonly sourceUrl: string;
  readonly bodyPage: string;
  readonly quote: string;
  readonly readOn: string;
  readonly asOf: string | null;
}): DirectoryRow {
  const partyLabel = input.party === 'democratic' ? 'Democratic' : 'Republican';
  return directoryRow({
    directory: input.key,
    unit: {
      state: 'PA',
      kind: null,
      name: `${input.county} County ${partyLabel} Party`,
      county: `${input.county} County`,
    },
    officeTitle: `County Committee Member, Precinct ${input.seat}`,
    bodyName: `${input.county} County ${partyLabel} Committee`,
    seat: input.seat,
    holder: input.holder,
    party: input.party,
    selection: 'elected',
    bodyPage: input.bodyPage,
    sourceUrl: input.sourceUrl,
    quote: input.quote,
    readOn: input.readOn,
    asOf: input.asOf,
  });
}

// --- 1. Allegheny County, PA (Republican County Committee) ---

export function parsePaAlleghenyRepublicanCommitteeXml(
  xmlText: string,
  archiveUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: ALLEGHENY_SITE } as const;
  if (!paPartyBatch16Period(day)) return invalid;

  const doc = parseClarityDetailXml(xmlText);
  if (!doc || doc.electionDate !== '2026-05-19') return invalid;

  const contestRe = /^REP County Committee(?:man|woman|person| Member)\s+(.+)$/iu;
  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const contest of doc.contests) {
    const m = contestRe.exec(contest.text);
    if (!m?.[1]) continue;
    const seat = titleCasePlace(words(m[1]));
    if (!seat) continue;

    let writeIns = 0;
    const tallies: CandidateTally[] = [];
    for (const ch of contest.choices) {
      if (isWriteInLabel(ch.text)) {
        writeIns += ch.totalVotes;
        continue;
      }
      if (isNoCandidateLabel(ch.text)) continue;
      if (ch.party && ch.party !== 'REP') continue;
      const holder = cleanPartyHolder(ch.text);
      if (!holder) continue;
      tallies.push({ holder, votes: ch.totalVotes, rawName: ch.text });
    }
    const picked = pickDeterministicWinners(tallies, contest.voteFor, writeIns);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ seat, rawTitle: contest.text, winner: w });
    }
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
    const row = makePaCommitteeRow({
      key,
      county: 'Allegheny',
      party: 'republican',
      seat: item.seat,
      holder: item.winner.holder,
      sourceUrl: ALLEGHENY_SITE,
      bodyPage: archiveUrl,
      quote: ['Allegheny County Elections Division', item.rawTitle, item.winner.holder.full].join(
        CLARITY_SEP,
      ),
      readOn: day,
      asOf: doc.asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }
  return finalizeClarityRead(key, ALLEGHENY_SITE, candidates, vacant);
}

// --- 2-3. Erie County, PA (Democratic & Republican County Committee) ---

export function parsePaErieCommitteeXml(
  xmlText: string,
  party: 'democratic' | 'republican',
  archiveUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[1] : SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: ERIE_SITE } as const;
  if (!paPartyBatch16Period(day)) return invalid;

  const doc = parseClarityDetailXml(xmlText);
  if (!doc || doc.electionDate !== '2026-05-19') return invalid;

  const wantCode = party === 'democratic' ? 'DEM' : 'REP';
  const contestRe =
    party === 'democratic'
      ? /^(.+?)\s+DEMOCRATIC COMMITTEE(?:MAN|WOMAN|\s+PERSON|PERSON)$/iu
      : /^(.+?)\s+REPUBLICAN COMMITTEE(?:MAN|WOMAN|\s+PERSON|PERSON)$/iu;

  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const contest of doc.contests) {
    if (/\bSTATE COMMITTEE\b/iu.test(contest.text)) continue;
    const m = contestRe.exec(contest.text);
    if (!m?.[1]) continue;
    const seat = titleCasePlace(words(m[1]));
    if (!seat) continue;

    // In Erie County XML, ballot candidates carry party="DEM"|"REP"; individualized write-in lines carry empty party.
    let maxWriteIn = 0;
    const tallies: CandidateTally[] = [];
    for (const ch of contest.choices) {
      if (isWriteInLabel(ch.text) || ch.party !== wantCode) {
        if (ch.totalVotes > maxWriteIn) maxWriteIn = ch.totalVotes;
        continue;
      }
      if (isNoCandidateLabel(ch.text)) continue;
      const holder = cleanPartyHolder(ch.text);
      if (!holder) continue;
      tallies.push({ holder, votes: ch.totalVotes, rawName: ch.text });
    }
    const picked = pickDeterministicWinners(tallies, contest.voteFor, maxWriteIn);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ seat, rawTitle: contest.text, winner: w });
    }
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
    const row = makePaCommitteeRow({
      key,
      county: 'Erie',
      party,
      seat: item.seat,
      holder: item.winner.holder,
      sourceUrl: ERIE_SITE,
      bodyPage: archiveUrl,
      quote: ['Erie County Board of Elections', item.rawTitle, item.winner.holder.full].join(
        CLARITY_SEP,
      ),
      readOn: day,
      asOf: doc.asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }
  return finalizeClarityRead(key, ERIE_SITE, candidates, vacant);
}

// --- Live Readers ---

export async function readPaAlleghenyRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchClarityArchiveText(ctx, {
    key: SOURCE_IDS[0],
    state: 'PA',
    siteUrl: ALLEGHENY_SITE,
    reportFile: 'detailxml.zip',
    innerSuffix: '.xml',
  });
  if (!fetched.ok) return fetched.read;
  return parsePaAlleghenyRepublicanCommitteeXml(fetched.text, fetched.archiveUrl, ctx.today);
}

async function readErie(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[1] : SOURCE_IDS[2];
  const fetched = await fetchClarityArchiveText(ctx, {
    key,
    state: 'PA',
    siteUrl: ERIE_SITE,
    reportFile: 'detailxml.zip',
    innerSuffix: '.xml',
  });
  if (!fetched.ok) return fetched.read;
  return parsePaErieCommitteeXml(fetched.text, party, fetched.archiveUrl, ctx.today);
}

export const readPaErieDemocraticCommittee = (ctx: RunContext) => readErie(ctx, 'democratic');
export const readPaErieRepublicanCommittee = (ctx: RunContext) => readErie(ctx, 'republican');
