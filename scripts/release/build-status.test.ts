import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endOf, errorLines, orderBuilds, parseBuilds, reportOutcome } from './build-status.ts';
import type { EasAnswer } from './build-status.ts';

const COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const IOS = '11111111-1111-4111-8111-111111111111';
const ANDROID = '22222222-2222-4222-8222-222222222222';
/** The service's answer for one build, with a name and a log address that must not be repeated. */
function build(platform: string, id: string, change: object = {}): object {
  return {
    id,
    platform,
    status: 'IN_QUEUE',
    buildProfile: 'production',
    gitCommitHash: COMMIT,
    message: 'run 77',
    initiatingActor: { displayName: 'fixture-person' },
    logFileUrls: ['https://logs.example.test/fixture-signature'],
    ...change,
  };
}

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

  /** A build service that keeps what it took; `takes` says which platforms, `answers` if it says so. */
  function service(options: { takes?: string[]; answers?: boolean; lists?: boolean } = {}): {
    eas: (args: readonly string[]) => Promise<EasAnswer>;
    kept: object[];
    orders: string[];
    options: { takes: string[]; answers: boolean; lists: boolean };
  } {
    const state = { takes: ['ios', 'android'], answers: true, lists: true, ...options };
    const kept: object[] = [];
    const orders: string[] = [];
    const ids: Record<string, string> = { ios: IOS, android: ANDROID };
    return {
      kept,
      orders,
      options: state,
      eas: (args) => {
        const flag = (name: string): string => args[args.indexOf(name) + 1] ?? '';
        if (args[0] === 'build:list') {
          expect(flag('--git-commit-hash')).toBe(COMMIT);
          expect(flag('--build-profile')).toBe('production');
          return Promise.resolve(
            state.lists
              ? { ok: true, stdout: JSON.stringify(kept), stderr: '' }
              : { ok: false, stdout: '', stderr: 'Error: no network' },
          );
        }
        expect(args.slice(0, 1)).toEqual(['build']);
        expect(args).toEqual(expect.arrayContaining(['--non-interactive', '--no-wait', '--json']));
        const platform = flag('--platform');
        orders.push(platform);
        const wanted = platform === 'all' ? ['ios', 'android'] : [platform];
        const taken = wanted
          .filter((name) => state.takes.includes(name))
          .map((name) =>
            build(name.toUpperCase(), ids[name] ?? '', { message: flag('--message') }),
          );
        kept.push(...taken);
        const ok = taken.length === wanted.length && state.answers;
        return Promise.resolve({
          ok,
          stdout: ok ? JSON.stringify(taken) : '',
          stderr: ok ? '' : 'Linked to @fixture-person/app\nError: no credentials for Android\n',
        });
      },
    };
  }

  const order = (
    fake: ReturnType<typeof service>,
    change: Record<string, string> = {},
  ): Promise<number> => {
    writeFileSync(join(dir, 'output'), '');
    return orderBuilds(
      { ...env, PROFILE: 'production', PLATFORM: 'all', COMMIT, GITHUB_RUN_ID: '77', ...change },
      fake.eas,
    );
  };
  const output = (): string => readFileSync(join(dir, 'output'), 'utf8');
  const BOTH = `builds=ios:${IOS},android:${ANDROID}\n`;

  it('a queued build is not called a finished one, and nothing private is repeated', async () => {
    expect(await order(service())).toBe(0);
    expect(summary()).toContain('Asked for, not built yet');
    expect(summary()).not.toContain('finished');
    expect(output()).toBe(BOTH);
    expect(parseBuilds(output().trim().replace('builds=', ''))).toHaveLength(2);
    expect(`${summary()}${printed.join('\n')}`).not.toMatch(/fixture-person|fixture-signature/);
  });

  it('one platform taken and one not is red, and names the one that was taken', async () => {
    expect(await order(service({ takes: ['ios'] }))).toBe(1);
    expect(output()).toBe(`builds=ios:${IOS}\n`);
    expect(summary()).toContain('no Android build was accepted');
    expect(printed.join('\n')).toContain('Error: no credentials for Android');
    expect(printed.join('\n')).not.toContain('fixture-person');
  });

  it('a run that is repeated asks only for what it does not have yet', async () => {
    const fake = service({ takes: ['ios'] });
    await order(fake);
    fake.options.takes = ['ios', 'android'];
    expect(await order(fake)).toBe(0);
    expect(output()).toBe(BOTH);
    expect(await order(fake)).toBe(0);
    expect(output()).toBe(BOTH);
    expect(fake.orders).toEqual(['all', 'android']);
  });

  it('a lost answer orders nothing twice', async () => {
    const fake = service({ answers: false });
    expect(await order(fake)).toBe(0);
    expect(output()).toBe(BOTH);
    expect(await order(fake)).toBe(0);
    expect(fake.orders).toEqual(['all']);
  });

  it('a failed build of this run is not ordered again either', async () => {
    const fake = service();
    fake.kept.push(build('IOS', IOS, { status: 'ERRORED' }));
    expect(await order(fake, { PLATFORM: 'ios' })).toBe(0);
    expect(fake.orders).toEqual([]);
  });

  it('asks for nothing while it cannot see what was asked for before', async () => {
    const fake = service({ lists: false });
    expect(await order(fake)).toBe(1);
    expect(fake.orders).toEqual([]);
    expect(output()).toBe('builds=\n');
  });

  it('asks for nothing without the number of its run', async () => {
    const fake = service();
    expect(await order(fake, { GITHUB_RUN_ID: '' })).toBe(1);
    expect(fake.orders).toEqual([]);
  });

  it('a build of another run, commit or profile is not taken for its own', async () => {
    const fake = service();
    fake.kept.push(
      build('IOS', IOS, { message: 'run 7' }),
      build('IOS', IOS, { gitCommitHash: 'another' }),
      build('IOS', IOS, { buildProfile: 'preview' }),
    );
    expect(await order(fake, { PLATFORM: 'ios' })).toBe(0);
    expect(fake.orders).toEqual(['ios']);
  });

  it('shows the errors of the build tool without links and names', () => {
    const text =
      '\u001b[31mApple Team ABC (Fixture Person)\u001b[39m\n' +
      'Failed to build @fixture-person/app, see https://logs.example.test/x?sig=1 or a@example.test\n';
    expect(errorLines(text)).toEqual(['Failed to build [name], see [link] or [name]']);
  });

  /** Runs the second step against answers in order, the last of which repeats. */
  async function outcome(
    answers: Record<string, string[]>,
    builds: string,
    platform = 'all',
  ): Promise<number> {
    let clock = 0;
    return reportOutcome(
      { ...env, PLATFORM: platform, BUILDS: builds },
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

  it('is not green for one platform of two', async () => {
    const finished = { [IOS]: ['FINISHED'] };
    expect(await outcome(finished, `ios:${IOS}`, 'ios')).toBe(0);
    expect(await outcome(finished, `ios:${IOS}`)).toBe(1);
    expect(summary()).toContain('| Android | - | not accepted |');
  });

  it('a build that does not end, or a service that does not answer, is not known yet', async () => {
    expect(await outcome({ [IOS]: ['IN_QUEUE'] }, `ios:${IOS}`, 'ios')).toBe(1);
    expect(await outcome({}, `ios:${IOS}`, 'ios')).toBe(1);
    expect(summary()).toContain(`| iOS | \`${IOS}\` | not known yet |`);
    expect(await outcome({}, '')).toBe(1);
  });
});
