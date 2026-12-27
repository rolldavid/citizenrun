// Current holders of a Wikidata position: items with a P39 statement of the position and no P582
// (end time) qualifier, a Medium-confidence second source for statewide offices (D-315). Past
// holdings: the P39 statements of the position that ended on or after 2017-01-01 (D-1024), each
// with its start, its end and the statement's own reference.
import { BOfficeholderSchema, BPersonSchema, parseName, personSlug } from '@citizenrun/shared';
import type { BOfficeholder, BPerson, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';

export const SOURCE_IDS = ['wikidata'] as const;

export const WIKIDATA_SPARQL = 'https://query.wikidata.org/sparql';

export type WikidataHolder = { personQid: string; label: string; enwikiTitle: string | null };

/** A position id that is not `Q` and digits; refused before any request. */
export class WikidataQidError extends Error {
  override readonly name = 'WikidataQidError';

  constructor() {
    super('a Wikidata position id is Q followed by digits');
  }
}

/** The holders query could not be answered (refused, failed or not SPARQL JSON). */
export class WikidataQueryError extends Error {
  override readonly name = 'WikidataQueryError';
  readonly reason: string;

  constructor(reason: string) {
    super(`the Wikidata query failed: ${reason}`);
    this.reason = reason;
  }
}

const QID = /^Q\d+$/;
const ENTITY = /^https?:\/\/www\.wikidata\.org\/entity\/(Q\d+)$/;
const ARTICLE_PREFIX = 'https://en.wikipedia.org/wiki/';

/** The SPARQL text for the current holders of `qid`, which must already be validated. */
export function holdersQuery(qid: string): string {
  return [
    'SELECT ?person ?personLabel ?article WHERE {',
    `  ?person p:P39 ?st . ?st ps:P39 wd:${qid} .`,
    '  FILTER NOT EXISTS { ?st pq:P582 ?end }',
    '  OPTIONAL { ?st pq:P580 ?start }',
    '  FILTER(!BOUND(?start) || ?start <= NOW())',
    '  OPTIONAL { ?article schema:about ?person ; schema:isPartOf <https://en.wikipedia.org/> . }',
    '  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }',
    '}',
  ].join('\n');
}

const BindingValue = z.object({ value: z.string() });
const SparqlSchema = z.object({
  results: z.object({
    bindings: z.array(
      z.object({
        person: BindingValue.optional(),
        personLabel: BindingValue.optional(),
        article: BindingValue.optional(),
      }),
    ),
  }),
});

function articleTitle(url: string): string | null {
  if (!url.startsWith(ARTICLE_PREFIX)) {
    return null;
  }
  const last = url.slice(url.lastIndexOf('/') + 1);
  try {
    const title = decodeURIComponent(last).replace(/_/g, ' ').trim();
    return title === '' ? null : title;
  } catch {
    return null;
  }
}

/**
 * The parsed holders of a SPARQL JSON answer, one per person item in answer order. A binding whose
 * label is only the item id (no English label) names no one and is dropped.
 */
export function parseHolders(json: unknown): readonly WikidataHolder[] {
  const parsed = SparqlSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  const byQid = new Map<string, WikidataHolder>();
  for (const binding of parsed.data.results.bindings) {
    const qid = ENTITY.exec(binding.person?.value ?? '')?.[1];
    const label = binding.personLabel?.value.replace(/\s+/g, ' ').trim() ?? '';
    if (qid === undefined || label === '' || QID.test(label)) {
      continue;
    }
    const title = binding.article === undefined ? null : articleTitle(binding.article.value);
    const known = byQid.get(qid);
    if (known === undefined) {
      byQid.set(qid, { personQid: qid, label, enwikiTitle: title });
    } else if (known.enwikiTitle === null && title !== null) {
      byQid.set(qid, { ...known, enwikiTitle: title });
    }
  }
  return [...byQid.values()];
}

/** The answer of one SPARQL query, parsed as JSON. Throws WikidataQueryError when it fails. */
export async function sparqlAnswer(ctx: RunContext, query: string): Promise<unknown> {
  const url = `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(query)}`;
  const result = await ctx.fetcher.fetch({
    url,
    class: 'api',
    headers: { Accept: 'application/sparql-results+json' },
  });
  if (result.kind !== 'ok') {
    throw new WikidataQueryError(
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new WikidataQueryError('not_cached');
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new WikidataQueryError('invalid_json');
  }
  return json;
}

/** The current holders of the position `qid` (one request). Throws on a bad id or a failed query. */
export async function currentHolders(
  ctx: RunContext,
  qid: string,
): Promise<readonly WikidataHolder[]> {
  if (!QID.test(qid)) {
    throw new WikidataQidError();
  }
  return parseHolders(await sparqlAnswer(ctx, holdersQuery(qid)));
}

export type WikidataPersonMedia = {
  readonly personQid: string;
  readonly enwikiTitle: string | null;
  readonly commonsFiles: readonly string[];
};

const COMMONS_FILE_PATH = /^https?:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/(.+)$/i;

function commonsFilename(url: string): string | null {
  const match = COMMONS_FILE_PATH.exec(url);
  if (!match?.[1]) return null;
  try {
    const file = decodeURIComponent(match[1]).replace(/_/g, ' ').trim();
    return file === '' ? null : file;
  } catch {
    return null;
  }
}

/** Batched SPARQL query for each person's English Wikipedia article and Wikimedia Commons P18 image. */
export function personMediaQuery(qids: readonly string[]): string {
  const valid = [...new Set(qids)];
  for (const qid of valid) {
    if (!QID.test(qid)) throw new WikidataQidError();
  }
  const values = valid.map((qid) => `wd:${qid}`).join(' ');
  return [
    'SELECT ?person ?article ?image WHERE {',
    `  VALUES ?person { ${values} }`,
    '  OPTIONAL { ?article schema:about ?person ; schema:isPartOf <https://en.wikipedia.org/> . }',
    '  OPTIONAL { ?person wdt:P18 ?image . }',
    '}',
  ].join('\n');
}

const PersonMediaSchema = z.object({
  results: z.object({
    bindings: z.array(
      z.object({
        person: BindingValue.optional(),
        article: BindingValue.optional(),
        image: BindingValue.optional(),
      }),
    ),
  }),
});

/** Parsed Wikipedia title and Commons P18 filenames by Wikidata person QID. */
export function parsePersonMedia(json: unknown): ReadonlyMap<string, WikidataPersonMedia> {
  const parsed = PersonMediaSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  const byQid = new Map<string, { enwikiTitle: string | null; commonsFiles: string[] }>();
  for (const binding of parsed.data.results.bindings) {
    const qid = ENTITY.exec(binding.person?.value ?? '')?.[1];
    if (qid === undefined) continue;
    const entry = byQid.get(qid) ?? { enwikiTitle: null, commonsFiles: [] };
    const title = binding.article === undefined ? null : articleTitle(binding.article.value);
    if (entry.enwikiTitle === null && title !== null) {
      entry.enwikiTitle = title;
    }
    const file = binding.image === undefined ? null : commonsFilename(binding.image.value);
    if (file !== null && !entry.commonsFiles.includes(file)) {
      entry.commonsFiles.push(file);
    }
    byQid.set(qid, entry);
  }
  const out = new Map<string, WikidataPersonMedia>();
  for (const [personQid, entry] of byQid) {
    out.set(personQid, { personQid, ...entry });
  }
  return out;
}

/** Fetches English Wikipedia titles and P18 Commons filenames for a list of person QIDs. */
export async function personMedia(
  ctx: RunContext,
  qids: readonly string[],
): Promise<ReadonlyMap<string, WikidataPersonMedia>> {
  const unique = [...new Set(qids)].sort();
  if (unique.length === 0) return new Map();
  return parsePersonMedia(await sparqlAnswer(ctx, personMediaQuery(unique)));
}

export type WikidataPersonLabel = {
  readonly personQid: string;
  readonly label: string;
  readonly enwikiTitle: string | null;
};

/** Batched SPARQL query for each person's English label and English Wikipedia article title. */
export function personLabelsQuery(qids: readonly string[]): string {
  const valid = [...new Set(qids)];
  for (const qid of valid) {
    if (!QID.test(qid)) throw new WikidataQidError();
  }
  const values = valid.map((qid) => `wd:${qid}`).join(' ');
  return [
    'SELECT ?person ?personLabel ?article WHERE {',
    `  VALUES ?person { ${values} }`,
    '  OPTIONAL { ?article schema:about ?person ; schema:isPartOf <https://en.wikipedia.org/> . }',
    '  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }',
    '}',
  ].join('\n');
}

/** Parsed display labels and Wikipedia article titles by Wikidata person QID. */
export function parsePersonLabels(json: unknown): ReadonlyMap<string, WikidataPersonLabel> {
  const parsed = SparqlSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  const out = new Map<string, WikidataPersonLabel>();
  for (const binding of parsed.data.results.bindings) {
    const qid = ENTITY.exec(binding.person?.value ?? '')?.[1];
    const label = binding.personLabel?.value.replace(/\s+/g, ' ').trim() ?? '';
    if (qid === undefined || label === '' || QID.test(label)) {
      continue;
    }
    const title = binding.article === undefined ? null : articleTitle(binding.article.value);
    const known = out.get(qid);
    if (known === undefined) {
      out.set(qid, { personQid: qid, label, enwikiTitle: title });
    } else if (known.enwikiTitle === null && title !== null) {
      out.set(qid, { ...known, enwikiTitle: title });
    }
  }
  return out;
}

/** Fetches English labels and Wikipedia titles for a list of Wikidata person QIDs. */
export async function personLabels(
  ctx: RunContext,
  qids: readonly string[],
): Promise<ReadonlyMap<string, WikidataPersonLabel>> {
  const unique = [...new Set(qids)].sort();
  if (unique.length === 0) return new Map();
  return parsePersonLabels(await sparqlAnswer(ctx, personLabelsQuery(unique)));
}

// --- past holdings (D-1024) ---

/** A holding is kept as past when its statement's end time is on or after this day (D-1024). */
export const PAST_HOLDINGS_FLOOR = '2017-01-01';
/** Wikidata's time precision for a day. */
export const DAY_PRECISION = 11;
/** The longest reference URL a quote carries. */
const REFERENCE_MAX = 500;
const DAY_START = /^(\d{4}-\d{2}-\d{2})T/;
const STATEMENT = /^https?:\/\/www\.wikidata\.org\/entity\/statement\/([A-Za-z0-9$-]+)$/;
const REFERENCE_URL = /^https?:\/\/\S+$/;

/** One P39 statement of a position that ended on or after 2017-01-01. */
export type WikidataPastHolding = {
  /** The statement's id (`Q…-…`). */
  readonly statement: string;
  readonly positionQid: string;
  readonly personQid: string;
  readonly label: string;
  readonly enwikiTitle: string | null;
  /** The `P580` start time to the day. */
  readonly start: string;
  /** The `P582` end time to the day. */
  readonly end: string;
  /** The statement's own reference: its `P854` URL, else the item its `P248` names; null if none. */
  readonly reference: string | null;
};

/** The item page of a Wikidata entity. */
export function wikidataItemUrl(qid: string): string {
  return `https://www.wikidata.org/wiki/${qid}`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** A time value given to the day, as `YYYY-MM-DD`; null for a coarser precision or a bad value. */
export function dayOf(
  time: { value: string } | undefined,
  precision: { value: string } | undefined,
): string | null {
  if (time === undefined || Number(precision?.value) !== DAY_PRECISION) {
    return null;
  }
  const day = DAY_START.exec(time.value)?.[1];
  return day === undefined || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? null : day;
}

/** The statement id of a statement node URI, or undefined. */
export function statementId(value: string | undefined): string | undefined {
  return STATEMENT.exec(value ?? '')?.[1];
}

/**
 * The statement's reference from the URLs (`P854`) and the stated-in items (`P248`) its
 * references give: the first URL in byte order that is http or https and at most 500 characters,
 * else the page of the first stated-in item; null when there is neither.
 */
export function statementReference(
  urls: Iterable<string>,
  statedIn: Iterable<string>,
): string | null {
  const url = [...urls]
    .filter((value) => value.length <= REFERENCE_MAX && REFERENCE_URL.test(value))
    .sort(byteOrder)[0];
  if (url !== undefined) {
    return url;
  }
  const item = [...statedIn]
    .map((value) => ENTITY.exec(value)?.[1])
    .filter((qid): qid is string => qid !== undefined)
    .sort(byteOrder)[0];
  return item === undefined ? null : wikidataItemUrl(item);
}

/**
 * The SPARQL clauses that read a past statement `?st`: not deprecated, an end time on or after
 * 2017-01-01, and its start time and references when it has them. A statement without a start is
 * read and then dropped by the parser.
 */
export function pastStatementClauses(): readonly string[] {
  return [
    '  ?st wikibase:rank ?rank .',
    '  FILTER(?rank != wikibase:DeprecatedRank)',
    '  ?st pqv:P582 ?endValue . ?endValue wikibase:timeValue ?end ; wikibase:timePrecision ?endPrecision .',
    `  FILTER(?end >= "${PAST_HOLDINGS_FLOOR}T00:00:00Z"^^xsd:dateTime)`,
    '  OPTIONAL { ?st pqv:P580 ?startValue . ?startValue wikibase:timeValue ?start ; wikibase:timePrecision ?startPrecision . }',
    '  OPTIONAL { ?st prov:wasDerivedFrom ?ref . OPTIONAL { ?ref pr:P854 ?refUrl } OPTIONAL { ?ref pr:P248 ?statedIn } }',
  ];
}

/** The SPARQL text for the statements of `qid` (validated by the caller) that ended since 2017. */
export function pastHoldingsQuery(qid: string): string {
  return [
    'SELECT ?st ?person ?personLabel ?article ?start ?startPrecision ?end ?endPrecision ?refUrl ?statedIn WHERE {',
    `  ?person p:P39 ?st . ?st ps:P39 wd:${qid} .`,
    ...pastStatementClauses(),
    '  OPTIONAL { ?article schema:about ?person ; schema:isPartOf <https://en.wikipedia.org/> . }',
    '  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }',
    '}',
  ].join('\n');
}

/** A past statement's start and end days and references, gathered across its bindings. */
export type StatementDays = {
  readonly starts: Set<string>;
  readonly ends: Set<string>;
  readonly urls: Set<string>;
  readonly statedIn: Set<string>;
};

/** A new, empty gathering of a statement's days and references. */
export function statementDays(): StatementDays {
  return { starts: new Set(), ends: new Set(), urls: new Set(), statedIn: new Set() };
}

/** Adds one binding's start, end and reference to `days`; a time not given to the day adds `?`. */
export function addStatementBinding(
  days: StatementDays,
  binding: {
    readonly start?: { value: string } | undefined;
    readonly startPrecision?: { value: string } | undefined;
    readonly end?: { value: string } | undefined;
    readonly endPrecision?: { value: string } | undefined;
    readonly refUrl?: { value: string } | undefined;
    readonly statedIn?: { value: string } | undefined;
  },
): void {
  days.starts.add(dayOf(binding.start, binding.startPrecision) ?? '?');
  days.ends.add(dayOf(binding.end, binding.endPrecision) ?? '?');
  if (binding.refUrl !== undefined) days.urls.add(binding.refUrl.value);
  if (binding.statedIn !== undefined) days.statedIn.add(binding.statedIn.value);
}

/**
 * The statement's one start and one end, both to the day, the end on or after 2017-01-01 and not
 * before the start; null otherwise (rule 2: a statement without a start date gives no holding).
 */
export function statementSpan(days: StatementDays): { start: string; end: string } | null {
  const [start] = days.starts;
  const [end] = days.ends;
  if (days.starts.size !== 1 || days.ends.size !== 1 || start === undefined || end === undefined) {
    return null;
  }
  if (start === '?' || end === '?' || end < PAST_HOLDINGS_FLOOR || end < start) {
    return null;
  }
  return { start, end };
}

const PastSparqlSchema = z.object({
  results: z.object({
    bindings: z.array(
      z.object({
        st: BindingValue.optional(),
        person: BindingValue.optional(),
        personLabel: BindingValue.optional(),
        article: BindingValue.optional(),
        start: BindingValue.optional(),
        startPrecision: BindingValue.optional(),
        end: BindingValue.optional(),
        endPrecision: BindingValue.optional(),
        refUrl: BindingValue.optional(),
        statedIn: BindingValue.optional(),
      }),
    ),
  }),
});

/**
 * The past holdings of `positionQid` in a SPARQL JSON answer of `pastHoldingsQuery`, one per
 * statement, sorted by start, person and statement. A statement whose start or end is missing,
 * not given to the day or given twice, whose end is before 2017-01-01 or before its start, or
 * whose person has no English label gives none.
 */
export function parsePastHoldings(
  json: unknown,
  positionQid: string,
): readonly WikidataPastHolding[] {
  const parsed = PastSparqlSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  type Gathered = { personQid: string; label: string; titles: Set<string>; days: StatementDays };
  const statements = new Map<string, Gathered>();
  for (const binding of parsed.data.results.bindings) {
    const statement = statementId(binding.st?.value);
    const personQid = ENTITY.exec(binding.person?.value ?? '')?.[1];
    if (statement === undefined || personQid === undefined) {
      continue;
    }
    const gathered = statements.get(statement) ?? {
      personQid,
      label: binding.personLabel?.value.replace(/\s+/g, ' ').trim() ?? '',
      titles: new Set<string>(),
      days: statementDays(),
    };
    if (gathered.personQid !== personQid) {
      continue;
    }
    const title = binding.article === undefined ? null : articleTitle(binding.article.value);
    if (title !== null) gathered.titles.add(title);
    addStatementBinding(gathered.days, binding);
    statements.set(statement, gathered);
  }
  const out: WikidataPastHolding[] = [];
  for (const [statement, gathered] of statements) {
    const span = statementSpan(gathered.days);
    if (span === null || gathered.label === '' || QID.test(gathered.label)) {
      continue;
    }
    out.push({
      statement,
      positionQid,
      personQid: gathered.personQid,
      label: gathered.label,
      enwikiTitle: [...gathered.titles].sort(byteOrder)[0] ?? null,
      start: span.start,
      end: span.end,
      reference: statementReference(gathered.days.urls, gathered.days.statedIn),
    });
  }
  return out.sort(
    (a, b) =>
      byteOrder(a.start, b.start) ||
      byteOrder(a.personQid, b.personQid) ||
      byteOrder(a.statement, b.statement),
  );
}

/**
 * The past holdings of the position `qid` since 2017 (one request). Throws WikidataQidError on a
 * bad id and WikidataQueryError on a failed query.
 */
export async function pastHoldings(
  ctx: RunContext,
  qid: string,
): Promise<readonly WikidataPastHolding[]> {
  if (!QID.test(qid)) {
    throw new WikidataQidError();
  }
  return parsePastHoldings(await sparqlAnswer(ctx, pastHoldingsQuery(qid)), qid);
}

/** The quote of a past holding: the statement's item, position, start, end and reference. */
export function pastHoldingQuote(holding: {
  readonly personQid: string;
  readonly label: string;
  readonly positionQid: string;
  readonly start: string;
  readonly end: string;
  readonly reference: string | null;
}): string {
  const cited = holding.reference === null ? '' : `, reference ${holding.reference}`;
  return `${holding.personQid} ${holding.label}: position held ${holding.positionQid}, start time ${holding.start}, end time ${holding.end}${cited}`;
}

/** A person read from Wikidata alone, keyed `wikidata:<Q-id>`. */
export function wikidataPerson(personQid: string, label: string): BPerson {
  const key = `wikidata:${personQid}`;
  const parts = parseName(label, 'first_last');
  return BPersonSchema.parse({
    source_key: key,
    slug: personSlug(label, key),
    name: label,
    first_name: parts.first,
    middle_name: parts.middle,
    last_name: parts.last,
    suffix: parts.suffix,
    party: null,
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key, datasets: ['wikidata'] },
  });
}

/**
 * The past holders of one statewide office from its position's past holdings: one officeholder
 * row a holding that ended before `today`, keyed `<office>|wikidata:<Q-id>|<since>`, with `since`
 * and `until` the statement's start and end. Each row cites the item (`source_url`, medium) and
 * the statement's own reference (in the quote). Pure.
 */
export function pastHolderRows(input: {
  readonly officeKey: string;
  readonly holdings: readonly WikidataPastHolding[];
  readonly today: string;
  readonly checkedAt: string;
}): { readonly people: readonly BPerson[]; readonly officeholders: readonly BOfficeholder[] } {
  const people = new Map<string, BPerson>();
  const rows = new Map<string, BOfficeholder>();
  for (const holding of input.holdings) {
    if (holding.end >= input.today) {
      continue;
    }
    const person = wikidataPerson(holding.personQid, holding.label);
    const key = `${input.officeKey}|${person.source_key}|${holding.start}`;
    if (rows.has(key)) {
      continue;
    }
    const proof: FieldMetaRow = {
      source_url: wikidataItemUrl(holding.personQid),
      quote: pastHoldingQuote(holding),
      confidence: 'medium',
      checked_at: input.checkedAt,
    };
    people.set(person.source_key, person);
    rows.set(
      key,
      BOfficeholderSchema.parse({
        source_key: key,
        office_key: input.officeKey,
        person_key: person.source_key,
        seat_label: null,
        since: holding.start,
        until: holding.end,
        term_end: null,
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        field_meta: { person: proof, since: proof },
      }),
    );
  }
  return {
    people: [...people.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    officeholders: [...rows.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
  };
}
