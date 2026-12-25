// Certified June 23, 2026 New York Primary County Committee rosters extracted from
// Enhanced Voting public JSON exports (`app.enhancedvoting.com`, strictly requiring
// `election.isOfficialResults === true`, N.Y. Elec. Law § 2-104, 2026-2028 term):
// 1. Oneida County, NY — Republican County Committee
// 2. Cattaraugus County, NY — Republican County Committee
// 3. Putnam County, NY — Democratic & Republican County Committees
// Emits only deterministic ballot-listed winners strictly outvoting cutoff ties and
// write-in totals; official election result exports contain zero personal contact fields.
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

export const SOURCE_IDS = [
  'ny-oneida-republican-committee',
  'ny-cattaraugus-republican-committee',
  'ny-putnam-county-committee',
] as const;

export type EvPartyBatch23Key = (typeof SOURCE_IDS)[number];

const EV_HOST = 'app.enhancedvoting.com';
const EV_ORIGIN = `https://${EV_HOST}`;
const MAX_JSON_BYTES = 20_000_000;

const NY_FIELDS = [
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

type NyParty = 'democratic' | 'republican';

type EvNyConfig = {
  readonly key: EvPartyBatch23Key;
  readonly county: string;
  readonly publisher: string;
  readonly client: string;
  readonly electionId: string;
  readonly allowedParties: readonly NyParty[];
};

const ONEIDA_CFG: EvNyConfig = {
  key: SOURCE_IDS[0],
  county: 'Oneida',
  publisher: 'Oneida County Board of Elections',
  client: 'oneida-county-ny',
  electionId: '2026JunePrimaryElection',
  allowedParties: ['republican'],
};
const CATTARAUGUS_CFG: EvNyConfig = {
  key: SOURCE_IDS[1],
  county: 'Cattaraugus',
  publisher: 'Cattaraugus County Board of Elections',
  client: 'cattaraugus-county-ny',
  electionId: 'PE26',
  allowedParties: ['republican'],
};
const PUTNAM_CFG: EvNyConfig = {
  key: SOURCE_IDS[2],
  county: 'Putnam',
  publisher: 'Putnam County Board of Elections',
  client: 'putnam-county-ny',
  electionId: 'PE26',
  allowedParties: ['democratic', 'republican'],
};
const CONFIGS: readonly EvNyConfig[] = [ONEIDA_CFG, CATTARAUGUS_CFG, PUTNAM_CFG] as const;

function evSiteUrl(cfg: EvNyConfig): string {
  return `${EV_ORIGIN}/results/public/${cfg.client}/elections/${cfg.electionId}`;
}

export function evBatch23DataUrl(cfg: EvNyConfig): string {
  return `${EV_ORIGIN}/results/public/api/elections/${cfg.client}/${cfg.electionId}/data`;
}

export const NY_ONEIDA_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NY',
  name: 'Oneida County Republican County Committee Elected June 23, 2026',
  publisher: 'Oneida County Board of Elections',
  url: evSiteUrl(ONEIDA_CFG),
  hosts: [EV_HOST],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.enhancedvoting.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...NY_FIELDS],
  notes:
    'Official Oneida County Board of Elections Enhanced Voting June 23, 2026 Primary certified JSON (isOfficialResults === true). Emits deterministic Republican County Committee winners strictly outvoting cutoff ties and write-in totals; zero personal contact fields.',
};

export const NY_CATTARAUGUS_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NY',
  name: 'Cattaraugus County Republican County Committee Elected June 23, 2026',
  publisher: 'Cattaraugus County Board of Elections',
  url: evSiteUrl(CATTARAUGUS_CFG),
  hosts: [EV_HOST],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.enhancedvoting.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...NY_FIELDS],
  notes:
    'Official Cattaraugus County Board of Elections Enhanced Voting June 23, 2026 Primary certified JSON (isOfficialResults === true). Emits deterministic ballot-listed Republican County Committee winners strictly outvoting cutoff ties and write-in totals; zero personal contact fields.',
};

export const NY_PUTNAM_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'NY',
  name: 'Putnam County Democratic and Republican County Committee Elected June 23, 2026',
  publisher: 'Putnam County Board of Elections',
  url: evSiteUrl(PUTNAM_CFG),
  hosts: [EV_HOST],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.enhancedvoting.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...NY_FIELDS],
  notes:
    'Official Putnam County Board of Elections Enhanced Voting June 23, 2026 Primary certified JSON (isOfficialResults === true). Emits deterministic Democratic and Republican County Committee winners strictly outvoting cutoff ties and write-in totals; omits cutoff ties and carries zero personal contact fields.',
};

export const EV_PARTY_BATCH23_SOURCES: readonly DirectorySource[] = [
  NY_ONEIDA_REPUBLICAN_COMMITTEE,
  NY_CATTARAUGUS_REPUBLICAN_COMMITTEE,
  NY_PUTNAM_COUNTY_COMMITTEE,
] as const;

export function evPartyBatch23Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-07-05' && day < '2028-07-15';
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
  isWriteIn: z.boolean().nullable().optional(),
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
  }),
  ballotItems: z.array(EvBallotItemSchema),
});

function englishText(texts: z.infer<typeof TextsSchema>): string {
  const list = (texts ?? []).filter((t) => (t.text ?? '').trim() !== '');
  const chosen = list.find((t) => t.languageId === 'en') ?? list[0];
  return words(chosen?.text ?? '');
}

function parseVoteFor(raw: string): number {
  const m = /\bvote\s+for\s+(?:up\s+to\s+)?(\d{1,2})\b/iu.exec(raw);
  return m?.[1] ? Number(m[1]) : 0;
}

function detectParty(title: string, partyName: string | null | undefined): NyParty | null {
  const combined = `${partyName ?? ''} ${title}`;
  if (/\bconservative\b|\bworking\s+families\b|\blibertarian\b/iu.test(combined)) return null;
  if (/\b(?:democratic|democrat|dem)\b/iu.test(combined)) return 'democratic';
  if (/\b(?:republican|rep)\b/iu.test(combined)) return 'republican';
  return null;
}

function extractNySeat(title: string): string {
  const cleaned = words(
    title
      .replace(
        /^Member\s+of\s+(?:the\s+)?(?:[A-Za-z]+\s+County\s+)?(?:Democratic|Republican)?\s*(?:County\s+)?Committee\s*(?:for|,|-)?\s*/iu,
        '',
      )
      .replace(/\s*\((?:DEM|REP|Democratic|Republican)\)\s*/giu, ' ')
      .replace(/\s*[-–—]\s*(?:Democratic|Republican)\s*$/iu, '')
      .replace(/,\s*(?:City|Town)\s+of\s+[^,]+$/iu, (m: string, _o: number, full: string) => {
        // Drop trailing duplicate municipality suffix like ", City of Olean" when already in title.
        const place = words(m.replace(/^,\s*/u, ''));
        return full.toLowerCase().indexOf(place.toLowerCase()) < full.length - m.length ? '' : m;
      })
      .replace(/,\s*[A-Za-z]+\s+County$/iu, ''),
  );
  return titleCasePlace(cleaned.replace(/^[\s,\-–—]+|[\s,\-–—]+$/gu, ''));
}

export function parseEvNyCountyCommittee(
  key: EvPartyBatch23Key,
  rawJson: unknown,
  day: string,
): DirectoryRead {
  const cfg = CONFIGS.find((c) => c.key === key);
  if (!cfg) return { kind: 'format', directory: key, url: EV_ORIGIN };
  const siteUrl = evSiteUrl(cfg);
  const invalid = { kind: 'format', directory: key, url: siteUrl } as const;
  if (!evPartyBatch23Period(day)) return invalid;

  const parsed = EvDataSchema.safeParse(rawJson);
  if (!parsed.success) return invalid;
  const data = parsed.data;
  if (data.election.isOfficialResults !== true) return invalid;
  const electionDate = (data.election.electionDate ?? '').slice(0, 10);
  if (electionDate !== '2026-06-23') return invalid;

  const allowed = new Set<NyParty>(cfg.allowedParties);
  type Winner = {
    readonly party: NyParty;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  };
  const winners: Winner[] = [];
  let vacant = 0;

  for (const item of data.ballotItems) {
    const title = englishText(item.name);
    if (!/County\s+Committee|Republican\s+Committee|Democratic\s+Committee/iu.test(title)) continue;
    if (/State\s+Committee|Judicial\s+Delegate/iu.test(title)) continue;

    const party = detectParty(title, item.partyName);
    if (!party || !allowed.has(party)) continue;

    const voteFor = parseVoteFor(englishText(item.voteFor));
    const seat = extractNySeat(title);
    if (!seat || voteFor <= 0) continue;

    const tallies: CandidateTally[] = [];
    let writeInCeiling = 0;
    for (const opt of item.summaryResults?.ballotOptions ?? []) {
      const votes = opt.voteCount ?? 0;
      const optName = englishText(opt.name);
      if (opt.isWriteIn === true || /^write[- ]?in$/iu.test(optName)) {
        writeInCeiling += votes;
        continue;
      }
      const holder = cleanPartyHolder(optName);
      if (!holder) continue;
      tallies.push({ holder, votes, rawName: optName });
    }

    const picked = pickDeterministicWinners(tallies, voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party, seat, rawTitle: title, winner: w });
    }
  }

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of winners) {
    const pid = `${item.party}|${partyPersonId(item.winner.holder)}`;
    if (seen.has(pid)) duplicates.add(pid);
    seen.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of winners) {
    if (duplicates.has(`${item.party}|${partyPersonId(item.winner.holder)}`)) continue;
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'NY',
        kind: null,
        name: `${cfg.county} County ${partyLabel} Party`,
        county: `${cfg.county} County`,
      },
      officeTitle: `County Committee Member, ${item.seat}`,
      bodyName: `${cfg.county} County ${partyLabel} Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
      termStart: '2026-06-23',
      termEnd: '2028-06-27',
      bodyPage: siteUrl,
      sourceUrl: evBatch23DataUrl(cfg),
      quote: [cfg.publisher, item.rawTitle, item.winner.holder.full].join(PARTY_SEP),
      readOn: day,
      asOf: electionDate,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, siteUrl, candidates, vacant);
}

export async function readEvPartyBatch23(
  ctx: RunContext,
  key: EvPartyBatch23Key,
): Promise<DirectoryRead> {
  const cfg = CONFIGS.find((c) => c.key === key);
  if (!cfg) return { kind: 'format', directory: key, url: EV_ORIGIN };
  const siteUrl = evSiteUrl(cfg);
  if (!evPartyBatch23Period(ctx.today)) return { kind: 'not_found', directory: key, url: siteUrl };

  const dataUrl = evBatch23DataUrl(cfg);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const res = await ctx.fetcher.stream(
    {
      url: dataUrl,
      class: 'adapter',
      state: 'NY',
      transientStream: true,
      maxBytes: MAX_JSON_BYTES,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        total += part.byteLength;
        if (total > MAX_JSON_BYTES) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return readFailure(key, failureOf(dataUrl, res));
  if (res.aborted || res.status !== 200) {
    return { kind: 'fetch_error', directory: key, url: dataUrl };
  }
  try {
    const parsedJson: unknown = JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
    return parseEvNyCountyCommittee(key, parsedJson, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: dataUrl };
  }
}
