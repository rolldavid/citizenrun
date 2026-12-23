// Michigan County Clerk certified August 4, 2026 Primary Election Precinct Delegate rosters
// (MCL 168.623a, 2026-2028 term) for two high-population counties via official Clarity ENR exports:
// 1-2. Macomb County Clerk — August 4, 2026 Election official detail XML (Democratic & Republican)
// 3-4. Ottawa County Clerk — August 4, 2026 Primary Election official detail XML (Democratic & Republican)
// Reads only contest precinct label, party, seat count, ballot candidate names, and vote totals;
// source archives contain zero personal contact fields.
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
  'mi-macomb-democratic-delegates',
  'mi-macomb-republican-delegates',
  'mi-ottawa-democratic-delegates',
  'mi-ottawa-republican-delegates',
] as const;

const MACOMB_SITE = 'https://results.enr.clarityelections.com/MI/Macomb/126774/';
const OTTAWA_SITE = 'https://results.enr.clarityelections.com/MI/Ottawa/126772/';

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

export const MI_MACOMB_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'Macomb County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Macomb County Clerk',
  url: MACOMB_SITE,
  hosts: [CLARITY_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_FIELDS],
  notes:
    'Official Macomb County Clerk August 4, 2026 Primary Election Clarity detail XML archive. Emits deterministic top-N Democratic precinct delegate winners strictly outvoting write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const MI_MACOMB_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MI',
  name: 'Macomb County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Macomb County Clerk',
  url: MACOMB_SITE,
  hosts: [CLARITY_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_FIELDS],
  notes:
    'Official Macomb County Clerk August 4, 2026 Primary Election Clarity detail XML archive. Emits deterministic top-N Republican precinct delegate winners strictly outvoting write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const MI_OTTAWA_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'MI',
  name: 'Ottawa County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Ottawa County Clerk',
  url: OTTAWA_SITE,
  hosts: [CLARITY_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_FIELDS],
  notes:
    'Official Ottawa County Clerk August 4, 2026 Primary Election Clarity detail XML archive. Emits deterministic top-N Democratic precinct delegate winners strictly outvoting write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const MI_OTTAWA_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'MI',
  name: 'Ottawa County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Ottawa County Clerk',
  url: OTTAWA_SITE,
  hosts: [CLARITY_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_FIELDS],
  notes:
    'Official Ottawa County Clerk August 4, 2026 Primary Election Clarity detail XML archive. Emits deterministic top-N Republican precinct delegate winners strictly outvoting write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const MI_PARTY_BATCH16_SOURCES: readonly DirectorySource[] = [
  MI_MACOMB_DEMOCRATIC_DELEGATES,
  MI_MACOMB_REPUBLICAN_DELEGATES,
  MI_OTTAWA_DEMOCRATIC_DELEGATES,
  MI_OTTAWA_REPUBLICAN_DELEGATES,
] as const;

export function miPartyBatch16Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-15' && day < '2028-09-01';
}

type MiParty = 'democratic' | 'republican';

function makeMiDelegateRow(input: {
  readonly key: string;
  readonly county: string;
  readonly party: MiParty;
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
      state: 'MI',
      kind: null,
      name: `${input.county} County ${partyLabel} Party`,
      county: `${input.county} County`,
    },
    officeTitle: 'Precinct Delegate',
    bodyName: `${input.county} County ${partyLabel} Convention`,
    seat: input.seat,
    holder: input.holder,
    party: input.party,
    selection: 'elected',
    termStart: '2026-08-04',
    termEnd: '2028-08-08',
    bodyPage: input.bodyPage,
    sourceUrl: input.sourceUrl,
    quote: input.quote,
    readOn: input.readOn,
    asOf: input.asOf,
  });
}

// --- 1-2. Macomb County, MI ---

export function parseMacombDelegatesXml(
  xmlText: string,
  party: MiParty,
  archiveUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: MACOMB_SITE } as const;
  if (!miPartyBatch16Period(day)) return invalid;

  const doc = parseClarityDetailXml(xmlText);
  if (!doc || doc.electionDate !== '2026-08-04') return invalid;

  const prefix =
    party === 'democratic'
      ? /^DEM Delegate to County Convention\s+(.+)$/iu
      : /^REP Delegate to County Convention\s+(.+)$/iu;

  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const contest of doc.contests) {
    const m = prefix.exec(contest.text);
    if (!m?.[1]) continue;
    const seat = titleCasePlace(m[1].replace(/,\s*/gu, ' '));
    if (!seat) continue;

    let writeIns = 0;
    const tallies: CandidateTally[] = [];
    for (const ch of contest.choices) {
      if (isWriteInLabel(ch.text)) {
        writeIns += ch.totalVotes;
        continue;
      }
      if (isNoCandidateLabel(ch.text)) continue;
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
    const row = makeMiDelegateRow({
      key,
      county: 'Macomb',
      party,
      seat: item.seat,
      holder: item.winner.holder,
      sourceUrl: MACOMB_SITE,
      bodyPage: archiveUrl,
      quote: ['Macomb County Clerk', item.rawTitle, item.winner.holder.full].join(CLARITY_SEP),
      readOn: day,
      asOf: doc.asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }
  return finalizeClarityRead(key, MACOMB_SITE, candidates, vacant);
}

// --- 3-4. Ottawa County, MI ---

export function parseOttawaDelegatesXml(
  xmlText: string,
  party: MiParty,
  archiveUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: OTTAWA_SITE } as const;
  if (!miPartyBatch16Period(day)) return invalid;

  const doc = parseClarityDetailXml(xmlText);
  if (!doc || doc.electionDate !== '2026-08-04') return invalid;

  const wantCode = party === 'democratic' ? 'DEM' : 'REP';
  const titleRe = /^(.+?)\s*-\s*Delegate to County Convention$/iu;

  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const contest of doc.contests) {
    const m = titleRe.exec(contest.text);
    if (!m?.[1]) continue;
    const partyCodes = new Set(contest.choices.map((c) => c.party).filter(Boolean));
    if (!partyCodes.has(wantCode)) continue;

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
      if (ch.party && ch.party !== wantCode) continue;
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
    const row = makeMiDelegateRow({
      key,
      county: 'Ottawa',
      party,
      seat: item.seat,
      holder: item.winner.holder,
      sourceUrl: OTTAWA_SITE,
      bodyPage: archiveUrl,
      quote: ['Ottawa County Clerk', item.rawTitle, item.winner.holder.full].join(CLARITY_SEP),
      readOn: day,
      asOf: doc.asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }
  return finalizeClarityRead(key, OTTAWA_SITE, candidates, vacant);
}

// --- Live Readers ---

async function readMacomb(ctx: RunContext, party: MiParty): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const fetched = await fetchClarityArchiveText(ctx, {
    key,
    state: 'MI',
    siteUrl: MACOMB_SITE,
    reportFile: 'detailxml.zip',
    innerSuffix: '.xml',
  });
  if (!fetched.ok) return fetched.read;
  return parseMacombDelegatesXml(fetched.text, party, fetched.archiveUrl, ctx.today);
}

async function readOttawa(ctx: RunContext, party: MiParty): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const fetched = await fetchClarityArchiveText(ctx, {
    key,
    state: 'MI',
    siteUrl: OTTAWA_SITE,
    reportFile: 'detailxml.zip',
    innerSuffix: '.xml',
  });
  if (!fetched.ok) return fetched.read;
  return parseOttawaDelegatesXml(fetched.text, party, fetched.archiveUrl, ctx.today);
}

export const readMiMacombDemocraticDelegates = (ctx: RunContext) => readMacomb(ctx, 'democratic');
export const readMiMacombRepublicanDelegates = (ctx: RunContext) => readMacomb(ctx, 'republican');
export const readMiOttawaDemocraticDelegates = (ctx: RunContext) => readOttawa(ctx, 'democratic');
export const readMiOttawaRepublicanDelegates = (ctx: RunContext) => readOttawa(ctx, 'republican');
