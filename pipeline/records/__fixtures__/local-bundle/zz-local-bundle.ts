// Helpers for the local bodies inside `records-build` and `records-bundle`: a fixture repository
// root holding the local data tree with fixture-city's action-table cases (copies of the reader's
// saved replies with their sidecars), the local stage's first run of the fixture city, the build
// inputs of the fixture city alone, and stored `T` findings. Fixture names, keys and hosts only.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataBucket } from '../../../lib/bucket.ts';
import { loadRecordsFiles } from '../../../lib/data-files-records.ts';
import type { RecordsBodyEntry } from '../../../lib/data-files-records.ts';
import type { LoadedRecordsFiles } from '../../../lib/data-files.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { repoRoot } from '../../../lib/paths.ts';
import { writeSavedSample } from '../../../testing/saved-sample.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { Answer } from '../../../__fixtures__/s09/zz-s09.ts';
import type { RecordsBuildInputs } from '../../build-inputs.ts';
import { fixtureInputs } from '../../build-testing.ts';
import { TagFindingsSchema } from '../../label-collect.ts';
import type { TagFindings } from '../../label-collect.ts';
import { labelFindingsKey } from '../../label-queue.ts';
import { readLocalOutput, runRecordsLocal } from '../../local.ts';
import type { LocalOutput } from '../../local.ts';
import {
  JSON_TYPE,
  LOCAL_FIXTURES,
  fromReplies,
  legistarText,
  writeLocalDataTree,
} from '../local/zz-local.ts';
import {
  fixtureCityReplies,
  publishLocalPeople,
  readyState,
  seedClients,
  stageHarness,
} from '../local/zz-local-stage.ts';

export const CITY = 'legistar:fixture-city';
const LEGISTAR_SAVED = join(repoRoot(), 'pipeline', 'sources', '__fixtures__', 'legistar');
const CASE = 'legistar_fixture-city_81003';
const UNANIMOUS = 'legistar_fixture-city_81004';

/** The expected rows of fixture-city's two cases, as the action table decides them. */
export const LOCAL_EXPECTED = [
  '- roll_call: legistar:fixture-city:81003',
  '  kind: passage',
  '  yes_relation: for_measure',
  '  not_counted_reason: null',
  '- roll_call: legistar:fixture-city:81004',
  '  kind: unknown',
  '  yes_relation: none',
  '  not_counted_reason: motion_kind',
  '',
].join('\n');

/** The same rows with one kind wrong, so the client's fixtures fail. */
export const LOCAL_EXPECTED_WRONG = LOCAL_EXPECTED.replace(
  '  kind: unknown\n  yes_relation: none',
  '  kind: passage\n  yes_relation: none',
);

/** A copy of a reader fixture, unchanged, with the sidecar a capture writes beside it. */
async function savedCopy(from: string, to: string): Promise<void> {
  const bytes = await readFile(join(LEGISTAR_SAVED, from));
  await writeSavedSample(to, new Uint8Array(bytes), {
    url: 'https://webapi.legistar.com/v1/fixture-city/Events',
    fetchedAt: '2025-12-20T12:00:00.000Z',
    contentType: 'application/json; charset=utf-8',
  });
}

/** The folder of fixture-city's action-table cases under a repository root. */
export function cityFixtureDir(root: string): string {
  return join(root, 'data', 'records', 'motion-rules', '__fixtures__', 'legistar_fixture-city');
}

/** Writes fixture-city's two cases and, unless null, `expected.yaml` under `root`. */
export async function writeCityActionFixtures(
  root: string,
  expected: string | null,
): Promise<void> {
  const dir = cityFixtureDir(root);
  mkdirSync(dir, { recursive: true });
  for (const name of [CASE, UNANIMOUS]) {
    await savedCopy('zz-seattle-eventitems.json', join(dir, `${name}.items.json`));
    await savedCopy('zz-seattle-events.json', join(dir, `${name}.event.json`));
  }
  await savedCopy('zz-seattle-votes-split.json', join(dir, `${CASE}.votes.json`));
  await savedCopy('zz-seattle-votes-unanimous.json', join(dir, `${UNANIMOUS}.votes.json`));
  if (expected !== null) writeFileSync(join(dir, 'expected.yaml'), expected);
}

/**
 * A fixture repository root: the local data tree, the fixture earlier-office file, and, unless
 * `fixtures` is `none`, fixture-city's action-table cases (passing, or failing when `wrong`).
 */
export async function cityRoot(
  fixtures: 'pass' | 'wrong' | 'none' = 'pass',
): Promise<{ root: string; files: LoadedRecordsFiles }> {
  const root = mkdtempSync(join(tmpdir(), 'zz-local-build-'));
  process.once('exit', () => {
    rmSync(root, { recursive: true, force: true });
  });
  writeLocalDataTree(root);
  copyFileSync(
    join(LOCAL_FIXTURES, 'zz-prior-office.yaml'),
    join(root, 'data', 'records', 'prior-office.yaml'),
  );
  if (fixtures !== 'none') {
    await writeCityActionFixtures(root, fixtures === 'pass' ? LOCAL_EXPECTED : LOCAL_EXPECTED_WRONG);
  }
  return { root, files: loadRecordsFiles(root) };
}

/** The fixture city's body entry of a loaded data tree. */
export function cityBody(files: LoadedRecordsFiles): RecordsBodyEntry {
  const body = files.bodies?.find((entry) => entry.key === CITY);
  if (body === undefined) throw new Error('no fixture-city body');
  return body;
}

/** The answer the fixture errors file gives a Legistar 502. */
export async function badGateway(): Promise<Answer> {
  const errors = JSON.parse(await legistarText('zz-errors.json')) as Record<
    string,
    { status: number; body: string }
  >;
  const error = errors['bad_gateway'];
  if (error === undefined) throw new Error('no fixture error bad_gateway');
  return { body: error.body, contentType: JSON_TYPE, status: error.status };
}

/**
 * The local stage's first run of the fixture city at `now` on `bucket` (a new memory bucket by
 * default), with the fixture people published; or, with `failing`, a run whose every request is
 * answered 502.
 */
export async function cityLocalRun(
  files: LoadedRecordsFiles,
  opts: { bucket?: DataBucket; now?: string; failing?: boolean } = {},
): Promise<{ bucket: DataBucket; ctx: RunContext; output: LocalOutput }> {
  const bucket = opts.bucket ?? createMemoryBucket();
  const failure = opts.failing === true ? await badGateway() : null;
  const h = stageHarness(
    bucket,
    failure === null ? fromReplies(fixtureCityReplies()) : () => failure,
    opts.now,
  );
  if (opts.bucket === undefined) {
    await publishLocalPeople(bucket);
    await seedClients(h.ctx, { 'fixture-city': readyState('1') });
  }
  await runRecordsLocal(h.ctx, { states: ['ZZ'], files });
  const output = await readLocalOutput(h.ctx, 'ZZ');
  if (output === null) throw new Error('the local stage wrote no output');
  return { bucket, ctx: h.ctx, output };
}

/** The repository's records inputs with the fixture city as the only body, read from `root`. */
export async function cityBuildInputs(
  root: string,
  files: LoadedRecordsFiles,
  over: Partial<RecordsBuildInputs> = {},
): Promise<RecordsBuildInputs> {
  return fixtureInputs({ bodies: [cityBody(files)], fixtureRoot: root, audits: new Map(), ...over });
}

/** Stores `T` findings of a tag document where collect writes them. */
export async function putTagFindings(
  bucket: DataBucket,
  input: {
    readonly versionKey: string;
    readonly textSha256: string;
    readonly tags: readonly { readonly issue: string; readonly quote: string }[];
    readonly stop?: TagFindings['stop'];
  },
): Promise<void> {
  await bucket.putJson(
    labelFindingsKey(input.textSha256, 'T'),
    {
      kind: 'tag_only',
      version_key: input.versionKey,
      text_sha256: input.textSha256,
      model: 'fixture-model',
      stop: input.stop ?? 'end_turn',
      tags: input.tags.map((tag) => ({ ...tag })),
      dropped: { ungrounded: 0, title_only: 0, too_long: 0, duplicate_issue: 0 },
    },
    TagFindingsSchema,
  );
}
