import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { CARD_TYPES, FeedSnapshotItemSchema } from '@citizenrun/shared';
import type { FeedSnapshotItem } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  assessExportReplacement,
  assessPacing,
  assessVariety,
  assertFreshReviewAccount,
  assertLocalDatabaseUrl,
  buildOpenDwellBatch,
  clientAddressFor,
  countNdjsonLines,
  distinctGroups,
  EXPORT_FEED_KEYS,
  exportFileFailures,
  FeedCheckArgsError,
  feedLineKeys,
  formatReport,
  inspectFeedExport,
  manifestFileFailures,
  offSnapshotFailures,
  officeOnceSubjects,
  parseExportManifest,
  parseFeedCheckArgs,
  psqlArgs,
  reviewAccountFacts,
  storedBatchMatches,
  toPagedItem,
} from './feed-check.ts';
import type { FeedCheckReport, PagedItem } from './feed-check.ts';
import { PERF_POINTS } from './perf/points.ts';

const STANDIN = ['standin', '--base-url', 'http://localhost:8080'];
const DB = 'postgresql://u:p@localhost:5432/citizenrun_e2e';
const SEEDED = ['seeded', '--base-url', 'http://localhost:8080', '--database-url', DB, '--check'];

describe('feed check arguments', () => {
  it('standin defaults', () => {
    expect(parseFeedCheckArgs(STANDIN)).toEqual({
      mode: 'standin',
      baseUrl: 'http://localhost:8080',
      email: 'load_50@example.test',
      pointIndex: 0,
      databaseUrl: null,
      client: 'ios/1.0.0',
      out: null,
    });
  });
  it.each(['someone@example.test', 'load_51@example.test', 'PERF_01@example.test'])(
    'refuses another account',
    (email) => {
      const parse = () => parseFeedCheckArgs([...STANDIN, '--email', email]);
      expect(parse).toThrow(FeedCheckArgsError);
      expect(parse).toThrow(/--email/);
      expect(parse).not.toThrow(email);
      expect(() => clientAddressFor(email)).toThrow(FeedCheckArgsError);
    },
  );
  it('a local run gives each account its own address', () => {
    expect(clientAddressFor('load_50@example.test')).toBe('192.0.2.50');
    expect(clientAddressFor('load_01@example.test')).toBe('192.0.2.1');
    expect(clientAddressFor('perf_01@example.test')).toBe('192.0.2.101');
  });
  it('requires HTTPS before sending a review sign-in to a nonlocal host', () => {
    const parse = (url: string) => parseFeedCheckArgs(['standin', '--base-url', url]);
    expect(() => parse('http://staging.example.test')).toThrow(/--base-url/);
    expect(() => parse('http://localhost.example.test')).toThrow(/--base-url/);
    expect(parse('https://staging.example.test').baseUrl).toBe('https://staging.example.test');
    expect(parse('http://127.0.0.1:8080').baseUrl).toBe('http://127.0.0.1:8080');
  });
  it('refuses a database that is not local', () => {
    const url = 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin';
    for (const bad of [
      url.replace('localhost', 'db.example.org'),
      url.replace('_standin', ''),
      DB,
      url + '?host=db.example.org',
      url + '?options=anything',
      url.replace('postgresql', 'https'),
      url + '/../citizenrun_standin',
    ]) {
      expect(() => {
        assertLocalDatabaseUrl(bad, 'standin');
      }).toThrow(FeedCheckArgsError);
    }
    expect(() => {
      assertLocalDatabaseUrl(url, 'standin');
    }).not.toThrow();
    expect(() => {
      assertLocalDatabaseUrl('postgres://127.0.0.1/citizenrun_e2e', 'seeded');
    }).not.toThrow();
  });
  it('seeded arguments', () => {
    expect(parseFeedCheckArgs([...SEEDED, 'pacing,personalize'])).toMatchObject({
      mode: 'seeded',
      databaseUrl: DB,
      checks: ['pacing', 'personalize'],
      previousExport: null,
      dataBucket: 'e2e-data',
      waitSeconds: 0,
    });
    for (const checks of ['pacing,pacing', 'nothing', 'export', 'pacing,']) {
      expect(() => parseFeedCheckArgs([...SEEDED, checks])).toThrow(FeedCheckArgsError);
    }
    expect(() =>
      parseFeedCheckArgs([
        ...SEEDED.map((s) => (s.startsWith('http') ? 'https://staging.example.org' : s)),
        'pacing',
      ]),
    ).toThrow(/--base-url/);
    expect(() => parseFeedCheckArgs(['seeded', ...STANDIN.slice(1), '--check', 'pacing'])).toThrow(
      /--database-url/,
    );
    expect(
      parseFeedCheckArgs([
        ...SEEDED,
        'export',
        '--previous-export',
        'none',
        '--wait-seconds',
        '900',
      ]),
    ).toMatchObject({ waitSeconds: 900 });
    expect(() => parseFeedCheckArgs([...SEEDED, 'export', '--previous-export', '../bad'])).toThrow(
      /--previous-export/,
    );
    expect(() => parseFeedCheckArgs([...SEEDED, 'export-state', '--wait-seconds', '901'])).toThrow(
      /--wait-seconds/,
    );
  });
  it('rejects invalid options and traversal without reflecting values', () => {
    for (const [flag, value] of [
      ['--client', 'web/1.0.0'],
      ['--client', 'android/01.2.3'],
      ['--client', 'ios/1.2.10000'],
      ['--point', '20'],
      ['--point', '-1'],
      ['--point', '3.1'],
      ['--check', 'export'],
      ['--unknown', 'fixture'],
      ['--out', 'report.json'],
      ['--out', '.review-evidence/../report.json'],
    ] as const) {
      expect(() => parseFeedCheckArgs([...STANDIN, flag, value])).toThrow(flag);
    }
    expect(
      parseFeedCheckArgs([
        ...STANDIN,
        '--point',
        '19',
        '--client',
        'android/0.9999.2',
        '--out',
        '.review-evidence/report.json',
      ]),
    ).toMatchObject({ pointIndex: 19, client: 'android/0.9999.2' });
  });
});

function id(n: number): string {
  return `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
}
const OFFICE_IDS = [id(1), id(2), id(3)];
const REFS = {
  post: { post_id: id(1) },
  repost: { post_id: id(1), repost_ids: [id(2)] },
  office_share: { post_id: id(1) },
  run_against: { office_id: id(1), person_id: null },
  sleeper_win: { office_id: id(1), result_id: id(2), sleeper: 'close' },
  deadline: { office_id: id(1), election_id: id(2), trigger: 'closing', pinned: true },
  results: { office_id: id(1), result_id: id(2) },
  new_filing: { office_id: id(1), candidacy_id: id(2) },
  issue_spotlight: { office_ids: OFFICE_IDS, scope: 'nation', issue_id: 'rent' },
  paid_offices: { office_ids: OFFICE_IDS, scope: 'state' },
  nationwide_story: {
    office_ids: OFFICE_IDS,
    office_type_id: 'fixture',
    states: ['ZZ', 'ZZ', 'ZZ'],
    election_year: 2026,
  },
  suggested_follows: { targets: [{ type: 'office', id: id(1) }] },
  set_location: {},
  confirm_districts: {},
} as const;

function stored(
  n: number,
  type: FeedSnapshotItem['type'] = 'post',
  issue: string | null = null,
): FeedSnapshotItem {
  const ref = REFS[type];
  const key =
    type === 'post'
      ? 'post:'
      : type === 'deadline'
        ? 'deadline:'
        : type === 'results'
          ? 'result:'
          : 'office:';
  return FeedSnapshotItemSchema.parse({
    type,
    key: key + id(n),
    reason: n < 3 ? 'follow' : 'district',
    reason_ref: null,
    issue_id: issue,
    office_type_id: null,
    explore: false,
    features: null,
    score: 0,
    ref: 'office_id' in ref ? { ...ref, office_id: id(n) } : ref,
  });
}
function posts(n: number) {
  return Array.from({ length: n }, (_, i) => stored(i));
}
function varied(n = 100, types = 6): PagedItem[] {
  const kinds = [
    'run_against',
    'deadline',
    'results',
    'new_filing',
    'sleeper_win',
    'issue_spotlight',
  ];
  return Array.from({ length: n }, (_, i) => ({
    snapshotId: 'A',
    position: i,
    key: 'office:' + id(i),
    type: kinds[i % types] ?? 'post',
    officeIds: [id(i)],
  }));
}
describe('feed variety', () => {
  it('requires a fresh local load account but permits an existing staging account', () => {
    const local = {
      databaseUrl: 'postgres://localhost/citizenrun_standin',
      email: 'load_50@example.test',
    };
    expect(() => {
      assertFreshReviewAccount(local, false);
    }).toThrow('account already exists');
    expect(() => {
      assertFreshReviewAccount(local, true);
    }).not.toThrow();
    expect(() => {
      assertFreshReviewAccount({ databaseUrl: null, email: 'perf_01@example.test' }, false);
    }).not.toThrow();
  });
  it('requires matched districts for a new account without reporting the place', () => {
    const location = { isSet: true, districtCount: 3, placeName: 'Fixture' };
    expect(reviewAccountFacts(true, location)).toEqual({
      newAccount: true,
      districtCount: 3,
    });
    expect(() => reviewAccountFacts(true, { isSet: false, districtCount: 0 })).toThrow(
      'no matched districts',
    );
    expect(() => reviewAccountFacts(true, { isSet: true, districtCount: 0 })).toThrow(
      'no matched districts',
    );
    expect(reviewAccountFacts(false, location)).toEqual({
      newAccount: false,
      districtCount: 3,
    });
  });
  it('office-once subjects', () => {
    for (const type of CARD_TYPES) {
      const expected = ['deadline', 'run_against', 'new_filing', 'sleeper_win', 'results'].includes(
        type,
      )
        ? [id(1)]
        : ['issue_spotlight', 'paid_offices'].includes(type)
          ? OFFICE_IDS
          : [];
      expect(officeOnceSubjects(stored(1, type)), type).toEqual(expected);
    }
  });
  it('keeps the served item position even when earlier positions were skipped', () => {
    const item = {
      id: 'fixture',
      key: 'set_location',
      snapshotId: id(9),
      position: 5,
      explore: false,
      type: 'set_location',
      reason: {
        code: 'popular',
        labelKey: 'fixture',
        params: { name: null, office: null, place: null, state: null, issue: null },
      },
    } as const;
    expect(toPagedItem(item)).toEqual({
      key: item.key,
      snapshotId: id(9),
      position: 5,
      type: item.type,
      officeIds: [],
    });
  });
  it('a varied run passes', () => {
    expect(assessVariety(varied())).toMatchObject({
      ok: true,
      failures: [],
      itemCount: 100,
      snapshotCount: 1,
      typesInFirstItems: [
        'deadline',
        'issue_spotlight',
        'new_filing',
        'results',
        'run_against',
        'sleeper_win',
      ],
    });
  });
  it('under 100 items fails', () => {
    expect(assessVariety(varied(99))).toMatchObject({
      ok: false,
      failures: [expect.stringContaining('99')],
    });
  });
  it('four types fail even if a fifth arrives later', () => {
    const items = varied(101, 4);
    items[100] = {
      snapshotId: 'A',
      position: 100,
      key: 'post:' + id(100),
      officeIds: [],
      type: 'sleeper_win',
    };
    expect(assessVariety(items)).toMatchObject({
      ok: false,
      failures: ['4 card types in the first 100'],
    });
    expect(assessVariety(varied(100, 5)).ok).toBe(true);
  });
  it('a repeated office key fails', () => {
    const items = varied();
    const key = 'office:' + id(0);
    items[1] = { position: 1, type: 'deadline', officeIds: [id(1)], key, snapshotId: 'B' };
    expect(assessVariety(items)).toMatchObject({
      ok: false,
      repeatedOfficeKeys: [key],
      repeatedKeys: [key],
      failures: ['repeated item key', 'repeated office key'],
    });
  });
  it('an office twice in one snapshot fails, in a later snapshot it is counted', () => {
    const items = varied();
    const deadline = {
      snapshotId: 'A',
      position: 1,
      key: 'deadline:' + id(1),
      type: 'deadline',
      officeIds: [id(0)],
    };
    items[1] = deadline;
    expect(assessVariety(items)).toMatchObject({
      ok: false,
      failures: ['office twice in one snapshot'],
      officeTwiceInSnapshot: [{ snapshotId: 'A', officeId: id(0) }],
    });
    items[1] = { ...deadline, snapshotId: 'B' };
    expect(assessVariety(items)).toMatchObject({
      ok: true,
      snapshotCount: 2,
      officeAgainInLaterSnapshot: 1,
    });
  });
});

describe('snapshot pacing', () => {
  it('follow slots', () => {
    const items = posts(15);
    expect(assessPacing(items, 5)).toMatchObject({ ok: true, followSlotsChecked: 3 });
    items[1] = stored(1, 'run_against');
    expect(assessPacing(items, 5).failures).toContain('follow slots');
    expect(assessPacing(items, 2)).toMatchObject({ ok: true, followSlotsChecked: 0 });
  });
  it('three generated in a row while posts remain', () => {
    const items = posts(13);
    for (const i of [6, 7, 8]) items[i] = stored(i, 'run_against');
    expect(assessPacing(items, 3).failures).toContain('three generated in a row at 6');
    expect(assessPacing([...posts(12), ...items.slice(6, 9)], 3).ok).toBe(true);
  });
  it('issue spread holds only before the last untagged post', () => {
    const items = posts(21);
    for (const i of [6, 7, 9, 11]) items[i] = stored(i, 'post', 'rent');
    expect(assessPacing(items, 3)).toMatchObject({
      ok: false,
      issueWindowsChecked: 13,
      failures: ['issue rent 4 times in six at 6'],
    });
    const tail = Array.from({ length: 6 }, (_, i) =>
      stored(i + 21, 'post', i === 2 || i === 4 ? 'other' : 'rent'),
    );
    expect(assessPacing([...posts(21), ...tail], 3)).toMatchObject({
      ok: true,
      issueWindowsChecked: 13,
      lastUntaggedPostPosition: 20,
    });
  });
  it('pinned deadlines start the rules late', () => {
    const items = posts(15);
    for (let i = 0; i < 5; i++) items[i] = stored(i, i < 3 ? 'post' : 'deadline', 'rent');
    expect(assessPacing(items, 5)).toMatchObject({
      rulesStartAt: 5,
      issueWindowsChecked: 5,
      ok: true,
    });
  });
  it('posters are spaced', () => {
    const items = posts(31);
    items[10] = stored(10, 'sleeper_win');
    items[13] = stored(13, 'results');
    expect(assessPacing(items, 3).failures).toContain('two posters in five at 9');
    items[13] = stored(13);
    items[15] = stored(15, 'results');
    expect(assessPacing(items, 3)).toMatchObject({ ok: true, posterWindowsChecked: 27 });
  });
  it('pacing not exercised', () => {
    const items = Array.from({ length: 15 }, (_, i) => stored(i, 'post', String(i)));
    expect(assessPacing(items, 5)).toMatchObject({
      ok: false,
      lastUntaggedPostPosition: null,
      failures: ['pacing not exercised'],
    });
  });
  it('checks office subjects as well as keys outside the windows', () => {
    const items = posts(12);
    items.push(stored(1, 'run_against'), stored(1, 'deadline'), stored(1, 'run_against'));
    expect(assessPacing(items, 3).failures).toEqual([
      'office twice',
      'repeated office key',
      'office twice',
    ]);
  });
  it('open and dwell batch', () => {
    expect(buildOpenDwellBatch(varied(5), 3)).toEqual(
      [0, 1, 2].flatMap((position) => [
        {
          snapshotId: 'A',
          position,
          itemKey: 'office:' + id(position),
          event: 'open',
          value: null,
        },
        {
          snapshotId: 'A',
          position,
          itemKey: 'office:' + id(position),
          event: 'dwell',
          value: 4000,
        },
      ]),
    );
  });
  it('verifies the viewer and snapshot of each stored event even when arms match', () => {
    const items = varied(3);
    const events = buildOpenDwellBatch(items, 3);
    const rows = events.map((event) => ({
      event: event.event,
      item_key: event.itemKey,
      position: event.position,
      value: event.value,
      card_type: items[event.position]?.type ?? '',
      arm: 'rules',
      platform: 'ios',
      snapshot_id: event.snapshotId,
      correct_user: true,
    }));
    const batch = { items, events, snapshotId: 'A', arm: 'rules', platform: 'ios' };
    expect(storedBatchMatches(batch, rows)).toBe(true);
    expect(storedBatchMatches(batch, rows.slice(1))).toBe(false);
    expect(storedBatchMatches({ ...batch, snapshotId: 'B' }, rows)).toBe(false);
    const wrongPage = items.map((item) => ({ ...item, snapshotId: 'B' }));
    expect(storedBatchMatches({ ...batch, items: wrongPage }, rows)).toBe(false);
    for (const mismatch of [
      { snapshot_id: 'B' },
      { snapshot_id: null },
      { correct_user: false },
      { arm: 'model' },
      { platform: 'android' },
      { item_key: 'wrong' },
      { position: 0 },
      { value: null },
      { event: 'open' },
      { card_type: 'post' },
    ]) {
      const changed = rows.map((row, i) => (i === 5 ? { ...row, ...mismatch } : row));
      expect(storedBatchMatches(batch, changed)).toBe(false);
    }
  });
  it('rejects stored features while personalization is off even if the logging flag is false', () => {
    const item = stored(1);
    const off = { arm: 'rules', log_features: false, items: [item] };
    expect(offSnapshotFailures(off, 0)).toEqual([]);
    expect(offSnapshotFailures({ ...off, arm: 'model' }, 0)).not.toEqual([]);
    expect(offSnapshotFailures({ ...off, log_features: true }, 0)).not.toEqual([]);
    const leaked = { ...item, features: { base_score: 1 } };
    expect(offSnapshotFailures({ ...off, items: [item, leaked] }, 0)).toContain(
      'snapshot features while off',
    );
    expect(offSnapshotFailures(off, 1)).toContain('feature rows while off');
  });
  it('checks both rows of the personalization pair against the served item', () => {
    const item = {
      key: 'set_location',
      position: 4,
      type: 'set_location',
      snapshotId: 'A',
      officeIds: [],
    };
    const events = (['impression', 'open'] as const).map((event) => ({
      event,
      position: 4,
      itemKey: item.key,
      value: null,
      snapshotId: 'A',
    }));
    const batch = { items: [item], events, snapshotId: 'A', arm: 'rules', platform: 'android' };
    const rows = events.map(({ event }) => ({
      event,
      position: 4,
      item_key: item.key,
      value: null,
      snapshot_id: 'A',
      correct_user: true,
      card_type: item.type,
      arm: 'rules',
      platform: 'android',
    }));
    expect(storedBatchMatches(batch, rows)).toBe(true);
    expect(
      storedBatchMatches(
        batch,
        rows.map((row) => ({ ...row, correct_user: false })),
      ),
    ).toBe(false);
    expect(storedBatchMatches(batch, rows.toReversed())).toBe(false);
  });
});

describe('training export', () => {
  const feedRow = {
    ...Object.fromEntries([...EXPORT_FEED_KEYS].reverse().map((key) => [key, 0])),
    group: 'a'.repeat(16),
    snapshot: 'b'.repeat(16),
    session: null,
    day: '2026-01-01',
    card_type: 'post',
    arm: 'rules',
    model_version: null,
    explore: false,
    dwell_ms: null,
    features: { base_score: 1 },
  };
  const modelRow = {
    ...feedRow,
    arm: 'model',
    model_version: '20260101-abcdef0+20260102-bcdef01+20260103-cdef012',
    session: 'c'.repeat(16),
    explore: true,
    position: 7,
    engage: 1,
    deep: 1,
    hide: 1,
    dwell_ms: 4000,
  };
  const files = ['feed', 'votes', 'ease', 'matcher', 'search'].map((name) => ({
    name: name + '.ndjson.gz',
    rows: 0,
    bytes: 10,
    sha256: 'a'.repeat(64),
  }));
  const manifest = {
    export_id: id(1),
    created_at: '2026-01-01T00:00:00Z',
    window_days: 180,
    files,
    commit: 'a'.repeat(40),
  };
  it('export manifest', () => {
    expect(parseExportManifest(manifest)).toEqual(manifest);
    expect(manifestFileFailures(parseExportManifest(manifest))).toEqual([]);
    const partial = parseExportManifest({ ...manifest, files: files.slice(0, 4) });
    expect(manifestFileFailures(partial)).toContain('missing search.ndjson.gz');
    expect(() => parseExportManifest({ ...manifest, files: {} })).toThrow();
    expect(parseExportManifest({ ...manifest, commit: null }).commit).toBeNull();
    const { commit, ...missing } = manifest;
    expect(commit).toHaveLength(40);
    expect(() => parseExportManifest(missing)).toThrow();
  });
  it('rejects malformed file metadata, prefix and window', () => {
    for (const invalid of [
      { rows: -1 },
      { bytes: 1.5 },
      { sha256: 'A'.repeat(64) },
      { name: null },
    ]) {
      expect(() =>
        parseExportManifest({ ...manifest, files: [{ ...files[0], ...invalid }] }),
      ).toThrow();
    }
    for (const invalid of [
      { window_days: 179 },
      { prefix: null },
      { commit: 42 },
      { created_at: null },
      { export_id: 1 },
    ]) {
      expect(() => parseExportManifest({ ...manifest, ...invalid })).toThrow();
    }
  });
  it('rejects a replacement file with the same row count but different compressed bytes', () => {
    const data = gzipSync('{"fixture":1}\n');
    const other = gzipSync('{"fixture":2}\n');
    const file = {
      name: 'votes.ndjson.gz',
      rows: 1,
      bytes: data.byteLength,
      sha256: createHash('sha256').update(data).digest('hex'),
    };
    expect(other.byteLength).toBe(file.bytes);
    expect(exportFileFailures(file, data, countNdjsonLines(data))).toEqual([]);
    expect(exportFileFailures(file, other, countNdjsonLines(other))).toContain(
      'checksum differs for votes.ndjson.gz',
    );
    expect(exportFileFailures({ ...file, bytes: 0 }, data, 1)).toContain(
      'byte count differs for votes.ndjson.gz',
    );
    expect(exportFileFailures(file, data, 2)).toContain('row count differs for votes.ndjson.gz');
  });
  it('lines and groups', () => {
    const gz = gzipSync('{"group":"a"}\n{"group":"b"}\n{"group":"a"}\n');
    expect(countNdjsonLines(gz)).toBe(3);
    expect(distinctGroups(gz)).toBe(2);
    expect(countNdjsonLines(gzipSync(''))).toBe(0);
  });
  it('feed line keys', () => {
    const row = feedRow;
    const valid = gzipSync(JSON.stringify(row));
    expect(feedLineKeys(valid)).toEqual(EXPORT_FEED_KEYS);
    const extra = gzipSync(JSON.stringify({ ...row, user_id: 'fixture' }));
    expect(feedLineKeys(extra)).toContain('user_id');
    expect(inspectFeedExport(valid).failures).toEqual([]);
    expect(inspectFeedExport(extra).failures).toContain('unexpected feed line keys');
    const later = gzipSync(
      [JSON.stringify(row), JSON.stringify({ ...row, item_key: 'fixture' })].join('\n'),
    );
    expect(feedLineKeys(later)).toEqual(EXPORT_FEED_KEYS);
    expect(inspectFeedExport(later).failures).toContain('unexpected feed line keys');
  });
  it('rejects private fields and nonnumeric values inside later feature vectors', () => {
    for (const features of [{ user_id: 42 }, { base_score: 'fixture' }, null, []]) {
      const gz = gzipSync(
        [feedRow, { ...feedRow, features }].map((row) => JSON.stringify(row)).join('\n'),
      );
      const inspection = inspectFeedExport(gz);
      expect(inspection.failures).toContain('invalid feed features');
      expect(JSON.stringify(inspection)).not.toMatch(/user_id|fixture/);
    }
  });
  it('rejects private text and malformed values in allowed fields of a later line', () => {
    expect(inspectFeedExport(gzipSync(JSON.stringify(modelRow))).failures).toEqual([]);
    const fixtureEmail = 'person@example.test';
    for (const invalid of [
      { model_version: fixtureEmail },
      { arm: 'model', model_version: null },
      { model_version: modelRow.model_version },
      { arm: fixtureEmail },
      { card_type: fixtureEmail },
      { card_type: 'fixture' },
      { day: fixtureEmail },
      { day: '2026-02-30' },
      { explore: fixtureEmail },
      { position: fixtureEmail },
      { position: -1 },
      { position: 1.5 },
      { engage: fixtureEmail },
      { deep: 2 },
      { hide: true },
      { dwell_ms: fixtureEmail },
      { dwell_ms: -1 },
    ]) {
      const rows = [...Array.from({ length: 49 }, () => feedRow), { ...feedRow, ...invalid }];
      const inspection = inspectFeedExport(
        gzipSync(rows.map((row) => JSON.stringify(row)).join('\n')),
      );
      expect(inspection.count, JSON.stringify(invalid)).toBe(50);
      expect(inspection.failures, JSON.stringify(invalid)).toEqual(['invalid feed values']);
      expect(JSON.stringify(inspection)).not.toContain(fixtureEmail);
    }
  });
  it('rejects raw identifiers in place of pseudonyms without reporting them', () => {
    for (const field of ['group', 'snapshot', 'session']) {
      const inspection = inspectFeedExport(
        gzipSync(JSON.stringify({ ...feedRow, [field]: id(1) })),
      );
      expect(inspection.failures).toContain('invalid feed pseudonym');
      expect(JSON.stringify(inspection)).not.toContain(id(1));
    }
  });
  it('reports the observed schedule and distinguishes cleanup from a first export', () => {
    const schedule = [{ cron: '30 10 * * 0' }];
    expect(assessExportReplacement(schedule, 'none', null)).toEqual({
      facts: { cron: '30 10 * * 0', previousExport: 'none', previousObjectsRemaining: null },
      failures: [],
    });
    expect(assessExportReplacement(schedule, id(1), 0)).toEqual({
      facts: { cron: '30 10 * * 0', previousExport: id(1), previousObjectsRemaining: 0 },
      failures: [],
    });
    expect(assessExportReplacement(schedule, id(1), 1).failures).toContain(
      'previous export remains',
    );
    for (const invalid of [[], [...schedule, ...schedule], [{ cron: '0 0 * * *' }]]) {
      expect(assessExportReplacement(invalid, id(1), 0).failures).toContain(
        'incorrect export schedule',
      );
    }
  });
  it('rejects unreadable exports without returning row data', () => {
    expect(() => countNdjsonLines(new Uint8Array())).toThrow('invalid compressed export');
    expect(() => inspectFeedExport(gzipSync('fixture'))).toThrow('invalid export JSON');
    expect(() => distinctGroups(gzipSync('{}'))).toThrow('invalid export group');
  });
});

describe('local checks and reporting', () => {
  it('psql reads from standard input, read only', () => {
    const args = psqlArgs(DB, { email: 'x' });
    expect(args).toEqual([
      DB,
      '-X',
      '-q',
      '-A',
      '-t',
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      'email=x',
      '-f',
      '-',
    ]);
    expect(args).not.toContain('-c');
    expect(() => psqlArgs(DB, { 'bad=name': 'x' })).toThrow();
  });
  it('a report holds no secret', () => {
    const report = (account: string): FeedCheckReport => ({
      tool: 'feed-check',
      mode: 'seeded',
      startedAt: '2026-01-01T00:00:00Z',
      gitSha: 'a'.repeat(40),
      target: 'local',
      account: null,
      checks: [{ name: 'pacing', ok: true, facts: { account }, failures: [] }],
    });
    const secrets = ['123456', 'fixture-session'];
    for (const sensitive of ['seed_user_01@example.test', ...secrets]) {
      expect(() => formatReport(report(sensitive), secrets)).toThrow();
    }
    const safe = report('seed_user_01');
    expect(formatReport(safe, secrets)).toEqual(JSON.stringify(safe, null, 2));
  });
  it('a report holds no coordinates', () => {
    const point = PERF_POINTS[3];
    if (point === undefined) throw new Error('missing point');
    const report = (facts: Record<string, unknown>): FeedCheckReport => ({
      tool: 'feed-check',
      mode: 'standin',
      startedAt: '2026-01-01T00:00:00Z',
      gitSha: 'a'.repeat(40),
      target: 'local',
      account: null,
      checks: [{ name: 'location', ok: true, facts, failures: [] }],
    });
    for (const unsafe of [
      { lat: 1 },
      { position: { latitude: 1, longitude: 2 } },
      { point: [point.lat, point.lng] },
      { near: String(point.lng) },
    ]) {
      expect(() => formatReport(report(unsafe), []), JSON.stringify(unsafe)).toThrow();
    }
    const safe = report({ pointIndex: point.index, state: point.state, ratio: 0.5, items: 100 });
    expect(formatReport(safe, [])).toEqual(JSON.stringify(safe, null, 2));
  });
});
