// PIPE-own-words: `own-words [--state <ST>]`, stage `s13-own-words`. Reads each covered person's
// pages (PIPE-own-words steps 1 and 2), queues an `own_words` call for each page text that has no
// `W` findings (step 3; the call is queued here, never sent), grounds the returned quotes strictly
// (step 4), keeps only dated quotes (step 5) and rebuilds the history (step 6; D-585). The queued
// entry carries the page and nothing about the person (INV-72). Logs carry counts only. Every
// current officeholder belongs to one scope: `US` for the House, the Senate, the presidency and the
// vice presidency, else the state of the first current seat by office tier (TIER_RANK), office type
// and office key; a holder whose seat maps to no body is covered when the person has an official
// site or a reviewed entry.
import { createHash } from 'node:crypto';
import { join, posix } from 'node:path';
import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { ownWordsFixedBlock } from '@citizenrun/ai';
import type { IssueLine } from '@citizenrun/ai';
import {
  BundleManifestSchema,
  BundlePointerSchema,
  STATE_CODES,
  looksPersonal,
} from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { personQuoteKey } from '@citizenrun/shared/record';
import { z } from 'zod';
import { registrableDomain } from '../crawlers/discover.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { loadIssues } from '../lib/data-files.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { OwnWordsSourcesEntry, RecordsBodyEntry } from '../lib/data-files-records.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { StageFailedSchema, StageMetaSchema } from '../lib/runner.ts';
import type { RunContext, StageId, StageMeta, StageResult } from '../lib/runner.ts';
import { checkoutGitSha } from '../bundle/publish.ts';
import { readOwnWordsFindings } from './label-collect.ts';
import {
  TIER_RANK as QUEUE_TIER_RANK,
  labelFindingsKey,
  mergeLabelsQueue,
  orderLabelsQueue,
  ownWordsEntries,
  readLabelQueue,
  writeLabelQueue,
} from './label-queue.ts';
import type { TierRank } from './label-queue.ts';
import { emptyGroundDrops, groundOwnWordsCounted } from './own-words-ground.ts';
import type { GroundDrops } from './own-words-ground.ts';
import { rebuildQuoteHistory } from './own-words-history.ts';
import type { LiveQuote } from './own-words-history.ts';
import {
  checkPersonPages,
  emptyPageCounts,
  isPersonPage,
  readPageRecords,
  writePageRecords,
} from './own-words-pages.ts';
import type { PageCounts, PageRecord, PageText } from './own-words-pages.ts';
import {
  FullBundleInvalidError,
  FullBundleMissingError,
  OfficeFactsRowSchema,
  OfficeholderFactsRowSchema,
  readPeopleFacts,
} from './own-words-people.ts';
import type { OfficeFactsRow, OfficeholderFactsRow, PeopleFacts } from './own-words-people.ts';
import { ownWordsReport, serializeOwnWordsReport } from './own-words-report.ts';
import type { OwnWordsTier } from './own-words-report.ts';
import {
  normaliseSourceUrl,
  ownWordsPeople,
  readLegislatorSites,
  readOpenstatesLinks,
  scopeOfOwnWordsEntry,
} from './own-words-sources.ts';
import type { OwnWordsPerson, OwnWordsSource } from './own-words-sources.ts';
import { appendAll } from '../lib/arrays.ts';

export const OWN_WORDS_STAGE: StageId = 's13-own-words';
export const PERSON_QUOTES_FILE = 'person_quotes';
export const OWN_WORDS_REPORT_FILE = 'report-own-words.json';

/** A scope that no body of `bodies.yaml` has (`records.unknown_scope`). */
export class OwnWordsScopeError extends Error {
  override readonly name = 'OwnWordsScopeError';
  readonly code = 'records.unknown_scope';

  constructor() {
    super('records.unknown_scope');
  }
}

/** The data files a run reads; a test passes its own. */
export type OwnWordsInputs = {
  readonly bodies: readonly RecordsBodyEntry[];
  readonly reviewed: readonly OwnWordsSourcesEntry[];
  readonly issues: readonly IssueLine[];
  /** Each office type's `level` (data/office-types.yaml); read from the repository when absent. */
  readonly officeLevels?: ReadonlyMap<string, string>;
};

const GZIP_TYPE = 'application/gzip';
const JSON_TYPE = 'application/json';
const QUOTES_OBJECT = `${PERSON_QUOTES_FILE}.ndjson.gz`;
const FILING = /^filing:([A-Z]{2})\|/;
const FILING_PREFIX = 'filing:';

/** PIPE-ai-label 5.2's TIER_RANK by the report's tier names: the queue's own table. */
export const TIER_RANK: Readonly<Record<OwnWordsTier, TierRank>> = {
  congress: QUEUE_TIER_RANK.federal,
  statewide: QUEUE_TIER_RANK.statewide,
  state: QUEUE_TIER_RANK.state_legislature,
  county: QUEUE_TIER_RANK.county,
  local: QUEUE_TIER_RANK.local,
};

/** The offices of scope `US`: the House, the Senate, the presidency and the vice presidency. */
const FEDERAL_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'us-house',
  'us-senate',
  'us-president',
  'us-vice-president',
]);
const STATE_LEGISLATIVE_TYPES: ReadonlySet<string> = new Set(['state-house', 'state-senate']);
const STATES: ReadonlySet<string> = new Set(STATE_CODES);
const STATE_JURISDICTION = /^state:([A-Z]{2})$/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

const OfficeTypeLevelSchema = z.looseObject({ id: z.string().min(1), level: z.string().min(1) });

/** The `level` of every office type of data/office-types.yaml. */
export async function loadOwnWordsOfficeLevels(
  dir: string = dataDir(),
): Promise<ReadonlyMap<string, string>> {
  const rows = await readYamlFile(join(dir, 'office-types.yaml'), z.array(OfficeTypeLevelSchema));
  return new Map(rows.map((row) => [row.id, row.level]));
}

async function repositoryInputs(): Promise<Required<OwnWordsInputs>> {
  const files = loadRecordsFiles(repoRoot());
  const issues = await loadIssues(dataDir());
  return {
    bodies: files.bodies ?? [],
    reviewed: files.ownWordsSources ?? [],
    issues: issues.map((issue) => ({ id: issue.id, name: issue.name })),
    officeLevels: await loadOwnWordsOfficeLevels(),
  };
}

// --- Holders: every current officeholder's seats, scope and tier ---

export const JurisdictionFactsRowSchema = z.looseObject({
  source_key: z.string().min(1),
  state: z.string().nullable().optional(),
});
export type JurisdictionFactsRow = z.infer<typeof JurisdictionFactsRowSchema>;

/** One current seat: the office, its type, its state (null for a federal office) and its tier. */
export type HolderSeat = {
  readonly officeKey: string;
  readonly officeTypeId: string;
  readonly state: string | null;
  readonly tier: OwnWordsTier;
};

export type OwnWordsHolders = {
  /** Each current officeholder's seats in order of tier rank, office type id and office key. */
  readonly seats: ReadonlyMap<string, readonly HolderSeat[]>;
  /** The one own-words scope of a person; null for none (`out_of_scope`). */
  scopeOf(personKey: string): string | null;
  /** The tier of the person's top seat; null for a person with no current seat. */
  tierOf(personKey: string): OwnWordsTier | null;
  /** The office of the seat that gives the person's scope; null for none. */
  officeOf(personKey: string): string | null;
  /** True when a current seat of the person maps to a body of `bodies.yaml`. */
  hasBodySeat(personKey: string): boolean;
};

type BodySeat = { readonly body: RecordsBodyEntry; readonly officeKey: string };

/** The body each current officeholder of any body sits in: the first by `sort`, as own-words-sources reads it. */
function bodySeatsOf(
  facts: PeopleFacts,
  bodies: readonly RecordsBodyEntry[],
): Map<string, BodySeat> {
  const out = new Map<string, BodySeat>();
  for (const body of [...bodies].sort((a, b) => a.sort - b.sort)) {
    const current = facts.currentOffices({
      officeTypeIds: body.office_type_ids,
      state: body.state,
    });
    for (const [personKey, officeKey] of current) {
      if (!out.has(personKey)) out.set(personKey, { body, officeKey });
    }
  }
  return out;
}

/** A seat's tier: a federal office or a Congress body first, a state body's seat `state`, else by the type's level. */
function seatTier(
  officeTypeId: string,
  level: string | undefined,
  body: RecordsBodyEntry | null,
): OwnWordsTier {
  if (FEDERAL_OFFICE_TYPES.has(officeTypeId) || body?.tier === 'congress') return 'congress';
  if (body?.tier === 'state') return 'state';
  if (level === 'state') return STATE_LEGISLATIVE_TYPES.has(officeTypeId) ? 'state' : 'statewide';
  if (level === 'county') return 'county';
  return 'local';
}

/** The state of an office's jurisdiction: its row's `state`, else a `state:<ST>` key's code. */
function jurisdictionState(
  key: string,
  jurisdictions: ReadonlyMap<string, JurisdictionFactsRow>,
): string | null {
  const state = jurisdictions.get(key)?.state ?? STATE_JURISDICTION.exec(key)?.[1] ?? null;
  return state !== null && STATES.has(state) ? state : null;
}

/** The holder index of one full bundle's rows (pure; readOwnWordsHolders reads the rows). */
export function buildOwnWordsHolders(input: {
  readonly facts: PeopleFacts;
  readonly bodies: readonly RecordsBodyEntry[];
  readonly officeLevels: ReadonlyMap<string, string>;
  readonly offices: readonly OfficeFactsRow[];
  readonly officeholders: readonly OfficeholderFactsRow[];
  readonly jurisdictions: readonly JurisdictionFactsRow[];
}): OwnWordsHolders {
  const bodySeats = bodySeatsOf(input.facts, input.bodies);
  const jurisdictions = new Map<string, JurisdictionFactsRow>();
  for (const row of input.jurisdictions) {
    if (!jurisdictions.has(row.source_key)) jurisdictions.set(row.source_key, row);
  }
  const offices = new Map<string, OfficeFactsRow>();
  for (const row of input.offices) {
    if (!offices.has(row.source_key)) offices.set(row.source_key, row);
  }
  const seats = new Map<string, HolderSeat[]>();
  for (const holder of input.officeholders) {
    if (holder.until !== null) continue;
    const office = offices.get(holder.office_key);
    if (office === undefined) continue;
    const list = seats.get(holder.person_key) ?? [];
    if (list.some((seat) => seat.officeKey === holder.office_key)) continue;
    const bodySeat = bodySeats.get(holder.person_key);
    const body = bodySeat?.officeKey === holder.office_key ? bodySeat.body : null;
    const typeId = office.office_type_id;
    list.push({
      officeKey: holder.office_key,
      officeTypeId: typeId,
      state: FEDERAL_OFFICE_TYPES.has(typeId)
        ? null
        : jurisdictionState(office.jurisdiction_key, jurisdictions),
      tier: seatTier(typeId, input.officeLevels.get(typeId), body),
    });
    seats.set(holder.person_key, list);
  }
  for (const list of seats.values()) {
    list.sort(
      (a, b) =>
        TIER_RANK[a.tier] - TIER_RANK[b.tier] ||
        byteOrder(a.officeTypeId, b.officeTypeId) ||
        byteOrder(a.officeKey, b.officeKey),
    );
  }
  // The seat that gives the scope: a body seat (a body member keeps the body's scope), else a
  // federal seat (`US`), else the first seat in a state, in the seats' order.
  const scopeSeat = (personKey: string): { scope: string; officeKey: string } | null => {
    const bodySeat = bodySeats.get(personKey);
    if (bodySeat !== undefined) {
      return { scope: bodySeat.body.scope, officeKey: bodySeat.officeKey };
    }
    const list = seats.get(personKey) ?? [];
    const federal = list.find((seat) => FEDERAL_OFFICE_TYPES.has(seat.officeTypeId));
    if (federal !== undefined) return { scope: 'US', officeKey: federal.officeKey };
    for (const seat of list) {
      if (seat.state !== null) return { scope: seat.state, officeKey: seat.officeKey };
    }
    return null;
  };
  return {
    seats,
    scopeOf(personKey) {
      const seat = scopeSeat(personKey);
      if (seat !== null) return seat.scope;
      return personKey.startsWith(FILING_PREFIX)
        ? scopeOfOwnWordsEntry(personKey, input.facts, input.bodies)
        : null;
    },
    tierOf: (personKey) => seats.get(personKey)?.[0]?.tier ?? null,
    officeOf: (personKey) => scopeSeat(personKey)?.officeKey ?? null,
    hasBodySeat: (personKey) => bodySeats.has(personKey),
  };
}

/** A manifest path resolved against its bundle folder; it never leaves `bundles/`. */
function bundleKey(version: string, path: string): string {
  const key = posix.normalize(posix.join(`bundles/${version}`, path));
  if (!key.startsWith('bundles/') || key.split('/').includes('..')) {
    throw new FullBundleInvalidError('a manifest path leaves bundles/');
  }
  return key;
}

/** Every row of the manifest's files of one name, each file checked against its entry. */
async function readBundleRows<T>(
  ctx: RunContext,
  manifest: BundleManifest,
  name: 'officeholders' | 'offices' | 'jurisdictions',
  schema: z.ZodType<T>,
): Promise<T[]> {
  const rows: T[] = [];
  for (const entry of manifest.files.filter((file) => file.name === name)) {
    const bytes = await ctx.bucket.getBytes(bundleKey(manifest.version, entry.path));
    if (bytes === null) throw new FullBundleInvalidError(`the ${name} file is absent`);
    if (
      bytes.byteLength !== entry.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== entry.sha256
    ) {
      throw new FullBundleInvalidError(`the ${name} file differs from its manifest entry`);
    }
    for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) {
      rows.push(row);
    }
  }
  return rows;
}

/** The holder index of the newest published full bundle, the one the people facts come from. */
export async function readOwnWordsHolders(
  ctx: RunContext,
  facts: PeopleFacts,
  bodies: readonly RecordsBodyEntry[],
  officeLevels: ReadonlyMap<string, string>,
): Promise<OwnWordsHolders> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) throw new FullBundleMissingError();
  const manifest = await ctx.bucket.getJson(pointer.manifest, BundleManifestSchema);
  if (manifest === null) throw new FullBundleInvalidError('the manifest is absent');
  if (manifest.version !== facts.fullVersion) {
    throw new FullBundleInvalidError('the full bundle changed during the run');
  }
  return buildOwnWordsHolders({
    facts,
    bodies,
    officeLevels,
    offices: await readBundleRows(ctx, manifest, 'offices', OfficeFactsRowSchema),
    officeholders: await readBundleRows(ctx, manifest, 'officeholders', OfficeholderFactsRowSchema),
    jurisdictions: await readBundleRows(ctx, manifest, 'jurisdictions', JurisdictionFactsRowSchema),
  });
}

export type ScopePeopleInputs = {
  readonly facts: PeopleFacts;
  readonly holders: OwnWordsHolders;
  readonly bodies: readonly RecordsBodyEntry[];
  readonly congressUrls: ReadonlyMap<string, string>;
  readonly openstatesLinks: ReadonlyMap<string, readonly string[]>;
  readonly reviewed: readonly OwnWordsSourcesEntry[];
};

/**
 * The holders of the scope whose seats map to no body: each current officeholder whose one scope
 * is this one and who has an official site (the full bundle's `website`, or congress-legislators'
 * `url`) or a reviewed entry, in person-key byte order. Sources as own-words-sources builds them:
 * the official sites first, then the reviewed URLs by source kind, distinct after the https upgrade.
 */
export function widenedOwnWordsPeople(scope: string, i: ScopePeopleInputs): OwnWordsPerson[] {
  const reviewedBy = new Map<string, OwnWordsSourcesEntry[]>();
  for (const entry of i.reviewed) {
    const list = reviewedBy.get(entry.person) ?? [];
    list.push(entry);
    reviewedBy.set(entry.person, list);
  }
  const out: OwnWordsPerson[] = [];
  for (const personKey of i.holders.seats.keys()) {
    if (i.holders.hasBodySeat(personKey) || i.holders.scopeOf(personKey) !== scope) continue;
    const sources: OwnWordsSource[] = [];
    const seen = new Set<string>();
    const add = (raw: string, sourceKind: OwnWordsSource['sourceKind'], reviewed: boolean) => {
      const url = normaliseSourceUrl(raw);
      if (url === null || seen.has(url)) return;
      seen.add(url);
      sources.push({ url, sourceKind, reviewed });
    };
    const website = i.facts.websiteOf(personKey);
    if (website !== null) add(website, 'official_site', false);
    const congressUrl = i.congressUrls.get(personKey);
    if (congressUrl !== undefined) add(congressUrl, 'official_site', false);
    const entries = [...(reviewedBy.get(personKey) ?? [])].sort((a, b) =>
      byteOrder(a.source_kind, b.source_kind),
    );
    for (const entry of entries) {
      for (const url of entry.urls) add(url, entry.source_kind, true);
    }
    if (sources.length === 0) continue;
    const officialDomains = [
      ...new Set(
        sources
          .filter((source) => source.sourceKind === 'official_site')
          .map((source) => registrableDomain(new URL(source.url).hostname)),
      ),
    ].sort(byteOrder);
    out.push({ personKey, sources, officialDomains });
  }
  return out.sort((a, b) => byteOrder(a.personKey, b.personKey));
}

/** Every person of the scope in person-key byte order: the body members and reviewed entries, and the widened holders. */
export function scopePeople(scope: string, i: ScopePeopleInputs): OwnWordsPerson[] {
  const base = ownWordsPeople(scope, {
    people: i.facts,
    bodies: i.bodies,
    congressUrls: i.congressUrls,
    openstatesLinks: i.openstatesLinks,
    reviewed: i.reviewed,
  });
  const known = new Set(base.map((person) => person.personKey));
  const widened = widenedOwnWordsPeople(scope, i).filter((person) => !known.has(person.personKey));
  return [...base, ...widened].sort((a, b) => byteOrder(a.personKey, b.personKey));
}

/** The reviewed entries that belong to no scope (`out_of_scope`). */
export function outOfScopeEntries(
  reviewed: readonly OwnWordsSourcesEntry[],
  holders: Pick<OwnWordsHolders, 'scopeOf'>,
): number {
  return reviewed.filter((entry) => holders.scopeOf(entry.person) === null).length;
}

/**
 * The TIER_RANK of each page URL of the page records: the top tier among the people the page is
 * read for. A page read only for people with no current seat has none.
 */
export function pageTiers(
  records: ReadonlyMap<string, PageRecord>,
  holders: Pick<OwnWordsHolders, 'tierOf'>,
): Map<string, TierRank> {
  const out = new Map<string, TierRank>();
  for (const record of records.values()) {
    const tier = holders.tierOf(record.personKey);
    if (tier === null) continue;
    const rank = TIER_RANK[tier];
    const known = out.get(record.url);
    if (known === undefined || rank < known) out.set(record.url, rank);
  }
  return out;
}

/** The state whose business hours a person's crawl requests keep (D-331); null when none is known. */
function personState(
  scope: string,
  personKey: string,
  legislatorStates: ReadonlyMap<string, string>,
): string | null {
  if (scope !== 'US') return scope;
  return legislatorStates.get(personKey) ?? FILING.exec(personKey)?.[1] ?? null;
}

/**
 * Queues one `own_words` entry for each page text read this run that has no `W` findings, as one
 * read-modify-write of the labels queue. The entry names the page and its text hash only.
 */
async function enqueueOwnWords(
  ctx: RunContext,
  texts: readonly PageText[],
  inputs: OwnWordsInputs,
  tiers: ReadonlyMap<string, TierRank>,
): Promise<number> {
  const firstBySha = new Map<string, PageText>();
  for (const text of texts) {
    if (!firstBySha.has(text.textSha256)) firstBySha.set(text.textSha256, text);
  }
  const withFindings = new Set<string>();
  const pending: PageText[] = [];
  for (const [sha, text] of firstBySha) {
    if ((await ctx.bucket.head(labelFindingsKey(sha, 'W'))) === null) pending.push(text);
    else withFindings.add(sha);
  }
  if (pending.length === 0) return 0;
  const existing = await readLabelQueue(ctx.bucket);
  const added = ownWordsEntries(
    pending.map((text) => {
      // The person's TIER_RANK for the queue order of PIPE-ai-label 5.2; absent with no seat.
      const tier = tiers.get(text.pageUrl);
      return {
        pageUrl: text.pageUrl,
        textSha256: text.textSha256,
        textChars: text.textChars,
        ...(tier === undefined ? {} : { tier }),
      };
    }),
    ownWordsFixedBlock(inputs.issues).length,
    ctx.now,
  );
  const merged = mergeLabelsQueue(
    existing,
    added,
    (sha, pass) => pass === 'W' && withFindings.has(sha),
    new Set(),
  );
  const bodySort = new Map(inputs.bodies.map((body) => [body.key, body.sort]));
  await writeLabelQueue(ctx.bucket, orderLabelsQueue(merged, bodySort));
  return merged.length - existing.length;
}

/** A page text from `cache/text/`; null when it is not there. */
async function cachedText(ctx: RunContext, textSha256: string): Promise<string | null> {
  const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(textSha256));
  return bytes === null ? null : gunzipSync(bytes).toString('utf8');
}

type QuoteCounts = { grounded: number; undated: number; withheld: number; drops: GroundDrops };

/**
 * The person's live quotes: each page's `W` findings grounded against the page's stored text and
 * added to its record with today as their first-seen date (a quote already on the record keeps
 * its own); then every quote of a dated page. A quote whose page gives no date is not written.
 */
async function liveQuotesOf(
  ctx: RunContext,
  pages: readonly PageRecord[],
  issueIds: ReadonlySet<string>,
  counts: QuoteCounts,
): Promise<LiveQuote[]> {
  const live: LiveQuote[] = [];
  for (const record of pages) {
    if (record.textSha256 !== null) {
      const findings = await readOwnWordsFindings(ctx.bucket, record.textSha256);
      const text = findings?.stop === 'end_turn' ? await cachedText(ctx, record.textSha256) : null;
      if (findings !== null && text !== null) {
        const grounded = groundOwnWordsCounted(text, findings.quotes, issueIds);
        counts.grounded += grounded.quotes.length;
        for (const [reason, n] of Object.entries(grounded.drops)) {
          counts.drops[reason as keyof GroundDrops] += n;
        }
        for (const quote of grounded.quotes) {
          const quoteKey = personQuoteKey({
            personKey: record.personKey,
            issueId: quote.issueId,
            quote: quote.quote,
          });
          if (!record.quotes.some((stored) => stored.quoteKey === quoteKey)) {
            record.quotes.push({
              quoteKey,
              issueId: quote.issueId,
              quote: quote.quote,
              firstSeenOn: ctx.today,
            });
          }
        }
      }
    }
    // Screen cached and newly grounded spans together before building replacement links.
    const before = record.quotes.length;
    record.quotes = record.quotes.filter(({ quote }) => !looksPersonal(quote));
    counts.withheld += before - record.quotes.length;
    if (record.pageDate === null) {
      counts.undated += record.quotes.length;
      continue;
    }
    for (const quote of record.quotes) {
      live.push({
        personKey: record.personKey,
        issueId: quote.issueId,
        quote: quote.quote,
        quoteKey: quote.quoteKey,
        sourceKind: record.sourceKind,
        sourceUrl: record.url,
        pageDate: record.pageDate,
        checkedAt: record.checkedAt,
        firstSeenOn: quote.firstSeenOn,
      });
    }
  }
  return live;
}

/** The records of one person's pages in URL order; records no longer the person's are dropped. */
function personPages(person: OwnWordsPerson, records: Map<string, PageRecord>): PageRecord[] {
  const pages: PageRecord[] = [];
  for (const [key, record] of records) {
    if (record.personKey !== person.personKey) continue;
    if (isPersonPage(person, record)) pages.push(record);
    else records.delete(key);
  }
  return pages.sort((a, b) => byteOrder(a.url, b.url));
}

function detail(values: Readonly<Record<string, number>>): string {
  return Object.entries(values)
    .map(([name, n]) => `${name}=${String(n)}`)
    .join('; ');
}

/**
 * Writes the scope's two files through parts, then `_meta.json` last (PIPE-runner semantics);
 * `person_quotes` is listed in `files`. The runner's file-name rule admits no hyphen, so the
 * report is listed by its SHA-256 in the check `own_words_report`.
 */
async function writeOutput(
  ctx: RunContext,
  scope: string,
  startedAt: string,
  quotes: { bytes: Uint8Array; rows: number },
  report: Uint8Array,
  checks: StageResult['checks'],
): Promise<StageResult> {
  const objects = [
    { object: QUOTES_OBJECT, bytes: quotes.bytes, type: GZIP_TYPE },
    { object: OWN_WORDS_REPORT_FILE, bytes: report, type: JSON_TYPE },
  ];
  const partKey = (object: string) =>
    bucketKeys.stagePart(OWN_WORDS_STAGE, scope, object, ctx.runId);
  try {
    for (const file of objects)
      await ctx.bucket.putBytes(partKey(file.object), file.bytes, file.type);
    for (const file of objects) {
      await ctx.bucket.putBytes(
        bucketKeys.stageOut(OWN_WORDS_STAGE, scope, file.object),
        file.bytes,
        file.type,
      );
    }
  } finally {
    await ctx.bucket.delete(objects.map((file) => partKey(file.object)));
  }
  const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  const files = [{ name: PERSON_QUOTES_FILE, rows: quotes.rows, sha256: sha(quotes.bytes) }];
  const allChecks = [
    ...checks,
    { name: 'own_words_report', passed: true, detail: `sha256=${sha(report)}` },
  ];
  const meta: StageMeta = {
    stage: OWN_WORDS_STAGE,
    state: scope,
    run_id: ctx.runId,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    git_sha: checkoutGitSha(),
    files,
    checks: allChecks,
    datasets: {},
  };
  await ctx.bucket.putJson(bucketKeys.stageMeta(OWN_WORDS_STAGE, scope), meta, StageMetaSchema);
  return { files, checks: allChecks, datasets: {} };
}

/**
 * One scope's own-words run: `stage-out/s13-own-words/<scope>/person_quotes.ndjson.gz` and
 * `report-own-words.json`, `_meta.json` last, then the page records. Throws OwnWordsScopeError for
 * a scope no body has and FullBundleMissingError with no published full bundle, before anything
 * is fetched or written. Any other failure writes `_failed-<run id>.json` and keeps the last good
 * output.
 */
export async function runOwnWords(
  ctx: RunContext,
  scope: string, // 'US' or a state code
  given: Partial<OwnWordsInputs> = {},
): Promise<StageResult> {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const inputs: Required<OwnWordsInputs> =
    given.bodies !== undefined && given.reviewed !== undefined && given.issues !== undefined
      ? {
          bodies: given.bodies,
          reviewed: given.reviewed,
          issues: given.issues,
          officeLevels: given.officeLevels ?? (await loadOwnWordsOfficeLevels()),
        }
      : { ...(await repositoryInputs()), ...given };
  if (!inputs.bodies.some((body) => body.scope === scope)) throw new OwnWordsScopeError();
  const facts = await readPeopleFacts(ctx);
  const holders = await readOwnWordsHolders(ctx, facts, inputs.bodies, inputs.officeLevels);
  const base = { stage: OWN_WORDS_STAGE, state: scope, runId: ctx.runId };
  try {
    const legislators =
      scope === 'US'
        ? await readLegislatorSites(ctx)
        : { urls: new Map<string, string>(), states: new Map<string, string>() };
    const openstatesLinks =
      scope === 'US' ? new Map<string, readonly string[]>() : await readOpenstatesLinks(ctx, scope);
    const people = scopePeople(scope, {
      facts,
      holders,
      bodies: inputs.bodies,
      congressUrls: legislators.urls,
      openstatesLinks,
      reviewed: inputs.reviewed,
    });
    const outOfScope = outOfScopeEntries(inputs.reviewed, holders);
    const records = await readPageRecords(ctx);

    const pages: PageCounts = emptyPageCounts();
    const texts: PageText[] = [];
    for (const person of people) {
      const checked = await checkPersonPages(
        ctx,
        person,
        records,
        personState(scope, person.personKey, legislators.states),
      );
      for (const [name, n] of Object.entries(checked.counts)) {
        pages[name as keyof PageCounts] += n;
      }
      appendAll(texts, checked.texts);
    }
    const queued = await enqueueOwnWords(ctx, texts, inputs, pageTiers(records, holders));

    const issueIds = new Set(inputs.issues.map((issue) => issue.id));
    const quoteCounts: QuoteCounts = {
      grounded: 0,
      undated: 0,
      withheld: 0,
      drops: emptyGroundDrops(),
    };
    const live: LiveQuote[] = [];
    let statementPages = 0;
    for (const person of people) {
      const ownPages = personPages(person, records);
      statementPages += ownPages.filter((page) => page.sourceKind === 'official_statement').length;
      appendAll(live, await liveQuotesOf(ctx, ownPages, issueIds, quoteCounts));
    }
    const rows = rebuildQuoteHistory(live);
    const current = rows.filter((row) => row.replaced_by_key === null).length;
    const quotes = {
      grounded: quoteCounts.grounded,
      current,
      ...quoteCounts.drops,
      undated: quoteCounts.undated,
    };
    const report = ownWordsReport({
      scope,
      people,
      facts,
      bodies: inputs.bodies,
      quotes: rows,
      counts: { pages, quotes },
      statementPages,
      outOfScope,
      tierOf: (personKey) => holders.tierOf(personKey),
    });
    // A holder whose seat maps to no body is named by the seat that gives the scope.
    for (const entry of report.without_words) {
      if (entry.office_key === null && !entry.person_key.startsWith(FILING_PREFIX)) {
        entry.office_key = holders.officeOf(entry.person_key);
      }
    }
    const result = await writeOutput(
      ctx,
      scope,
      startedAt,
      { bytes: encodeNdjsonGz(rows), rows: rows.length },
      serializeOwnWordsReport(report),
      [
        { name: 'own_words_pages', passed: true, detail: detail(pages) },
        {
          name: 'own_words_quotes',
          passed: true,
          detail: detail({
            grounded: quotes.grounded,
            ...quoteCounts.drops,
            undated: quotes.undated,
            withheld_personal: quoteCounts.withheld,
          }),
        },
      ],
    );
    await writePageRecords(ctx, records);
    ctx.log.info('stage.done', {
      ...base,
      durationMs: Date.now() - started,
      people: people.length,
      ...pages,
      queued,
      grounded: quotes.grounded,
      current,
      undated: quotes.undated,
      withheld_personal: quoteCounts.withheld,
      fileRows: { [PERSON_QUOTES_FILE]: rows.length },
    });
    return result;
  } catch (error) {
    const errorClass = error instanceof Error ? error.name.slice(0, 100) : 'UnknownError';
    await ctx.bucket.putJson(
      bucketKeys.stageFailed(OWN_WORDS_STAGE, scope, ctx.runId),
      {
        stage: OWN_WORDS_STAGE,
        state: scope,
        run_id: ctx.runId,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        error: errorClass,
        checks: [],
      },
      StageFailedSchema,
    );
    ctx.log.error('stage.failed', { ...base, durationMs: Date.now() - started, errorClass });
    throw error;
  }
}
