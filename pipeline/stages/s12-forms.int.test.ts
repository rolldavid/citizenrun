import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BFormSchema, looksPersonal } from '@citizenrun/shared';
import type { BForm } from '@citizenrun/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FORM_CHECKS_FILE, FormAccessSchema, recoveryStates } from '../forms/recovery.ts';
import { FormsSeedError, FormsStateSchema, seedForm } from '../forms/collect.ts';
import type { FormEntry, FormsRefusals, HostRefusal } from '../forms/collect.ts';
import type { FieldMapFile } from '../forms/field-map.ts';
import {
  fixtureAcroForm,
  fixtureEncrypted,
  fixtureFlatPdf,
  fixtureXfaForm,
} from '../forms/forms.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import { HostRegistry } from '../lib/fetch/hosts.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { StageFailedSchema, readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { StageOutput } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { FORMS_COLLECTED, FORMS_VALID, makeS12Forms, runForms } from './s12-forms.ts';
import type { FormsLibrary } from './s12-forms.ts';

const HOST = 'elections.fixture.example';
const REFUSED_HOST = 'sos.refused.fixture.example';
const URL_R = `https://${REFUSED_HOST}/forms/declaration.pdf`;
const URL_A = `https://${HOST}/forms/notice.pdf`;
const URL_B = `https://${HOST}/forms/petition.pdf`;
const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-08T10:00:00.000Z';
const T3 = '2026-12-15T10:00:00.000Z';

type Answer =
  | {
      readonly body: Uint8Array;
      readonly contentType?: string;
      readonly etag?: string | null;
      readonly lastModified?: string | null;
    }
  | Exclude<FetchResult, { kind: 'ok' }>;

/** A fetcher that answers each URL from `answers`, storing `ok` bodies in the raw cache as PIPE-fetch does. */
function fakeFetcher(
  bucket: DataBucket,
  answers: Map<string, Answer>,
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const answer = answers.get(req.url) ?? { kind: 'error', status: null, reason: 'network' };
      if ('kind' in answer) {
        return answer;
      }
      const contentType = answer.contentType ?? 'application/pdf';
      const sha256 = createHash('sha256').update(answer.body).digest('hex');
      const cacheKey = bucketKeys.rawCache(
        sha256,
        contentType === 'application/pdf' ? 'pdf' : 'html',
      );
      await bucket.putBytes(cacheKey, answer.body, contentType);
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType,
        etag: answer.etag === undefined ? '"fixture-etag"' : answer.etag,
        lastModified: answer.lastModified ?? null,
        sha256,
        bytes: answer.body.byteLength,
        cacheKey,
      };
    },
    download() {
      return Promise.reject(new Error('stage 12 downloads nothing'));
    },
    stream() {
      return Promise.reject(new Error('stage 12 streams nothing'));
    },
  };
}

function entry(id: string, url: string, extra: Partial<FormEntry> = {}): FormEntry {
  return {
    id,
    kind: 'declaration',
    title: 'Fixture Notice of Candidacy',
    office_types: null,
    jurisdiction_key: null,
    ballot_line: null,
    source_url: url,
    field_map: `data/forms/zz/${id}.fieldmap.yaml`,
    ...extra,
  };
}

function sha(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A map of the three fields of fixtureAcroForm(3), written for `sha256`. */
function mapFor(formId: string, sha256: string): FieldMapFile {
  const field = (name: string, source: 'name' | 'address' | 'office') => ({
    pdf_name: name,
    type: 'text' as const,
    source,
    option_value: null,
    max_length: null,
    note: null,
  });
  return {
    form_id: formId,
    sha256,
    flatten: true,
    rows_per_sheet: null,
    never_fill: [],
    fields: [
      field('fixture_1', 'name'),
      field('fixture_2', 'address'),
      field('fixture_3', 'office'),
    ],
  };
}

function libraryOf(entries: FormEntry[], maps: FieldMapFile[] = []): () => Promise<FormsLibrary> {
  return () => Promise.resolve({ entries, maps: new Map(maps.map((m) => [m.form_id, m])) });
}

let bucket: DataBucket;
let formA: Uint8Array;
let formB: Uint8Array;
let tempDir: string;

beforeAll(async () => {
  bucket = (await getTestBucket('data')).bucket;
  formA = await (await fixtureAcroForm(3)).save();
  formB = await (await fixtureAcroForm(4)).save();
  tempDir = await mkdtemp(join(tmpdir(), 'forms-seed-'));
});

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetStorage();
});

/** No host refused, or `refused` refusing exactly REFUSED_HOST. */
function refusalsOf(refused: HostRefusal | null): () => Promise<FormsRefusals> {
  return () => Promise.resolve((host) => (host === REFUSED_HOST ? refused : null));
}

async function run(opts: {
  answers: Map<string, Answer>;
  load: () => Promise<FormsLibrary>;
  now?: string;
  runId?: string;
  target?: DataBucket;
  refused?: HostRefusal;
}) {
  const target = opts.target ?? bucket;
  const fetcher = fakeFetcher(target, opts.answers);
  const { log, lines } = captureLogger();
  const ctx = fixtureContext({
    bucket: target,
    fetcher,
    now: new Date(opts.now ?? T1),
    runId: opts.runId ?? 'zz-forms-1',
    log,
  });
  const module = makeS12Forms({
    states: () => Promise.resolve(['ZZ']),
    library: () => opts.load,
    refusals: refusalsOf(opts.refused ?? null),
  });
  const result = await runStage(module, ctx, ['ZZ'], { dryRun: false });
  const events = lines.map((line) => line.parsed);
  return { result, fetcher, events, ctx };
}

async function rows(): Promise<BForm[]> {
  const out: BForm[] = [];
  for await (const row of readStageRows(bucket, 's12-forms', 'ZZ', 'forms', BFormSchema)) {
    out.push(row);
  }
  return out;
}

async function keys(prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for await (const object of bucket.list(prefix)) {
    out.push(object.key);
  }
  return out.sort();
}

function answers(entries: [string, Answer][]): Map<string, Answer> {
  return new Map(entries);
}

describe('stage 12, forms', () => {
  it('never downloads an issued form, transaction or obsolete election, even with a saved copy', async () => {
    const items = [
      entry('zz-old', URL_A, { field_map: null, distribution: 'past-edition' }),
      entry('zz-transaction', URL_B, { field_map: null, distribution: 'online-only' }),
      entry('zz-request', URL_R, { field_map: null, distribution: 'issued-on-request' }),
    ];
    const file = join(tempDir, 'archived.pdf');
    await writeFile(file, formA);
    const seedCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, new Map()),
      now: new Date(T1),
    });
    await seedForm(seedCtx, { file, sourceUrl: URL_A, state: 'ZZ' }, libraryOf(items));
    const { result, fetcher, ctx } = await run({ answers: answers([]), load: libraryOf(items) });
    expect(result.exitCode).toBe(0);
    expect(fetcher.requests).toEqual([]);
    expect(await rows()).toEqual([]);
    const held = [];
    for await (const r of readStageRows(
      bucket,
      's12-forms',
      'ZZ',
      FORM_CHECKS_FILE,
      FormAccessSchema,
    ))
      held.push([r.route, r.held]);
    expect(held).toEqual([
      ['past-edition', true],
      ['online-only', true],
      ['issued-on-request', true],
    ]);
    const next = await recoveryStates(
      { ...ctx, isCi: false },
      ['ZZ'],
      libraryOf(items),
      () => null,
    );
    expect(next.states).toEqual([]);
    expect(next.urls.size).toBe(0);
  });
  it('rechecks a stable address and holds the next edition for review', async () => {
    const item = entry('zz-static', URL_A, { field_map: null, past_sha256: sha(formA) });
    for (const [body, expected] of [
      [formA, 'past-edition'],
      [formB, 'review-file'],
    ] as const) {
      const { result, fetcher } = await run({
        answers: answers([[URL_A, { body }]]),
        load: libraryOf([item]),
        runId: 'zz-forms-' + expected,
      });
      expect(result.exitCode).toBe(0);
      expect(fetcher.requests).toHaveLength(1);
      expect(await rows()).toEqual([]);
      const checks = [];
      for await (const r of readStageRows(
        bucket,
        's12-forms',
        'ZZ',
        FORM_CHECKS_FILE,
        FormAccessSchema,
      ))
        checks.push(r);
      expect(checks).toMatchObject([{ route: expected, held: true }]);
    }
  });
  it('emits link_only and flags review when a reviewed original changes', async () => {
    const { result, fetcher, events } = await run({
      answers: answers([[URL_A, { body: formA }]]),
      load: libraryOf([entry('zz-notice', URL_A, { reviewed_sha256: 'a'.repeat(64) })]),
    });
    expect(result.exitCode).toBe(0);
    expect(fetcher.requests).toMatchObject([{ url: URL_A, formPdf: true }]);
    expect(await rows()).toMatchObject([
      {
        source_key: `ZZ|${URL_A}`,
        source_url: URL_A,
        sha256: sha(formA),
        status: 'link_only',
        field_map: null,
        check_by_hand: true,
      },
    ]);
    expect(events.filter((e) => e.event === 'forms.blank_review_required')).toHaveLength(1);
    const checks = [];
    for await (const item of readStageRows(
      bucket,
      's12-forms',
      'ZZ',
      FORM_CHECKS_FILE,
      FormAccessSchema,
    ))
      checks.push(item);
    expect(checks).toMatchObject([
      { id: 'zz-notice', held: true, route: 'review-file', checked_at: null },
    ]);
  });
  it('retries only a due matching URL and never a policy refusal, changed URL or CI attempt', async () => {
    const library = libraryOf([entry('zz-notice', URL_A), entry('zz-refused', URL_R)]);
    const { ctx, result } = await run({
      answers: answers([[URL_A, { kind: 'disallowed', reason: 'local_only' }]]),
      load: library,
      refused: 'terms',
    });
    expect(result.exitCode).toBe(0);
    const local = { ...ctx, isCi: false, now: new Date(T2) };
    const refusal = await refusalsOf('terms')();
    const plan = await recoveryStates(local, ['ZZ'], library, refusal);
    expect(plan).toEqual({ states: ['ZZ'], urls: new Set([URL_A]) });
    expect(
      (await recoveryStates(local, ['ZZ'], libraryOf([entry('zz-notice', URL_B)]), refusal)).states,
    ).toEqual([]);
    expect((await recoveryStates(local, ['ZZ'], library, () => 'link_only')).states).toEqual([]);
    await expect(recoveryStates({ ...ctx, isCi: true }, ['ZZ'], library, refusal)).rejects.toThrow(
      /CI/,
    );
  });
  it('tries only the current registered replacement of a broken, empty transport link', async () => {
    const { ctx, result } = await run({
      answers: answers([[URL_A, { kind: 'error', reason: 'http_status', status: 404 }]]),
      load: libraryOf([entry('zz-link', URL_A)]),
    });
    expect(result.exitCode).toBe(0);
    const replacement = libraryOf([entry('zz-link', URL_B)]);
    const local = { ...ctx, isCi: false, now: new Date(T2) };
    expect(await recoveryStates(local, ['ZZ'], replacement, () => null)).toEqual({
      states: ['ZZ'],
      urls: new Set([URL_B]),
    });
    expect((await recoveryStates(local, ['ZZ'], replacement, () => 'terms')).states).toEqual([]);
    expect(
      (await recoveryStates(local, ['ZZ'], libraryOf([entry('zz-link', URL_A)]), () => null))
        .states,
    ).toEqual([]);
  });

  it('a new form is stored and a matching map makes it fillable', async () => {
    const { result } = await run({
      answers: answers([[URL_A, { body: formA }]]),
      load: libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]),
    });
    expect(result.exitCode).toBe(0);
    expect(await bucket.head(`assets/forms/${sha(formA)}.pdf`)).not.toBeNull();
    const [row] = await rows();
    expect(BFormSchema.parse(row)).toEqual(row);
    expect(row).toMatchObject({
      source_key: `ZZ|${URL_A}`,
      status: 'fillable',
      sha256: sha(formA),
      asset: `../../assets/forms/${sha(formA)}.pdf`,
      check_by_hand: false,
      checked_at: T1,
    });
    expect(row?.field_map).not.toHaveProperty('form_id');
    expect(row?.field_map).not.toHaveProperty('sha256');
    expect(row?.field_map?.fields).toHaveLength(3);
    const state = await bucket.getJson(bucketKeys.formsState('ZZ'), FormsStateSchema);
    expect(state?.forms[0]).toMatchObject({
      id: 'zz-notice',
      sha256: sha(formA),
      origin: 'fetched',
      last_result: 'ok',
    });
  });

  it('a 304 keeps the hash and refreshes checked_at', async () => {
    const load = libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]);
    await run({ answers: answers([[URL_A, { body: formA }]]), load });
    const second = await run({
      answers: answers([[URL_A, { kind: 'not_modified', finalUrl: URL_A }]]),
      load,
      now: T2,
      runId: 'zz-forms-2',
    });
    expect(second.fetcher.requests[0]?.conditional).toEqual({
      etag: '"fixture-etag"',
      lastModified: null,
    });
    const [row] = await rows();
    expect(row).toMatchObject({ sha256: sha(formA), checked_at: T2, status: 'fillable' });
  });

  it('a changed hash drops the form to link_only', async () => {
    const { events } = await run({
      answers: answers([[URL_A, { body: formB }]]),
      load: libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]),
    });
    const [row] = await rows();
    expect(row).toMatchObject({ status: 'link_only', field_map: null, sha256: sha(formB) });
    const changed = events.filter((e) => e.event === 'forms.changed');
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({
      formId: 'zz-notice',
      mapSha256Prefix: sha(formA).slice(0, 12),
      fileSha256Prefix: sha(formB).slice(0, 12),
    });
  });

  it('no validators marks check_by_hand', async () => {
    await run({
      answers: answers([[URL_A, { body: formA, etag: null, lastModified: null }]]),
      load: libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]),
    });
    expect((await rows())[0]?.check_by_hand).toBe(true);
  });

  it('a host blocked from CI marks check_by_hand', async () => {
    const registry = new HostRegistry(bucket);
    registry.markBlocked(HOST, 403, 'challenge', T1);
    await registry.save();
    await run({
      answers: answers([[URL_A, { body: formA }]]),
      load: libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]),
    });
    expect((await rows())[0]).toMatchObject({ check_by_hand: true, status: 'fillable' });
  });

  it('a refused host leaves a never-fetched form out', async () => {
    const { events, result } = await run({
      answers: answers([
        [URL_A, { kind: 'challenge', status: 403 }],
        [URL_B, { body: formB }],
      ]),
      load: libraryOf([
        entry('zz-notice', URL_A),
        entry('zz-petition', URL_B, { field_map: null }),
      ]),
    });
    expect(result.exitCode).toBe(0);
    expect((await rows()).map((row) => row.source_key)).toEqual([`ZZ|${URL_B}`]);
    expect(events.filter((e) => e.event === 'forms.refused')).toEqual([
      expect.objectContaining({ state: 'ZZ', formId: 'zz-notice', result: 'challenge' }),
    ]);
    const meta = await readStageMeta(bucket, 's12-forms', 'ZZ');
    expect(meta?.checks.find((c) => c.name === FORMS_COLLECTED)?.detail).toBe(
      'rows 1, fillable 0, refused 1, no copy 1',
    );
    for (const event of events) {
      expect(JSON.stringify(event)).not.toContain('https://');
    }
  });

  it('a refused host keeps the last good record', async () => {
    const load = libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]);
    await run({ answers: answers([[URL_A, { body: formA }]]), load });
    await run({
      answers: answers([[URL_A, { kind: 'disallowed', reason: 'blocked_host' }]]),
      load,
      now: T2,
      runId: 'zz-forms-2',
    });
    const [row] = await rows();
    expect(row).toMatchObject({ sha256: sha(formA), checked_at: T1, status: 'fillable' });
    const state = await bucket.getJson(bucketKeys.formsState('ZZ'), FormsStateSchema);
    expect(state?.forms[0]).toMatchObject({
      last_result: 'disallowed',
      last_attempt_at: T2,
      checked_at: T1,
    });
  });

  it('a seeded form is used when the host refuses', async () => {
    const load = libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]);
    const file = join(tempDir, 'saved.pdf');
    await writeFile(file, formA);
    const seedCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, new Map()),
      now: new Date(T1),
    });
    expect(await seedForm(seedCtx, { file, sourceUrl: URL_A, state: 'ZZ' }, load)).toEqual({
      sha256: sha(formA),
    });
    expect(await bucket.head(bucketKeys.formsManual('ZZ', sha(formA), 'json'))).not.toBeNull();
    await run({
      answers: answers([[URL_A, { kind: 'challenge', status: 403 }]]),
      load,
      now: T2,
      runId: 'zz-forms-2',
    });
    const [row] = await rows();
    expect(row).toMatchObject({
      sha256: sha(formA),
      check_by_hand: true,
      checked_at: T1,
      status: 'fillable',
    });
    const state = await bucket.getJson(bucketKeys.formsState('ZZ'), FormsStateSchema);
    expect(state?.forms[0]).toMatchObject({ origin: 'seeded', last_result: 'seeded' });
  });

  it('an archive copy is as of its capture, not the day it was seeded', async () => {
    const load = libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]);
    const file = join(tempDir, 'archived.pdf');
    await writeFile(file, formA);
    const seedCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, new Map()),
      now: new Date(T2),
    });
    const archiveUrl = `https://web.archive.org/web/20260424161603/${URL_A}`;
    await seedForm(seedCtx, { file, sourceUrl: URL_A, state: 'ZZ', archiveUrl }, load);
    await run({
      answers: answers([[URL_A, { kind: 'challenge', status: 403 }]]),
      load,
      now: T3,
      runId: 'zz-forms-archive',
    });
    const state = await bucket.getJson(bucketKeys.formsState('ZZ'), FormsStateSchema);
    expect(state?.forms[0]).toMatchObject({
      origin: 'seeded',
      last_result: 'seeded',
      checked_at: '2026-04-24T16:16:03.000Z',
    });
  });

  it('a copy seeded after the last fetch replaces it when the host refuses', async () => {
    const load = libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]);
    await run({ answers: answers([[URL_A, { body: formA }]]), load });
    const file = join(tempDir, 'newer.pdf');
    await writeFile(file, formB);
    const seedCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, new Map()),
      now: new Date(T2),
    });
    expect(await seedForm(seedCtx, { file, sourceUrl: URL_A, state: 'ZZ' }, load)).toEqual({
      sha256: sha(formB),
    });
    await run({
      answers: answers([[URL_A, { kind: 'challenge', status: 403 }]]),
      load,
      now: T3,
      runId: 'zz-forms-3',
    });
    const [row] = await rows();
    expect(row).toMatchObject({ sha256: sha(formB), checked_at: T2 });
    const state = await bucket.getJson(bucketKeys.formsState('ZZ'), FormsStateSchema);
    expect(state?.forms[0]).toMatchObject({ origin: 'seeded', last_result: 'seeded' });
  });

  it('a refused host with a seeded copy uses the copy, dated by its save, and is never requested', async () => {
    const load = libraryOf(
      [entry('zz-declaration', URL_R), entry('zz-petition', URL_B, { field_map: null })],
      [mapFor('zz-declaration', sha(formA))],
    );
    const file = join(tempDir, 'saved-live.pdf');
    await writeFile(file, formA);
    const saved = '2026-11-30T09:15:00.000Z';
    const seedCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, new Map()),
      now: new Date(T1),
    });
    await seedForm(seedCtx, { file, sourceUrl: URL_R, state: 'ZZ', fetchedAt: saved }, load);
    const { result, fetcher, events } = await run({
      // An answer for the refused URL that a request would pick up.
      answers: answers([
        [URL_R, { body: formB }],
        [URL_B, { body: formB }],
      ]),
      load,
      now: T2,
      runId: 'zz-forms-refused',
      refused: 'forbidden',
    });
    expect(result.exitCode).toBe(0);
    expect(fetcher.requests.map((req) => req.url)).toEqual([URL_B]);
    const declaration = (await rows()).find((row) => row.source_key === `ZZ|${URL_R}`);
    expect(declaration).toMatchObject({
      sha256: sha(formA),
      checked_at: saved,
      check_by_hand: true,
      status: 'fillable',
    });
    const state = await bucket.getJson(bucketKeys.formsState('ZZ'), FormsStateSchema);
    expect(state?.forms.find((record) => record.id === 'zz-declaration')).toMatchObject({
      origin: 'seeded',
      last_result: 'seeded',
      checked_at: saved,
      last_attempt_at: T2,
    });
    expect(events.filter((e) => e.event === 'forms.host_refused')).toEqual([
      expect.objectContaining({ formId: 'zz-declaration', refusal: 'forbidden', seeded: true }),
    ]);
    const meta = await readStageMeta(bucket, 's12-forms', 'ZZ');
    expect(meta?.checks.find((c) => c.name === FORMS_COLLECTED)?.detail).toBe(
      'rows 2, fillable 1, refused 1, no copy 0',
    );
  });

  it('a refused host with no seeded copy stays link-only, is counted and is never requested', async () => {
    const load = libraryOf(
      [entry('zz-declaration', URL_R), entry('zz-notice', URL_A)],
      [mapFor('zz-notice', sha(formA))],
    );
    // A file fetched before the host was refused is not used (D-987).
    await run({
      answers: answers([[URL_R, { body: formB }]]),
      load: libraryOf([entry('zz-declaration', URL_R)]),
    });
    const { result, fetcher, events } = await run({
      answers: answers([
        [URL_R, { body: formB }],
        [URL_A, { body: formA }],
      ]),
      load,
      now: T2,
      runId: 'zz-forms-refused',
      refused: 'terms',
    });
    expect(result.exitCode).toBe(0);
    expect(fetcher.requests.map((req) => req.url)).toEqual([URL_A]);
    expect((await rows()).map((row) => row.source_key)).toEqual([`ZZ|${URL_A}`]);
    expect(
      events.find((e) => e.event === 'forms.form_done' && e.formId === 'zz-declaration'),
    ).toMatchObject({ status: 'link_only', reason: 'terms' });
    const meta = await readStageMeta(bucket, 's12-forms', 'ZZ');
    expect(meta?.checks.find((c) => c.name === FORMS_COLLECTED)).toEqual({
      name: FORMS_COLLECTED,
      passed: true,
      detail: 'rows 1, fillable 1, refused 1, no copy 1',
    });
    const state = await bucket.getJson(bucketKeys.formsState('ZZ'), FormsStateSchema);
    expect(state?.forms.find((record) => record.id === 'zz-declaration')).toMatchObject({
      sha256: null,
      origin: null,
      last_result: 'disallowed',
    });
  });

  it('a forbidden host the fetcher refuses mid-request falls back to the seed and finishes', async () => {
    const load = libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]);
    const file = join(tempDir, 'saved-redirect.pdf');
    await writeFile(file, formA);
    const seedCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, new Map()),
      now: new Date(T1),
    });
    await seedForm(seedCtx, { file, sourceUrl: URL_A, state: 'ZZ' }, load);
    const fetcher = fakeFetcher(bucket, new Map());
    fetcher.fetch = (req) => {
      fetcher.requests.push(req);
      return Promise.reject(new ForbiddenHostError(REFUSED_HOST));
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(T2), runId: 'zz-forms-hop' });
    const module = makeS12Forms({
      states: () => Promise.resolve(['ZZ']),
      library: () => load,
      refusals: refusalsOf(null),
    });
    const result = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    expect((await rows())[0]).toMatchObject({ sha256: sha(formA), checked_at: T1 });
  });

  it('flat, XFA-only and user-password forms are link_only', async () => {
    const flat = await fixtureFlatPdf();
    const xfa = await fixtureXfaForm(0);
    const locked = await fixtureEncrypted(await fixtureAcroForm(3), 'user-pw');
    const urls = [1, 2, 3].map((n) => `https://${HOST}/forms/f${String(n)}.pdf`);
    const files = [flat, xfa, locked];
    const { events } = await run({
      answers: answers(urls.map((url, i) => [url, { body: files[i] ?? flat }])),
      load: libraryOf(
        urls.map((url, i) => entry(`zz-f${String(i + 1)}`, url)),
        files.map((bytes, i) => mapFor(`zz-f${String(i + 1)}`, sha(bytes))),
      ),
    });
    expect((await rows()).map((row) => [row.status, row.field_map])).toEqual([
      ['link_only', null],
      ['link_only', null],
      ['link_only', null],
    ]);
    expect(events.filter((e) => e.event === 'forms.form_done').map((e) => e.reason)).toEqual([
      'no_fields',
      'xfa_only',
      'user_password',
    ]);
  });

  it('a body that is not a PDF is not stored', async () => {
    const html = new TextEncoder().encode('<!doctype html><title>Fixture</title>');
    await run({
      answers: answers([[URL_A, { body: html, contentType: 'text/html' }]]),
      load: libraryOf([entry('zz-notice', URL_A)]),
    });
    expect(await rows()).toEqual([]);
    expect(await keys('assets/')).toEqual([]);
  });

  it('the asset is written once', async () => {
    const load = libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]);
    await run({ answers: answers([[URL_A, { body: formA }]]), load });
    const written: string[] = [];
    const counting = new Proxy(bucket, {
      get(target, prop, receiver) {
        const value: unknown = Reflect.get(target, prop, receiver);
        if ((prop === 'putBytes' || prop === 'putStream') && typeof value === 'function') {
          return (key: string, ...rest: unknown[]) => {
            written.push(key);
            return (value as (...a: unknown[]) => unknown).apply(target, [key, ...rest]);
          };
        }
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    await run({
      answers: answers([[URL_A, { body: formA }]]),
      load,
      runId: 'zz-forms-2',
      target: counting,
    });
    expect(written.filter((key) => key.startsWith('assets/'))).toEqual([]);
    expect(written.some((key) => key.startsWith('stage-out/s12-forms/ZZ/'))).toBe(true);
  });

  it('an invalid library fails forms_valid and keeps the last good output', async () => {
    const load = libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]);
    await run({ answers: answers([[URL_A, { body: formA }]]), load });
    const before = await readStageMeta(bucket, 's12-forms', 'ZZ');
    const second = await run({
      answers: answers([[URL_A, { body: formA }]]),
      load: () => Promise.reject(new Error('fixture library error')),
      runId: 'zz-forms-2',
    });
    expect(second.result.exitCode).toBe(1);
    expect(second.fetcher.requests).toEqual([]);
    expect(await readStageMeta(bucket, 's12-forms', 'ZZ')).toEqual(before);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s12-forms', 'ZZ', 'zz-forms-2'),
      StageFailedSchema,
    );
    expect(failed?.checks).toEqual([{ name: FORMS_VALID, passed: false, detail: 'Error' }]);
  });

  it('no output row matches a personal-data pattern', async () => {
    await run({
      answers: answers([
        [URL_A, { body: formA }],
        [URL_B, { body: formB }],
      ]),
      load: libraryOf(
        [
          entry('zz-notice', URL_A, { office_types: ['county-commission', 'school-board'] }),
          entry('zz-petition', URL_B, {
            kind: 'petition',
            ballot_line: 'independent',
            field_map: null,
          }),
        ],
        [mapFor('zz-notice', sha(formA))],
      ),
    });
    const out = await rows();
    expect(out).toHaveLength(3);
    const strings: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') {
        strings.push(value);
      } else if (Array.isArray(value)) {
        value.forEach(walk);
      } else if (typeof value === 'object' && value !== null) {
        Object.values(value).forEach(walk);
      }
    };
    walk(out);
    expect(strings.filter((s) => looksPersonal(s))).toEqual([]);
    // Sorted by source_key in byte order, the fragment rows of one form side by side.
    expect(out.map((row) => row.source_key)).toEqual([...out.map((row) => row.source_key)].sort());
  });

  it('a second run with the same responses writes byte-identical output', async () => {
    const load = libraryOf(
      [entry('zz-notice', URL_A), entry('zz-petition', URL_B, { field_map: null })],
      [mapFor('zz-notice', sha(formA))],
    );
    const both = (): Map<string, Answer> =>
      answers([
        [URL_A, { body: formA }],
        [URL_B, { body: formB }],
      ]);
    await run({ answers: both(), load });
    const first = await readStageMeta(bucket, 's12-forms', 'ZZ');
    await run({ answers: both(), load, runId: 'zz-forms-2' });
    const second = await readStageMeta(bucket, 's12-forms', 'ZZ');
    expect(second?.run_id).toBe('zz-forms-2');
    expect(second?.files).toEqual(first?.files);
  });

  it('forms seed refuses an unknown URL and a non-PDF', async () => {
    const load = libraryOf([entry('zz-notice', URL_A)]);
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, new Map()),
      now: new Date(T1),
    });
    const pdf = join(tempDir, 'form.pdf');
    const html = join(tempDir, 'page.html');
    await writeFile(pdf, formA);
    await writeFile(html, '<!doctype html><title>Fixture</title>');
    await expect(
      seedForm(ctx, { file: pdf, sourceUrl: `https://${HOST}/forms/other.pdf`, state: 'ZZ' }, load),
    ).rejects.toMatchObject({ name: 'FormsSeedError', code: 'forms_seed.unknown_url' });
    await expect(
      seedForm(ctx, { file: html, sourceUrl: URL_A, state: 'ZZ' }, load),
    ).rejects.toBeInstanceOf(FormsSeedError);
    await expect(
      seedForm(ctx, { file: html, sourceUrl: URL_A, state: 'ZZ' }, load),
    ).rejects.toMatchObject({
      code: 'forms_seed.not_pdf',
    });
    expect(await keys()).toEqual([]);
  });

  it('a dry run validates and fetches nothing', async () => {
    const fetcher = fakeFetcher(bucket, answers([[URL_A, { body: formA }]]));
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(T1) });
    const out: StageOutput = {
      writeRows() {
        return Promise.reject(new Error('a dry run writes nothing'));
      },
    };
    const result = await runForms(
      ctx,
      'ZZ',
      libraryOf([entry('zz-notice', URL_A)], [mapFor('zz-notice', sha(formA))]),
      { dryRun: true, out, refusals: refusalsOf('forbidden') },
    );
    expect(fetcher.requests).toEqual([]);
    expect(await keys()).toEqual([]);
    expect(result.checks).toEqual([
      { name: FORMS_VALID, passed: true, detail: 'entries 1' },
      { name: FORMS_COLLECTED, passed: true, detail: 'dry_run=1 entries=1 maps=1' },
    ]);
  });
});
