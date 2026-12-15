// Helpers for the local stage's own tests: a fixture repository root (the local data tree with the
// fixture earlier-office file), the fixture people as a published full bundle, the made-up
// fixture-city meeting in Legistar's reply shape, a run context over a scripted fetcher on a
// bucket the test keeps across runs, and the client state a test starts from. Fixture names,
// keys and hosts only.
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { captureLogger } from '../../../testing/capture-log.ts';
import { loadRecordsFiles } from '../../../lib/data-files-records.ts';
import type { LoadedRecordsFiles } from '../../../lib/data-files.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { FetchRequest } from '../../../lib/fetch/types.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { s09Context, scriptFetcher } from '../../../__fixtures__/s09/zz-s09.ts';
import type { Answer, ScriptFetcher } from '../../../__fixtures__/s09/zz-s09.ts';
import { publishFullBundle } from '../../build-testing.ts';
import type { ClientState } from '../../local-client.ts';
import { writeClientsState } from '../../local-state.ts';
import { LOCAL_FIXTURES, LOCAL_NOW, eventRow, writeLocalDataTree } from './zz-local.ts';

/** `openstates:ocd-person/...000<n>`: Fixture Member n. */
export function person(n: number): string {
  return `openstates:ocd-person/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** A fixture repository root with the earlier-office file; without the ZZ alias table when asked. */
export function stageRoot(opts: { aliases?: boolean } = {}): { root: string; files: () => LoadedRecordsFiles } {
  const root = mkdtempSync(join(tmpdir(), 'zz-local-stage-'));
  writeLocalDataTree(root);
  copyFileSync(
    join(LOCAL_FIXTURES, 'zz-prior-office.yaml'),
    join(root, 'data', 'records', 'prior-office.yaml'),
  );
  if (opts.aliases === false) {
    rmSync(join(root, 'data', 'records', 'aliases', 'ZZ.yaml'));
  }
  process.once('exit', () => {
    rmSync(root, { recursive: true, force: true });
  });
  return { root, files: () => loadRecordsFiles(root) };
}

/** Adds the ZZ alias table to a root made without it. */
export function addAliases(root: string): void {
  copyFileSync(
    join(LOCAL_FIXTURES, 'zz-aliases-ZZ.yaml'),
    join(root, 'data', 'records', 'aliases', 'ZZ.yaml'),
  );
}

/**
 * The fixture people: Fixture Members 1 to 5 hold council seats of the fixture city
 * (`census:999004`), 6 a state seat of ZZ (with a reviewed earlier-office link to the city's
 * council), 7 a council seat of another fixture city of ZZ.
 */
export async function publishLocalPeople(bucket: DataBucket): Promise<void> {
  const people: Record<string, unknown>[] = [];
  const offices: Record<string, unknown>[] = [];
  const officeholders: Record<string, unknown>[] = [];
  const add = (n: number, office: string, type: string, jurisdiction: string) => {
    people.push({
      source_key: person(n),
      name: `Fixture Member ${String(n)}`,
      last_name: 'Member',
      party: null,
      website: null,
    });
    offices.push({ source_key: office, office_type_id: type, jurisdiction_key: jurisdiction });
    officeholders.push({
      source_key: `${office}|${person(n)}`,
      office_key: office,
      person_key: person(n),
      since: '2024-01-02',
      until: null,
    });
  };
  for (const n of [1, 2, 3, 4, 5]) {
    add(n, `fixture-city-council-${String(n)}`, 'city-council', 'census:999004');
  }
  add(6, 'zz-house-1', 'state-house', 'state:ZZ');
  add(7, 'other-city-council-1', 'city-council', 'census:999005');
  await publishFullBundle(bucket, { people, offices, officeholders });
}

/** A Legistar event item of the fixture city's meeting 900. */
function itemRow(
  id: number,
  action: string,
  matter: number,
  lastModified = '2025-12-03T17:41:09.12',
): Record<string, unknown> {
  return {
    EventItemId: id,
    EventItemEventId: 900,
    EventItemAgendaNumber: String(id - 9000),
    EventItemVersion: '1',
    EventItemActionName: action,
    EventItemPassedFlag: 1,
    EventItemPassedFlagName: 'Pass',
    EventItemTitle: `Fixture matter ${String(matter)}`,
    EventItemLastModifiedUtc: lastModified,
    EventItemMatterId: matter,
    EventItemMatterFile: `Fixture ${String(matter)}`,
    EventItemMatterName: `Fixture matter ${String(matter)}`,
  };
}

/** One Legistar vote row of item `item` by Fixture Member `n`. */
function voteRow(item: number, n: number, value: string): Record<string, unknown> {
  return {
    VoteId: item * 100 + n,
    VotePersonId: 900 + n,
    VotePersonName: `Fixture Member ${String(n)}`,
    VoteValueName: value,
    VoteEventItemId: item,
  };
}

/** The made-up text of matter 500 at version 1. */
export const MATTER_500_TEXT = 'Fixture text of matter 500.';

/**
 * The fixture city's meeting 900 of 2025-12-02 (body 1): item 9001 `Passed` on matter 500, 5 to 2
 * with Fixture Members 1 to 7; item 9002 `Referred` on matter 501, 3 to 0; the matter's text.
 */
export function fixtureCityReplies(lastModified = '2025-12-10T10:00:00.5'): Map<string, unknown> {
  const split: [number, string][] = [
    [1, 'In Favor'],
    [2, 'In Favor'],
    [3, 'In Favor'],
    [4, 'In Favor'],
    [5, 'Opposed'],
    [6, 'In Favor'],
    [7, 'Opposed'],
  ];
  return new Map<string, unknown>([
    ['/v1/fixture-city/Events', [eventRow(900, 1, '2025-12-02', lastModified)]],
    [
      '/v1/fixture-city/Events/900/EventItems',
      [itemRow(9001, 'Passed', 500), itemRow(9002, 'Referred', 501)],
    ],
    ['/v1/fixture-city/EventItems/9001/Votes', split.map(([n, value]) => voteRow(9001, n, value))],
    [
      '/v1/fixture-city/EventItems/9002/Votes',
      [1, 2, 3].map((n) => voteRow(9002, n, 'In Favor')),
    ],
    ['/v1/fixture-city/Bodies/1/OfficeRecords', []],
    ['/v1/fixture-city/Matters/500/Versions', [{ Key: '5001', Value: '1' }]],
    [
      '/v1/fixture-city/Matters/500/Texts/5001',
      { MatterTextId: 5001, MatterTextVersion: '1', MatterTextPlain: MATTER_500_TEXT },
    ],
  ]);
}

/** A client's state with its main body known and its backfill done, as of `processedOn`. */
export function readyState(mainBodyId: string, processedOn: string | null = null): ClientState {
  return {
    main_body_id: mainBodyId,
    had_events: processedOn !== null,
    last_event_on: null,
    processed_on: processedOn,
    backfill_before: '2025-01-01',
    backfill_done: true,
    head_marks: [],
  };
}

export type StageHarness = {
  readonly ctx: RunContext;
  readonly fetcher: ScriptFetcher;
  readonly lines: ReturnType<typeof captureLogger>['lines'];
};

/** A run context on `bucket` at `now` whose fetcher answers with `script` and whose log is kept. */
export function stageHarness(
  bucket: DataBucket,
  script: (url: URL, req: FetchRequest) => Answer | undefined,
  now: string = LOCAL_NOW,
): StageHarness {
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  const { log, lines } = captureLogger();
  return { ctx: { ...s09Context(bucket, fetcher, { now, runId: 'zz-local-stage' }), log }, fetcher, lines };
}

/** Writes the client state a test starts from. */
export async function seedClients(
  ctx: RunContext,
  clients: Readonly<Record<string, ClientState>>,
): Promise<void> {
  await writeClientsState(ctx, { version: 1, clients: { ...clients } });
}
