// Certified 2026 primary party-office rosters extracted from Enhanced Voting public JSON exports
// (strictly requiring isOfficialResults === true):
// 1. Idaho (all 44 counties) — May 19, 2026 Primary Democratic & Republican Precinct Committeemen
//    (Idaho Code § 34-502, 2026-2028 term, results.voteidaho.gov)
// 2. Williamson County, IL — March 17, 2026 Primary Democratic & Republican Precinct Committeepersons
//    (10 ILCS 5/7-8(b), 2026-2028 term, app.enhancedvoting.com)
// 3. Rockland County, NY — June 23, 2026 Primary Democratic & Republican County Committee
//    (N.Y. Elec. Law § 2-104, 2026-2028 term, app.enhancedvoting.com)
// 4. Westchester County, NY — June 23, 2026 Primary Democratic County Committee
//    (N.Y. Elec. Law § 2-104, 2026-2028 term, app.enhancedvoting.com)
// 5. Clay County, MO — August 4, 2026 Primary Democratic & Republican Central Committee
//    (RSMo § 115.607, 2026-2028 term, app.enhancedvoting.com)
// Reads only contest labels, vote-for counts, ballot candidate names, party labels, and vote
// totals; official election result exports contain zero personal contact fields.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanPartyHolder,
  isNoCandidateLabel,
  isWriteInLabel,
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

export const SOURCE_IDS = [
  'id-ev-precinct-committeemen',
  'il-williamson-precinct-committeepersons',
  'ny-rockland-county-committee',
  'ny-westchester-democratic-county-committee',
  'mo-clay-central-committee',
] as const;

const EV_HOST = 'app.enhancedvoting.com';
const ID_EV_HOST = 'results.voteidaho.gov';
const SEP = ' … ';
const MAX_JSON_BYTES = 20_000_000;

const ID_SITE = 'https://results.voteidaho.gov/results/public/id/elections/may2026';
const IL_WILLIAMSON_SITE =
  'https://app.enhancedvoting.com/results/public/williamson-county-il/elections/2026PrimaryElection';
const NY_ROCKLAND_SITE =
  'https://app.enhancedvoting.com/results/public/rockland-county-ny/elections/PE26';
const NY_WESTCHESTER_SITE =
  'https://app.enhancedvoting.com/results/public/westchester-county-ny/elections/PE26';
const MO_CLAY_SITE =
  'https://app.enhancedvoting.com/results/public/clay-county-mo/elections/pe20260804';

const EV_FIELDS = [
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

export const ID_EV_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ID',
  name: 'Idaho Official May 19, 2026 Primary Precinct Committeemen (All 44 Counties)',
  publisher: 'Idaho Secretary of State',
  url: ID_SITE,
  hosts: [ID_EV_HOST],
  form: 'json',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...EV_FIELDS],
  notes:
    'Official Idaho Secretary of State Enhanced Voting May 19, 2026 Primary JSON exports across all 44 counties (isOfficialResults === true). Emits deterministic Democratic and Republican Precinct Committeeman winners strictly outvoting unassigned write-ins and omitting ties; zero personal contact fields.',
};

export const IL_WILLIAMSON_PRECINCT_COMMITTEEPERSONS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'IL',
  name: 'Williamson County Precinct Committeepersons Elected March 17, 2026',
  publisher: 'Williamson County Clerk',
  url: IL_WILLIAMSON_SITE,
  hosts: [EV_HOST],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.enhancedvoting.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...EV_FIELDS],
  notes:
    'Official Williamson County Clerk March 17, 2026 Primary Enhanced Voting JSON export (isOfficialResults === true). Emits deterministic Democratic and Republican Precinct Committeeperson winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
};

export const NY_ROCKLAND_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'NY',
  name: 'Rockland County Party County Committee Members Elected June 23, 2026',
  publisher: 'Rockland County Board of Elections',
  url: NY_ROCKLAND_SITE,
  hosts: [EV_HOST],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.enhancedvoting.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...EV_FIELDS],
  notes:
    'Official Rockland County Board of Elections June 23, 2026 Primary Enhanced Voting JSON export (isOfficialResults === true). Emits deterministic top-N Democratic and Republican County Committee winners strictly outvoting write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const NY_WESTCHESTER_DEMOCRATIC_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'NY',
  name: 'Westchester County Democratic County Committee Members Elected June 23, 2026',
  publisher: 'Westchester County Board of Elections',
  url: NY_WESTCHESTER_SITE,
  hosts: [EV_HOST],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.enhancedvoting.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...EV_FIELDS],
  notes:
    'Official Westchester County Board of Elections June 23, 2026 Primary Enhanced Voting JSON export (isOfficialResults === true). Emits deterministic top-N Democratic County Committee winners strictly outvoting write-ins and irregular ballots and omitting cutoff ties; zero personal contact fields.',
};

export const MO_CLAY_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'MO',
  name: 'Clay County Central Committee Members Elected August 4, 2026',
  publisher: 'Clay County Board of Election Commissioners',
  url: MO_CLAY_SITE,
  hosts: [EV_HOST],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.enhancedvoting.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...EV_FIELDS],
  notes:
    'Official Clay County Board of Election Commissioners August 4, 2026 Primary Enhanced Voting JSON export (isOfficialResults === true). Emits deterministic Democratic and Republican Central Committeeman and Committeewoman winners strictly outvoting write-ins and omitting ties; zero personal contact fields.',
};

export const EV_PARTY_BATCH20_SOURCES: readonly DirectorySource[] = [
  ID_EV_PRECINCT_COMMITTEEMEN,
  IL_WILLIAMSON_PRECINCT_COMMITTEEPERSONS,
  NY_ROCKLAND_COUNTY_COMMITTEE,
  NY_WESTCHESTER_DEMOCRATIC_COUNTY_COMMITTEE,
  MO_CLAY_CENTRAL_COMMITTEE,
] as const;

export const ID_COUNTY_SLUGS: readonly (readonly [string, string])[] = [
  ['ada', 'Ada'],
  ['adams', 'Adams'],
  ['bannock', 'Bannock'],
  ['bear-lake', 'Bear Lake'],
  ['benewah', 'Benewah'],
  ['bingham', 'Bingham'],
  ['blaine', 'Blaine'],
  ['boise', 'Boise'],
  ['bonner', 'Bonner'],
  ['bonneville', 'Bonneville'],
  ['boundary', 'Boundary'],
  ['butte', 'Butte'],
  ['camas', 'Camas'],
  ['canyon', 'Canyon'],
  ['caribou', 'Caribou'],
  ['cassia', 'Cassia'],
  ['clark', 'Clark'],
  ['clearwater', 'Clearwater'],
  ['custer', 'Custer'],
  ['elmore', 'Elmore'],
  ['franklin', 'Franklin'],
  ['fremont', 'Fremont'],
  ['gem', 'Gem'],
  ['gooding', 'Gooding'],
  ['idaho', 'Idaho'],
  ['jefferson', 'Jefferson'],
  ['jerome', 'Jerome'],
  ['kootenai', 'Kootenai'],
  ['latah', 'Latah'],
  ['lemhi', 'Lemhi'],
  ['lewis', 'Lewis'],
  ['lincoln', 'Lincoln'],
  ['madison', 'Madison'],
  ['minidoka', 'Minidoka'],
  ['nez-perce', 'Nez Perce'],
  ['oneida', 'Oneida'],
  ['owyhee', 'Owyhee'],
  ['payette', 'Payette'],
  ['power', 'Power'],
  ['shoshone', 'Shoshone'],
  ['teton', 'Teton'],
  ['twin-falls', 'Twin Falls'],
  ['valley', 'Valley'],
  ['washington', 'Washington'],
] as const;

export function evPartyBatch20Period(state: string, day: string): boolean {
  if (!validIsoDay(day)) return false;
  switch (state) {
    case 'ID':
      return day >= '2026-06-01' && day < '2028-06-01';
    case 'IL':
      return day >= '2026-04-01' && day < '2028-04-01';
    case 'NY':
      return day >= '2026-07-01' && day < '2028-07-01';
    case 'MO':
      return day >= '2026-08-15' && day < '2028-09-01';
    default:
      return false;
  }
}

const EvTextsSchema = z
  .array(
    z.object({
      languageId: z.string().nullable().optional(),
      text: z.string().nullable().optional(),
    }),
  )
  .nullable()
  .optional();

const EvOptionSchema = z.object({
  name: EvTextsSchema,
  voteCount: z.number().int().min(0).nullable().optional(),
  party: z.object({ abbreviation: z.string().nullable().optional() }).nullable().optional(),
  isWriteIn: z.boolean().nullable().optional(),
  isQualifiedWriteIn: z.boolean().nullable().optional(),
});

const EvBallotItemSchema = z.object({
  name: EvTextsSchema,
  voteFor: EvTextsSchema,
  partyName: z.string().nullable().optional(),
  summaryResults: z
    .object({ ballotOptions: z.array(EvOptionSchema).nullable().optional() })
    .nullable()
    .optional(),
});

const EvDataSchema = z.object({
  election: z.object({
    electionDate: z.string().nullable().optional(),
    isOfficialResults: z.boolean().nullable().optional(),
  }),
  ballotItems: z.array(EvBallotItemSchema),
});

type EvData = z.infer<typeof EvDataSchema>;
type EvOption = z.infer<typeof EvOptionSchema>;
type EvParty = 'democratic' | 'republican';

function englishText(texts: z.infer<typeof EvTextsSchema>): string {
  const list = (texts ?? []).filter((t) => (t.text ?? '').trim() !== '');
  const chosen = list.find((t) => t.languageId === 'en') ?? list[0];
  return words(chosen?.text ?? '');
}

function parseVoteFor(texts: z.infer<typeof EvTextsSchema>): number {
  const m = /\bvote\s+for\s+(?:up\s+to\s+)?(\d{1,3})\b/iu.exec(englishText(texts));
  const n = m?.[1] ? Number(m[1]) : 1;
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function normalizeParty(raw: string | null | undefined): EvParty | null {
  const lower = words(raw ?? '').toLowerCase();
  if (!lower) return null;
  if (lower === 'd' || lower === 'dem' || lower.includes('democrat')) return 'democratic';
  if (lower === 'r' || lower === 'rep' || lower.includes('republican')) return 'republican';
  return null;
}

function parseEvPayload(jsonText: string): EvData | null {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const parsed = EvDataSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function collectOptionTallies(options: readonly EvOption[]): {
  readonly tallies: readonly CandidateTally[];
  readonly writeIns: number;
} {
  let writeIns = 0;
  const tallies: CandidateTally[] = [];
  for (const opt of options) {
    const label = englishText(opt.name);
    const votes = opt.voteCount ?? 0;
    const isUnassignedWriteIn =
      (opt.isWriteIn === true && opt.isQualifiedWriteIn !== true) ||
      isWriteInLabel(label) ||
      /^irregular$/iu.test(label);
    if (isUnassignedWriteIn) {
      writeIns += votes;
      continue;
    }
    if (isNoCandidateLabel(label)) continue;
    const holder = cleanPartyHolder(label);
    if (!holder) continue;
    tallies.push({ holder, votes, rawName: label });
  }
  return { tallies, writeIns };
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

async function fetchJsonText(
  ctx: RunContext,
  directory: string,
  state: string,
  url: string,
): Promise<string | DirectoryRead> {
  const res = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_JSON_BYTES,
    state,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  return Buffer.from(res.bytes).toString('utf8');
}

// --- 1. Idaho All 44 Counties (results.voteidaho.gov) ---

export function parseIdahoCountyEvJson(
  jsonText: string,
  countyName: string,
  bodyPage: string,
  day: string,
): { readonly rows: readonly DirectoryRow[]; readonly vacant: number } | null {
  const data = parseEvPayload(jsonText);
  if (!data) return null;
  if (data.election.isOfficialResults !== true) return null;
  const edate = (data.election.electionDate ?? '').slice(0, 10);
  if (edate !== '2026-05-19') return null;

  const winners: {
    readonly party: EvParty;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const item of data.ballotItems) {
    const title = englishText(item.name);
    const m = /^(.+?)\s+Precinct\s+Committeem[ae]n(?:\s*[-–]\s*(Democratic|Republican))?$/iu.exec(
      title,
    );
    if (!m?.[1]) continue;
    const party = normalizeParty(m[2] ?? item.partyName);
    if (!party) continue;
    const rawSeat = words(m[1]);
    const seat = /^precinct\b/iu.test(rawSeat) ? titleCasePlace(rawSeat) : `Precinct ${rawSeat}`;
    const opts = item.summaryResults?.ballotOptions ?? [];
    const { tallies, writeIns } = collectOptionTallies(opts);
    const picked = pickDeterministicWinners(tallies, parseVoteFor(item.voteFor), writeIns);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party, seat, rawTitle: title, winner: w });
    }
  }

  const seenByParty = new Set<string>();
  const dupByParty = new Set<string>();
  for (const w of winners) {
    const key = `${w.party}|${partyPersonId(w.winner.holder)}`;
    if (seenByParty.has(key)) dupByParty.add(key);
    seenByParty.add(key);
  }

  const rows: DirectoryRow[] = [];
  for (const w of winners) {
    const key = `${w.party}|${partyPersonId(w.winner.holder)}`;
    if (dupByParty.has(key)) continue;
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: SOURCE_IDS[0],
      unit: {
        state: 'ID',
        kind: null,
        name: `${countyName} County ${partyLabel} Party`,
        county: `${countyName} County`,
      },
      officeTitle: 'Precinct Committeeman',
      bodyName: `${countyName} County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2028-05-16',
      bodyPage,
      sourceUrl: ID_SITE,
      quote: [
        'Idaho Secretary of State',
        `${countyName} County`,
        w.rawTitle,
        w.winner.holder.full,
      ].join(SEP),
      readOn: day,
      asOf: edate,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return { rows, vacant };
}

export async function readIdEvPrecinctCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!evPartyBatch20Period('ID', ctx.today)) {
    return { kind: 'format', directory: key, url: ID_SITE };
  }
  const allRows: DirectoryRow[] = [];
  let totalVacant = 0;
  let officialCounties = 0;
  for (const [slug, countyName] of ID_COUNTY_SLUGS) {
    const dataUrl = `https://${ID_EV_HOST}/results/public/api/elections/${slug}-county-id/may2026/data`;
    const bodyPage = `https://${ID_EV_HOST}/results/public/${slug}-county-id/elections/may2026`;
    const text = await fetchJsonText(ctx, key, 'ID', dataUrl);
    if (typeof text !== 'string') continue;
    const parsed = parseIdahoCountyEvJson(text, countyName, bodyPage, ctx.today);
    if (!parsed) continue;
    officialCounties++;
    allRows.push(...parsed.rows);
    totalVacant += parsed.vacant;
  }
  if (officialCounties === 0) return { kind: 'format', directory: key, url: ID_SITE };
  return finalizeRows(key, ID_SITE, allRows, totalVacant, officialCounties);
}

// --- 2. Williamson County, IL ---

export function parseWilliamsonIlEvJson(
  jsonText: string,
  dataUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: IL_WILLIAMSON_SITE } as const;
  if (!evPartyBatch20Period('IL', day)) return invalid;
  const data = parseEvPayload(jsonText);
  if (!data || data.election.isOfficialResults !== true) return invalid;
  const edate = (data.election.electionDate ?? '').slice(0, 10);
  if (edate !== '2026-03-17') return invalid;

  const winners: {
    readonly party: EvParty;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const item of data.ballotItems) {
    const title = englishText(item.name);
    const m = /^PCT\.?\s*COMMITTEEPERSON\s+(.+)$/iu.exec(title);
    if (!m?.[1]) continue;
    const seat = titleCasePlace(m[1]);
    if (!seat) continue;
    const opts = item.summaryResults?.ballotOptions ?? [];
    const inferredParty =
      normalizeParty(item.partyName) ??
      opts
        .map((o) => normalizeParty(o.party?.abbreviation))
        .find((p): p is EvParty => p !== null) ??
      null;
    if (!inferredParty) continue;
    const { tallies, writeIns } = collectOptionTallies(opts);
    const picked = pickDeterministicWinners(tallies, parseVoteFor(item.voteFor), writeIns);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party: inferredParty, seat, rawTitle: title, winner: w });
    }
  }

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
        state: 'IL',
        kind: null,
        name: `Williamson County ${partyLabel} Party`,
        county: 'Williamson County',
      },
      officeTitle: 'Precinct Committeeperson',
      bodyName: `Williamson County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-03-17',
      termEnd: '2028-03-21',
      bodyPage: dataUrl,
      sourceUrl: IL_WILLIAMSON_SITE,
      quote: ['Williamson County Clerk', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf: edate,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, IL_WILLIAMSON_SITE, rows, vacant);
}

export async function readIlWilliamsonEvCommitteepersons(ctx: RunContext): Promise<DirectoryRead> {
  const dataUrl = `https://${EV_HOST}/results/public/api/elections/williamson-county-il/2026PrimaryElection/data`;
  const text = await fetchJsonText(ctx, SOURCE_IDS[1], 'IL', dataUrl);
  if (typeof text !== 'string') return text;
  return parseWilliamsonIlEvJson(text, dataUrl, ctx.today);
}

// --- 3. Rockland County, NY ---

export function parseRocklandNyEvJson(
  jsonText: string,
  dataUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: NY_ROCKLAND_SITE } as const;
  if (!evPartyBatch20Period('NY', day)) return invalid;
  const data = parseEvPayload(jsonText);
  if (!data || data.election.isOfficialResults !== true) return invalid;
  const edate = (data.election.electionDate ?? '').slice(0, 10);
  if (edate !== '2026-06-23') return invalid;

  const winners: {
    readonly party: EvParty;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const item of data.ballotItems) {
    const title = englishText(item.name);
    const m = /^(DEM|REP)\s+Member\s+of\s+County\s+Committee\s+(.+)$/iu.exec(title);
    if (!m?.[1] || !m[2]) continue;
    const party = normalizeParty(m[1]);
    if (!party) continue;
    const seat = titleCasePlace(m[2]);
    if (!seat) continue;
    const { tallies, writeIns } = collectOptionTallies(item.summaryResults?.ballotOptions ?? []);
    const picked = pickDeterministicWinners(tallies, parseVoteFor(item.voteFor), writeIns);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party, seat, rawTitle: title, winner: w });
    }
  }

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
        state: 'NY',
        kind: null,
        name: `Rockland County ${partyLabel} Party`,
        county: 'Rockland County',
      },
      officeTitle: 'Member of County Committee',
      bodyName: `Rockland County ${partyLabel} Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-06-23',
      termEnd: '2028-06-27',
      bodyPage: dataUrl,
      sourceUrl: NY_ROCKLAND_SITE,
      quote: ['Rockland County Board of Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf: edate,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, NY_ROCKLAND_SITE, rows, vacant);
}

export async function readNyRocklandEvCountyCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const dataUrl = `https://${EV_HOST}/results/public/api/elections/rockland-county-ny/PE26/data`;
  const text = await fetchJsonText(ctx, SOURCE_IDS[2], 'NY', dataUrl);
  if (typeof text !== 'string') return text;
  return parseRocklandNyEvJson(text, dataUrl, ctx.today);
}

// --- 4. Westchester County, NY ---

export function parseWestchesterNyEvJson(
  jsonText: string,
  dataUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: NY_WESTCHESTER_SITE } as const;
  if (!evPartyBatch20Period('NY', day)) return invalid;
  const data = parseEvPayload(jsonText);
  if (!data || data.election.isOfficialResults !== true) return invalid;
  const edate = (data.election.electionDate ?? '').slice(0, 10);
  if (edate !== '2026-06-23') return invalid;

  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const item of data.ballotItems) {
    const title = englishText(item.name);
    const m = /^Member\s+of\s+County\s+Committee\s+([A-Za-z0-9-]+)\s*\(DEM\)$/iu.exec(title);
    if (!m?.[1]) continue;
    const seat = `ED ${m[1]}`;
    const { tallies, writeIns } = collectOptionTallies(item.summaryResults?.ballotOptions ?? []);
    const picked = pickDeterministicWinners(tallies, parseVoteFor(item.voteFor), writeIns);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ seat, rawTitle: title, winner: w });
    }
  }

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
        state: 'NY',
        kind: null,
        name: 'Westchester County Democratic Party',
        county: 'Westchester County',
      },
      officeTitle: 'Member of County Committee',
      bodyName: 'Westchester County Democratic Committee',
      seat: w.seat,
      holder: w.winner.holder,
      party: 'democratic',
      selection: 'elected',
      termStart: '2026-06-23',
      termEnd: '2028-06-27',
      bodyPage: dataUrl,
      sourceUrl: NY_WESTCHESTER_SITE,
      quote: ['Westchester County Board of Elections', w.rawTitle, w.winner.holder.full].join(SEP),
      readOn: day,
      asOf: edate,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, NY_WESTCHESTER_SITE, rows, vacant);
}

export async function readNyWestchesterEvCountyCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const dataUrl = `https://${EV_HOST}/results/public/api/elections/westchester-county-ny/PE26/data`;
  const text = await fetchJsonText(ctx, SOURCE_IDS[3], 'NY', dataUrl);
  if (typeof text !== 'string') return text;
  return parseWestchesterNyEvJson(text, dataUrl, ctx.today);
}

// --- 5. Clay County, MO ---

export function parseClayMoEvJson(jsonText: string, dataUrl: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[4];
  const invalid = { kind: 'format', directory: key, url: MO_CLAY_SITE } as const;
  if (!evPartyBatch20Period('MO', day)) return invalid;
  const data = parseEvPayload(jsonText);
  if (!data || data.election.isOfficialResults !== true) return invalid;
  const edate = (data.election.electionDate ?? '').slice(0, 10);
  if (edate !== '2026-08-04') return invalid;

  const winners: {
    readonly party: EvParty;
    readonly officeTitle: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const item of data.ballotItems) {
    const title = englishText(item.name);
    const m =
      /^FOR\s+(REPUBLICAN|DEMOCRAT(?:IC)?)\s+CENTRAL\s+COMMITTEE(MAN|WOMAN)\s+DISTRICT\s+(.+)$/iu.exec(
        title,
      );
    if (!m?.[1] || !m[2] || !m[3]) continue;
    const party = normalizeParty(m[1]);
    if (!party) continue;
    const officeTitle =
      m[2].toUpperCase() === 'WOMAN' ? 'Central Committeewoman' : 'Central Committeeman';
    const seat = `District ${words(m[3])}`;
    const { tallies, writeIns } = collectOptionTallies(item.summaryResults?.ballotOptions ?? []);
    const picked = pickDeterministicWinners(tallies, parseVoteFor(item.voteFor), writeIns);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party, officeTitle, seat, rawTitle: title, winner: w });
    }
  }

  const rows: DirectoryRow[] = [];
  for (const w of winners) {
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MO',
        kind: null,
        name: `Clay County ${partyLabel} Party`,
        county: 'Clay County',
      },
      officeTitle: w.officeTitle,
      bodyName: `Clay County ${partyLabel} Central Committee`,
      seat: w.seat,
      holder: w.winner.holder,
      party: w.party,
      selection: 'elected',
      termStart: '2026-08-04',
      termEnd: '2028-08-08',
      bodyPage: dataUrl,
      sourceUrl: MO_CLAY_SITE,
      quote: ['Clay County Board of Election Commissioners', w.rawTitle, w.winner.holder.full].join(
        SEP,
      ),
      readOn: day,
      asOf: edate,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, MO_CLAY_SITE, rows, vacant);
}

export async function readMoClayEvCentralCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const dataUrl = `https://${EV_HOST}/results/public/api/elections/clay-county-mo/pe20260804/data`;
  const text = await fetchJsonText(ctx, SOURCE_IDS[4], 'MO', dataUrl);
  if (typeof text !== 'string') return text;
  return parseClayMoEvJson(text, dataUrl, ctx.today);
}
