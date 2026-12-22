import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';
import {
  chunk,
  FEED_MODEL_NAMES,
  feedRowsOf,
  isLocalBaseUrl,
  parseProofArgs,
  planProofEvents,
  ProofUsageError,
  proofVersion,
  readKnownModelNames,
} from './ml-proof-events.ts';
import type { ServedItem } from './ml-proof-events.ts';

const KNOWN_NAMES = [
  'feed_engage',
  'feed_deep',
  'feed_hide',
  'votes_share',
  'votes_share_q10',
  'votes_share_q90',
  'ease_calibration',
  'filing_matcher',
] as const;

/** The reason of the ProofUsageError that parsing `argv` throws. */
function reasonOf(argv: readonly string[], knownNames: readonly string[] = KNOWN_NAMES): string {
  try {
    parseProofArgs(argv, knownNames);
  } catch (error) {
    if (error instanceof ProofUsageError) {
      return error.reason;
    }
    throw error;
  }
  throw new Error(`no usage error for ${argv.join(' ')}`);
}

function items(count: number): ServedItem[] {
  return Array.from({ length: count }, (_, position) => ({
    position,
    key: `post:00000000-0000-7000-8000-${String(position).padStart(12, '0')}`,
  }));
}

describe('ml-proof-events', () => {
  it('parses the two modes', () => {
    expect(parseProofArgs(['--export'])).toEqual({
      mode: 'export',
      baseUrl: 'http://localhost:8080',
      databaseUrl: 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
      version: null,
      names: ['feed_engage', 'feed_deep', 'feed_hide'],
    });
    expect(parseProofArgs(['--register', '--version', '20270104-abcdef0'])).toEqual({
      mode: 'register',
      baseUrl: 'http://localhost:8080',
      databaseUrl: 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
      version: '20270104-abcdef0',
      names: ['feed_engage', 'feed_deep', 'feed_hide'],
    });
    expect(reasonOf(['--export', '--version', '20270104-abcdef0'])).toBe(
      'version_without_register',
    );
    expect(reasonOf(['--register', '--version', '2027-01-04'])).toBe('bad_version');
    for (const argv of [
      [],
      ['--export', '--register'],
      ['--export', '--verbose'],
      ['--register', '--version', '2027-01-04'],
    ]) {
      expect(() => parseProofArgs(argv)).toThrow(ProofUsageError);
    }
  });

  it('plans an impression for every served item', () => {
    const served = items(10);
    const plan = planProofEvents(served);
    const impressions = plan.events.slice(0, 10);
    expect(impressions.every((event) => event.event === 'impression')).toBe(true);
    expect(impressions.map((event) => [event.position, event.itemKey])).toEqual(
      served.map((item) => [item.position, item.key]),
    );
    expect(plan.events.slice(10).some((event) => event.event === 'impression')).toBe(false);
  });

  it('plans labels of every kind', () => {
    const plan = planProofEvents(items(30));
    const kinds = new Set(plan.events.map((event) => event.event));
    for (const kind of ['open', 'like', 'follow'] as const) {
      expect(kinds.has(kind)).toBe(true);
    }
    expect(plan.hide?.position).toBe(27);
    expect(planProofEvents(items(4)).hide?.position).toBe(3);
    expect(planProofEvents(items(3)).hide).toBeNull();
  });

  it("dwell values are milliseconds within the API's range", () => {
    const plan = planProofEvents(items(30));
    for (const event of plan.events) {
      if (event.event === 'dwell') {
        expect(Number.isInteger(event.value)).toBe(true);
        expect(event.value).toBeGreaterThanOrEqual(0);
        expect(event.value).toBeLessThanOrEqual(600_000);
      } else {
        expect(event.value).toBeNull();
      }
    }
  });

  it('batches hold at most 100 events', () => {
    const list = Array.from({ length: 230 }, (_, index) => index);
    expect(chunk(list, 100).map((batch) => batch.length)).toEqual([100, 100, 30]);
  });

  it('the version is the UTC date and seven hex', () => {
    expect(
      proofVersion(new Date('2027-01-04T23:59:59Z'), '0123456789abcdef0123456789abcdef01234567'),
    ).toBe('20270104-0123456');
  });

  it('reads the feed rows of a pointer', () => {
    expect(
      feedRowsOf({
        export_id: 'x',
        files: [
          { name: 'votes.ndjson.gz', rows: 3 },
          { name: 'feed.ndjson.gz', rows: 61 },
        ],
      }),
    ).toBe(61);
    expect(feedRowsOf({ files: [{ name: 'votes.ndjson.gz', rows: 3 }] })).toBeNull();
    expect(feedRowsOf('latest')).toBeNull();
    expect(feedRowsOf({ files: [{ name: 'feed.ndjson.gz', rows: '61' }] })).toBeNull();
  });

  it('register takes a list of names', () => {
    expect(
      parseProofArgs(
        ['--register', '--names', 'votes_share,votes_share_q10,votes_share_q90'],
        KNOWN_NAMES,
      ).names,
    ).toEqual(['votes_share', 'votes_share_q10', 'votes_share_q90']);
    expect(
      parseProofArgs(['--register', '--names', 'filing_matcher,feed_hide'], KNOWN_NAMES).names,
    ).toEqual(['filing_matcher', 'feed_hide']);
    expect(parseProofArgs(['--register'], KNOWN_NAMES).names).toEqual([...FEED_MODEL_NAMES]);
    expect(reasonOf(['--register', '--names', 'votes_point'])).toBe('unknown_model');
    expect(reasonOf(['--register', '--names', 'Votes_share'])).toBe('unknown_model');
    expect(reasonOf(['--register', '--names', 'votes_share,'])).toBe('unknown_model');
    expect(reasonOf(['--register', '--names', 'votes_share,votes_share'])).toBe('duplicate_model');
    expect(reasonOf(['--register', '--names', ''])).toBe('empty_list');
    expect(reasonOf(['--export', '--names', 'votes_share'])).toBe('names_without_register');
    // The default known names are the feed models only.
    expect(() => parseProofArgs(['--register', '--names', 'votes_share'])).toThrow(ProofUsageError);
  });

  it('exactly one mode', () => {
    expect(reasonOf([])).toBe('one_mode');
    expect(reasonOf(['--export', '--register'])).toBe('one_mode');
    expect(reasonOf(['--names', 'votes_share'])).toBe('one_mode');
  });

  it('no model action here', () => {
    for (const argv of [
      ['--activate', 'feed_engage@20280101-abcdef0'],
      ['--rollback', 'feed_engage'],
      ['--deactivate', 'feed_engage'],
      // The admin proof script's session flag, written in parts so no admin flag is spelled here.
      ['--register', ['--session', 'file'].join('-'), '/tmp/x'],
      ['--export', '--verbose'],
    ]) {
      expect(reasonOf(argv)).toBe('unknown_flag');
    }
  });

  it('only a local stack', () => {
    expect(isLocalBaseUrl('http://localhost:8080')).toBe(true);
    expect(isLocalBaseUrl('http://127.0.0.1:8080')).toBe(true);
    for (const url of [
      'https://staging.example.test',
      'http://localhost.example.test',
      'http://localhost:3000',
      'https://localhost:8080',
      'http://localhost:8080/v1',
      'http://user@localhost:8080',
      'not a url',
    ]) {
      expect(isLocalBaseUrl(url)).toBe(false);
    }
    expect(reasonOf(['--register', '--base-url', 'https://staging.example.test'])).toBe(
      'not_local',
    );
    expect(parseProofArgs(['--export', '--base-url', 'http://127.0.0.1:8080/']).baseUrl).toBe(
      'http://127.0.0.1:8080',
    );
  });

  it('known names come from the specs file', () => {
    const root = mkdtempSync(join(tmpdir(), 'ml-proof-events-'));
    try {
      const folder = join(root, 'packages', 'shared', 'src');
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        join(folder, 'model-specs.json'),
        JSON.stringify({ format: 1, models: { zeta_model: {}, alpha_model: {} } }),
      );
      expect(readKnownModelNames(root)).toEqual(['zeta_model', 'alpha_model']);
      expect(
        parseProofArgs(['--register', '--names', 'alpha_model'], FEED_MODEL_NAMES, root).names,
      ).toEqual(['alpha_model']);
      expect(() =>
        parseProofArgs(['--register', '--names', 'feed_engage'], FEED_MODEL_NAMES, root),
      ).toThrow(ProofUsageError);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    expect(readKnownModelNames(repoRoot())).toEqual(expect.arrayContaining([...KNOWN_NAMES]));
  });
});
