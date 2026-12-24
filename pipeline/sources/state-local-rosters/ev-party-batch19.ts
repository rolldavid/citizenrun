// Certified 2026 primary party-office rosters from Enhanced Voting public JSON exports
// (`app.enhancedvoting.com/results/public/api/elections/<client>/<election>/data`) across seven
// counties in Michigan, Ohio, Pennsylvania, and Arizona:
// 1. Kent County, MI — August 4, 2026 Primary Precinct Delegates (Dem & Rep)
// 2. Kalamazoo County, MI — August 4, 2026 Primary Precinct Delegates (Dem & Rep)
// 3. Midland County, MI — August 4, 2026 Primary Precinct Delegates (Dem & Rep)
// 4. Monroe County, MI — August 4, 2026 Primary Precinct Delegates (Dem & Rep)
// 5. Cuyahoga County, OH — May 5, 2026 Primary Democratic County Central Committee
// 6. Lancaster County, PA — May 19, 2026 Primary Democratic Precinct Committeepersons
// 7. Cochise County, AZ — July 21, 2026 Primary Republican Precinct Committeemen
//
// Strictly requires `election.isOfficialResults === true`. Emits only deterministic top-N
// ballot-listed winners strictly exceeding write-in totals and omitting cutoff ties; zero personal
// contact fields exist in the election results API.
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = [
  'mi-kent-precinct-delegates',
  'mi-kalamazoo-precinct-delegates',
  'mi-midland-precinct-delegates',
  'mi-monroe-precinct-delegates',
  'oh-cuyahoga-democratic-central-committee',
  'pa-lancaster-democratic-committee',
  'az-cochise-republican-precinct-committeemen',
] as const;

export type EvPartyBatch19Key = (typeof SOURCE_IDS)[number];

const EV_HOST = 'app.enhancedvoting.com';
const EV_ORIGIN = `https://${EV_HOST}`;
const MAX_JSON_BYTES = 25_000_000;
const SEP = ' … ';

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

type EvPartyLabel = 'democratic' | 'republican';

function partyTitleLabel(party: EvPartyLabel): 'Democratic' | 'Republican' {
  return party === 'democratic' ? 'Democratic' : 'Republican';
}

export type EvCountyConfig = {
  readonly key: EvPartyBatch19Key;
  readonly state: string;
  readonly county: string;
  readonly publisher: string;
  readonly client: string;
  readonly electionId: string;
  readonly expectedDate: string;
  readonly termStart: string;
  readonly termEnd: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly invertCommaName: boolean;
  readonly defaultVoteForFromWriteIns: boolean;
  readonly parseContest: (
    title: string,
    partyName: string | null,
  ) => {
    readonly seat: string;
    readonly party: EvPartyLabel;
    readonly officeTitle: string;
    readonly bodyName: string;
  } | null;
};

function evSiteUrl(client: string, electionId: string): string {
  return `${EV_ORIGIN}/results/public/${client}/elections/${electionId}`;
}

export function evDataApiUrl(client: string, electionId: string): string {
  return `${EV_ORIGIN}/results/public/api/elections/${client}/${electionId}/data`;
}

function partyFromStrings(
  partyName: string | null,
  title: string,
  optionParty?: string | null,
): EvPartyLabel | null {
  const combined = `${partyName ?? ''} ${optionParty ?? ''} ${title}`;
  if (/\b(?:democrat(?:ic)?|dem)\b/iu.test(combined)) return 'democratic';
  if (/\b(?:republican|rep|gop)\b/iu.test(combined)) return 'republican';
  return null;
}

function cleanMiDelegateSeat(raw: string): string {
  return words(
    raw
      .replace(/^(?:DEM|REP|DEMOCRATIC|REPUBLICAN)\s+/iu, '')
      .replace(/^Delegate\s+to\s+County\s+Convention\s+(?:for\s+)?/iu, '')
      .replace(/\s+Delegate\s*(?:\((?:DEM|REP|Democratic|Republican)\))?$/iu, '')
      .replace(/\s*\((?:DEM|REP|Democratic|Republican)\)\s*$/iu, ''),
  );
}

function parseMiDelegateContest(
  county: string,
  title: string,
  partyName: string | null,
): {
  readonly seat: string;
  readonly party: EvPartyLabel;
  readonly officeTitle: string;
  readonly bodyName: string;
} | null {
  if (!/\bdelegate\b/iu.test(title) || /\bstate\s+convention\b/iu.test(title)) return null;
  const party = partyFromStrings(partyName, title);
  if (party === null) return null;
  const seat = cleanMiDelegateSeat(title);
  if (!seat) return null;
  const partyLabel = partyTitleLabel(party);
  return {
    seat,
    party,
    officeTitle: `${partyLabel} Precinct Delegate`,
    bodyName: `${county} County ${partyLabel} Party County Convention`,
  };
}

function parseCuyahogaContest(
  title: string,
  partyName: string | null,
): {
  readonly seat: string;
  readonly party: EvPartyLabel;
  readonly officeTitle: string;
  readonly bodyName: string;
} | null {
  if (/\bstate\s+central\b/iu.test(title)) return null;
  const m = /^Dem\s+County\s+Central\s+Com\s+(.+?)(?:\s*\(DEM\))?$/iu.exec(title);
  if (!m?.[1]) return null;
  const party = partyFromStrings(partyName, title) ?? 'democratic';
  if (party !== 'democratic') return null;
  const seat = words(m[1]);
  if (!seat) return null;
  return {
    seat,
    party: 'democratic',
    officeTitle: 'Democratic County Central Committee Member',
    bodyName: 'Cuyahoga County Democratic Party Central Committee',
  };
}

function parseLancasterDemContest(
  title: string,
  partyName: string | null,
): {
  readonly seat: string;
  readonly party: EvPartyLabel;
  readonly officeTitle: string;
  readonly bodyName: string;
} | null {
  if (/\bstate\s+committee\b/iu.test(title)) return null;
  const m = /^DEMOCRATIC\s+COMMITTEEPERSON\s+(.+)$/iu.exec(title);
  if (!m?.[1]) return null;
  const party = partyFromStrings(partyName, title) ?? 'democratic';
  if (party !== 'democratic') return null;
  const seat = words(m[1]);
  if (!seat) return null;
  return {
    seat,
    party: 'democratic',
    officeTitle: 'Democratic Precinct Committeeperson',
    bodyName: 'Lancaster County Democratic Committee',
  };
}

function parseCochiseRepContest(
  title: string,
  partyName: string | null,
): {
  readonly seat: string;
  readonly party: EvPartyLabel;
  readonly officeTitle: string;
  readonly bodyName: string;
} | null {
  const m = /^REP\s+Precinct\s+Committeem[ae]n\s+(.+)$/iu.exec(title);
  if (!m?.[1]) return null;
  const party = partyFromStrings(partyName, title) ?? 'republican';
  if (party !== 'republican') return null;
  const seat = words(m[1]);
  if (!seat) return null;
  return {
    seat,
    party: 'republican',
    officeTitle: 'Republican Precinct Committeeman',
    bodyName: 'Cochise County Republican Committee',
  };
}

export const EV_PARTY_BATCH19_CONFIGS = [
  {
    key: SOURCE_IDS[0],
    state: 'MI',
    county: 'Kent',
    publisher: 'Kent County Clerk',
    client: 'kent-county-mi',
    electionId: '08042026',
    expectedDate: '2026-08-04',
    termStart: '2026-08-04',
    termEnd: '2028-08',
    periodStart: '2026-08-05',
    periodEnd: '2028-09-01',
    invertCommaName: false,
    defaultVoteForFromWriteIns: false,
    parseContest: (t, p) => parseMiDelegateContest('Kent', t, p),
  },
  {
    key: SOURCE_IDS[1],
    state: 'MI',
    county: 'Kalamazoo',
    publisher: 'Kalamazoo County Clerk',
    client: 'kalamazoo-county-mi',
    electionId: 'August-2026-Primary-Election',
    expectedDate: '2026-08-04',
    termStart: '2026-08-04',
    termEnd: '2028-08',
    periodStart: '2026-08-05',
    periodEnd: '2028-09-01',
    invertCommaName: false,
    defaultVoteForFromWriteIns: false,
    parseContest: (t, p) => parseMiDelegateContest('Kalamazoo', t, p),
  },
  {
    key: SOURCE_IDS[2],
    state: 'MI',
    county: 'Midland',
    publisher: 'Midland County Clerk',
    client: 'midland-county-mi',
    electionId: 'AugustPrimary2026',
    expectedDate: '2026-08-04',
    termStart: '2026-08-04',
    termEnd: '2028-08',
    periodStart: '2026-08-05',
    periodEnd: '2028-09-01',
    invertCommaName: false,
    defaultVoteForFromWriteIns: false,
    parseContest: (t, p) => parseMiDelegateContest('Midland', t, p),
  },
  {
    key: SOURCE_IDS[3],
    state: 'MI',
    county: 'Monroe',
    publisher: 'Monroe County Clerk',
    client: 'monroe-county-mi',
    electionId: 'August2026Election',
    expectedDate: '2026-08-04',
    termStart: '2026-08-04',
    termEnd: '2028-08',
    periodStart: '2026-08-05',
    periodEnd: '2028-09-01',
    invertCommaName: false,
    defaultVoteForFromWriteIns: false,
    parseContest: (t, p) => parseMiDelegateContest('Monroe', t, p),
  },
  {
    key: SOURCE_IDS[4],
    state: 'OH',
    county: 'Cuyahoga',
    publisher: 'Cuyahoga County Board of Elections',
    client: 'cuyahoga-county-oh',
    electionId: '_20260429163643',
    expectedDate: '2026-05-05',
    termStart: '2026-05-05',
    termEnd: '2030-05',
    periodStart: '2026-05-06',
    periodEnd: '2030-06-01',
    invertCommaName: false,
    defaultVoteForFromWriteIns: false,
    parseContest: parseCuyahogaContest,
  },
  {
    key: SOURCE_IDS[5],
    state: 'PA',
    county: 'Lancaster',
    publisher: 'Lancaster County Board of Elections',
    client: 'lancaster-county-pa',
    electionId: '2026GeneralPrimary',
    expectedDate: '2026-05-19',
    termStart: '2026-05-19',
    termEnd: '2030-05',
    periodStart: '2026-05-20',
    periodEnd: '2030-06-01',
    invertCommaName: false,
    defaultVoteForFromWriteIns: true,
    parseContest: parseLancasterDemContest,
  },
  {
    key: SOURCE_IDS[6],
    state: 'AZ',
    county: 'Cochise',
    publisher: 'Cochise County Elections Department',
    client: 'cochise-county-az',
    electionId: '_20260610105907',
    expectedDate: '2026-07-21',
    termStart: '2026-10-01',
    termEnd: '2028-10',
    periodStart: '2026-07-22',
    periodEnd: '2028-10-01',
    invertCommaName: true,
    defaultVoteForFromWriteIns: false,
    parseContest: parseCochiseRepContest,
  },
] as const satisfies readonly EvCountyConfig[];

function makeEvSource(cfg: EvCountyConfig, name: string, notes: string): DirectorySource {
  return {
    key: cfg.key,
    state: cfg.state,
    name,
    publisher: cfg.publisher,
    url: evSiteUrl(cfg.client, cfg.electionId),
    hosts: [EV_HOST],
    form: 'json',
    cadence: 'weekly',
    terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
    fields: [...EV_FIELDS],
    notes,
  };
}

export const MI_KENT_PRECINCT_DELEGATES = makeEvSource(
  EV_PARTY_BATCH19_CONFIGS[0],
  'Kent County Precinct Delegates Elected August 4, 2026',
  'Certified Kent County Clerk August 4, 2026 Primary Enhanced Voting JSON (isOfficialResults=true). Emits deterministic top-N Democratic and Republican Precinct Delegate winners strictly beating write-in totals and omitting cutoff ties; zero contact fields.',
);

export const MI_KALAMAZOO_PRECINCT_DELEGATES = makeEvSource(
  EV_PARTY_BATCH19_CONFIGS[1],
  'Kalamazoo County Precinct Delegates Elected August 4, 2026',
  'Certified Kalamazoo County Clerk August 4, 2026 Primary Enhanced Voting JSON (isOfficialResults=true). Emits deterministic top-N Democratic and Republican Precinct Delegate winners strictly beating write-in totals and omitting cutoff ties; zero contact fields.',
);

export const MI_MIDLAND_PRECINCT_DELEGATES = makeEvSource(
  EV_PARTY_BATCH19_CONFIGS[2],
  'Midland County Precinct Delegates Elected August 4, 2026',
  'Certified Midland County Clerk August 4, 2026 Primary Enhanced Voting JSON (isOfficialResults=true). Emits deterministic top-N Democratic and Republican Precinct Delegate winners strictly beating write-in totals and omitting cutoff ties; zero contact fields.',
);

export const MI_MONROE_PRECINCT_DELEGATES = makeEvSource(
  EV_PARTY_BATCH19_CONFIGS[3],
  'Monroe County Precinct Delegates Elected August 4, 2026',
  'Certified Monroe County Clerk August 4, 2026 Primary Enhanced Voting JSON (isOfficialResults=true). Emits deterministic top-N Democratic and Republican Precinct Delegate winners strictly beating write-in totals and omitting cutoff ties; zero contact fields.',
);

export const OH_CUYAHOGA_DEMOCRATIC_CENTRAL_COMMITTEE = makeEvSource(
  EV_PARTY_BATCH19_CONFIGS[4],
  'Cuyahoga County Democratic Central Committee Elected May 5, 2026',
  'Certified Cuyahoga County Board of Elections May 5, 2026 Primary Enhanced Voting JSON (isOfficialResults=true). Emits deterministic Democratic County Central Committee winners strictly beating write-in totals and omitting ties; excludes State Central Committee contests; zero contact fields.',
);

export const PA_LANCASTER_DEMOCRATIC_COMMITTEE = makeEvSource(
  EV_PARTY_BATCH19_CONFIGS[5],
  'Lancaster County Democratic Precinct Committeepersons Elected May 19, 2026',
  'Certified Lancaster County Board of Elections May 19, 2026 Primary Enhanced Voting JSON (isOfficialResults=true). Emits deterministic Democratic Precinct Committeeperson winners strictly beating write-in totals and omitting cutoff ties; excludes State Committee and Republican contests covered separately; zero contact fields.',
);

export const AZ_COCHISE_REPUBLICAN_PRECINCT_COMMITTEEMEN = makeEvSource(
  EV_PARTY_BATCH19_CONFIGS[6],
  'Cochise County Republican Precinct Committeemen Elected July 21, 2026',
  'Certified Cochise County Elections Department July 21, 2026 Primary Enhanced Voting JSON (isOfficialResults=true). Emits deterministic top-N Republican Precinct Committeeman winners strictly beating write-in totals and omitting cutoff ties; zero contact fields.',
);

export const EV_PARTY_BATCH19_SOURCES: readonly DirectorySource[] = [
  MI_KENT_PRECINCT_DELEGATES,
  MI_KALAMAZOO_PRECINCT_DELEGATES,
  MI_MIDLAND_PRECINCT_DELEGATES,
  MI_MONROE_PRECINCT_DELEGATES,
  OH_CUYAHOGA_DEMOCRATIC_CENTRAL_COMMITTEE,
  PA_LANCASTER_DEMOCRATIC_COMMITTEE,
  AZ_COCHISE_REPUBLICAN_PRECINCT_COMMITTEEMEN,
] as const;

const CONFIG_BY_KEY: ReadonlyMap<EvPartyBatch19Key, EvCountyConfig> = new Map(
  EV_PARTY_BATCH19_CONFIGS.map((cfg) => [cfg.key, cfg]),
);

export function evPartyBatch19Config(key: string): EvCountyConfig | undefined {
  return CONFIG_BY_KEY.get(key as EvPartyBatch19Key);
}

const TextsSchema = z
  .array(z.object({ languageId: z.string().nullable(), text: z.string().nullable() }))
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
  election: z.object({
    electionDate: z.string().nullable().optional(),
    isOfficialResults: z.boolean().nullable().optional(),
    asOf: z.string().nullable().optional(),
  }),
  ballotItems: z.array(EvBallotItemSchema),
});

const WRITE_IN_RE = /^(?:write[- ]?in|scattered|unresolved|no\s+candidate|none)\b/iu;
const NON_INCUMBENT_RE =
  /\b(?:vacan\w*|unfilled|no\s+candidates?|write[- ]?in|scattered|unresolved|overvotes?|undervotes?|withdrawn|deceased)\b/iu;
const SUFFIX_RE = /^(?:jr\.?|sr\.?|ii|iii|iv|v)$/iu;

function englishText(texts: z.infer<typeof TextsSchema>): string {
  const list = (texts ?? []).filter((t) => (t.text ?? '').trim() !== '');
  const chosen = list.find((t) => t.languageId === 'en') ?? list[0];
  return words(chosen?.text ?? '');
}

function validIsoDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const ts = Date.parse(day);
  return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === day;
}

export function evPartyBatch19Period(key: EvPartyBatch19Key, day: string): boolean {
  const cfg = CONFIG_BY_KEY.get(key);
  if (!cfg || !validIsoDay(day)) return false;
  return day >= cfg.periodStart && day < cfg.periodEnd;
}

function normalizeCandidateName(raw: string, invertComma: boolean): HolderName | null {
  let cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned || NON_INCUMBENT_RE.test(cleaned)) return null;

  if (invertComma && cleaned.includes(',')) {
    const parts = cleaned
      .split(',')
      .map((p) => words(p))
      .filter(Boolean);
    if (parts.length === 2 && parts[0] && parts[1] && !SUFFIX_RE.test(parts[1])) {
      cleaned = `${parts[1]} ${parts[0]}`;
    } else if (parts.length === 3 && parts[0] && parts[1] && parts[2] && SUFFIX_RE.test(parts[2])) {
      cleaned = `${parts[1]} ${parts[0]}, ${parts[2]}`;
    }
  }

  const holder = holderName(cleaned);
  if (!holder || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function voteForMagnitude(
  item: z.infer<typeof EvBallotItemSchema>,
  defaultFromWriteIns: boolean,
): number {
  const vfText = englishText(item.voteFor);
  const m = /\bvote\s+for\s+(?:up\s+to\s+)?(\d{1,3})\b/iu.exec(vfText);
  if (m?.[1]) return Number(m[1]);
  if (defaultFromWriteIns) {
    const writeInSlots = (item.summaryResults?.ballotOptions ?? []).filter((o) => {
      const n = englishText(o.name);
      return o.isWriteIn === true && /^write[- ]?in$/iu.test(n);
    }).length;
    if (writeInSlots >= 1) return writeInSlots;
  }
  return 1;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses an Enhanced Voting `/data` JSON payload for one certified county primary election.
 * Strictly requires `election.isOfficialResults === true` and matching `electionDate`.
 */
export function parseEvPartyBatch19Json(
  cfg: EvCountyConfig,
  rawJson: string,
  day: string,
): DirectoryRead {
  const siteUrl = evSiteUrl(cfg.client, cfg.electionId);
  const invalid = { kind: 'format', directory: cfg.key, url: siteUrl } as const;
  if (!evPartyBatch19Period(cfg.key, day)) return invalid;

  let json: unknown;
  try {
    json = JSON.parse(rawJson) as unknown;
  } catch {
    return invalid;
  }

  const parsed = EvDataSchema.safeParse(json);
  if (!parsed.success) return invalid;
  const { election, ballotItems } = parsed.data;
  if (election.isOfficialResults !== true) return invalid;
  const electionDate = election.electionDate?.slice(0, 10) ?? null;
  if (electionDate !== cfg.expectedDate) return invalid;
  const asOf =
    election.asOf && validIsoDay(election.asOf.slice(0, 10))
      ? election.asOf.slice(0, 10)
      : electionDate;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let matchedContests = 0;

  for (const item of ballotItems) {
    const contestTitle = englishText(item.name);
    if (!contestTitle) continue;
    const meta = cfg.parseContest(contestTitle, item.partyName ?? null);
    if (!meta) continue;
    matchedContests++;

    const magnitude = voteForMagnitude(item, cfg.defaultVoteForFromWriteIns);
    let maxWriteIn = 0;
    const candidates: { readonly rawName: string; readonly votes: number }[] = [];

    for (const opt of item.summaryResults?.ballotOptions ?? []) {
      const optName = englishText(opt.name);
      const votes = opt.voteCount ?? 0;
      const isWriteIn = opt.isWriteIn === true || WRITE_IN_RE.test(optName);
      if (isWriteIn) {
        if (votes > maxWriteIn) maxWriteIn = votes;
        continue;
      }
      if (votes > 0 && optName) {
        candidates.push({ rawName: optName, votes });
      }
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.votes - a.votes || byteOrder(a.rawName, b.rawName));

    let cutoff = Math.min(magnitude, candidates.length);
    if (candidates.length > magnitude) {
      const boundaryVotes = candidates[magnitude - 1]?.votes;
      const nextVotes = candidates[magnitude]?.votes;
      if (boundaryVotes !== undefined && boundaryVotes === nextVotes) {
        cutoff = candidates.findIndex((c) => c.votes === boundaryVotes);
      }
    }

    const winners = candidates.slice(0, Math.max(0, cutoff)).filter((c) => c.votes > maxWriteIn);
    for (const w of winners) {
      const holder = normalizeCandidateName(w.rawName, cfg.invertCommaName);
      if (!holder) {
        unread.push(`${contestTitle} | ${w.rawName}`);
        continue;
      }
      const pid =
        nameKey(holder.first, holder.last) ??
        holder.full
          .normalize('NFKC')
          .toLowerCase()
          .replace(/[^\p{L}]/gu, '');
      const dedupeKey = `${meta.party}|${meta.seat.toLowerCase()}|${pid}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const partyLabel = partyTitleLabel(meta.party);
      const row = directoryRow({
        directory: cfg.key,
        unit: {
          state: cfg.state,
          name: `${cfg.county} County ${partyLabel} Party`,
          kind: null,
          county: `${cfg.county} County`,
        },
        officeTitle: meta.officeTitle,
        bodyName: meta.bodyName,
        seat: meta.seat,
        holder,
        party: meta.party,
        selection: 'elected',
        termStart: cfg.termStart,
        termEnd: cfg.termEnd,
        asOf,
        bodyPage: siteUrl,
        sourceUrl: evDataApiUrl(cfg.client, cfg.electionId),
        quote: `${contestTitle}${SEP}${holder.full} (${String(w.votes)} votes)`,
        readOn: day,
      });
      if (rowCarriesContact(row)) {
        unread.push(`${contestTitle} | contact_stripped`);
        continue;
      }
      rows.push(row);
    }
  }

  if (matchedContests === 0 || rows.length === 0) return invalid;

  rows.sort((a, b) =>
    byteOrder(
      `${a.party ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.party ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  const clean = cleanRows(rows);
  if (clean.rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory: cfg.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}

/** Fetches and parses one Enhanced Voting certified 2026 primary party-office roster. */
export async function readEvPartyBatch19(
  ctx: RunContext,
  key: EvPartyBatch19Key,
): Promise<DirectoryRead> {
  const cfg = CONFIG_BY_KEY.get(key);
  if (!cfg) return { kind: 'format', directory: key, url: EV_ORIGIN };
  const apiUrl = evDataApiUrl(cfg.client, cfg.electionId);
  const file = await fetchBody(ctx, apiUrl, {
    class: 'adapter',
    maxBytes: MAX_JSON_BYTES,
    state: cfg.state,
  });
  if (file.kind !== 'ok') return readFailure(key, file);
  const text = new TextDecoder('utf-8').decode(file.bytes);
  return parseEvPartyBatch19Json(cfg, text, ctx.today);
}
