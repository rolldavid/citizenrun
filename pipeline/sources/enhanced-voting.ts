// Enhanced Voting results sites (PIPE-results-state; D-1005 item 1). A site is
// `<origin>/results/public/<client>/elections/<election>` (or without `elections/`), on Enhanced
// Voting's own host or on a county's or state's results host that serves the same application.
// The page reads its election from `<origin>/results/public/api/elections/<client>/<election>` and
// its contests from that path's `/data`, the endpoints an anonymous visitor's page calls; both are
// read through the fetcher. The election's `isOfficialResults` is the certified flag the export
// states. Elections come only from data/clarity-elections.yaml, never from the host's own lists.
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { choiceRole } from './state-results/aggregate.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
} from './state-results/read.ts';
import { ResultsFetchError, ResultsFormatError } from './state-results/types.ts';
import type { ContestTally } from './state-results/types.ts';
import {
  expandJointGovernorTallies,
  isJointGovernorTicketContest,
} from './state-results/ticket-split.ts';

export const SOURCE_ID = 'enhanced-voting';
/** Enhanced Voting's own host; county and state results hosts serve the same paths. */
export const ENHANCED_VOTING_HOST = 'app.enhancedvoting.com';
/** The largest `/data` answer read. */
export const DATA_MAX_BYTES = 50_000_000;

const STATE_CODES: ReadonlySet<string> = new Set(
  PIPELINE_STATES.map((state) => state.code.toLowerCase()),
);

/** Full state-name slugs (`arizona`, `new-mexico`, `newmexico`) mapped to upper-case state codes. */
const STATE_NAME_SLUGS: ReadonlyMap<string, string> = new Map(
  PIPELINE_STATES.flatMap((state) => {
    const lower = state.name.toLowerCase();
    const hyphenated = lower.replace(/\s+/gu, '-');
    const compact = lower.replace(/\s+/gu, '');
    return hyphenated === compact
      ? ([[hyphenated, state.code]] as const)
      : ([
          [hyphenated, state.code],
          [compact, state.code],
        ] as const);
  }),
);

const CLIENT_FORMAT = /^[A-Za-z0-9][A-Za-z0-9.-]{1,79}$/u;
const COUNTY_CLIENT = /^([A-Za-z0-9][A-Za-z0-9.-]{0,78})-([A-Za-z]{2})$/u;

/** `/results/public/<client>/[elections/]<election>`: a client is a state code, a state name or `<name>-<state code>`. */
const SITE_PATH =
  /^\/results\/public\/([A-Za-z0-9][A-Za-z0-9.-]{1,79})\/(?:elections\/)?([A-Za-z0-9_][A-Za-z0-9_-]{0,120})\/?$/u;

/**
 * The state and place an Enhanced Voting client slug names, or null when it names no US state:
 * a two-letter state code (`id`, `wa`), a full state-name slug (`Arizona`, `arizona`, `new-mexico`),
 * or a county/local client ending in `-<state code>` (`sacramento-county-ca`, `st.-joseph-county-mi`).
 */
export function parseEnhancedVotingClient(
  client: string,
): { readonly state: string; readonly place: string | null } | null {
  if (!CLIENT_FORMAT.test(client) || client.includes('..') || client.endsWith('.')) return null;
  const lower = client.toLowerCase();
  if (lower.length === 2) {
    return STATE_CODES.has(lower) ? { state: lower.toUpperCase(), place: null } : null;
  }
  const byName = STATE_NAME_SLUGS.get(lower);
  if (byName !== undefined) {
    return { state: byName, place: null };
  }
  const county = COUNTY_CLIENT.exec(client);
  if (county === null) return null;
  const code = (county[2] ?? '').toLowerCase();
  if (!STATE_CODES.has(code)) return null;
  return { state: code.toUpperCase(), place: (county[1] ?? '').toLowerCase() };
}

export type EnhancedVotingSite = {
  /** The site on the host it was linked on, always with `elections/`, without query, fragment or trailing slash. */
  readonly siteUrl: string;
  /** `<client>/<election>` (lower-case client): one election whichever host serves it. */
  readonly key: string;
  readonly origin: string;
  readonly client: string;
  readonly election: string;
  /** The state the client names, upper case. */
  readonly state: string;
  /** The client's place without its state (`sacramento-county`); null for a statewide client. */
  readonly place: string | null;
};

/** The Enhanced Voting election site a URL names, or null. */
export function enhancedVotingSite(href: string): EnhancedVotingSite | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const path = SITE_PATH.exec(url.pathname);
  if (path === null) return null;
  const client = path[1] ?? '';
  const election = path[2] ?? '';
  if (election.toLowerCase() === 'elections') return null;
  const parsedClient = parseEnhancedVotingClient(client);
  if (parsedClient === null) return null;
  const origin = `https://${url.host.toLowerCase()}`;
  return {
    siteUrl: `${origin}/results/public/${client}/elections/${election}`,
    key: `${client.toLowerCase()}/${election}`,
    origin,
    client,
    election,
    state: parsedClient.state,
    place: parsedClient.place,
  };
}

/** The election the page reads: its name, date and certified flag. */
export function electionApiUrl(site: EnhancedVotingSite): string {
  return `${site.origin}/results/public/api/elections/${site.client}/${site.election}`;
}

/** The election with its contests. */
export function dataApiUrl(site: EnhancedVotingSite): string {
  return `${electionApiUrl(site)}/data`;
}

// --- the answers ------------------------------------------------------------------------------------

const TextsSchema = z
  .array(z.object({ languageId: z.string().nullable(), text: z.string().nullable() }))
  .nullable();
type Texts = z.infer<typeof TextsSchema>;

const ContestGroupSchema = z.object({
  id: z.string(),
  name: TextsSchema.optional(),
});

const ElectionSchema = z.object({
  name: TextsSchema,
  electionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}/u)
    .nullable(),
  isOfficialResults: z.boolean().nullable(),
  isPrimary: z.boolean().nullable().optional(),
  contestGroups: z.array(ContestGroupSchema).nullable().optional(),
});

const OptionSchema = z.object({
  name: TextsSchema,
  voteCount: z.number().int().min(0).nullable(),
  party: z.object({ abbreviation: z.string().nullable() }).nullable(),
  isWriteIn: z.boolean().nullable(),
  isQualifiedWriteIn: z.boolean().nullable(),
});

const BallotItemSchema = z.object({
  name: TextsSchema,
  voteFor: TextsSchema,
  contestType: z.string().nullable(),
  partyName: z.string().nullable().optional(),
  contestGroupId: z.string().nullable().optional(),
  contestGroupName: z.union([z.string(), TextsSchema]).nullable().optional(),
  groupName: z.union([z.string(), TextsSchema]).nullable().optional(),
  summaryResults: z.object({ ballotOptions: z.array(OptionSchema).nullable() }).nullable(),
});

const DataSchema = z.object({
  jurisdiction: z.object({ name: TextsSchema }),
  election: ElectionSchema,
  contestGroups: z.array(ContestGroupSchema).nullable().optional(),
  ballotItems: z.array(BallotItemSchema),
});

/** The raw English text of a list of translations, else the first text; null when there is none. */
function englishRaw(texts: Texts): string | null {
  const list = (texts ?? []).filter((t) => (t.text ?? '').trim() !== '');
  const chosen = list.find((t) => t.languageId === 'en') ?? list[0];
  return chosen?.text?.trim() ?? null;
}

/** The English text of a list of translations, else the first text; null when there is none. */
function english(texts: Texts): string | null {
  const raw = englishRaw(texts);
  return raw === null
    ? null
    : raw
        .replace(/<br\s*\/?>/giu, ' ')
        .replace(/\s+/gu, ' ')
        .trim();
}

function normalizeJointTicketOption(texts: Texts): string {
  const raw = englishRaw(texts);
  if (raw === null) return '';
  const lines = raw
    .replace(/<br\s*\/?>/giu, '\n')
    .split(/\r?\n+/u)
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '');
  if (lines.length <= 1) return lines[0] ?? '';
  const joined = lines.join(' ');
  return /(?:\/|&|\s+\band\b\s+)/iu.test(joined) ? joined : lines.join(' / ');
}

function parseJson(source: string, raw: Uint8Array): unknown {
  try {
    return JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(source, 'the answer is not JSON');
  }
}

export type EnhancedVotingElection = {
  readonly name: string | null;
  readonly electionDate: string | null;
  /** The answer's `isOfficialResults`: true only when the site states the results are official. */
  readonly certified: boolean;
};

function electionOf(election: z.infer<typeof ElectionSchema>): EnhancedVotingElection {
  return {
    name: english(election.name),
    electionDate: election.electionDate?.slice(0, 10) ?? null,
    certified: election.isOfficialResults === true,
  };
}

/** The election answer (`electionApiUrl`). */
export function parseEnhancedVotingElection(
  raw: Uint8Array,
  source: string = SOURCE_ID,
): EnhancedVotingElection {
  const parsed = ElectionSchema.safeParse(parseJson(source, raw));
  if (!parsed.success) {
    throw new ResultsFormatError(source, 'the answer is not an Enhanced Voting election');
  }
  return electionOf(parsed.data);
}

export type EnhancedVotingExport = EnhancedVotingElection & {
  readonly jurisdictionName: string | null;
  readonly tallies: readonly ContestTally[];
};

/**
 * Seat count for an Enhanced Voting contest: digits in `voteFor`, then number words in `voteFor`,
 * then an explicit seat count in the contest title; null when none states a count.
 */
export function parseEnhancedVotingSeatCount(
  texts: Texts,
  contestName?: string | null,
): number | null {
  return parseVoteForInstruction(english(texts)) ?? parseSeatCountFromTitle(contestName);
}

/**
 * The tallies of one `/data` answer. A candidate's votes are its option's `voteCount`; a write-in
 * line that names no one (`isWriteIn` without `isQualifiedWriteIn`) adds to the write-in total; a
 * qualified write-in is a named write-in candidate. A county site's contests are in its county
 * (the jurisdiction's name); a statewide site's name none.
 */
export function parseEnhancedVotingData(
  raw: Uint8Array,
  scope: 'county' | 'statewide',
  source: string = SOURCE_ID,
): EnhancedVotingExport {
  const parsed = DataSchema.safeParse(parseJson(source, raw));
  if (!parsed.success) {
    throw new ResultsFormatError(source, 'the answer is not an Enhanced Voting election data');
  }
  const { jurisdiction, election, ballotItems } = parsed.data;
  const jurisdictionName = english(jurisdiction.name);
  const about = electionOf(election);
  const groupNameById = new Map<string, string>();
  for (const group of [...(parsed.data.contestGroups ?? []), ...(election.contestGroups ?? [])]) {
    const label = english(group.name ?? null);
    if (label !== null) groupNameById.set(group.id, label);
  }
  const resolveGroupText = (item: z.infer<typeof BallotItemSchema>): string | null => {
    const inline = item.contestGroupName ?? item.groupName ?? null;
    if (typeof inline === 'string') {
      const clean = inline.trim().replace(/\s+/gu, ' ');
      return clean === '' ? null : clean;
    }
    if (inline !== null) {
      const clean = english(inline);
      if (clean !== null) return clean;
    }
    if (item.contestGroupId !== null && item.contestGroupId !== undefined) {
      return groupNameById.get(item.contestGroupId) ?? null;
    }
    return null;
  };
  const tallies: ContestTally[] = [];
  for (const item of ballotItems) {
    const contestName = english(item.name);
    if (contestName === null) {
      throw new ResultsFormatError(source, 'a contest has no name');
    }
    const accumulator = new ContestAccumulator(contestName, {
      districtText: null,
      // Some sites write a blank party name for a contest that is no party's primary.
      partyText: cleanCell(item.partyName ?? undefined) || null,
      electionLabel: about.name,
    });
    const isJointGov = isJointGovernorTicketContest(contestName);
    const magnitude = parseEnhancedVotingSeatCount(item.voteFor, contestName);
    for (const option of item.summaryResults?.ballotOptions ?? []) {
      const name = isJointGov
        ? normalizeJointTicketOption(option.name)
        : (english(option.name) ?? '');
      if (option.voteCount === null) {
        throw new ResultsFormatError(source, 'a choice has no total');
      }
      const qualified = option.isQualifiedWriteIn === true && choiceRole(name) === 'candidate';
      accumulator.add({
        choice: option.isWriteIn === true && !qualified ? 'Write-in' : name,
        namedWriteIn: qualified ? name : null,
        partyText: option.party?.abbreviation ?? null,
        votes: option.voteCount,
        place: null,
        magnitude,
      });
    }
    const built = accumulator.tally(source, scope === 'county' ? jurisdictionName : null);
    const contestGroupText = resolveGroupText(item);
    tallies.push(contestGroupText !== null ? { ...built, contestGroupText } : built);
  }
  return {
    ...about,
    jurisdictionName,
    tallies: sortTallies(expandJointGovernorTallies(tallies).tallies),
  };
}

// --- reading through the fetcher ---------------------------------------------------------------------

async function answer(ctx: RunContext, url: string, state: string): Promise<Uint8Array | null> {
  const result = await ctx.fetcher.fetch({
    url,
    class: 'adapter',
    state,
    maxBytes: DATA_MAX_BYTES,
  });
  switch (result.kind) {
    case 'ok': {
      const bytes = await ctx.bucket.getBytes(result.cacheKey);
      if (bytes === null) throw new ResultsFetchError(SOURCE_ID, 'not_cached');
      return bytes;
    }
    case 'error':
      if (result.status === 404) return null;
      throw new ResultsFetchError(SOURCE_ID, result.reason);
    case 'disallowed':
      throw new ResultsFetchError(SOURCE_ID, result.reason);
    case 'challenge':
      throw new ResultsFetchError(SOURCE_ID, 'challenge');
    case 'not_modified':
      throw new ResultsFetchError(SOURCE_ID, 'not_modified');
  }
}

/** The election a site shows (its name, date and certified flag); null when the site has none. */
export async function readEnhancedVotingElection(
  ctx: RunContext,
  site: EnhancedVotingSite,
): Promise<EnhancedVotingElection | null> {
  const raw = await answer(ctx, electionApiUrl(site), site.state);
  return raw === null ? null : parseEnhancedVotingElection(raw);
}

/** One listed site's contests; null when the site has no election. */
export async function readEnhancedVotingData(
  ctx: RunContext,
  site: EnhancedVotingSite,
): Promise<EnhancedVotingExport | null> {
  const raw = await answer(ctx, dataApiUrl(site), site.state);
  return raw === null
    ? null
    : parseEnhancedVotingData(raw, site.place === null ? 'statewide' : 'county');
}
