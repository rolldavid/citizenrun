// PIPE-own-words step 1: who a scope's own-words run covers and the pages it may read for each
// person (PC12B-09). Each person belongs to exactly one scope, so two scopes never write a current
// quote for one person and issue. No news report and no social post is ever a source: a reviewed
// URL is read only because the owner approved it, and nothing here adds a host.
import { Readable } from 'node:stream';
import { SafeUrlSchema } from '@citizenrun/shared';
import { hostMatchesPattern } from '@citizenrun/shared/kinds';
import { bucketKeys } from '../lib/bucket.ts';
import { readDelimited } from '../lib/csv.ts';
import type { OwnWordsSourcesEntry, RecordsBodyEntry } from '../lib/data-files-records.ts';
import type { RunContext } from '../lib/runner.ts';
import { registrableDomain } from '../crawlers/discover.ts';
import { CONGRESS_DATASET, LEGISLATORS_FILE } from '../sources/congress.ts';
import { OPENSTATES_DATASET, parseOpenStatesCsv } from '../sources/openstates.ts';
import type { PeopleFacts } from './own-words-people.ts';

type BodyEntry = RecordsBodyEntry;

export type OwnWordsSource = {
  url: string;
  sourceKind: 'official_site' | 'official_statement' | 'campaign_site' | 'filed_questionnaire';
  reviewed: boolean;
};
export type OwnWordsPerson = {
  personKey: string;
  sources: OwnWordsSource[];
  officialDomains: string[];
};

const FILING_PREFIX = 'filing:';
const BIOGUIDE = /^[A-Z]\d{6}$/;
const DATASET_EDITION = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** Bodies in `sort` order. */
function sorted(bodies: readonly BodyEntry[]): BodyEntry[] {
  return [...bodies].sort((a, b) => a.sort - b.sort);
}

type Seats = ReadonlyMap<string, { body: BodyEntry; officeKey: string }>;

// One computation per facts and body list, since every reviewed entry asks for its scope.
const seatsCache = new WeakMap<PeopleFacts, WeakMap<readonly BodyEntry[], Seats>>();

/** The body each current officeholder of any body sits in: the first by `sort` (person key -> body). */
function officeholderBodies(people: PeopleFacts, bodies: readonly BodyEntry[]): Seats {
  let byBodies = seatsCache.get(people);
  if (byBodies === undefined) {
    byBodies = new WeakMap();
    seatsCache.set(people, byBodies);
  }
  const known = byBodies.get(bodies);
  if (known !== undefined) return known;
  const seats = computeSeats(people, bodies);
  byBodies.set(bodies, seats);
  return seats;
}

function computeSeats(people: PeopleFacts, bodies: readonly BodyEntry[]): Seats {
  const out = new Map<string, { body: BodyEntry; officeKey: string }>();
  for (const body of sorted(bodies)) {
    const current = people.currentOffices({
      officeTypeIds: body.office_type_ids,
      state: body.state,
    });
    for (const [personKey, officeKey] of current) {
      if (!out.has(personKey)) out.set(personKey, { body, officeKey });
    }
  }
  return out;
}

/** The scope of a person known only by a filing key: `US` for an FEC filing, else its state when that state has a body. */
function filingScope(personKey: string, bodies: readonly BodyEntry[]): string | null {
  const parts = personKey.slice(FILING_PREFIX.length).split('|');
  const [state = '', source = ''] = parts;
  if (parts.length < 2) return null;
  if (source === 'fec') return 'US';
  return bodies.some((body) => body.tier === 'state' && body.scope === state) ? state : null;
}

/**
 * The one scope a reviewed entry's person belongs to: a current officeholder of a body takes that
 * body's scope; a `filing:` key is `US` when the filing's source is `fec`, else the filing's state
 * when that state has a body; anything else is null (skipped and counted `out_of_scope`).
 */
export function scopeOfOwnWordsEntry(
  personKey: string,
  people: PeopleFacts,
  bodies: readonly BodyEntry[],
): string | null {
  const seat = officeholderBodies(people, bodies).get(personKey);
  if (seat !== undefined) return seat.body.scope;
  if (personKey.startsWith(FILING_PREFIX)) return filingScope(personKey, bodies);
  return null;
}

/** The URL with `http` read as `https` and no fragment; null when it is not a safe https URL. */
export function normaliseSourceUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:') return null;
  url.hash = '';
  return SafeUrlSchema.safeParse(url.href).success ? url.href : null;
}

type PeopleInputs = {
  people: PeopleFacts;
  bodies: readonly BodyEntry[];
  congressUrls: ReadonlyMap<string, string>;
  openstatesLinks: ReadonlyMap<string, readonly string[]>;
  reviewed: readonly OwnWordsSourcesEntry[];
};

/** The official sites of one person: the full bundle's `website`, congress-legislators' `url`, the official Open States links. */
function officialSites(
  personKey: string,
  body: BodyEntry | null,
  i: PeopleInputs,
): readonly string[] {
  const raw: string[] = [];
  const website = i.people.websiteOf(personKey);
  if (website !== null) raw.push(website);
  if (personKey.startsWith('bioguide:')) {
    const url = i.congressUrls.get(personKey);
    if (url !== undefined) raw.push(url);
  }
  if (personKey.startsWith('openstates:') && body !== null) {
    for (const link of i.openstatesLinks.get(personKey) ?? []) {
      const url = normaliseSourceUrl(link);
      if (url === null) continue;
      const host = new URL(url).hostname;
      if (body.official_hosts.some((pattern) => hostMatchesPattern(pattern, host))) raw.push(url);
    }
  }
  return raw;
}

/**
 * The people of one scope in person-key byte order with their sources: the current officeholders
 * of the scope's bodies (each in the first body by `sort` that seats them) and every reviewed
 * entry whose scope is this one. Sources are distinct by URL after the https upgrade: the official
 * sites first, then the reviewed URLs. `officialDomains` are the registrable domains of the
 * official sites, which the statement walk stays on.
 */
/** `scope` is `US` or a state code. */
export function ownWordsPeople(scope: string, i: PeopleInputs): OwnWordsPerson[] {
  const seats = officeholderBodies(i.people, i.bodies);
  const persons = new Map<string, { body: BodyEntry | null; reviewed: OwnWordsSourcesEntry[] }>();
  for (const [personKey, seat] of seats) {
    if (seat.body.scope === scope) persons.set(personKey, { body: seat.body, reviewed: [] });
  }
  for (const entry of i.reviewed) {
    if (scopeOfOwnWordsEntry(entry.person, i.people, i.bodies) !== scope) continue;
    const known = persons.get(entry.person);
    if (known === undefined) {
      persons.set(entry.person, { body: seats.get(entry.person)?.body ?? null, reviewed: [entry] });
    } else {
      known.reviewed.push(entry);
    }
  }
  const out: OwnWordsPerson[] = [];
  for (const [personKey, person] of persons) {
    const sources: OwnWordsSource[] = [];
    const seen = new Set<string>();
    const add = (raw: string, sourceKind: OwnWordsSource['sourceKind'], reviewed: boolean) => {
      const url = normaliseSourceUrl(raw);
      if (url === null || seen.has(url)) return;
      seen.add(url);
      sources.push({ url, sourceKind, reviewed });
    };
    for (const url of officialSites(personKey, person.body, i)) add(url, 'official_site', false);
    const entries = [...person.reviewed].sort((a, b) => byteOrder(a.source_kind, b.source_kind));
    for (const entry of entries) {
      for (const url of entry.urls) add(url, entry.source_kind, true);
    }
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

/** The reviewed entries that belong to no scope (`out_of_scope`). */
export function ownWordsOutOfScope(
  reviewed: readonly OwnWordsSourcesEntry[],
  people: PeopleFacts,
  bodies: readonly BodyEntry[],
): number {
  return reviewed.filter((entry) => scopeOfOwnWordsEntry(entry.person, people, bodies) === null)
    .length;
}

/** The office key of each person of the scope: their seat in the scope's first body by `sort`. */
export function scopeOfficeKeys(
  scope: string,
  people: PeopleFacts,
  bodies: readonly BodyEntry[],
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [personKey, seat] of officeholderBodies(people, bodies)) {
    if (seat.body.scope === scope) out.set(personKey, seat.officeKey);
  }
  return out;
}

/** The newest stored edition of a dataset file, or null when none is stored. Nothing is fetched. */
async function newestDatasetText(
  ctx: RunContext,
  dataset: string,
  file: string,
): Promise<string | null> {
  const prefix = bucketKeys.datasetPrefix(dataset);
  const editions: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const rest = info.key.slice(prefix.length).split('/');
    const [edition = '', name = ''] = rest;
    if (rest.length === 2 && name === file && DATASET_EDITION.test(edition)) editions.push(edition);
  }
  editions.sort(byteOrder);
  const newest = editions.at(-1);
  if (newest === undefined) return null;
  const bytes = await ctx.bucket.getBytes(bucketKeys.dataset(dataset, newest, file));
  return bytes === null ? null : new TextDecoder('utf-8').decode(bytes);
}

/**
 * congress-legislators' `url` and `state` per `bioguide:` person key, from the newest stored
 * edition of `legislators-current.csv`. The dataset's reader does not keep the `url` column, so
 * the two columns are read here; no edition stored gives empty maps.
 */
export async function readLegislatorSites(ctx: RunContext): Promise<{
  urls: ReadonlyMap<string, string>;
  states: ReadonlyMap<string, string>;
}> {
  const urls = new Map<string, string>();
  const states = new Map<string, string>();
  const text = await newestDatasetText(ctx, CONGRESS_DATASET, LEGISLATORS_FILE);
  if (text === null) return { urls, states };
  let columns: { bioguide: number; url: number; state: number } | null = null;
  for await (const { record } of readDelimited(Readable.from([Buffer.from(text, 'utf8')]), {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (columns === null) {
      const header = record.map((name) => name.trim());
      columns = {
        bioguide: header.indexOf('bioguide_id'),
        url: header.indexOf('url'),
        state: header.indexOf('state'),
      };
      if (columns.bioguide < 0) return { urls, states };
      continue;
    }
    const bioguide = (record[columns.bioguide] ?? '').trim();
    if (!BIOGUIDE.test(bioguide)) continue;
    const key = `bioguide:${bioguide}`;
    const url = columns.url < 0 ? '' : (record[columns.url] ?? '').trim();
    if (url !== '') urls.set(key, url);
    const state = columns.state < 0 ? '' : (record[columns.state] ?? '').trim();
    if (/^[A-Z]{2}$/.test(state)) states.set(key, state);
  }
  return { urls, states };
}

/** Each Open States person's `links` per `openstates:` person key, from the state's newest stored file. */
export async function readOpenstatesLinks(
  ctx: RunContext,
  state: string,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const out = new Map<string, readonly string[]>();
  const text = await newestDatasetText(ctx, OPENSTATES_DATASET, `${state.toLowerCase()}.csv`);
  if (text === null) return out;
  const parsed = await parseOpenStatesCsv(text);
  if (!parsed.ok) return out;
  for (const person of parsed.rows) out.set(`openstates:${person.id}`, person.links);
  return out;
}
