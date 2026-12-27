// The writer from end to end, on rows that would each have stopped the edition for the country.
import { rm } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import {
  BElectorContestSchema,
  BFilingSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BundleManifestSchema,
  filingsReadOf,
  partsBehindOf,
} from '@citizenrun/shared';
import type { BFiling, BundleManifest } from '@citizenrun/shared';
import { afterAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { runFilings } from '../filings/run.ts';
import { readPublished, rowsSha256 } from '../filings/state-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { fakeAdapter, filingsRunContext, fixtureParsedFiling } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readAcceptedEdition, readFallbackHistory, splitEditionByState } from './fallback.ts';
import { accept, changeEdition } from './testing/editions.ts';
import { person } from './testing/rows.ts';
import {
  rewriteStageOutput,
  writeZzNationOutputs,
  writeZzStageOutputs,
  zzBundleDeps,
  zzContext,
  zzTemplatesDir,
} from './testing/zz-outputs.ts';
import { runBundle } from './writer.ts';
import type { BundleDeps } from './writer.ts';

type Rows = Record<string, unknown>[];

const REVISION = 9;
const RUN = { kind: 'full', dryRun: false, states: [] } as const;
const SENATOR = 'bioguide:Z000001';
const FORMER = 'fixture:former';
const CHIEF = 'president-of-the-united-states';
const FIRST = '2026-11-26T16:00:00.000Z';
const NEXT = '2026-11-26T17:00:00.000Z';
const FIRST_EDITION = '20261126T160000Z-full';
const NEXT_EDITION = '20261126T170000Z-full';
const NO_DAY = '2027-02-31';

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** The ZZ and nation outputs, with a list of filings of each name given. */
async function setup(
  names: readonly string[] = [],
): Promise<{ bucket: DataBucket; deps: BundleDeps }> {
  const bucket = createMemoryBucket();
  await writeZzStageOutputs(bucket);
  await writeZzNationOutputs(bucket);
  const loader = {
    schema_version: 1,
    schema_revision: REVISION,
    updated_at: '2026-11-26T14:00:00.000Z',
  };
  await bucket.putBytes(
    bucketKeys.loaderInfo(),
    Buffer.from(JSON.stringify(loader)),
    'application/json',
  );
  const templatesDir = await zzTemplatesDir();
  tempDirs.push(templatesDir);
  if (names.length > 0) await readList(bucket, '2026-11-26T15:00:00.000Z', names);
  const deps = zzBundleDeps(templatesDir, {
    writerRevision: REVISION,
    filingAdapters: [{ id: 'zz-alpha', state: 'ZZ' }],
  });
  return { bucket, deps };
}

/** A filings run of a list, by hand and unpublished; a name in capitals has an election day that is none. */
async function readList(
  bucket: DataBucket,
  at: string,
  names: readonly string[],
  id = 'zz-alpha',
  outcome = 'full',
): Promise<void> {
  const adapter = fakeAdapter({
    id,
    state: 'ZZ',
    class: 'single_file',
    conditional: true,
    bodies: [Buffer.from(names.join('\n'))],
    rows: () => ({
      rows: names.map((name) =>
        fixtureParsedFiling({
          name,
          ...(name === name.toUpperCase() ? { election_date: NO_DAY } : {}),
        }),
      ),
      errors: 0,
      partyLabels: [],
      statusLabels: [],
    }),
  });
  const result = await runFilings(filingsRunContext({ bucket, now: at }), {
    sources: [id],
    states: null,
    fromArchive: false,
    dryRun: false,
    adapters: [adapter],
    writerRevision: 2,
  });
  expect(result.outcomes.map((each) => each.outcome)).toEqual([outcome]);
}

let runs = 0;

async function context(bucket: DataBucket, at: string): Promise<RunContext> {
  runs += 1;
  return zzContext(bucket, new Date(at), `zz-bad-rows-${String(runs)}`);
}

async function rowsOf<T>(
  bucket: DataBucket,
  version: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, `${name}.ndjson.gz`));
  return gunzipSync(bytes ?? new Uint8Array())
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => schema.parse(JSON.parse(line)));
}

async function manifestOf(bucket: DataBucket, version: string): Promise<BundleManifest> {
  const manifest = await bucket.getJson(
    bucketKeys.bundleFile(version, 'manifest.json'),
    BundleManifestSchema,
  );
  if (manifest === null) expect.fail(`no manifest of ${version}`);
  return manifest;
}

const renamed = (name: string) => (rows: Rows) =>
  rows.map((row) => (row['source_key'] === SENATOR ? { ...row, name } : row));

/** Gives a ZZ person the nation's first seat too; `name` is the name in the nation's own row. */
async function withNationalSeat(bucket: DataBucket, name: string): Promise<void> {
  const ctx = await context(bucket, FIRST);
  let own: Record<string, unknown> | undefined;
  await rewriteStageOutput(ctx, 's02-known', 'ZZ', {
    people: (rows) => {
      own = rows.find((row) => row['source_key'] === SENATOR);
      return rows;
    },
  });
  if (own === undefined) expect.fail('no such person');
  const person = { ...own, name };
  await rewriteStageOutput(ctx, 's02-known', 'US', {
    people: (rows) => [...rows, person],
    officeholders: (rows) =>
      rows.map((row) =>
        row['office_key'] === CHIEF
          ? { ...row, source_key: `${CHIEF}|${SENATOR}|`, person_key: SENATOR }
          : row,
      ),
  });
}

describe('a person of a state who also holds a national office', () => {
  it("keeps both seats by the nation's row when the state's row is left out", async () => {
    const { bucket, deps } = await setup();
    await withNationalSeat(bucket, 'Fixture Sound');
    const ctx = await context(bucket, FIRST);
    const bad = renamed('Fixture 123 Main Street');
    await rewriteStageOutput(ctx, 's02-known', 'ZZ', { people: bad });
    await rewriteStageOutput(ctx, 's09-people', 'ZZ', { people: bad });
    expect(await runBundle(ctx, RUN, deps)).toMatchObject({ status: 'published' });
    const people = await rowsOf(bucket, FIRST_EDITION, 'people', BPersonSchema);
    expect(people.filter((row) => row.source_key === SENATOR).map((row) => row.name)).toEqual([
      'Fixture Sound',
    ]);
    const seats = await rowsOf(bucket, FIRST_EDITION, 'officeholders', BOfficeholderSchema);
    const own = seats.filter((row) => row.person_key === SENATOR).map((row) => row.office_key);
    expect(own).toContain(CHIEF);
    expect(own.length).toBeGreaterThan(1);
  }, 60_000);

  it('goes from both when neither row is sound, and the edition is written', async () => {
    const { bucket, deps } = await setup();
    await withNationalSeat(bucket, 'Fixture PO Box 12');
    const ctx = await context(bucket, FIRST);
    const bad = renamed('Fixture 123 Main Street');
    await rewriteStageOutput(ctx, 's02-known', 'ZZ', { people: bad });
    await rewriteStageOutput(ctx, 's09-people', 'ZZ', { people: bad });
    expect(await runBundle(ctx, RUN, deps)).toMatchObject({ status: 'published' });
    const people = await rowsOf(bucket, FIRST_EDITION, 'people', BPersonSchema);
    const seats = await rowsOf(bucket, FIRST_EDITION, 'officeholders', BOfficeholderSchema);
    expect(JSON.stringify([people, seats])).not.toContain(SENATOR);
    expect(seats.length).toBeGreaterThan(0);
  }, 60_000);
});

/** The writer's options with which ZZ fails and falls back to the edition `version`. */
async function fallingBack(
  bucket: DataBucket,
  deps: BundleDeps,
  version: string,
): Promise<BundleDeps> {
  const checked = await accept(bucket, version);
  // Another file hash with the same rows makes the calendar stale, and its recovery fails.
  await rewriteStageOutput(await context(bucket, NEXT), 's02-known', 'ZZ', {
    office_refs: (rows) => rows.reverse(),
  });
  return {
    ...deps,
    runStage: () => Promise.resolve({ failedChecks: ['stage_error'] }),
    clock: () => new Date(checked),
  };
}

describe('a state that falls back to its last accepted edition', () => {
  it('gets the rows of that edition with nothing personal in them, and what named a row left out goes', async () => {
    const { bucket, deps } = await setup(['Fixture Alpha One', 'Fixture Alpha Two']);
    await runBundle(await context(bucket, FIRST), RUN, deps);
    const holders = await rowsOf(bucket, FIRST_EDITION, 'officeholders', BOfficeholderSchema);
    const kept = holders.find(
      (row) => row.person_key !== SENATOR && !row.office_key.endsWith('of-the-united-states'),
    );
    if (kept === undefined) expect.fail('no other holder');
    const filings = await rowsOf(bucket, FIRST_EDITION, 'filings', BFilingSchema);
    const [bad, good] = filings;
    if (bad === undefined || good === undefined) expect.fail('no filings');
    await changeEdition(bucket, FIRST_EDITION, {
      // One person the fresh rows have too, and one they no longer have.
      people: (rows) => [
        ...renamed('Fixture PO Box 12')(rows),
        { ...rows[0], source_key: FORMER, name: 'Fixture PO Box 12' },
      ],
      officeholders: (rows) =>
        [...rows, { ...kept, source_key: `${kept.office_key}|${FORMER}|`, person_key: FORMER }].map(
          (row: Record<string, unknown>) =>
            row['source_key'] === kept.source_key
              ? {
                  ...row,
                  field_meta: {
                    person: {
                      source_url: 'https://example.test/seat',
                      quote: 'Write to fixture@example.test',
                      confidence: 'high',
                      checked_at: '2026-11-20T00:00:00.000Z',
                    },
                  },
                }
              : row,
        ),
      filings: (rows) =>
        rows.map((row) =>
          row['source_key'] === bad.source_key
            ? { ...row, raw: { ...bad.raw, office_text: 'Call 919-555-0100' } }
            : row,
        ),
    });
    const { lines, log } = captureLogger();
    const failing = await fallingBack(bucket, deps, FIRST_EDITION);
    const ctx = { ...(await context(bucket, NEXT)), log };
    expect(await runBundle(ctx, RUN, failing)).toMatchObject({
      status: 'published',
      fullVersion: NEXT_EDITION,
    });
    const manifest = await manifestOf(bucket, NEXT_EDITION);
    expect(manifest.checks.map((check) => check.name)).toContain('state_fallback:ZZ');
    const people = await rowsOf(bucket, NEXT_EDITION, 'people', BPersonSchema);
    const seats = await rowsOf(bucket, NEXT_EDITION, 'officeholders', BOfficeholderSchema);
    expect(JSON.stringify([people, seats])).not.toContain(FORMER);
    const names = people.filter((row) => row.source_key === SENATOR).map((row) => row.name);
    expect(names).toHaveLength(1);
    expect(names[0]).not.toContain('PO Box');
    expect(seats.some((row) => row.person_key === SENATOR)).toBe(true);
    const proof = seats.find((row) => row.source_key === kept.source_key)?.field_meta.person;
    expect(proof).toMatchObject({ quote: null, confidence: 'low' });
    const written = await rowsOf(bucket, NEXT_EDITION, 'filings', BFilingSchema);
    expect(written.map((row) => row.source_key)).toEqual([good.source_key]);
    for (const secret of ['PO Box 12', 'fixture@example.test', '919-555-0100']) {
      expect(lines.some((line) => line.raw.includes(secret))).toBe(false);
    }
  }, 60_000);

  it('has each row that lost a value named in the log, of the fresh rows and of the older ones', async () => {
    const { bucket, deps } = await setup();
    const secret = 'https://example.test/call/919-555-0100';
    let key = '';
    const undated = (rows: Rows) =>
      rows.map((row) => {
        key ||= String(row['source_key']);
        return row['source_key'] === key ? { ...row, since: NO_DAY } : row;
      });
    const logOf = async (at: string, by: BundleDeps) => {
      const { lines, log } = captureLogger();
      const ctx = { ...(await context(bucket, at)), log };
      for (const stage of ['s02-known', 's09-people'] as const) {
        await rewriteStageOutput(ctx, stage, 'ZZ', { officeholders: undated });
      }
      expect(await runBundle(ctx, RUN, by)).toMatchObject({ status: 'published' });
      const raw = lines.map((line) => line.raw);
      expect(raw.join('\n')).not.toContain('919-555');
      return raw.filter((line) => line.includes('bundle.value_cleared'));
    };
    const fresh = await logOf(FIRST, deps);
    expect(fresh).toHaveLength(1);
    // The logger masks a long office slug; the holder's part of the key stays.
    expect(fresh[0]).toContain(key.slice(key.indexOf('|')));
    expect(fresh[0]).toContain('day that does not exist');
    await changeEdition(bucket, FIRST_EDITION, {
      people: (rows) =>
        rows.map((row) => (row['source_key'] === SENATOR ? { ...row, website: secret } : row)),
    });
    const both = await logOf(NEXT, await fallingBack(bucket, deps, FIRST_EDITION));
    expect(both).toHaveLength(2);
    expect(both[1]).toContain('website with personal data');
  }, 60_000);

  it('keeps a holder for sixty days after the term, then only the person, unless the row says how it ended', async () => {
    const { bucket, deps } = await setup();
    await runBundle(await context(bucket, FIRST), RUN, deps);
    const own = (await rowsOf(bucket, FIRST_EDITION, 'officeholders', BOfficeholderSchema)).filter(
      (row) => !row.office_key.endsWith('of-the-united-states'),
    );
    const base = own.find((row) => row.person_key === SENATOR);
    if (base === undefined) expect.fail('no such holder');
    const seats: Record<string, Partial<Record<'term_end' | 'until', string>>> = {
      last: { term_end: '2026-11-26' }, // the last day in office
      held: { term_end: '2026-09-27' },
      ended: { term_end: '2026-09-26' },
      left: { term_end: '2026-09-26', until: '2026-09-20' },
    };
    const label = (name: string) => `Fixture ${name}`;
    // Each has this seat and no other.
    const key = (name: string) => `fixture:${name}`;
    await changeEdition(bucket, FIRST_EDITION, {
      people: (rows) => [
        ...rows,
        ...Object.keys(seats).map((name) => ({
          ...person(key(name), { slug: `fixture-${name}-00000001` }),
        })),
      ],
      officeholders: (rows) => [
        ...rows,
        ...Object.entries(seats).map(([name, days]) => ({
          ...base,
          ...days,
          term_ended_on: null,
          field_meta: {},
          source_key: `${base.office_key}|${key(name)}|${label(name)}`,
          person_key: key(name),
          seat_label: label(name),
        })),
      ],
    });
    const failing = await fallingBack(bucket, deps, FIRST_EDITION);
    expect(await runBundle(await context(bucket, NEXT), RUN, failing)).toMatchObject({
      status: 'published',
    });
    const after = await rowsOf(bucket, NEXT_EDITION, 'officeholders', BOfficeholderSchema);
    const labels = after.map((row) => row.seat_label).filter((name) => name?.startsWith('Fixture'));
    expect(labels.sort()).toEqual([label('held'), label('last'), label('left')]);
    const { checks } = await manifestOf(bucket, NEXT_EDITION);
    expect(checks.find((check) => check.name === 'rows_cut')?.detail).toContain(
      'officeholders holder long past the end of the term: 1',
    );
    const people = await rowsOf(bucket, NEXT_EDITION, 'people', BPersonSchema);
    const theirs = people.map((row) => row.source_key).filter((own) => own.startsWith('fixture:'));
    expect(theirs).toEqual(expect.arrayContaining(Object.keys(seats).map(key)));
    // The next night, built on this edition, has them by the list of the state.
    expect((await readFallbackHistory(bucket)).states['ZZ']?.people).toEqual([key('ended')]);
    await accept(bucket, NEXT_EDITION);
    const next = await context(bucket, '2026-11-27T17:00:00.000Z');
    expect(await runBundle(next, RUN, failing)).toMatchObject({ status: 'published' });
    const later = await rowsOf(bucket, '20261127T170000Z-full', 'people', BPersonSchema);
    expect(later.map((row) => row.source_key)).toContain(key('ended'));
  }, 60_000);

  it('raises the alarm on the third day, although a night had no edition, and forgets it once the loader has a fresh one', async () => {
    const { bucket, deps } = await setup();
    await runBundle(await context(bucket, FIRST), RUN, deps);
    const failing = await fallingBack(bucket, deps, FIRST_EDITION);
    const on = async (day: string, by: BundleDeps) => {
      const { lines, log } = captureLogger();
      const ctx = { ...(await context(bucket, `${day}T17:00:00.000Z`)), log };
      expect(await runBundle(ctx, RUN, by)).toMatchObject({ status: 'published' });
      const { checks } = await manifestOf(bucket, `${day.replaceAll('-', '')}T170000Z-full`);
      const alarmed = lines.some(
        (line) => line.parsed.event === 'bundle.state_fallback_streak_alarm',
      );
      return { behind: partsBehindOf(checks), alarmed };
    };
    expect(await on('2026-11-26', failing)).toEqual({ behind: {}, alarmed: false });
    expect(await on('2026-11-28', failing)).toEqual({ behind: { ZZ: 3 }, alarmed: true });
    const { runStage } = deps;
    expect(await on('2026-11-29', { ...failing, runStage })).toEqual({
      behind: {},
      alarmed: false,
    });
    // The loader refuses that edition, and the app keeps the older rows: the days run on.
    expect((await readFallbackHistory(bucket)).states).toMatchObject({
      ZZ: { first_day: '2026-11-26', fresh_in: '20261129T170000Z-full' },
    });
    const again = await fallingBack(bucket, deps, FIRST_EDITION);
    expect(await on('2026-11-30', again)).toEqual({ behind: { ZZ: 5 }, alarmed: true });
    // It takes the next fresh one.
    expect(await on('2026-12-01', { ...failing, runStage })).toMatchObject({ behind: {} });
    await accept(bucket, '20261201T170000Z-full');
    expect(await on('2026-12-02', { ...failing, runStage })).toMatchObject({ behind: {} });
    expect((await readFallbackHistory(bucket)).states).toEqual({});
  }, 120_000);

  it('reads no row of another state from the older edition, and every person without a seat', async () => {
    const { bucket, deps } = await setup(['Fixture Alpha One']);
    await runBundle(await context(bucket, FIRST), RUN, deps);
    await changeEdition(bucket, FIRST_EDITION, {
      people: (rows) => [
        ...rows,
        { ...person('fixture:seatless', { slug: 'fixture-seatless-00000001' }) },
      ],
    });
    const readOf = async (state: string) => {
      const loaded = await readAcceptedEdition({ bucket }, FIRST_EDITION, new Set([state]));
      if (!loaded.ok) expect.fail(loaded.reason);
      const { rows, filings } = loaded.edition;
      const other = new Set(
        [...splitEditionByState(rows).values()].flatMap((by) => [...by.keys()]),
      );
      expect(rows.people.map((row) => row.source_key)).toContain('fixture:seatless');
      return { states: [...other], holders: rows.officeholders.length, filings: filings.length };
    };
    const own = await readOf('ZZ');
    const nation = await readOf('US');
    expect(own).toMatchObject({ states: ['ZZ'], filings: 1 });
    expect(nation).toMatchObject({ states: ['US'], filings: 0 });
    const all = await rowsOf(bucket, FIRST_EDITION, 'officeholders', BOfficeholderSchema);
    expect(own.holders).toBeGreaterThan(0);
    expect(nation.holders).toBeGreaterThan(0);
    expect(own.holders + nation.holders).toBe(all.length);
  }, 60_000);

  it('falls back a second night to an edition that had already fallen back, with the same rows', async () => {
    const { bucket, deps } = await setup(['Fixture Alpha One']);
    await runBundle(await context(bucket, FIRST), RUN, deps);
    const failing = await fallingBack(bucket, deps, FIRST_EDITION);
    expect(await runBundle(await context(bucket, NEXT), RUN, failing)).toMatchObject({
      status: 'published',
    });
    await accept(bucket, NEXT_EDITION);
    const second = await context(bucket, '2026-11-27T17:00:00.000Z');
    expect(await runBundle(second, RUN, failing)).toMatchObject({ status: 'published' });
    const third = '20261127T170000Z-full';
    const { checks } = await manifestOf(bucket, third);
    expect(checks.find((check) => check.name === 'state_fallback:ZZ')?.detail).toContain(
      `version=${NEXT_EDITION} consecutive_days=2`,
    );
    expect((await readFallbackHistory(bucket)).states['ZZ']?.first_day).toBe('2026-11-26');
    for (const [name, schema] of [
      ['jurisdictions', BJurisdictionSchema],
      ['offices', BOfficeSchema],
      ['officeholders', BOfficeholderSchema],
      ['people', BPersonSchema],
      ['filings', BFilingSchema],
    ] as const) {
      const rows = await rowsOf<unknown>(bucket, FIRST_EDITION, name, schema);
      expect(rows.length, name).toBeGreaterThan(0);
      expect(await rowsOf<unknown>(bucket, third, name, schema), name).toEqual(rows);
    }
  }, 90_000);

  it('writes its older filings as no complete list, and lets the next filings run publish the newer', async () => {
    const { bucket, deps } = await setup(['Fixture Alpha One']);
    await runBundle(await context(bucket, FIRST), RUN, deps);
    expect((await readPublished(bucket))['zz-alpha']).toMatchObject({ rows: 1 });
    await readList(bucket, '2026-11-26T16:30:00.000Z', ['Fixture Alpha One', 'Fixture Alpha New']);
    const failing = await fallingBack(bucket, deps, FIRST_EDITION);
    expect(await runBundle(await context(bucket, NEXT), RUN, failing)).toMatchObject({
      status: 'published',
    });
    const names = (rows: readonly BFiling[]) => rows.map((row) => row.raw.name);
    const older = await rowsOf(bucket, NEXT_EDITION, 'filings', BFilingSchema);
    expect(names(older)).toEqual(['Fixture Alpha One']);
    expect((await manifestOf(bucket, NEXT_EDITION)).filing_sources).toMatchObject([
      { source: 'zz-alpha', state: 'ZZ', snapshot: 'none', rows: 1 },
    ]);
    // By the digest of the list this edition carries, the newer one is still to publish.
    expect((await readPublished(bucket))['zz-alpha']).toMatchObject({
      rows: 2,
      rows_sha256: rowsSha256(older),
    });
  }, 60_000);
});

describe('a unit that ended on a day that does not exist', () => {
  /** Gives the unit of a scope such an end, in the stage's rows or an edition's. */
  const ending = (key: string) => (rows: Rows) =>
    rows.map((row) =>
      row['source_key'] === key
        ? {
            ...row,
            ended_on: NO_DAY,
            field_meta: {
              ended_on: {
                source_url: 'https://example.test/order',
                quote: 'Fixture order',
                confidence: 'medium',
                checked_at: '2026-11-20T00:00:00.000Z',
              },
            },
          }
        : row,
    );

  it('takes the last good edition of a state or the nation whose own unit it is', async () => {
    for (const [state, key] of [
      ['ZZ', 'state:ZZ'],
      ['US', 'nation:US'],
    ] as const) {
      const { bucket, deps } = await setup();
      await runBundle(await context(bucket, FIRST), RUN, deps);
      const checked = await accept(bucket, FIRST_EDITION);
      const ctx = await context(bucket, NEXT);
      await rewriteStageOutput(ctx, 's01-base', state, { jurisdictions: ending(key) });
      const result = await runBundle(ctx, RUN, { ...deps, clock: () => new Date(checked) });
      expect(result, state).toMatchObject({ status: 'published', fullVersion: NEXT_EDITION });
      const { checks } = await manifestOf(bucket, NEXT_EDITION);
      const own = checks.find((check) => check.name === `state_fallback:${state}`);
      expect(own?.detail).toContain(`own_unit_left_out:${state}`);
      for (const [name, schema] of [
        ['offices', BOfficeSchema],
        ['officeholders', BOfficeholderSchema],
        ['elector_contests', BElectorContestSchema],
      ] as const) {
        const keys = async (version: string) =>
          (await rowsOf<{ source_key: string }>(bucket, version, name, schema)).map(
            (row) => row.source_key,
          );
        expect(await keys(NEXT_EDITION), `${state} ${name}`).toEqual(await keys(FIRST_EDITION));
      }
    }
  }, 90_000);

  it('writes no edition when the last good one has it too', async () => {
    const { bucket, deps } = await setup();
    await runBundle(await context(bucket, FIRST), RUN, deps);
    await changeEdition(bucket, FIRST_EDITION, { jurisdictions: ending('state:ZZ') });
    const failing = await fallingBack(bucket, deps, FIRST_EDITION);
    const result = await runBundle(await context(bucket, NEXT), RUN, failing);
    expect(result).toMatchObject({ status: 'stopped' });
    expect(JSON.stringify(result)).toContain('own_unit_left_out:ZZ');
  }, 60_000);

  it('leaves out a county within the limit, and says how much went with it', async () => {
    const { bucket, deps } = await setup();
    const ctx = await context(bucket, FIRST);
    await runBundle(ctx, RUN, deps);
    const units = await rowsOf(bucket, FIRST_EDITION, 'jurisdictions', BJurisdictionSchema);
    const offices = await rowsOf(bucket, FIRST_EDITION, 'offices', BOfficeSchema);
    const countOf = (key: string) => offices.filter((row) => row.jurisdiction_key === key).length;
    const unit = units.find((row) => row.kind !== 'state' && countOf(row.source_key) > 0);
    if (unit === undefined) expect.fail('no unit with an office');
    const next = await context(bucket, NEXT);
    await rewriteStageOutput(next, 's01-base', 'ZZ', { jurisdictions: ending(unit.source_key) });
    expect(await runBundle(next, RUN, deps)).toMatchObject({ status: 'published' });
    const kept = await rowsOf(bucket, NEXT_EDITION, 'offices', BOfficeSchema);
    expect(kept).toHaveLength(offices.length - countOf(unit.source_key));
    const { checks } = await manifestOf(bucket, NEXT_EDITION);
    expect(checks.find((check) => check.name === 'rows_cut')?.detail).toContain(
      `offices row gone with another: ${String(countOf(unit.source_key))}`,
    );
  }, 60_000);
});

describe('a list with a row left out, day after day', () => {
  it('is counted in days in the edition and the log, and forgotten once it is whole', async () => {
    const { bucket, deps } = await setup(['Fixture Alpha One', 'FIXTURE ALPHA TWO']);
    const editionOf = async (day: string) => {
      const { lines, log } = captureLogger();
      const ctx = { ...(await context(bucket, `${day}T16:00:00.000Z`)), log };
      expect(await runBundle(ctx, RUN, deps)).toMatchObject({ status: 'published' });
      const manifest = await manifestOf(bucket, `${day.replaceAll('-', '')}T160000Z-full`);
      const checks = manifest.checks.filter((check) => check.name.startsWith('filing_sources'));
      return { checks, log: lines.map((line) => line.raw).join('\n') };
    };
    const one = await editionOf('2026-11-26');
    expect(one.checks).toEqual([
      { name: 'filing_sources_incomplete', passed: true, detail: 'zz-alpha ZZ days=1' },
    ]);
    expect(one.log).toContain('filings.source_incomplete');
    expect((await editionOf('2026-11-27')).checks.map((check) => check.detail)).toEqual([
      'zz-alpha ZZ days=2',
    ]);
    const three = await editionOf('2026-11-28');
    expect(three.checks).toEqual([
      { name: 'filing_sources_incomplete', passed: true, detail: 'zz-alpha ZZ days=3' },
      { name: 'filing_sources_incomplete_alarm', passed: true, detail: 'zz-alpha ZZ days=3' },
    ]);
    expect(three.log).toContain('filings.source_incomplete_alarm');
    await readList(bucket, '2026-11-28T17:00:00.000Z', ['Fixture Alpha One']);
    expect((await editionOf('2026-11-29')).checks).toEqual([]);
    await readList(bucket, '2026-11-29T17:00:00.000Z', ['Fixture Alpha One', 'FIXTURE ALPHA TWO']);
    expect((await editionOf('2026-11-30')).checks.map((check) => check.detail)).toEqual([
      'zz-alpha ZZ days=1',
    ]);
  }, 90_000);

  it('is told of with the rows left out, and takes nothing from the read of a list beside it', async () => {
    const beta = ['Fixture Beta One', 'Fixture Beta Two'];
    const { bucket, deps } = await setup(['Fixture Alpha One', 'FIXTURE ALPHA TWO']);
    await readList(bucket, '2026-11-26T15:00:00.000Z', beta, 'zz-beta');
    const both = {
      ...deps,
      filingAdapters: ['zz-alpha', 'zz-beta'].map((id) => ({ id, state: 'ZZ' })),
    };
    const editionOf = async (day: string) => {
      const ctx = await context(bucket, `${day}T16:00:00.000Z`);
      expect(await runBundle(ctx, RUN, both)).toMatchObject({ status: 'published' });
      const { checks, filing_sources: sources } = await manifestOf(
        bucket,
        `${day.replaceAll('-', '')}T160000Z-full`,
      );
      return { sources, read: (id: string) => filingsReadOf(checks, id, 'ZZ') };
    };
    const whole = { complete: true, incomplete: null, unstated: [] };
    const cut = {
      complete: false,
      incomplete: { since: '2026-11-26T00:00:00.000Z', bad_rows: 1 },
      unstated: [],
    };
    const first = await editionOf('2026-11-26');
    // The next night the first list has one person less, and the second is unchanged.
    await readList(bucket, '2026-11-27T15:00:00.000Z', ['FIXTURE ALPHA TWO']);
    await readList(bucket, '2026-11-27T15:00:00.000Z', beta, 'zz-beta', 'not_modified');
    const second = await editionOf('2026-11-27');
    for (const [{ sources, read }, day, rows] of [
      [first, '2026-11-26', 1],
      [second, '2026-11-27', 0],
    ] as const) {
      expect(sources).toMatchObject([
        { source: 'zz-alpha', snapshot: 'none', rows },
        { source: 'zz-beta', snapshot: 'full', rows: 2, fetched_at: `${day}T15:00:00.000Z` },
      ]);
      expect(read('zz-alpha')).toEqual(cut);
      expect(read('zz-beta')).toEqual(whole);
    }
  }, 90_000);
});
