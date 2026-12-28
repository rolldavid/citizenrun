import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endOf, parseBuilds, readQueued, reportOutcome, reportQueued } from './build-status.ts';

const COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const IOS = '11111111-1111-4111-8111-111111111111';
const ANDROID = '22222222-2222-4222-8222-222222222222';
const WANTED = { profile: 'production', platform: 'all', commit: COMMIT };

/** The service's answer for one build, with a name and a log address that must not be repeated. */
function build(platform: string, id: string, change: object = {}): object {
  return {
    id,
    platform,
    status: 'IN_QUEUE',
    buildProfile: 'production',
    gitCommitHash: COMMIT,
    initiatingActor: { displayName: 'fixture-person' },
    logFileUrls: ['https://logs.example.test/fixture-signature'],
    ...change,
  };
}

const BOTH = JSON.stringify([build('IOS', IOS), build('ANDROID', ANDROID)]);

describe('readQueued', () => {
  it('reads the accepted builds', () => {
    expect(readQueued(BOTH, WANTED)).toEqual({
      builds: [
        { platform: 'ios', id: IOS },
        { platform: 'android', id: ANDROID },
      ],
      problems: [],
    });
  });

  it('names a build that is missing or is another one', () => {
    const only = JSON.stringify([build('IOS', IOS, { gitCommitHash: 'another' })]);
    expect(readQueued(only, WANTED).problems).toEqual([
      'the iOS build has another commit',
      'no Android build was accepted',
    ]);
    for (const answer of ['', 'not json', '{}', '[]', '[{"id":"x","platform":"IOS"}]']) {
      expect(readQueued(answer, { ...WANTED, platform: 'ios' }), answer).toEqual({
        builds: [],
        problems: ['no iOS build was accepted'],
      });
    }
  });
});

describe('endOf', () => {
  it('knows the ends of a build and nothing else', () => {
    const status = (value: string): string => JSON.stringify({ status: value });
    expect(endOf(status('FINISHED'))).toBe('finished');
    expect(endOf(status('ERRORED'))).toBe('failed');
    expect(endOf(status('CANCELED'))).toBe('canceled');
    for (const open of ['NEW', 'IN_QUEUE', 'IN_PROGRESS', 'PENDING_CANCEL']) {
      expect(endOf(status(open)), open).toBeNull();
    }
    expect(endOf('')).toBeNull();
  });
});

describe('the two reports', () => {
  let dir = '';
  let printed: string[] = [];
  let env: Record<string, string> = {};

  const summary = (): string => readFileSync(join(dir, 'summary'), 'utf8');

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'build-status-'));
    printed = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => {
      printed.push(line);
    });
    env = { GITHUB_OUTPUT: join(dir, 'output'), GITHUB_STEP_SUMMARY: join(dir, 'summary') };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('a queued build is not called a finished one, and nothing private is repeated', () => {
    const code = reportQueued(BOTH, {
      ...env,
      PROFILE: 'production',
      PLATFORM: 'all',
      COMMIT,
    });
    expect(code).toBe(0);
    expect(summary()).toContain('Asked for, not built yet');
    expect(summary()).not.toContain('finished');
    const output = readFileSync(join(dir, 'output'), 'utf8');
    expect(output).toBe(`builds=ios:${IOS},android:${ANDROID}\n`);
    expect(parseBuilds(output.trim().replace('builds=', ''))).toHaveLength(2);
    expect(`${summary()}${printed.join('\n')}`).not.toMatch(/fixture-person|fixture-signature/);
  });

  it('a request that was not taken is red', () => {
    expect(reportQueued('', { ...env, PROFILE: 'production', PLATFORM: 'ios', COMMIT })).toBe(1);
    expect(summary()).toContain('no iOS build was accepted');
  });

  /** Runs the second step against answers in order, the last of which repeats. */
  async function outcome(answers: Record<string, string[]>, builds: string): Promise<number> {
    let clock = 0;
    return reportOutcome(
      { ...env, BUILDS: builds },
      {
        view: (id) => {
          const left = answers[id] ?? [];
          const status = left.length > 1 ? left.shift() : left[0];
          return status === undefined
            ? Promise.reject(new Error('no answer'))
            : Promise.resolve(JSON.stringify({ status }));
        },
        sleep: (ms) => {
          clock += ms;
          return Promise.resolve();
        },
        now: () => clock,
      },
    );
  }

  it('is green only when every build is finished', async () => {
    const both = `ios:${IOS},android:${ANDROID}`;
    expect(
      await outcome(
        { [IOS]: ['IN_QUEUE', 'IN_PROGRESS', 'FINISHED'], [ANDROID]: ['FINISHED'] },
        both,
      ),
    ).toBe(0);
    expect(await outcome({ [IOS]: ['FINISHED'], [ANDROID]: ['ERRORED'] }, both)).toBe(1);
    expect(summary()).toContain(`| Android | \`${ANDROID}\` | failed |`);
  });

  it('a build that does not end, or a service that does not answer, is not known yet', async () => {
    expect(await outcome({ [IOS]: ['IN_QUEUE'] }, `ios:${IOS}`)).toBe(1);
    expect(await outcome({}, `ios:${IOS}`)).toBe(1);
    expect(summary()).toContain(`| iOS | \`${IOS}\` | not known yet |`);
    expect(await outcome({}, '')).toBe(1);
  });
});
