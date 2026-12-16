// Stage `s13-records-minutes` against the test store, with a scripted fetcher serving the made-up
// fixture city's site and scripted findings standing for the two collected passes: discovery, the
// daily check, the fetch, the queue, the assembly and the order of the writes; and a body whose
// index fails three days running.
import { beforeEach, describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { publishFullBundle } from './build-testing.ts';
import { readLabelQueue } from './label-queue.ts';
import { localFiles } from './__fixtures__/local/zz-local.ts';
import { stageHarness } from './__fixtures__/local/zz-local-stage.ts';
import {
  DOCUMENT_URL,
  INDEX_URL,
  MEETING_DATE_QUOTE,
  SITE,
  answer,
  documentHtml,
  homeHtml,
  indexHtml,
  item,
  minutesText,
  writeFindings,
} from './__fixtures__/minutes/zz-minutes.ts';
import {
  MINUTES_STAGE,
  minutesTagJobs,
  minutesUnits,
  readMinutesOutput,
  runRecordsMinutes,
} from './minutes.ts';
import { readPeopleFacts } from './own-words-people.ts';
import { discoverMinutesBodies, minutesIndexKey, readMinutesIndex } from './minutes-index.ts';

const HTML = 'text/html; charset=utf-8';
const CASE_MS = 120_000;
const BODY = 'legistar:minutes-fixture-town-zz-city-council';
// census:999004 is the fixture city of the Legistar fixtures: a listed local body, never a minutes unit.
const JURISDICTION = 'census:999006';

const TITLE = 'Item 7. Award of the fixture park maintenance contract.';
const MOTION = 'Motion to award the contract';
const VOTES = 'Ayes: Fixture Alpha, Fixture Bravo, Fixture Charlie. Nays: Fixture Delta.';
const OUTCOME = 'Motion carried 3-1.';
const TEXT = minutesText([TITLE, `${MOTION} by Fixture Alpha.`, VOTES, OUTCOME]);

/** Stage 1's governments of ZZ: the fixture town, and the fixture city that Legistar reads. */
async function seedJurisdictions(ctx: RunContext): Promise<void> {
  const rows = [JURISDICTION, 'census:999004'].map((key) => ({
    source_key: key,
    kind: 'city',
    name: key === JURISDICTION ? 'Fixture Town' : 'Fixture City',
    state: 'ZZ',
    population: 12000,
    website: `${SITE}/`,
  }));
  await runStage(
    {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['ZZ']),
      async run(_ctx, _state, opts) {
        const file = await opts.out.writeRows('jurisdictions', rows);
        return { files: [file], checks: [], datasets: {} };
      },
    },
    ctx,
    ['ZZ'],
    { dryRun: false },
  );
}

/** The units discovery reads from stage 1 and the people facts. */
async function units(ctx: RunContext) {
  return minutesUnits(ctx, 'ZZ', localFiles(), await readPeopleFacts(ctx));
}

function person(n: number): string {
  return `openstates:ocd-person/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** Fixture Alpha, Bravo and Charlie hold council seats of the fixture city; Delta holds none. */
async function publishPeople(bucket: DataBucket): Promise<void> {
  const names = ['Alpha', 'Bravo', 'Charlie'];
  await publishFullBundle(bucket, {
    people: names.map((name, i) => ({
      source_key: person(i + 1),
      name: `Fixture ${name}`,
      last_name: name,
      party: null,
      website: null,
    })),
    offices: names.map((_, i) => ({
      source_key: `fixture-city-council-${String(i + 1)}`,
      office_type_id: 'city-council',
      jurisdiction_key: JURISDICTION,
    })),
    officeholders: names.map((_, i) => ({
      source_key: `fixture-city-council-${String(i + 1)}|${person(i + 1)}`,
      office_key: `fixture-city-council-${String(i + 1)}`,
      person_key: person(i + 1),
      since: '2024-01-02',
      until: null,
    })),
  });
}

/** The bucket with every written key kept, in order. */
function recording(bucket: DataBucket): { bucket: DataBucket; writes: string[] } {
  const writes: string[] = [];
  const wrapped = new Proxy(bucket, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (
        (prop === 'putBytes' || prop === 'putJson' || prop === 'putStream') &&
        typeof value === 'function'
      ) {
        return (...args: unknown[]) => {
          if (typeof args[0] === 'string') writes.push(args[0]);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return { bucket: wrapped, writes };
}

function site(url: URL) {
  if (url.pathname === '/') return { body: homeHtml(), contentType: HTML };
  if (url.href === INDEX_URL) return { body: indexHtml(), contentType: HTML };
  if (url.href === DOCUMENT_URL) return { body: documentHtml(TEXT), contentType: HTML };
  return undefined;
}

let store: DataBucket;

beforeEach(async () => {
  await resetStorage();
  store = (await getTestBucket('data')).bucket;
  await publishPeople(store);
});

describe('s13-records-minutes in the test store', () => {
  it(
    'a state run discovers, checks, fetches, queues and assembles, writing _meta last',
    async () => {
      const files = localFiles();
      // Discovery finds the index on the unit's own site.
      const day1 = stageHarness(store, site, '2026-03-01T15:00:00.000Z');
      await seedJurisdictions(day1.ctx);
      const found = await discoverMinutesBodies(day1.ctx, 'ZZ', 10, await units(day1.ctx));
      expect(found.file.bodies.map((body) => body.key)).toEqual([BODY]);

      // The first check fetches the new document and queues both passes; nothing is assembled yet.
      const first = recording(store);
      const run1 = stageHarness(first.bucket, site, '2026-03-02T15:00:00.000Z');
      const result1 = await runRecordsMinutes(run1.ctx, { states: ['ZZ'], files });
      expect(result1.checks).toEqual([{ name: 'minutes_output:ZZ', passed: true, detail: 'done' }]);
      expect(run1.fetcher.requests.map((r) => r.req.url)).toEqual([INDEX_URL, DOCUMENT_URL]);
      const queue = await readLabelQueue(store);
      expect(queue.map((entry) => [entry.kind, entry.body, entry.last_vote_on])).toEqual([
        ['minutes_a', BODY, '2026-01-13'],
        ['minutes_b', BODY, '2026-01-13'],
      ]);
      expect(queue.every((entry) => entry.population === 12000)).toBe(true);
      const meta1 = first.writes.indexOf(bucketKeys.stageMeta(MINUTES_STAGE, 'ZZ'));
      expect(first.writes.indexOf(minutesIndexKey('ZZ'))).toBeGreaterThan(meta1);
      expect(first.writes.indexOf(bucketKeys.labelsQueue())).toBeGreaterThan(meta1);
      const sha = queue[0]?.text_sha256 ?? '';
      expect(first.writes.indexOf(bucketKeys.textCache(sha))).toBeLessThan(meta1);
      const pending = await readMinutesOutput(run1.ctx, 'ZZ');
      expect(pending?.rollCalls).toEqual([]);
      expect(pending?.bodyStatus[0]).toMatchObject({ status: 'ok', units_pending: 1 });

      // The two passes' findings are collected.
      const read = item({
        ordinal: 1,
        item_label: '7',
        title_quote: TITLE,
        motion_quote: MOTION,
        outcome_quote: OUTCOME,
        votes: [
          { name: 'Fixture Alpha', option: 'yes' },
          { name: 'Fixture Bravo', option: 'yes' },
          { name: 'Fixture Charlie', option: 'yes' },
          { name: 'Fixture Delta', option: 'no' },
        ],
        votes_quote: VOTES,
      });
      await writeFindings(store, sha, BODY, answer([read]), answer([read]));
      expect(MEETING_DATE_QUOTE).toContain('January 13, 2026');

      // The next day's check finds the index unchanged and assembles the agreed item.
      const second = recording(store);
      const run2 = stageHarness(
        second.bucket,
        (url) =>
          url.href === INDEX_URL ? { kind: 'not_modified', finalUrl: INDEX_URL } : undefined,
        '2026-03-03T15:00:00.000Z',
      );
      const result2 = await runRecordsMinutes(run2.ctx, { states: ['ZZ'], files });
      expect(result2.checks[0]?.passed).toBe(true);
      expect(run2.fetcher.requests).toHaveLength(1);
      const out = await readMinutesOutput(run2.ctx, 'ZZ');
      expect(out?.rollCalls).toHaveLength(1);
      const [rollCall] = out?.rollCalls ?? [];
      expect(rollCall).toMatchObject({
        body_key: BODY,
        read_from: 'minutes',
        cross_check: 'minutes',
        source_quote: VOTES,
        motion_text: MOTION,
        result: OUTCOME,
        vote_date: '2026-01-13',
        kind: 'passage',
        contest: 'contested',
        source_url: DOCUMENT_URL,
        yes_count: 3,
        no_count: 1,
      });
      expect(out?.memberVotes.map((row) => [row.person_key, row.option])).toEqual([
        [person(1), 'yes'],
        [person(2), 'yes'],
        [person(3), 'yes'],
      ]);
      expect(out?.personLinks.map((row) => row.basis)).toEqual([
        'minutes_unique_surname',
        'minutes_unique_surname',
        'minutes_unique_surname',
      ]);
      expect(out?.personMatches.map((row) => row.source_name)).toEqual(['Fixture Delta']);
      expect(out?.bodyStatus[0]).toMatchObject({
        status: 'ok',
        meetings_agreed: 1,
        units_pending: 0,
      });
      // A recorded dissent selects the item; its tag document is stored before _meta.json.
      expect(out?.selection[0]).toMatchObject({ selected: true, basis: 'local_dissent' });
      const jobs = out === null ? [] : minutesTagJobs(out, BODY);
      expect(jobs).toHaveLength(1);
      const meta2 = second.writes.indexOf(bucketKeys.stageMeta(MINUTES_STAGE, 'ZZ'));
      expect(second.writes.indexOf(bucketKeys.textCache(jobs[0]?.textSha256 ?? ''))).toBeLessThan(
        meta2,
      );
      const stageOut = second.writes.filter((key) => key.startsWith(`stage-out/${MINUTES_STAGE}/`));
      expect(stageOut.at(-1)).toBe(bucketKeys.stageMeta(MINUTES_STAGE, 'ZZ'));
      expect(second.writes.indexOf(minutesIndexKey('ZZ'))).toBeGreaterThan(meta2);
      // No roll call carries a direction, a count line or a category (L-19).
      expect(rollCall?.yes_relation).toBe('for_measure');
      expect(Object.keys(rollCall ?? {})).not.toContain('direction');
    },
    CASE_MS,
  );

  it(
    'three failed checks mark adapter_failed',
    async () => {
      const files = localFiles();
      const found = stageHarness(store, site, '2026-03-01T15:00:00.000Z');
      await seedJurisdictions(found.ctx);
      await discoverMinutesBodies(found.ctx, 'ZZ', 10, await units(found.ctx));
      const failing = () => ({
        kind: 'error' as const,
        status: 500,
        reason: 'http_status' as const,
      });
      const statuses: string[] = [];
      for (const day of ['02', '03', '04']) {
        const h = stageHarness(store, failing, `2026-03-${day}T15:00:00.000Z`);
        await runRecordsMinutes(h.ctx, { states: ['ZZ'], files });
        const out = await readMinutesOutput(h.ctx, 'ZZ');
        const status = out?.bodyStatus[0];
        statuses.push(
          `${status?.status ?? ''}:${status?.reason ?? ''}:${String(status?.failures)}`,
        );
      }
      expect(statuses).toEqual(['ok::1', 'ok::2', 'failed:adapter_failed:3']);
      const index = await readMinutesIndex(store, 'ZZ');
      expect(index.get(BODY)?.failures).toBe(3);
    },
    CASE_MS,
  );
});
