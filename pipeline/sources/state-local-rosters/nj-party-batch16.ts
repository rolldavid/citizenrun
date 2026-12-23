// Sitting New Jersey County Committee rosters (N.J.S.A. 19:5-3, June 2, 2026 Primary)
// via official Clarity election-night reporting exports for three counties:
// 1. Essex County Clerk — June 2, 2026 Primary Election detail XML (Democratic County Committee)
// 2. Somerset County Clerk — June 2, 2026 Primary Election summary CSV (Democratic County Committee)
// 3. Cumberland County Clerk — June 2, 2026 Primary Election detail XML (Republican County Committee)
// Strictly matches party County Committee contests (excluding municipal Township Committee races);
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
  parseClaritySummaryCsv,
  partyPersonId,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './clarity-party-shared.ts';
import type { CandidateTally } from './clarity-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'nj-essex-democratic-committee',
  'nj-somerset-democratic-committee',
  'nj-cumberland-republican-committee',
] as const;

const ESSEX_SITE = 'https://results.enr.clarityelections.com/NJ/Essex/126379/';
const SOMERSET_SITE = 'https://results.enr.clarityelections.com/NJ/Somerset/126491/';
const CUMBERLAND_SITE = 'https://results.enr.clarityelections.com/NJ/Cumberland/126483/';

const NJ_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'asOf',
  'bodyPage',
] as const;

export const NJ_ESSEX_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'Essex County Democratic County Committee Elected June 2, 2026',
  publisher: 'Essex County Clerk',
  url: ESSEX_SITE,
  hosts: [CLARITY_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...NJ_FIELDS],
  notes:
    'Official Essex County Clerk June 2, 2026 Primary Election Clarity detail XML archive (100% districts reporting). Emits deterministic top-N Democratic County Committee winners strictly outvoting write-ins and omitting cutoff ties; excludes municipal Township Committee contests and carries zero personal contact fields.',
};

export const NJ_SOMERSET_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NJ',
  name: 'Somerset County Democratic County Committee Elected June 2, 2026',
  publisher: 'Somerset County Clerk',
  url: SOMERSET_SITE,
  hosts: [CLARITY_HOST],
  form: 'csv',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...NJ_FIELDS],
  notes:
    'Official Somerset County Clerk June 2, 2026 Primary Election Clarity summary CSV archive (267 of 267 districts reporting). Emits deterministic top-N Democratic County Committee winners strictly outvoting write-ins and omitting cutoff ties; excludes municipal Township Committee contests and carries zero personal contact fields.',
};

export const NJ_CUMBERLAND_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'NJ',
  name: 'Cumberland County Republican County Committee Elected June 2, 2026',
  publisher: 'Cumberland County Clerk',
  url: CUMBERLAND_SITE,
  hosts: [CLARITY_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...NJ_FIELDS],
  notes:
    'Official Cumberland County Clerk June 2, 2026 Primary Election Clarity detail XML archive. Emits deterministic top-N Republican County Committee winners strictly outvoting write-ins and omitting cutoff ties; excludes municipal Township Committee contests and carries zero personal contact fields.',
};

export const NJ_PARTY_BATCH16_SOURCES: readonly DirectorySource[] = [
  NJ_ESSEX_DEMOCRATIC_COMMITTEE,
  NJ_SOMERSET_DEMOCRATIC_COMMITTEE,
  NJ_CUMBERLAND_REPUBLICAN_COMMITTEE,
] as const;

export function njPartyBatch16Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-06-01' && day < '2028-07-01';
}

function makeNjCommitteeRow(input: {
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
      state: 'NJ',
      kind: null,
      name: `${input.county} County ${partyLabel} Party`,
      county: `${input.county} County`,
    },
    officeTitle: 'County Committee Member',
    bodyName: `${input.county} County ${partyLabel} County Committee`,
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

// --- 1. Essex County, NJ (Democratic County Committee) ---

export function parseEssexDemocraticCommitteeXml(
  xmlText: string,
  archiveUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: ESSEX_SITE } as const;
  if (!njPartyBatch16Period(day)) return invalid;

  const doc = parseClarityDetailXml(xmlText);
  if (!doc || doc.electionDate !== '2026-06-02') return invalid;

  const contestRe = /^County Committee\s*\((.+?)\)\s*\(DEM\)$/iu;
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
    const row = makeNjCommitteeRow({
      key,
      county: 'Essex',
      party: 'democratic',
      seat: item.seat,
      holder: item.winner.holder,
      sourceUrl: ESSEX_SITE,
      bodyPage: archiveUrl,
      quote: ['Essex County Clerk', item.rawTitle, item.winner.holder.full].join(CLARITY_SEP),
      readOn: day,
      asOf: doc.asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }
  return finalizeClarityRead(key, ESSEX_SITE, candidates, vacant);
}

// --- 2. Somerset County, NJ (Democratic County Committee) ---

export function parseSomersetDemocraticCommitteeCsv(
  csvText: string,
  archiveUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: SOMERSET_SITE } as const;
  if (!njPartyBatch16Period(day)) return invalid;

  const contests = parseClaritySummaryCsv(csvText);
  if (!contests?.length) return invalid;

  const contestRe = /^DEM County Committee\s+(.+?)(?:\s*\(Vote For \d+\))?$/iu;
  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const contest of contests) {
    const m = contestRe.exec(contest.text);
    if (!m?.[1]) continue;
    const seat = titleCasePlace(
      words(m[1])
        .replace(/\bD\s+(\d+)\b/gu, 'District $1')
        .replace(/\bW\s+(\d+)\b/gu, 'Ward $1'),
    );
    if (!seat) continue;

    let writeIns = 0;
    const tallies: CandidateTally[] = [];
    for (const ch of contest.choices) {
      if (isWriteInLabel(ch.text)) {
        writeIns += ch.totalVotes;
        continue;
      }
      if (isNoCandidateLabel(ch.text)) continue;
      if (ch.party && ch.party !== 'DEM') continue;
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
    const row = makeNjCommitteeRow({
      key,
      county: 'Somerset',
      party: 'democratic',
      seat: item.seat,
      holder: item.winner.holder,
      sourceUrl: SOMERSET_SITE,
      bodyPage: archiveUrl,
      quote: ['Somerset County Clerk', item.rawTitle, item.winner.holder.full].join(CLARITY_SEP),
      readOn: day,
      asOf: '2026-06-02',
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }
  return finalizeClarityRead(key, SOMERSET_SITE, candidates, vacant);
}

// --- 3. Cumberland County, NJ (Republican County Committee) ---

export function parseCumberlandRepublicanCommitteeXml(
  xmlText: string,
  archiveUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: CUMBERLAND_SITE } as const;
  if (!njPartyBatch16Period(day)) return invalid;

  const doc = parseClarityDetailXml(xmlText);
  if (!doc || doc.electionDate !== '2026-06-02') return invalid;

  const contestRe = /^(.+?)\s*-\s*MEMBERS OF COUNTY COMMITTEE\s*-\s*\(REP\)$/iu;
  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const contest of doc.contests) {
    const m = contestRe.exec(contest.text);
    if (!m?.[1]) continue;
    const seat = titleCasePlace(
      words(m[1])
        .replace(/\bW(\d+)\b/gu, 'Ward $1')
        .replace(/\bD(\d+)\b/gu, 'District $1'),
    );
    if (!seat) continue;

    let writeIns = 0;
    const tallies: CandidateTally[] = [];
    for (const ch of contest.choices) {
      if (isWriteInLabel(ch.text)) {
        writeIns += ch.totalVotes;
        continue;
      }
      if (isNoCandidateLabel(ch.text)) continue;
      // Only accept ballot-listed Republican candidates (individualized write-in lines carry empty party).
      if (ch.party !== 'REP') {
        writeIns = Math.max(writeIns, ch.totalVotes);
        continue;
      }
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
    const row = makeNjCommitteeRow({
      key,
      county: 'Cumberland',
      party: 'republican',
      seat: item.seat,
      holder: item.winner.holder,
      sourceUrl: CUMBERLAND_SITE,
      bodyPage: archiveUrl,
      quote: ['Cumberland County Clerk', item.rawTitle, item.winner.holder.full].join(CLARITY_SEP),
      readOn: day,
      asOf: doc.asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }
  return finalizeClarityRead(key, CUMBERLAND_SITE, candidates, vacant);
}

// --- Live Readers ---

export async function readNjEssexDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchClarityArchiveText(ctx, {
    key: SOURCE_IDS[0],
    state: 'NJ',
    siteUrl: ESSEX_SITE,
    reportFile: 'detailxml.zip',
    innerSuffix: '.xml',
  });
  if (!fetched.ok) return fetched.read;
  return parseEssexDemocraticCommitteeXml(fetched.text, fetched.archiveUrl, ctx.today);
}

export async function readNjSomersetDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchClarityArchiveText(ctx, {
    key: SOURCE_IDS[1],
    state: 'NJ',
    siteUrl: SOMERSET_SITE,
    reportFile: 'summary.zip',
    innerSuffix: '.csv',
  });
  if (!fetched.ok) return fetched.read;
  return parseSomersetDemocraticCommitteeCsv(fetched.text, fetched.archiveUrl, ctx.today);
}

export async function readNjCumberlandRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchClarityArchiveText(ctx, {
    key: SOURCE_IDS[2],
    state: 'NJ',
    siteUrl: CUMBERLAND_SITE,
    reportFile: 'detailxml.zip',
    innerSuffix: '.xml',
  });
  if (!fetched.ok) return fetched.read;
  return parseCumberlandRepublicanCommitteeXml(fetched.text, fetched.archiveUrl, ctx.today);
}
