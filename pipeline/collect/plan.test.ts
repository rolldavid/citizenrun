import { describe, expect, it } from 'vitest';
import { SourceEntrySchema, sourceHostRules } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { NO_MODE_RULES } from '../lib/fetch/modes.ts';
import type { HostModes } from '../lib/fetch/modes.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CollectPlanFileSchema,
  MAX_COLLECT_SHARDS,
  WAYBACK_HOSTS,
  collectPlanKey,
  entriesForIds,
  packShards,
  planCollect,
  planEntries,
  readCollectPlan,
  writeCollectPlan,
} from './plan.ts';
import type { CollectPlanEntry, PlanInputs } from './plan.ts';
import type { CollectRecipe } from './types.ts';

const CHECKED = '2026-12-09';

/** A register row of the fixture register; every host is a test host. */
function row(fields: Partial<SourceEntry> & { id: string; url: string }): SourceEntry {
  return SourceEntrySchema.parse({
    kind: 'adapter',
    name: `Fixture ${fields.id}`,
    publisher: 'Fixture publisher',
    terms_url: null,
    terms_read_on: null,
    basis: 'fixture row',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'reachable',
    notes: null,
    ...fields,
  });
}

function recipe(id: string, sourceId: string, hosts: readonly string[]): CollectRecipe {
  return {
    id,
    sourceId,
    state: 'ZZ',
    kind: 'postback',
    hosts,
    sink: 'raw_filings',
    run: () => Promise.reject(new Error('a plan runs no recipe')),
  };
}

function inputs(
  rows: readonly SourceEntry[],
  opts: {
    hostModes?: HostModes;
    recipes?: readonly CollectRecipe[];
    termsDecisions?: ReadonlyMap<string, 'allow' | 'refuse'>;
  } = {},
): PlanInputs {
  return {
    rows,
    rules: sourceHostRules(rows).modeRules ?? NO_MODE_RULES,
    hostModes: opts.hostModes ?? {},
    recipes: new Map((opts.recipes ?? []).map((entry) => [entry.id, entry] as const)),
    ...(opts.termsDecisions === undefined ? {} : { termsDecisions: opts.termsDecisions }),
  };
}

const ALL = { states: 'all', source: null } as const;

function ids(entries: readonly CollectPlanEntry[]): string[] {
  return entries.map((entry) => entry.sourceId);
}

/** A `browser` row whose terms were read: the plan renders it. */
const browser = (id: string, url: string, extra: Partial<SourceEntry> = {}) =>
  row({
    id,
    url,
    mode: 'browser',
    mode_reason: 'script_rendered',
    mode_checked_on: CHECKED,
    terms_read_on: CHECKED,
    ...extra,
  });

describe('the collect plan', () => {
  it('a host appears in one shard only, and shards are packed largest first', () => {
    const rows = [
      browser('a-one', 'https://a.example.test/one'),
      browser('a-two', 'https://a.example.test/two'),
      browser('a-three', 'https://a.example.test/three'),
      browser('b-one', 'https://b.example.test/one'),
      // The recipe reaches both its page's host and another; c and d share one shard.
      row({ id: 'c-list', url: 'https://c.example.test/list', recipe: 'c-list-export' }),
      browser('d-one', 'https://d.example.test/one'),
      browser('e-one', 'https://e.example.test/one'),
      browser('f-one', 'https://f.example.test/one'),
    ];
    const planned = planCollect(
      inputs(rows, { recipes: [recipe('c-list-export', 'c-list', ['d.example.test'])] }),
      ALL,
      3,
    );
    expect(planned.shards).toHaveLength(3);
    const shardOf = new Map<string, number>();
    planned.shards.forEach((shard, index) => {
      for (const id of shard) {
        shardOf.set(id, index);
      }
    });
    for (const entry of planned.entries) {
      for (const host of entry.hosts) {
        const holders = new Set(
          planned.entries
            .filter((other) => other.hosts.includes(host))
            .map((other) => shardOf.get(other.sourceId)),
        );
        expect(holders.size, host).toBe(1);
      }
    }
    expect(shardOf.get('a-one')).toBe(shardOf.get('a-three'));
    expect(shardOf.get('c-list')).toBe(shardOf.get('d-one'));
    // The largest group (a's three pages) goes first, into the first shard.
    expect(planned.shards[0]).toEqual(['a-one', 'a-three', 'a-two']);
    expect(planned.shards.flat().sort()).toEqual(ids(planned.entries).sort());
  });

  it('never makes more than 20 shards, however many hosts', () => {
    const rows = Array.from({ length: 45 }, (_, index) =>
      browser(`h-${String(index)}`, `https://h${String(index)}.example.test/`),
    );
    const planned = planCollect(inputs(rows), ALL);
    expect(planned.shards).toHaveLength(MAX_COLLECT_SHARDS);
    expect(planned.shards.flat()).toHaveLength(45);
    expect(packShards([], 20)).toEqual([]);
  });

  it('terms_forbid rows are never planned, nor read through Wayback', () => {
    const rows = [
      row({
        id: 'terms-recipe',
        url: 'https://t.example.test/list',
        mode: 'manual',
        mode_reason: 'terms_forbid',
        mode_checked_on: CHECKED,
        owner_item: 'fixture-terms-item',
        recipe: 'terms-export',
      }),
      row({
        id: 'terms-wayback',
        url: 'https://t.example.test/page',
        mode: 'manual',
        mode_reason: 'terms_forbid',
        mode_checked_on: CHECKED,
        owner_item: 'fixture-terms-page',
        mirror: 'wayback',
      }),
    ];
    const planned = planCollect(
      inputs(rows, { recipes: [recipe('terms-export', 'terms-recipe', ['t.example.test'])] }),
      ALL,
    );
    expect(planned.entries).toEqual([]);
    expect(planned.shards).toEqual([]);
    expect(entriesForIds(['terms-recipe', 'terms-wayback'], inputs(rows)).dropped).toEqual([
      { sourceId: 'terms-recipe', reason: 'terms_forbid' },
      { sourceId: 'terms-wayback', reason: 'terms_forbid' },
    ]);

    // When the terms decision file opens the host, terms_forbid rows are planned instead of dropped,
    // while technical refusals (login_or_captcha or host challenges) remain dropped.
    const opened = planCollect(
      inputs(
        [
          ...rows,
          row({
            id: 'login-blocked',
            url: 'https://t.example.test/login-gated',
            mode: 'manual',
            mode_reason: 'login_or_captcha',
            mode_checked_on: CHECKED,
            owner_item: 'fixture-login-item',
            recipe: 'terms-export',
          }),
        ],
        {
          recipes: [recipe('terms-export', 'terms-recipe', ['t.example.test'])],
          termsDecisions: new Map([['t.example.test', 'allow']]),
        },
      ),
      ALL,
    );
    expect(ids(opened.entries)).toEqual(['terms-recipe', 'terms-wayback']);
    expect(opened.summary.dropped.terms_forbid).toBe(0);
    expect(opened.summary.dropped.local_only).toBe(1);
  });

  it('a browser-local row is not planned, but its mirror is', () => {
    const local = {
      mode: 'browser-local' as const,
      mode_reason: 'challenge_honest_browser' as const,
      mode_checked_on: CHECKED,
    };
    const rows = [
      row({
        id: 'local-plain',
        url: 'https://l.example.test/a',
        owner_item: 'fixture-a',
        ...local,
      }),
      row({
        id: 'local-wayback',
        url: 'https://l.example.test/b',
        owner_item: 'fixture-b',
        mirror: 'wayback',
        ...local,
      }),
    ];
    const entries = planEntries(inputs(rows), ALL);
    expect(entries).toEqual([
      {
        sourceId: 'local-wayback',
        state: null,
        url: 'https://l.example.test/b',
        action: { kind: 'mirror', mirror: 'wayback' },
        hosts: [...WAYBACK_HOSTS].sort(),
        consumer: false,
      },
    ]);
  });

  it('Corpus Law may serve a statute whose own terms forbid automated reading (D-1005)', () => {
    const rows = [
      row({
        id: 'code-terms',
        url: 'https://code.example.test/',
        state: 'HI',
        mode: 'manual',
        mode_reason: 'terms_forbid',
        mode_checked_on: CHECKED,
        owner_item: 'fixture-code',
        mirror: 'corpus_law',
      }),
    ];
    const [entry] = planEntries(inputs(rows), ALL);
    expect(entry?.action).toEqual({ kind: 'mirror', mirror: 'corpus_law' });
    expect(entry?.hosts).toEqual(['corpuslaw.us']);
  });

  it('a host struck out in CI moves its rows: two strikes take the mirror, one makes http a render', () => {
    const rows = [
      row({ id: 'plain', url: 'https://p.example.test/page', terms_read_on: CHECKED }),
      row({ id: 'mirrored', url: 'https://m.example.test/page', mirror: 'wayback' }),
    ];
    const at = '2026-12-06T02:37:00.000Z';
    const hostModes: HostModes = {
      'p.example.test': {
        mode: 'browser',
        consecutive_challenges: 1,
        last_result: 'challenge',
        last_checked_at: at,
        since: at,
      },
      'm.example.test': {
        mode: 'browser-local',
        consecutive_challenges: 2,
        last_result: 'challenge',
        last_checked_at: at,
        since: at,
      },
    };
    expect(planEntries(inputs(rows), ALL)).toEqual([]);
    const entries = planEntries(inputs(rows, { hostModes }), ALL);
    expect(entries.map((entry) => [entry.sourceId, entry.action.kind])).toEqual([
      ['mirrored', 'mirror'],
      ['plain', 'render'],
    ]);
  });

  it('a row read by another job is a consumer; one scheduled only on collect is not', () => {
    const rows = [
      browser('read-by-crawl', 'https://r.example.test/a', {
        schedule: { workflow: 'pipeline-snapshots.yml', job: 'snapshots', cron: '53 5 * * *' },
      }),
      browser('collect-only', 'https://r.example.test/b', {
        schedule: { workflow: 'pipeline-crawl.yml', job: 'collect', cron: '37 2 * * 0' },
      }),
      browser('host-row', 'https://s.example.test/', { kind: 'crawl_host' }),
      browser('no-schedule', 'https://r.example.test/c'),
    ];
    expect(planEntries(inputs(rows), ALL).map((entry) => [entry.sourceId, entry.consumer])).toEqual(
      [
        ['collect-only', false],
        ['host-row', true],
        ['no-schedule', false],
        ['read-by-crawl', true],
      ],
    );
  });

  it('takes only the asked states or source, and an http row with no recipe is never planned', () => {
    const rows = [
      browser('nc-page', 'https://nc.example.test/', { state: 'NC' }),
      browser('wa-page', 'https://wa.example.test/', { state: 'WA' }),
      browser('no-state', 'https://x.example.test/'),
      row({ id: 'http-page', url: 'https://h.example.test/', state: 'NC' }),
      row({ id: 'link-page', url: 'https://k.example.test/', state: 'NC', link_only: true }),
    ];
    expect(ids(planEntries(inputs(rows), { states: ['NC'], source: null }))).toEqual(['nc-page']);
    expect(ids(planEntries(inputs(rows), { states: 'all', source: 'wa-page' }))).toEqual([
      'wa-page',
    ]);
    expect(ids(planEntries(inputs(rows), ALL))).toEqual(['nc-page', 'no-state', 'wa-page']);
  });

  it('a browser row whose terms are not read is dropped as terms_unread, and the summary counts it', () => {
    const at = '2026-12-06T02:37:00.000Z';
    const rows = [
      browser('read', 'https://r.example.test/a', { state: 'NC' }),
      browser('unread', 'https://u.example.test/a', { state: 'NC', terms_read_on: null }),
      // A recipe on an unread browser row runs no request either.
      browser('unread-recipe', 'https://v.example.test/list', {
        state: 'NC',
        terms_read_on: null,
        recipe: 'v-export',
      }),
      // An http row struck to `browser` in CI is a new browser render too.
      row({ id: 'struck-unread', url: 'https://w.example.test/page', state: 'NC' }),
      // An http row with a recipe keeps its HTTP path, read terms or not.
      row({
        id: 'http-recipe',
        url: 'https://x.example.test/list',
        state: 'NC',
        recipe: 'x-export',
      }),
      row({ id: 'http-page', url: 'https://y.example.test/', state: 'NC' }),
      browser('other-state', 'https://z.example.test/', { state: 'WA', terms_read_on: null }),
    ];
    const hostModes: HostModes = {
      'w.example.test': {
        mode: 'browser',
        consecutive_challenges: 1,
        last_result: 'challenge',
        last_checked_at: at,
        since: at,
      },
    };
    const given = inputs(rows, {
      hostModes,
      recipes: [
        recipe('v-export', 'unread-recipe', ['v.example.test']),
        recipe('x-export', 'http-recipe', ['x.example.test']),
      ],
    });
    const planned = planCollect(given, { states: ['NC'], source: null });
    expect(ids(planned.entries)).toEqual(['http-recipe', 'read']);
    expect(planned.summary).toEqual({
      planned: 2,
      dropped: { local_only: 0, terms_forbid: 0, terms_unread: 3, not_planned: 1 },
    });
    expect(planCollect(given, ALL).summary.dropped.terms_unread).toBe(4);
    expect(entriesForIds(['unread', 'unread-recipe', 'struck-unread'], given).dropped).toEqual([
      { sourceId: 'unread', reason: 'terms_unread' },
      { sourceId: 'unread-recipe', reason: 'terms_unread' },
      { sourceId: 'struck-unread', reason: 'terms_unread' },
    ]);
  });

  it('a source asked for by id is taken as the register and the hosts stand now', () => {
    const rows = [browser('page', 'https://q.example.test/')];
    const at = '2026-12-09T03:00:00.000Z';
    const struck: HostModes = {
      'q.example.test': {
        mode: 'browser-local',
        consecutive_challenges: 2,
        last_result: 'challenge',
        last_checked_at: at,
        since: at,
      },
    };
    expect(entriesForIds(['page', 'gone'], inputs(rows))).toEqual({
      entries: [expect.objectContaining({ sourceId: 'page' })],
      dropped: [{ sourceId: 'gone', reason: 'not_in_register' }],
    });
    expect(entriesForIds(['page'], inputs(rows, { hostModes: struck })).dropped).toEqual([
      { sourceId: 'page', reason: 'local_only' },
    ]);
  });

  it("the run's plan is kept under its run id and read back", async () => {
    const bucket = createMemoryBucket();
    expect(await readCollectPlan(bucket, 'run-1')).toBeNull();
    const plan = { run_id: 'run-1', made_at: '2026-12-13T02:37:00.000Z', shards: [['a', 'b']] };
    await writeCollectPlan(bucket, plan);
    expect(await readCollectPlan(bucket, 'run-1')).toEqual(plan);
    expect(collectPlanKey('run-1')).toBe('pipeline-state/browser/collect-plans/run-1.json');
    expect(() => collectPlanKey('../x')).toThrow();
    expect(CollectPlanFileSchema.safeParse({ shards: [[]] }).success).toBe(false);
  });
});
