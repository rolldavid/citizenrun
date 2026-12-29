import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StateRules } from '@citizenrun/rules';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import type { CrawlPage } from '../crawl/change.ts';
import { crawlIndexKey } from '../crawl/daily.ts';
import { storeText } from '../crawlers/text-store.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { runStage } from '../lib/runner.ts';
import { makeS03Templates } from '../stages/s03-templates.ts';
import type { S03Deps } from '../stages/s03-templates.ts';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { fakeFetcher, fixtureContext } from './__fixtures__/zz-fake-fetcher.ts';
import { ZZ_RULES } from './__fixtures__/zz-rules.ts';
import { readTemplateChecks, templateChecksKey } from './checked.ts';
import { citedNodes } from './cited.ts';
import { readTemplateOutput } from './output.ts';
import { SourceChangedReportSchema, regroundChanged, sourceChangedReportKey } from './reground.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const CODE_URL = 'https://example.test/zz/code';
const COMMISSION_URL = 'https://example.test/zz/commission';
const CALENDAR_URL = 'https://example.test/zz/calendar';
const COMMISSION_TERM = 'Fixture text: commissioners serve staggered terms of four years.';
const SHERIFF_SEAT = 'Fixture text: each county elects one sheriff.';
const FIRST_RUN = '2026-11-21T20:00:00.000Z';
const CRAWL_DAY = '2026-11-23';
const CODE_CHANGED_AT = '2026-11-23T04:31:00.000Z';
const COMMISSION_CHANGED_AT = '2026-11-23T04:35:00.000Z';
const CALENDAR_CHECKED_AT = '2026-11-23T05:00:00.000Z';

let dir: string;

beforeEach(async () => {
  await resetStorage();
  dir = await mkdtemp(join(tmpdir(), 'reground-'));
  await copyFile(join(FIXTURES, 'zz-template.yaml'), join(dir, 'zz.yaml'));
  // One value moves to a page of its own, so two pages change on the crawl's day.
  const text = await readFile(join(dir, 'zz.yaml'), 'utf8');
  const moved = text.replace(
    /source_url: https:\/\/example\.test\/zz\/code(\s+quote: 'Fixture text: commissioners serve staggered terms of four years\.')/,
    `source_url: ${COMMISSION_URL}$1`,
  );
  expect(moved).not.toBe(text);
  await writeFile(join(dir, 'zz.yaml'), moved);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function deps(): S03Deps {
  return {
    templatesDir: dir,
    rulesFor: (st: string): StateRules | null => (st === 'ZZ' ? ZZ_RULES : null),
    loadReference: () => loadReferenceIds(repoRoot()),
  };
}

function context(bucket: DataBucket, fetcher: Fetcher, now: string) {
  return fixtureContext({ bucket, fetcher, now: new Date(now), runId: testRunId() });
}

function event(url: string, at: string, textSha: string): ChangeEvent {
  return {
    url,
    host: 'example.test',
    state: 'ZZ',
    site_key: 'election_authority:zz-fixture',
    category: 'election_authority',
    page_kind: 'statute',
    kind: 'changed',
    previous_change_sha256: 'e'.repeat(64),
    change_sha256: textSha,
    previous_text_sha256: null,
    text_sha256: textSha,
    observed_at: at,
    previous_checked_at: '2026-11-22T04:30:00.000Z',
  };
}

function row(url: string, at: string, textSha: string | null, changedAt: string | null): CrawlPage {
  return {
    url,
    host: 'example.test',
    site_key: 'election_authority:zz-fixture',
    state: 'ZZ',
    category: 'election_authority',
    page_kind: url === CALENDAR_URL ? 'calendar' : 'statute',
    etag: null,
    last_modified: null,
    change_sha256: textSha ?? 'd'.repeat(64),
    text_sha256: textSha,
    checked_at: at,
    last_changed_at: changedAt,
    consecutive_failures: 0,
    last_status: 200,
  };
}

describe('template re-grounding in the store', () => {
  it('a fixture state with two changed pages writes the checked file and the report', async () => {
    const { bucket } = await getTestBucket('data');
    const statutes = await readFile(join(FIXTURES, 'zz-statutes.html'), 'utf8');
    const page = { body: statutes, contentType: 'text/html; charset=utf-8' };
    const first = context(
      bucket,
      fakeFetcher(bucket, { [CODE_URL]: page, [COMMISSION_URL]: page }),
      FIRST_RUN,
    );
    expect(
      (await runStage(makeS03Templates(deps()), first, ['ZZ'], { dryRun: false })).exitCode,
    ).toBe(0);
    const before = await readTemplateOutput(first, 'ZZ');
    if (before === null) {
      throw new Error('stage 3 wrote no output');
    }
    const nodes = citedNodes(before.template);
    expect(nodes.every(({ path }) => before.grounded[path]?.grounded === true)).toBe(true);

    // The crawl's day: the code page lost the sheriff sentence, the commission page was rewritten,
    // and the calendar page was re-checked unchanged.
    const codeQuotes = [
      ...new Set(
        nodes
          .filter(({ node }) => node.source_url === CODE_URL && node.quote !== SHERIFF_SEAT)
          .map(({ node }) => node.quote),
      ),
    ];
    const crawl = context(bucket, fakeFetcher(bucket, {}), `${CRAWL_DAY}T05:30:00.000Z`);
    const codeSha = await storeText(bucket, codeQuotes.join('\n'));
    const commissionSha = await storeText(
      bucket,
      'Fixture text: commissioners serve terms of six years.',
    );
    await writeChangeEvents(crawl, 'ZZ', CRAWL_DAY, 'ZZ-0', [
      event(CODE_URL, CODE_CHANGED_AT, codeSha),
      event(COMMISSION_URL, COMMISSION_CHANGED_AT, commissionSha),
    ]);
    await bucket.putBytes(
      crawlIndexKey('ZZ-0'),
      encodeNdjsonGz([
        row(CALENDAR_URL, CALENDAR_CHECKED_AT, null, null),
        row(COMMISSION_URL, COMMISSION_CHANGED_AT, commissionSha, COMMISSION_CHANGED_AT),
        row(CODE_URL, CODE_CHANGED_AT, codeSha, CODE_CHANGED_AT),
      ]),
      'application/gzip',
    );

    const reground = context(bucket, fakeFetcher(bucket, {}), `${CRAWL_DAY}T06:00:00.000Z`);
    const result = await regroundChanged(reground, 'ZZ', CRAWL_DAY);
    const flagged = nodes.filter(
      ({ node }) => node.quote === SHERIFF_SEAT || node.quote === COMMISSION_TERM,
    );
    expect(flagged.length).toBeGreaterThanOrEqual(2);
    expect(result).toMatchObject({ state: 'ZZ', regrounded: true, listed: flagged.length });
    expect(result.counts).toMatchObject({
      nodes: nodes.length,
      pages_changed: 2,
      pages_checked: 3,
      source_changed: flagged.length,
      still_grounded: nodes.length - flagged.length,
      text_missing: 0,
    });

    const checks = await readTemplateChecks(reground, 'ZZ');
    expect(checks).not.toBeNull();
    expect(checks?.written_at).toBe(`${CRAWL_DAY}T06:00:00.000Z`);
    for (const { path, node } of nodes) {
      const isFlagged = node.quote === SHERIFF_SEAT || node.quote === COMMISSION_TERM;
      expect(checks?.nodes[path]).toMatchObject({
        source_url: node.source_url,
        source_changed: isFlagged,
        checked_at: node.source_url === CODE_URL ? CODE_CHANGED_AT : COMMISSION_CHANGED_AT,
      });
    }
    expect(checks?.pages).toEqual({
      [CALENDAR_URL]: { checked_at: CALENDAR_CHECKED_AT, unchanged: true },
      [CODE_URL]: { checked_at: CODE_CHANGED_AT, unchanged: false },
      [COMMISSION_URL]: { checked_at: COMMISSION_CHANGED_AT, unchanged: false },
    });

    const report = await bucket.getJson(
      sourceChangedReportKey(CRAWL_DAY),
      SourceChangedReportSchema,
    );
    expect(report?.day).toBe(CRAWL_DAY);
    expect(report?.rows).toHaveLength(flagged.length);
    expect(report?.rows).toContainEqual({
      state: 'ZZ',
      office_key: 'county-commissioner',
      field: 'term_years',
      url: COMMISSION_URL,
      observed_at: COMMISSION_CHANGED_AT,
    });
    expect(report?.rows.filter((line) => line.url === CODE_URL)).toHaveLength(flagged.length - 1);
    expect(JSON.stringify(report)).not.toContain('Fixture text');

    // No part is left behind.
    const keys: string[] = [];
    for await (const object of bucket.list('pipeline-state/templates/')) keys.push(object.key);
    for await (const object of bucket.list('reports/templates/')) keys.push(object.key);
    expect(keys.sort()).toEqual([templateChecksKey('ZZ'), sourceChangedReportKey(CRAWL_DAY)]);

    // Stage 3's next run cannot fetch the pages (not modified): the grounded values carry their
    // first check, then take the crawl's later one; the values whose source changed are low.
    const notModified = fakeFetcher(bucket, {
      [CODE_URL]: { kind: 'not_modified', finalUrl: CODE_URL },
      [COMMISSION_URL]: { kind: 'not_modified', finalUrl: COMMISSION_URL },
    });
    const next = context(bucket, notModified, `${CRAWL_DAY}T12:00:00.000Z`);
    expect(
      (await runStage(makeS03Templates(deps()), next, ['ZZ'], { dryRun: false })).exitCode,
    ).toBe(0);
    const after = await readTemplateOutput(next, 'ZZ');
    for (const { path, node } of nodes) {
      const isFlagged = node.quote === SHERIFF_SEAT || node.quote === COMMISSION_TERM;
      expect(after?.grounded[path]).toMatchObject(
        isFlagged
          ? { grounded: false, reason: 'not_found' }
          : { grounded: true, reason: 'carried', checked_at: CODE_CHANGED_AT },
      );
    }
    // The template itself, and so every value, is unchanged.
    expect(after?.template).toEqual(before.template);
  });

  it('a state with no template output writes nothing', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket, fakeFetcher(bucket, {}), `${CRAWL_DAY}T06:00:00.000Z`);
    expect(await regroundChanged(ctx, 'ZZ', CRAWL_DAY)).toMatchObject({ regrounded: false });
    expect(await readTemplateChecks(ctx, 'ZZ')).toBeNull();
  });
});
