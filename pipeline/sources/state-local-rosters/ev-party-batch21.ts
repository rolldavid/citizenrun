// Statewide Enhanced Voting certified 2026 Primary party-office rosters
// (`isOfficialResults === true`, zero personal contact fields):
// 1. Washington Statewide August 4, 2026 Primary Contested Precinct Committee Officers
//    (RCW 29A.80.041, 2026-2028 term) across all 25 counties reporting certified winners
//    on results.votewa.gov.
// 2. Rhode Island Statewide September 9, 2026 Primary Democratic Party Committees
//    (R.I. Gen. Laws § 17-12-6 / § 17-12-7) on app.enhancedvoting.com — State Committee,
//    Senatorial District Committee, Representative District Committee, and Ward Committees
//    (excludes School Committee contests).
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  finalizePartyRead,
  partyPersonId,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { directoryRow, failureOf, readFailure, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wa-ev-pcos', 'ri-ev-party-committees'] as const;

const WA_ORIGIN = 'https://results.votewa.gov';
const WA_ELECTION_ID = '20260804';
const WA_INDEX_URL = `${WA_ORIGIN}/results/public/api/jurisdictions/washington`;

const RI_ORIGIN = 'https://app.enhancedvoting.com';
const RI_ELECTION_ID = 'RI2026StatewidePrimary';
const RI_DATA_URL = `${RI_ORIGIN}/results/public/api/elections/RhodeIsland/${RI_ELECTION_ID}/data`;

const EV_MAX_BYTES = 20_000_000;

const PARTY_FIELDS = [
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

export const WA_EV_COUNTIES = [
  { slug: 'adams-county-wa', county: 'Adams County' },
  { slug: 'clark-county-wa', county: 'Clark County' },
  { slug: 'cowlitz-county-wa', county: 'Cowlitz County' },
  { slug: 'douglas-county-wa', county: 'Douglas County' },
  { slug: 'ferry-county-wa', county: 'Ferry County' },
  { slug: 'franklin-county-wa', county: 'Franklin County' },
  { slug: 'grays-harbor-county-wa', county: 'Grays Harbor County' },
  { slug: 'island-county-wa', county: 'Island County' },
  { slug: 'king-county-wa', county: 'King County' },
  { slug: 'kitsap-county-wa', county: 'Kitsap County' },
  { slug: 'kittitas-county-wa', county: 'Kittitas County' },
  { slug: 'klickitat-county-wa', county: 'Klickitat County' },
  { slug: 'lewis-county-wa', county: 'Lewis County' },
  { slug: 'mason-county-wa', county: 'Mason County' },
  { slug: 'okanogan-county-wa', county: 'Okanogan County' },
  { slug: 'pacific-county-wa', county: 'Pacific County' },
  { slug: 'pierce-county-wa', county: 'Pierce County' },
  { slug: 'snohomish-county-wa', county: 'Snohomish County' },
  { slug: 'spokane-county-wa', county: 'Spokane County' },
  { slug: 'stevens-county-wa', county: 'Stevens County' },
  { slug: 'thurston-county-wa', county: 'Thurston County' },
  { slug: 'walla-walla-county-wa', county: 'Walla Walla County' },
  { slug: 'whatcom-county-wa', county: 'Whatcom County' },
  { slug: 'whitman-county-wa', county: 'Whitman County' },
  { slug: 'yakima-county-wa', county: 'Yakima County' },
] as const satisfies readonly { readonly slug: string; readonly county: string }[];

export const WA_EV_PCOS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WA',
  name: 'Washington Statewide Certified Precinct Committee Officers (Aug 4, 2026 Primary)',
  publisher: 'Washington Secretary of State',
  url: WA_INDEX_URL,
  hosts: ['results.votewa.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.wa.gov/about-office/policies-and-disclaimers',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Washington Secretary of State Enhanced Voting August 4, 2026 Primary Election certified JSON across 25 counties reporting contested Democratic and Republican Precinct Committee Officer winners (isOfficialResults === true). Supports county feeds where the office title is carried in voteFor and emits deterministic winners strictly outvoting cutoff ties and write-in totals; zero personal contact fields.',
};

export const RI_EV_PARTY_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'RI',
  name: 'Rhode Island Statewide Certified Primary Party Committees (Sep 9, 2026 Primary)',
  publisher: 'Rhode Island Board of Elections',
  url: RI_DATA_URL,
  hosts: ['app.enhancedvoting.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.enhancedvoting.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Rhode Island Board of Elections Enhanced Voting September 9, 2026 Statewide Primary certified JSON (isOfficialResults === true). Emits deterministic ballot winners for Democratic State Committee, Senatorial District Committee, Representative District Committee, and municipal Ward Committees; excludes School Committee contests and carries zero personal contact fields.',
};

export const EV_PARTY_BATCH21_SOURCES: readonly DirectorySource[] = [
  WA_EV_PCOS,
  RI_EV_PARTY_COMMITTEES,
] as const;

export function waEvPcosPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-20' && day < '2028-12-01';
}

export function riEvPartyPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-09-20' && day < '2028-10-01';
}

const TextsSchema = z
  .array(
    z.object({
      languageId: z.string().nullable().optional(),
      text: z.string().nullable().optional(),
    }),
  )
  .nullable()
  .optional();

const EvOptionSchema = z.object({
  name: TextsSchema,
  voteCount: z.number().int().min(0).nullable().optional(),
  party: z.object({ abbreviation: z.string().nullable().optional() }).nullable().optional(),
  isWriteIn: z.boolean().nullable().optional(),
  isQualifiedWriteIn: z.boolean().nullable().optional(),
});

const EvBallotItemSchema = z.object({
  name: TextsSchema,
  voteFor: TextsSchema,
  partyName: z.string().nullable().optional(),
  summaryResults: z
    .object({ ballotOptions: z.array(EvOptionSchema).nullable().optional() })
    .nullable()
    .optional(),
});

const EvDataSchema = z.object({
  jurisdiction: z.object({ name: TextsSchema }).nullable().optional(),
  election: z.object({
    name: TextsSchema,
    electionDate: z.string().nullable().optional(),
    isOfficialResults: z.boolean().nullable().optional(),
  }),
  ballotItems: z.array(EvBallotItemSchema),
});

type EvData = z.infer<typeof EvDataSchema>;
type EvOption = z.infer<typeof EvOptionSchema>;

function englishText(texts: z.infer<typeof TextsSchema>): string {
  const list = (texts ?? []).filter((t) => (t.text ?? '').trim() !== '');
  const chosen = list.find((t) => t.languageId === 'en') ?? list[0];
  return words(chosen?.text ?? '');
}

function parseVoteFor(raw: string, fallback = 1): number {
  const m = /\bvote\s+for\s+(?:up\s+to\s+)?(\d{1,3})\b/iu.exec(raw);
  return m?.[1] ? Number(m[1]) : fallback;
}

type PartyCode = 'democratic' | 'republican';

function detectWaParty(
  contestTitle: string,
  optionName: string,
  partyAbbr: string,
): PartyCode | null {
  const abbr = partyAbbr.toLowerCase();
  if (/^(?:iamden|iamdem|dem|democratic)$/u.test(abbr)) return 'democratic';
  if (/^(?:iamrep|republ|rep|republican)$/u.test(abbr)) return 'republican';
  if (/\b(?:democrat(?:ic)?|dem)\b/iu.test(contestTitle)) return 'democratic';
  if (/\b(?:republican|rep)\b/iu.test(contestTitle)) return 'republican';
  if (
    /(?:-\s*dem(?:ocrat(?:ic)?)?\b|i\s+affirm\s+i\s+am\s+a\s+democrat|^dem\s+)/iu.test(optionName)
  ) {
    return 'democratic';
  }
  if (/(?:-\s*rep(?:ublican)?\b|i\s+affirm\s+i\s+am\s+a\s+republican|^rep\s+)/iu.test(optionName)) {
    return 'republican';
  }
  return null;
}

function cleanWaOptionName(raw: string): string {
  return words(
    raw
      .replace(/\s*I\s+affirm\s+I\s+am\s+a\s+(?:Democrat|Republican)\s*$/iu, '')
      .replace(/\s*[-–—]\s*(?:DEM|REP|Dem|Rep|Democrat|Republican)\s*$/u, '')
      .replace(/^(?:DEM|REP)\s+/u, ''),
  );
}

function extractWaSeat(contestTitle: string): string {
  let cleaned = words(contestTitle)
    .replace(/\bPrecinct\s+Committee\s+Officer\b/giu, ' ')
    .replace(/\bDemocratic\s+Party\s+Candidates\b/giu, ' ')
    .replace(/\bRepublican\s+Party\s+Candidates\b/giu, ' ')
    .replace(/\b(?:Democratic|Republican|Democrat|PCO)\b/giu, ' ')
    .replace(/\bPrecinct\b/giu, ' ')
    .replace(/\bPct\.?\b/giu, ' ')
    .replace(/^[\s\-–—,:;]+|[\s\-–—,:;]+$/gu, '')
    .replace(/\s*[-–—,:]\s*[-–—,:]/gu, ' - ');
  cleaned = words(cleaned);
  // Deduplicate repeated halves (e.g., "Henderson 11 Henderson 11" or "C Whidbey 02 C WHIDBEY 02 - 151")
  const tokens = cleaned.split(' ').filter((t) => t !== '-' && t !== '–');
  if (tokens.length >= 2 && tokens.length % 2 === 0) {
    const half = tokens.length / 2;
    const left = tokens.slice(0, half).join(' ').toLowerCase();
    const right = tokens.slice(half).join(' ').toLowerCase();
    if (left === right) cleaned = tokens.slice(0, half).join(' ');
  }
  const trimmed = cleaned.replace(/^[-–—,\s]+|[-–—,\s]+$/gu, '');
  if (/^[A-Z][A-Z .'-]{1,24}\s+\d{2}-\d{4}$/u.test(trimmed)) return trimmed;
  const formatted = titleCasePlace(trimmed);
  return formatted || 'At-Large';
}

function optionListTallies(
  options: readonly EvOption[],
  cleanName: (raw: string) => string,
): { readonly tallies: readonly CandidateTally[]; readonly writeInCeiling: number } {
  const tallies: CandidateTally[] = [];
  let writeInCeiling = 0;
  for (const opt of options) {
    const votes = opt.voteCount ?? 0;
    const rawName = englishText(opt.name);
    if (opt.isWriteIn === true && opt.isQualifiedWriteIn !== true) {
      writeInCeiling += votes;
      continue;
    }
    const cleaned = cleanName(rawName);
    const holder = cleanPartyHolder(cleaned);
    if (!holder) continue;
    tallies.push({ holder, votes, rawName });
  }
  return { tallies, writeInCeiling };
}

export function parseWaEvCountyPcos(
  rawJson: unknown,
  countyName: string,
  sourceUrl: string,
  day: string,
): { readonly rows: readonly DirectoryRow[]; readonly vacant: number } | null {
  if (!waEvPcosPeriod(day)) return null;
  const parsed = EvDataSchema.safeParse(rawJson);
  if (!parsed.success) return null;
  const data: EvData = parsed.data;
  if (data.election.isOfficialResults !== true) return null;
  const electionDate = (data.election.electionDate ?? '').slice(0, 10);
  if (electionDate !== '2026-08-04') return null;

  const rows: DirectoryRow[] = [];
  let vacant = 0;

  const pcoPattern = /\b(?:precinct\s+committee\s+officer|pco)\b/iu;

  for (const item of data.ballotItems) {
    const title = englishText(item.name);
    const voteForText = englishText(item.voteFor);
    const titleHasOffice = pcoPattern.test(title);
    if (!titleHasOffice && !pcoPattern.test(voteForText)) continue;
    const options = item.summaryResults?.ballotOptions ?? [];
    if (!options.length) {
      vacant++;
      continue;
    }

    const voteFor = parseVoteFor(voteForText, 1);
    const { tallies, writeInCeiling } = optionListTallies(options, cleanWaOptionName);
    const picked = pickDeterministicWinners(tallies, voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }

    const seat = extractWaSeat(title);
    const partyContext = titleHasOffice ? title : `${title} ${voteForText}`;
    const quoteTitle = titleHasOffice ? title : `${title} (${voteForText})`;
    for (const w of picked) {
      const opt = options.find((o) => englishText(o.name) === w.rawName);
      const party = detectWaParty(partyContext, w.rawName, opt?.party?.abbreviation ?? '');
      if (!party) continue;
      const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
      const row = directoryRow({
        directory: SOURCE_IDS[0],
        unit: {
          state: 'WA',
          kind: null,
          name: `${countyName} ${partyLabel} Party`,
          county: countyName,
        },
        officeTitle: `Precinct Committee Officer, Precinct ${seat}`,
        bodyName: `${countyName} ${partyLabel} Central Committee`,
        seat,
        holder: w.holder,
        party,
        selection: 'elected',
        termStart: '2026-12-01',
        termEnd: '2028-11-30',
        bodyPage: sourceUrl,
        sourceUrl,
        quote: ['Washington Secretary of State', countyName, quoteTitle, w.holder.full].join(
          PARTY_SEP,
        ),
        readOn: day,
        asOf: electionDate,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  return { rows, vacant };
}

type RiContestMeta = {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly unitName: string;
  readonly seat: string;
  readonly party: PartyCode;
};

function classifyRiPartyContest(title: string, partyName: string): RiContestMeta | null {
  if (/\bschool\s+committee\b/iu.test(title)) return null;
  if (!/\bcommittee/iu.test(title)) return null;

  let party: PartyCode | null = null;
  if (/^DEM\b/iu.test(title) || /democrat/iu.test(partyName)) party = 'democratic';
  else if (/^REP\b/iu.test(title) || /republican/iu.test(partyName)) party = 'republican';
  if (!party) return null;

  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const stripped = words(title.replace(/^(?:DEM|REP)\s+/iu, ''));

  const stateM = /^State\s+Committee(?:man|woman|person)\s+(District\s+\d+[A-Z]?)$/iu.exec(
    stripped,
  );
  if (stateM?.[1]) {
    const seat = titleCasePlace(stateM[1]);
    return {
      officeTitle: `State Committee Member, ${seat}`,
      bodyName: `Rhode Island ${partyLabel} State Committee`,
      unitName: `Rhode Island ${partyLabel} Party`,
      seat,
      party,
    };
  }

  const senM = /^Senatorial\s+District\s+Committee\s+(District\s+\d+[A-Z]?)$/iu.exec(stripped);
  if (senM?.[1]) {
    const seat = titleCasePlace(senM[1]);
    return {
      officeTitle: `Senatorial District Committee Member, ${seat}`,
      bodyName: `Rhode Island ${partyLabel} Senatorial District Committee`,
      unitName: `Rhode Island ${partyLabel} Party`,
      seat,
      party,
    };
  }

  const repM = /^Representative\s+District\s+Committee\s+(District\s+\d+[A-Z]?)$/iu.exec(stripped);
  if (repM?.[1]) {
    const seat = titleCasePlace(repM[1]);
    return {
      officeTitle: `Representative District Committee Member, ${seat}`,
      bodyName: `Rhode Island ${partyLabel} Representative District Committee`,
      unitName: `Rhode Island ${partyLabel} Party`,
      seat,
      party,
    };
  }

  const wardM = /^Ward\s+Committee\s+(.+?)\s+(Ward\s+\d+[A-Z]?)$/iu.exec(stripped);
  if (wardM?.[1] && wardM[2]) {
    const muni = titleCasePlace(wardM[1]);
    const ward = titleCasePlace(wardM[2]);
    return {
      officeTitle: `Ward Committee Member, ${muni} ${ward}`,
      bodyName: `${muni} ${partyLabel} Ward Committee`,
      unitName: `${muni} ${partyLabel} Committee`,
      seat: `${muni} ${ward}`,
      party,
    };
  }

  const townM = /^(?:Town|City)\s+Committee\s+(.+)$/iu.exec(stripped);
  if (townM?.[1]) {
    const place = titleCasePlace(townM[1]);
    return {
      officeTitle: `Municipal Committee Member, ${place}`,
      bodyName: `${place} ${partyLabel} Committee`,
      unitName: `${place} ${partyLabel} Committee`,
      seat: place,
      party,
    };
  }

  return null;
}

export function parseRiEvPartyCommittees(rawJson: unknown, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: RI_DATA_URL } as const;
  if (!riEvPartyPeriod(day)) return invalid;

  const parsed = EvDataSchema.safeParse(rawJson);
  if (!parsed.success) return invalid;
  const data = parsed.data;
  if (data.election.isOfficialResults !== true) return invalid;
  const electionDate = (data.election.electionDate ?? '').slice(0, 10);
  if (electionDate !== '2026-09-09') return invalid;

  const winners: {
    readonly meta: RiContestMeta;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const item of data.ballotItems) {
    const title = englishText(item.name);
    const meta = classifyRiPartyContest(title, item.partyName ?? '');
    if (!meta) continue;
    const options = item.summaryResults?.ballotOptions ?? [];
    const voteFor = parseVoteFor(englishText(item.voteFor), 1);
    const { tallies, writeInCeiling } = optionListTallies(options, (s) => s);
    const picked = pickDeterministicWinners(tallies, voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ meta, rawTitle: title, winner: w });
    }
  }

  // Deduplicate exact (person, bodyName, seat) while allowing one person to sit on
  // distinct statutory committees (e.g. State Committee and Representative District Committee).
  const seenKeys = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of winners) {
    const dedupeKey = `${partyPersonId(item.winner.holder)}|${item.meta.bodyName}|${item.meta.seat}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'RI',
        kind: null,
        name: item.meta.unitName,
        county: null,
      },
      officeTitle: item.meta.officeTitle,
      bodyName: item.meta.bodyName,
      seat: item.meta.seat,
      holder: item.winner.holder,
      party: item.meta.party,
      selection: 'elected',
      termStart: '2026-09-09',
      termEnd: '2028-09-12',
      bodyPage: RI_DATA_URL,
      sourceUrl: RI_DATA_URL,
      quote: ['Rhode Island Board of Elections', item.rawTitle, item.winner.holder.full].join(
        PARTY_SEP,
      ),
      readOn: day,
      asOf: electionDate,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, RI_DATA_URL, candidates, vacant);
}

async function fetchEvJson(
  ctx: RunContext,
  key: string,
  state: string,
  url: string,
): Promise<
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  const res = await ctx.fetcher.fetch({ url, class: 'adapter', state, maxBytes: EV_MAX_BYTES });
  if (res.kind !== 'ok') {
    return { ok: false, read: readFailure(key, failureOf(url, res)) };
  }
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) {
    return { ok: false, read: { kind: 'fetch_error', directory: key, url } };
  }
  try {
    return { ok: true, data: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return { ok: false, read: { kind: 'format', directory: key, url } };
  }
}

export async function readWaEvPcos(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!waEvPcosPeriod(ctx.today)) {
    return { kind: 'format', directory: key, url: WA_INDEX_URL };
  }

  const allRows: DirectoryRow[] = [];
  let totalVacant = 0;
  let countiesOk = 0;

  for (const entry of WA_EV_COUNTIES) {
    const url = `${WA_ORIGIN}/results/public/api/elections/${entry.slug}/${WA_ELECTION_ID}/data`;
    const fetched = await fetchEvJson(ctx, key, 'WA', url);
    if (!fetched.ok) continue;
    const parsed = parseWaEvCountyPcos(fetched.data, entry.county, url, ctx.today);
    if (!parsed) continue;
    countiesOk++;
    allRows.push(...parsed.rows);
    totalVacant += parsed.vacant;
  }

  if (countiesOk === 0) {
    return { kind: 'fetch_error', directory: key, url: WA_INDEX_URL };
  }

  // Drop duplicate person within same county+party
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of allRows) {
    if (!row.holder) continue;
    const k = `${row.unit.county ?? ''}|${row.party ?? ''}|${partyPersonId(row.holder)}`;
    if (seen.has(k)) duplicates.add(k);
    seen.add(k);
  }
  const deduped = allRows.filter((row) => {
    if (!row.holder) return false;
    const k = `${row.unit.county ?? ''}|${row.party ?? ''}|${partyPersonId(row.holder)}`;
    return !duplicates.has(k);
  });

  return finalizePartyRead(key, WA_INDEX_URL, deduped, totalVacant);
}

export async function readRiEvPartyCommittees(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  const fetched = await fetchEvJson(ctx, key, 'RI', RI_DATA_URL);
  if (!fetched.ok) return fetched.read;
  return parseRiEvPartyCommittees(fetched.data, ctx.today);
}
