// Illinois certified March 17, 2026 General Primary Precinct Committeeperson rosters
// (10 ILCS 5/7-8(b), 2026-2028 term) across five election authorities via Clarity ENR exports:
// 1-2. DuPage County Clerk — Democratic & Republican Precinct Committeepersons
// 3-4. Madison County Clerk — Democratic & Republican Precinct Committeepersons
// 5. McHenry County Clerk — Republican Precinct Committeepersons (Democratic covered separately)
// 6-7. Kankakee County Clerk — Democratic & Republican Precinct Committeepersons
// 8-9. City of Bloomington Board of Election Commissioners (McLean County) — Dem & Rep
// Excludes State Central Committeeperson races; zero personal contact fields in source archives.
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
  'il-dupage-democratic-committeepersons',
  'il-dupage-republican-committeepersons',
  'il-madison-democratic-committeepersons',
  'il-madison-republican-committeepersons',
  'il-mchenry-republican-committeepersons',
  'il-kankakee-democratic-committeepersons',
  'il-kankakee-republican-committeepersons',
  'il-bloomington-democratic-committeepersons',
  'il-bloomington-republican-committeepersons',
] as const;

const DUPAGE_SITE = 'https://results.enr.clarityelections.com/IL/DuPage/125941/';
const MADISON_SITE = 'https://results.enr.clarityelections.com/IL/Madison/126058/';
const MCHENRY_SITE = 'https://results.enr.clarityelections.com/IL/McHenry/125970/';
const KANKAKEE_SITE = 'https://results.enr.clarityelections.com/IL/Kankakee/126066/';
const BLOOMINGTON_SITE = 'https://results.enr.clarityelections.com/IL/Bloomington/126005/';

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

type IlParty = 'democratic' | 'republican';

function ilSource(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly name: string;
  readonly publisher: string;
  readonly url: string;
  readonly notes: string;
}): DirectorySource {
  return {
    key: input.key,
    state: 'IL',
    name: input.name,
    publisher: input.publisher,
    url: input.url,
    hosts: [CLARITY_HOST],
    form: 'html',
    cadence: 'weekly',
    terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
    fields: [...IL_FIELDS],
    notes: input.notes,
  };
}

export const IL_DUPAGE_DEMOCRATIC_COMMITTEEPERSONS = ilSource({
  key: SOURCE_IDS[0],
  name: 'DuPage County Democratic Precinct Committeepersons Elected March 17, 2026',
  publisher: 'DuPage County Clerk',
  url: DUPAGE_SITE,
  notes:
    'Official DuPage County Clerk March 17, 2026 General Primary Clarity detail XML archive. Emits deterministic Democratic Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; excludes State Central Committeeperson contests and carries zero personal contact fields.',
});

export const IL_DUPAGE_REPUBLICAN_COMMITTEEPERSONS = ilSource({
  key: SOURCE_IDS[1],
  name: 'DuPage County Republican Precinct Committeepersons Elected March 17, 2026',
  publisher: 'DuPage County Clerk',
  url: DUPAGE_SITE,
  notes:
    'Official DuPage County Clerk March 17, 2026 General Primary Clarity detail XML archive. Emits deterministic Republican Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; excludes State Central Committeeperson contests and carries zero personal contact fields.',
});

export const IL_MADISON_DEMOCRATIC_COMMITTEEPERSONS = ilSource({
  key: SOURCE_IDS[2],
  name: 'Madison County Democratic Precinct Committeepersons Elected March 17, 2026',
  publisher: 'Madison County Clerk',
  url: MADISON_SITE,
  notes:
    'Official Madison County Clerk March 17, 2026 General Primary Clarity detail XML archive. Emits deterministic Democratic Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; excludes State Central Committeeperson contests and carries zero personal contact fields.',
});

export const IL_MADISON_REPUBLICAN_COMMITTEEPERSONS = ilSource({
  key: SOURCE_IDS[3],
  name: 'Madison County Republican Precinct Committeepersons Elected March 17, 2026',
  publisher: 'Madison County Clerk',
  url: MADISON_SITE,
  notes:
    'Official Madison County Clerk March 17, 2026 General Primary Clarity detail XML archive. Emits deterministic Republican Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; excludes State Central Committeeperson contests and carries zero personal contact fields.',
});

export const IL_MCHENRY_REPUBLICAN_COMMITTEEPERSONS = ilSource({
  key: SOURCE_IDS[4],
  name: 'McHenry County Republican Precinct Committeepersons Elected March 17, 2026',
  publisher: 'McHenry County Clerk',
  url: MCHENRY_SITE,
  notes:
    'Official McHenry County Clerk March 17, 2026 General Primary Clarity detail XML archive. Emits deterministic Republican Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
});

export const IL_KANKAKEE_DEMOCRATIC_COMMITTEEPERSONS = ilSource({
  key: SOURCE_IDS[5],
  name: 'Kankakee County Democratic Precinct Committeepersons Elected March 17, 2026',
  publisher: 'Kankakee County Clerk',
  url: KANKAKEE_SITE,
  notes:
    'Official Kankakee County Clerk March 17, 2026 General Primary Clarity detail XML archive. Emits deterministic Democratic Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; excludes State Central Committeeperson contests and carries zero personal contact fields.',
});

export const IL_KANKAKEE_REPUBLICAN_COMMITTEEPERSONS = ilSource({
  key: SOURCE_IDS[6],
  name: 'Kankakee County Republican Precinct Committeepersons Elected March 17, 2026',
  publisher: 'Kankakee County Clerk',
  url: KANKAKEE_SITE,
  notes:
    'Official Kankakee County Clerk March 17, 2026 General Primary Clarity detail XML archive. Emits deterministic Republican Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; excludes State Central Committeeperson contests and carries zero personal contact fields.',
});

export const IL_BLOOMINGTON_DEMOCRATIC_COMMITTEEPERSONS = ilSource({
  key: SOURCE_IDS[7],
  name: 'City of Bloomington Democratic Precinct Committeepersons Elected March 17, 2026',
  publisher: 'City of Bloomington Board of Election Commissioners',
  url: BLOOMINGTON_SITE,
  notes:
    'Official City of Bloomington Board of Election Commissioners (McLean County) March 17, 2026 General Primary Clarity detail XML archive. Emits deterministic Democratic Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
});

export const IL_BLOOMINGTON_REPUBLICAN_COMMITTEEPERSONS = ilSource({
  key: SOURCE_IDS[8],
  name: 'City of Bloomington Republican Precinct Committeepersons Elected March 17, 2026',
  publisher: 'City of Bloomington Board of Election Commissioners',
  url: BLOOMINGTON_SITE,
  notes:
    'Official City of Bloomington Board of Election Commissioners (McLean County) March 17, 2026 General Primary Clarity detail XML archive. Emits deterministic Republican Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
});

export const IL_PARTY_BATCH16_SOURCES: readonly DirectorySource[] = [
  IL_DUPAGE_DEMOCRATIC_COMMITTEEPERSONS,
  IL_DUPAGE_REPUBLICAN_COMMITTEEPERSONS,
  IL_MADISON_DEMOCRATIC_COMMITTEEPERSONS,
  IL_MADISON_REPUBLICAN_COMMITTEEPERSONS,
  IL_MCHENRY_REPUBLICAN_COMMITTEEPERSONS,
  IL_KANKAKEE_DEMOCRATIC_COMMITTEEPERSONS,
  IL_KANKAKEE_REPUBLICAN_COMMITTEEPERSONS,
  IL_BLOOMINGTON_DEMOCRATIC_COMMITTEEPERSONS,
  IL_BLOOMINGTON_REPUBLICAN_COMMITTEEPERSONS,
] as const;

export function ilPartyBatch16Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-04-01' && day < '2028-04-01';
}

type IlCountySpec = {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly publisher: string;
  readonly siteUrl: string;
  readonly party: IlParty;
  readonly partyCodes: readonly string[];
  readonly extractSeat: (contestTitle: string) => string | null;
};

const DUPAGE_DEM_SPEC: IlCountySpec = {
  key: SOURCE_IDS[0],
  county: 'DuPage',
  publisher: 'DuPage County Clerk',
  siteUrl: DUPAGE_SITE,
  party: 'democratic',
  partyCodes: ['D', 'DEM'],
  extractSeat: (title) => {
    const m = /^FOR PRECINCT COMMITTEEPERSON\s+(.+)$/iu.exec(title);
    return m?.[1] ? titleCasePlace(words(m[1])) : null;
  },
};

const DUPAGE_REP_SPEC: IlCountySpec = {
  ...DUPAGE_DEM_SPEC,
  key: SOURCE_IDS[1],
  party: 'republican',
  partyCodes: ['R', 'REP'],
};

const MADISON_DEM_SPEC: IlCountySpec = {
  key: SOURCE_IDS[2],
  county: 'Madison',
  publisher: 'Madison County Clerk',
  siteUrl: MADISON_SITE,
  party: 'democratic',
  partyCodes: ['D', 'DEM'],
  extractSeat: (title) => {
    if (/\bSTATE\b/iu.test(title)) return null;
    const m = /^COMMITTEEPERSON\s+(.+)$/iu.exec(title);
    return m?.[1] ? titleCasePlace(words(m[1])) : null;
  },
};

const MADISON_REP_SPEC: IlCountySpec = {
  ...MADISON_DEM_SPEC,
  key: SOURCE_IDS[3],
  party: 'republican',
  partyCodes: ['R', 'REP'],
};

const MCHENRY_REP_SPEC: IlCountySpec = {
  key: SOURCE_IDS[4],
  county: 'McHenry',
  publisher: 'McHenry County Clerk',
  siteUrl: MCHENRY_SITE,
  party: 'republican',
  partyCodes: ['R', 'REP'],
  extractSeat: (title) => {
    const m = /^REPUBLICAN COMMITTEEPERSON PRECINCT\s+[A-Z0-9]+\s+\d+\s+(.+)$/iu.exec(title);
    if (m?.[1]) return titleCasePlace(words(m[1]));
    const fallback = /^REPUBLICAN COMMITTEEPERSON PRECINCT\s+(.+)$/iu.exec(title);
    return fallback?.[1] ? titleCasePlace(words(fallback[1])) : null;
  },
};

const KANKAKEE_DEM_SPEC: IlCountySpec = {
  key: SOURCE_IDS[5],
  county: 'Kankakee',
  publisher: 'Kankakee County Clerk',
  siteUrl: KANKAKEE_SITE,
  party: 'democratic',
  partyCodes: ['D', 'DEM'],
  extractSeat: (title) => {
    if (/\bSTATE CENTRAL\b/iu.test(title)) return null;
    const m = /^D\s+(.+?)\s+COMMITTEEPERSON$/iu.exec(title);
    return m?.[1] ? titleCasePlace(words(m[1])) : null;
  },
};

const KANKAKEE_REP_SPEC: IlCountySpec = {
  key: SOURCE_IDS[6],
  county: 'Kankakee',
  publisher: 'Kankakee County Clerk',
  siteUrl: KANKAKEE_SITE,
  party: 'republican',
  partyCodes: ['R', 'REP'],
  extractSeat: (title) => {
    if (/\bSTATE CENTRAL\b/iu.test(title)) return null;
    const m = /^R\s+(.+?)\s+COMMITTEEPERSON$/iu.exec(title);
    return m?.[1] ? titleCasePlace(words(m[1])) : null;
  },
};

const BLOOMINGTON_DEM_SPEC: IlCountySpec = {
  key: SOURCE_IDS[7],
  county: 'McLean',
  publisher: 'City of Bloomington Board of Election Commissioners',
  siteUrl: BLOOMINGTON_SITE,
  party: 'democratic',
  partyCodes: ['D', 'DEM'],
  extractSeat: (title) => {
    const m = /^PCT\.COMM\.\s*PRECINCT\s+(\d+[A-Z]?)$/iu.exec(title);
    return m?.[1] ? `Bloomington Precinct ${m[1].toUpperCase()}` : null;
  },
};

const BLOOMINGTON_REP_SPEC: IlCountySpec = {
  ...BLOOMINGTON_DEM_SPEC,
  key: SOURCE_IDS[8],
  party: 'republican',
  partyCodes: ['R', 'REP'],
};

function parseIlClarityXml(
  spec: IlCountySpec,
  xmlText: string,
  archiveUrl: string,
  day: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: spec.key, url: spec.siteUrl } as const;
  if (!ilPartyBatch16Period(day)) return invalid;

  const doc = parseClarityDetailXml(xmlText);
  if (!doc || doc.electionDate !== '2026-03-17') return invalid;

  const wantCodes = new Set(spec.partyCodes);
  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const contest of doc.contests) {
    const seat = spec.extractSeat(contest.text);
    if (!seat) continue;
    const presentParties = new Set(contest.choices.map((c) => c.party).filter(Boolean));
    if (presentParties.size > 0 && ![...presentParties].some((p) => wantCodes.has(p))) continue;

    let writeIns = 0;
    const tallies: CandidateTally[] = [];
    for (const ch of contest.choices) {
      if (isWriteInLabel(ch.text)) {
        writeIns += ch.totalVotes;
        continue;
      }
      if (isNoCandidateLabel(ch.text)) continue;
      if (ch.party && !wantCodes.has(ch.party)) continue;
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

  const partyLabel = spec.party === 'democratic' ? 'Democratic' : 'Republican';
  const candidates: DirectoryRow[] = [];
  for (const item of winners) {
    if (duplicatePeople.has(partyPersonId(item.winner.holder))) continue;
    const row = directoryRow({
      directory: spec.key,
      unit: {
        state: 'IL',
        kind: null,
        name: `${spec.county} County ${partyLabel} Party`,
        county: `${spec.county} County`,
      },
      officeTitle: `Precinct Committeeperson, ${item.seat}`,
      bodyName: `${spec.county} County ${partyLabel} Central Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: spec.party,
      selection: 'elected',
      termStart: '2026-03-17',
      termEnd: '2028-03-21',
      bodyPage: archiveUrl,
      sourceUrl: spec.siteUrl,
      quote: [spec.publisher, item.rawTitle, item.winner.holder.full].join(CLARITY_SEP),
      readOn: day,
      asOf: doc.asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizeClarityRead(spec.key, spec.siteUrl, candidates, vacant);
}

export const parseIlDuPageDemocraticXml = (xml: string, archiveUrl: string, day: string) =>
  parseIlClarityXml(DUPAGE_DEM_SPEC, xml, archiveUrl, day);
export const parseIlDuPageRepublicanXml = (xml: string, archiveUrl: string, day: string) =>
  parseIlClarityXml(DUPAGE_REP_SPEC, xml, archiveUrl, day);
export const parseIlMadisonDemocraticXml = (xml: string, archiveUrl: string, day: string) =>
  parseIlClarityXml(MADISON_DEM_SPEC, xml, archiveUrl, day);
export const parseIlMadisonRepublicanXml = (xml: string, archiveUrl: string, day: string) =>
  parseIlClarityXml(MADISON_REP_SPEC, xml, archiveUrl, day);
export const parseIlMcHenryRepublicanXml = (xml: string, archiveUrl: string, day: string) =>
  parseIlClarityXml(MCHENRY_REP_SPEC, xml, archiveUrl, day);
export const parseIlKankakeeDemocraticXml = (xml: string, archiveUrl: string, day: string) =>
  parseIlClarityXml(KANKAKEE_DEM_SPEC, xml, archiveUrl, day);
export const parseIlKankakeeRepublicanXml = (xml: string, archiveUrl: string, day: string) =>
  parseIlClarityXml(KANKAKEE_REP_SPEC, xml, archiveUrl, day);
export const parseIlBloomingtonDemocraticXml = (xml: string, archiveUrl: string, day: string) =>
  parseIlClarityXml(BLOOMINGTON_DEM_SPEC, xml, archiveUrl, day);
export const parseIlBloomingtonRepublicanXml = (xml: string, archiveUrl: string, day: string) =>
  parseIlClarityXml(BLOOMINGTON_REP_SPEC, xml, archiveUrl, day);

async function readIlSpec(ctx: RunContext, spec: IlCountySpec): Promise<DirectoryRead> {
  const fetched = await fetchClarityArchiveText(ctx, {
    key: spec.key,
    state: 'IL',
    siteUrl: spec.siteUrl,
    reportFile: 'detailxml.zip',
    innerSuffix: '.xml',
  });
  if (!fetched.ok) return fetched.read;
  return parseIlClarityXml(spec, fetched.text, fetched.archiveUrl, ctx.today);
}

export const readIlDuPageDemocraticCommitteepersons = (ctx: RunContext) =>
  readIlSpec(ctx, DUPAGE_DEM_SPEC);
export const readIlDuPageRepublicanCommitteepersons = (ctx: RunContext) =>
  readIlSpec(ctx, DUPAGE_REP_SPEC);
export const readIlMadisonDemocraticCommitteepersons = (ctx: RunContext) =>
  readIlSpec(ctx, MADISON_DEM_SPEC);
export const readIlMadisonRepublicanCommitteepersons = (ctx: RunContext) =>
  readIlSpec(ctx, MADISON_REP_SPEC);
export const readIlMcHenryRepublicanCommitteepersons = (ctx: RunContext) =>
  readIlSpec(ctx, MCHENRY_REP_SPEC);
export const readIlKankakeeDemocraticCommitteepersons = (ctx: RunContext) =>
  readIlSpec(ctx, KANKAKEE_DEM_SPEC);
export const readIlKankakeeRepublicanCommitteepersons = (ctx: RunContext) =>
  readIlSpec(ctx, KANKAKEE_REP_SPEC);
export const readIlBloomingtonDemocraticCommitteepersons = (ctx: RunContext) =>
  readIlSpec(ctx, BLOOMINGTON_DEM_SPEC);
export const readIlBloomingtonRepublicanCommitteepersons = (ctx: RunContext) =>
  readIlSpec(ctx, BLOOMINGTON_REP_SPEC);
