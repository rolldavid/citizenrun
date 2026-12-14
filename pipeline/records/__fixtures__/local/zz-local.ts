// Helpers for the local stage's tests: the fixture data tree (four fixture clients and bodies, a
// fixture alias table, a copy of the salience list), a run context over a scripted fetcher, the
// saved Legistar replies of the source readers' fixtures, and made-up snapshot rows. The data
// files are kept as `zz-` files and written under their real names into a temporary
// `<root>/data/records/` folder, which `localDataRoot()` gives to `loadRecordsFiles`.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRecordsFiles } from '../../../lib/data-files-records.ts';
import type { LoadedRecordsFiles, RecordsBodyEntry } from '../../../lib/data-files.ts';
import type { FetchRequest } from '../../../lib/fetch/types.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { s09Context, scriptFetcher } from '../../../__fixtures__/s09/zz-s09.ts';
import type { Answer, ScriptFetcher } from '../../../__fixtures__/s09/zz-s09.ts';
import type { RunContext } from '../../../lib/runner.ts';
import type { ClientInput, ClientSnapshot, LegistarClientEntry } from '../../local-client.ts';
import { EMPTY_SNAPSHOT } from '../../local-client.ts';
import type { LocalSourceItemRow, LocalSourceMatterRow, LocalSourceVoteRow } from '../../rows.ts';

export const LOCAL_FIXTURES = import.meta.dirname;
const LEGISTAR_FIXTURES = join(import.meta.dirname, '..', '..', '..', 'sources', '__fixtures__', 'legistar');
const CIVICCLERK_FIXTURES = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'sources',
  '__fixtures__',
  'civicclerk',
);

export const JSON_TYPE = 'application/json; charset=utf-8';

/** The run's instant: the made-up Seattle meeting of 2025-12-02 falls in its head window. */
export const LOCAL_NOW = '2025-12-20T12:00:00.000Z';
export const CHECKED_AT = '2025-12-20T12:00:00.000Z';

/** Each `zz-` data file and the path it takes under `<root>/data/records/`. */
export const LOCAL_DATA_FILES: readonly (readonly [string, string])[] = [
  ['zz-bodies.yaml', 'bodies.yaml'],
  ['zz-legistar-clients.yaml', 'legistar-clients.yaml'],
  ['zz-local-salience.yaml', 'local-salience.yaml'],
  ['zz-aliases-ZZ.yaml', join('aliases', 'ZZ.yaml')],
];

/** Writes the fixture data tree under `<root>/data/records/`; a test may add files beside them. */
export function writeLocalDataTree(root: string): void {
  const records = join(root, 'data', 'records');
  mkdirSync(join(records, 'aliases'), { recursive: true });
  for (const [from, to] of LOCAL_DATA_FILES) {
    copyFileSync(join(LOCAL_FIXTURES, from), join(records, to));
  }
}

let dataRoot: string | null = null;

/** A temporary repository root holding the fixture data tree, made once per test file. */
export function localDataRoot(): string {
  if (dataRoot === null) {
    const root = mkdtempSync(join(tmpdir(), 'zz-local-data-'));
    writeLocalDataTree(root);
    process.once('exit', () => {
      rmSync(root, { recursive: true, force: true });
    });
    dataRoot = root;
  }
  return dataRoot;
}

let loaded: LoadedRecordsFiles | null = null;

/** The fixture data tree's records files. */
export function localFiles(): LoadedRecordsFiles {
  loaded ??= loadRecordsFiles(localDataRoot());
  return loaded;
}

export function fixtureBody(key: string): RecordsBodyEntry {
  const body = localFiles().bodies?.find((entry) => entry.key === key);
  if (body === undefined) throw new Error(`no fixture body ${key}`);
  return body;
}

export function fixtureClient(slug: string): LegistarClientEntry {
  const client = localFiles().legistarClients?.find((entry) => entry.client === slug);
  if (client === undefined) throw new Error(`no fixture client ${slug}`);
  return client;
}

/** A client input of a fixture client, with an optional snapshot and state. */
export function clientInput(
  slug: string,
  opts: { previous?: ClientSnapshot; state?: ClientInput['state']; body?: Partial<RecordsBodyEntry> } = {},
): ClientInput {
  return {
    client: fixtureClient(slug),
    body: { ...fixtureBody(`legistar:${slug}`), ...opts.body },
    previous: opts.previous ?? EMPTY_SNAPSHOT,
    state: opts.state ?? null,
  };
}

/** A client of another source under a slug of its own, on the fixture city's entries. */
export function otherSourceInput(
  slug: string,
  source: RecordsBodyEntry['source'],
  opts: { previous?: ClientSnapshot; state?: ClientInput['state'] } = {},
): ClientInput {
  const client = fixtureClient('fixture-city');
  const body = fixtureBody('legistar:fixture-city');
  return {
    client: { ...client, client: slug, body: `legistar:${slug}` },
    body: { ...body, key: `legistar:${slug}`, legistar_client: slug, source },
    previous: opts.previous ?? EMPTY_SNAPSHOT,
    state: opts.state ?? null,
  };
}

/** A saved Legistar reply (made-up `zz-` files keep the saved reply's shape). */
export function legistarText(name: string): Promise<string> {
  return readFile(join(LEGISTAR_FIXTURES, name), 'utf8');
}

export async function legistarJson(name: string): Promise<unknown> {
  return JSON.parse(await legistarText(name)) as unknown;
}

export async function civicclerkJson(name: string): Promise<unknown> {
  return JSON.parse(await readFile(join(CIVICCLERK_FIXTURES, name), 'utf8')) as unknown;
}

export function json(body: unknown, status?: number): Answer {
  return status === undefined
    ? { body: JSON.stringify(body), contentType: JSON_TYPE }
    : { body: JSON.stringify(body), contentType: JSON_TYPE, status };
}

/** A run context at `now` whose fetcher answers with `script`, recording every request. */
export function harness(
  script: (url: URL, req: FetchRequest) => Answer | undefined,
  now: string = LOCAL_NOW,
): { ctx: RunContext; fetcher: ScriptFetcher } {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { ctx: s09Context(bucket, fetcher, { now, runId: 'zz-local-run' }), fetcher };
}

/** The request paths a fetcher saw, in order. */
export function paths(fetcher: ScriptFetcher): string[] {
  return fetcher.requests.map((recorded) => new URL(recorded.req.url).pathname);
}

/** A made-up Legistar event row in the reply's shape. */
export function eventRow(
  id: number,
  bodyId: number,
  date: string,
  lastModified = '2025-12-10T10:00:00.5',
): Record<string, unknown> {
  return {
    EventId: id,
    EventBodyId: bodyId,
    EventBodyName: 'Fixture Council',
    EventDate: `${date}T00:00:00`,
    EventTime: '6:00 PM',
    EventComment: null,
    EventLastModifiedUtc: lastModified,
    EventInSiteURL: `https://fixture-city.example.test/meetings/${String(id)}`,
  };
}

/** The Legistar replies of the made-up Seattle meeting, by request path. */
export async function seattleReplies(): Promise<Map<string, unknown>> {
  return new Map<string, unknown>([
    ['/v1/seattle/Events', await legistarJson('zz-seattle-events.json')],
    ['/v1/seattle/Events/6501/EventItems', await legistarJson('zz-seattle-eventitems.json')],
    ['/v1/seattle/EventItems/81002/Votes', []],
    ['/v1/seattle/EventItems/81003/Votes', await legistarJson('zz-seattle-votes-split.json')],
    ['/v1/seattle/EventItems/81004/Votes', await legistarJson('zz-seattle-votes-unanimous.json')],
    ['/v1/seattle/EventItems/81005/Votes', []],
    ['/v1/seattle/Bodies/138/OfficeRecords', await legistarJson('zz-seattle-officerecords.json')],
    ['/v1/seattle/Bodies', await legistarJson('zz-seattle-bodies.json')],
    ['/v1/seattle/Matters/17002/Versions', await legistarJson('zz-seattle-matter-versions.json')],
    ['/v1/seattle/Matters/17002/Texts/33002', await legistarJson('zz-seattle-matter-text.json')],
  ]);
}

/** The Legistar replies of the made-up Ann Arbor meeting (event 7701 of body 1). */
export async function a2govReplies(): Promise<Map<string, unknown>> {
  const votes = (await legistarJson('zz-a2gov-votes.json')) as Record<string, unknown>;
  const replies = new Map<string, unknown>([
    ['/v1/a2gov/Events', [eventRow(7701, 1, '2025-12-01')]],
    ['/v1/a2gov/Events/7701/EventItems', await legistarJson('zz-a2gov-eventitems.json')],
    ['/v1/a2gov/Bodies/1/OfficeRecords', []],
  ]);
  for (const [item, rows] of Object.entries(votes)) {
    replies.set(`/v1/a2gov/EventItems/${item}/Votes`, rows);
  }
  return replies;
}

/** The Legistar replies of the made-up Emeryville meeting (event 5301 of body 1). */
export async function emeryvilleReplies(): Promise<Map<string, unknown>> {
  return new Map<string, unknown>([
    ['/v1/emeryville/Events', [eventRow(5301, 1, '2025-12-03')]],
    ['/v1/emeryville/Events/5301/EventItems', await legistarJson('zz-emeryville-eventitems.json')],
    ['/v1/emeryville/EventItems/61001/Votes', await legistarJson('zz-emeryville-votes.json')],
    ['/v1/emeryville/Bodies/1/OfficeRecords', []],
  ]);
}

/** A script answering each path from `replies`; any other path is a 404. */
export function fromReplies(replies: ReadonlyMap<string, unknown>) {
  return (url: URL): Answer | undefined => {
    const reply = replies.get(url.pathname);
    return reply === undefined ? undefined : json(reply);
  };
}

// --- made-up snapshot rows of the fixture city ---

const FETCHED_AT = '2025-12-20T12:00:00.000Z';

export function itemFixture(
  itemId: string,
  over: Partial<LocalSourceItemRow> = {},
): LocalSourceItemRow {
  return {
    client: 'fixture-city',
    source: 'legistar',
    item_id: itemId,
    event_id: '900',
    event_date: '2025-12-02',
    body_id: '1',
    action_name: 'Passed',
    passed: true,
    result_text: 'Pass',
    matter_id: '500',
    matter_file: 'Fixture 500',
    matter_title: 'Fixture matter 500',
    matter_version: '1',
    agenda_number: null,
    event_url: 'https://fixture-city.example.test/meetings/900',
    last_modified: null,
    fetched_at: FETCHED_AT,
    ...over,
  };
}

/** One vote row per value, as given, of members `Fixture Member <n>`. */
export function votesFixture(itemId: string, values: readonly string[]): LocalSourceVoteRow[] {
  return values.map((value, i) => ({
    client: 'fixture-city',
    item_id: itemId,
    person_id: String(i + 1),
    person_name: `Fixture Member ${String(i + 1)}`,
    value,
  }));
}

/** `yes` In Favor and `no` Opposed rows. */
export function tally(itemId: string, yes: number, no: number): LocalSourceVoteRow[] {
  return votesFixture(itemId, [
    ...Array.from({ length: yes }, () => 'In Favor'),
    ...Array.from({ length: no }, () => 'Opposed'),
  ]);
}

export function matterFixture(
  matterId: string,
  version: string | null,
  sha: string | null,
  chars: number | null,
): LocalSourceMatterRow {
  return {
    client: 'fixture-city',
    matter_id: matterId,
    version,
    full_text_sha256: sha,
    full_text_chars: chars,
    source_url: `https://fixture-city.example.test/matters/${matterId}`,
    fetched_at: FETCHED_AT,
  };
}

export function snapshotOf(
  items: readonly LocalSourceItemRow[],
  votes: readonly LocalSourceVoteRow[],
  matters: readonly LocalSourceMatterRow[] = [],
): ClientSnapshot {
  return { items, votes, matters };
}
