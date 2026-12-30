import { createHash } from 'node:crypto';
import { BFormSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FormEntry } from '../forms/collect.ts';
import { fixtureAcroForm } from '../forms/forms.fixtures.ts';
import { FORM_CHECKS_FILE, FormAccessSchema } from '../forms/recovery.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { readStageRows, runStage } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { makeS12Forms } from './s12-forms.ts';

describe('stage 12 forms digest change fallback', () => {
  it('emits link_only and logs a warning instead of dropping a form when its reviewed digest changes', async () => {
    const bucket = createMemoryBucket();
    const pdf = await (await fixtureAcroForm(2)).save();
    const pdfSha = createHash('sha256').update(pdf).digest('hex');
    const url = 'https://elections.fixture.example/forms/petition.pdf';
    const fetcher: Fetcher = {
      async fetch(req) {
        const cacheKey = bucketKeys.rawCache(pdfSha, 'pdf');
        await bucket.putBytes(cacheKey, pdf, 'application/pdf');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/pdf',
          etag: '"v2"',
          lastModified: null,
          sha256: pdfSha,
          bytes: pdf.byteLength,
          cacheKey,
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };
    const { log, lines } = captureLogger();
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-12-26T10:00:00.000Z'),
      runId: 'zz-forms-digest-change',
      log,
    });
    const formEntry: FormEntry = {
      id: 'zz-petition',
      kind: 'petition',
      title: 'Fixture Petition of Qualified Voters',
      office_types: ['city-council', 'school-board'],
      jurisdiction_key: null,
      ballot_line: null,
      source_url: url,
      reviewed_sha256: '0'.repeat(64),
      field_map: null,
    };
    const module = makeS12Forms({
      states: () => Promise.resolve(['ZZ']),
      library: () => () => Promise.resolve({ entries: [formEntry], maps: new Map() }),
      refusals: () => Promise.resolve(() => null),
    });

    const result = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);

    const emitted = [];
    for await (const row of readStageRows(bucket, 's12-forms', 'ZZ', 'forms', BFormSchema)) {
      emitted.push(row);
    }
    expect(emitted).toHaveLength(2);
    expect(emitted).toMatchObject([
      {
        source_key: `ZZ|${url}#office-type=city-council`,
        office_type_id: 'city-council',
        source_url: `${url}#office-type=city-council`,
        sha256: pdfSha,
        status: 'link_only',
        field_map: null,
        check_by_hand: true,
      },
      {
        source_key: `ZZ|${url}#office-type=school-board`,
        office_type_id: 'school-board',
        source_url: `${url}#office-type=school-board`,
        sha256: pdfSha,
        status: 'link_only',
        field_map: null,
        check_by_hand: true,
      },
    ]);

    const checks = [];
    for await (const check of readStageRows(
      bucket,
      's12-forms',
      'ZZ',
      FORM_CHECKS_FILE,
      FormAccessSchema,
    )) {
      checks.push(check);
    }
    expect(checks).toMatchObject([
      { id: 'zz-petition', held: true, route: 'review-file', checked_at: null },
    ]);

    expect(
      lines
        .map((line) => line.parsed)
        .filter((event) => event.event === 'forms.blank_review_required'),
    ).toEqual([
      expect.objectContaining({
        state: 'ZZ',
        formId: 'zz-petition',
        fileSha256Prefix: pdfSha.slice(0, 12),
      }),
    ]);
  });

  it('preserves library input order for held distribution forms when no shard planner overrides order', async () => {
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected fetch')),
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-12-26T10:00:00.000Z'),
      runId: 'zz-forms-order',
      log: captureLogger().log,
    });
    const entries: FormEntry[] = [
      {
        id: 'zz-old',
        kind: 'declaration',
        title: 'Old Form',
        office_types: ['city-council'],
        jurisdiction_key: null,
        ballot_line: null,
        source_url: 'https://elections.fixture.example/forms/old.pdf',
        field_map: null,
        distribution: 'past-edition',
      },
      {
        id: 'zz-transaction',
        kind: 'declaration',
        title: 'Online Only Form',
        office_types: ['city-council'],
        jurisdiction_key: null,
        ballot_line: null,
        source_url: 'https://elections.fixture.example/forms/online.pdf',
        field_map: null,
        distribution: 'online-only',
      },
      {
        id: 'zz-request',
        kind: 'declaration',
        title: 'Request Form',
        office_types: ['city-council'],
        jurisdiction_key: null,
        ballot_line: null,
        source_url: 'https://elections.fixture.example/forms/request.pdf',
        field_map: null,
        distribution: 'issued-on-request',
      },
    ];
    const module = makeS12Forms({
      states: () => Promise.resolve(['ZZ']),
      library: () => () => Promise.resolve({ entries, maps: new Map() }),
      refusals: () => Promise.resolve(() => null),
    });

    const result = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);

    const held = [];
    for await (const r of readStageRows(
      bucket,
      's12-forms',
      'ZZ',
      FORM_CHECKS_FILE,
      FormAccessSchema,
    )) {
      held.push([r.route, r.held]);
    }
    expect(held).toEqual([
      ['past-edition', true],
      ['online-only', true],
      ['issued-on-request', true],
    ]);
  });
});
