import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appVersionOf, main, planBuild } from './plan-build.ts';
import type { BuildRequest, RefusalReason } from './plan-build.ts';
import { repoRoot } from '../lib/repo-root.ts';

// Made-up commits: the fixtures only need the shape.
const RELEASED = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const OTHER = '0123456789abcdef0123456789abcdef01234567';
const VERSION_REF = 'refs/tags/v1.2.0';
const PREVIEW_REF = 'refs/tags/preview-20260102-1';

/** A pushed version tag on the released commit; each case changes one thing. */
function request(change: Partial<BuildRequest> = {}): BuildRequest {
  return {
    event: 'push',
    ref: VERSION_REF,
    commit: RELEASED,
    tagCommit: RELEASED,
    onMain: true,
    profile: '',
    platform: '',
    appVersion: '1.2.0',
    productionCommit: RELEASED,
    ...change,
  };
}

function byHand(
  profile: string,
  platform: string,
  change: Partial<BuildRequest> = {},
): BuildRequest {
  return request({
    event: 'workflow_dispatch',
    ref: 'refs/heads/main',
    tagCommit: null,
    profile,
    platform,
    ...change,
  });
}

describe('planBuild', () => {
  it('allows the documented builds', () => {
    const cases: [string, BuildRequest, object][] = [
      [
        'the store tag',
        request(),
        { profile: 'production', platform: 'all', environment: 'production', certificate: true },
      ],
      [
        'one platform of the store tag, by hand',
        byHand('production', 'ios', { ref: VERSION_REF, tagCommit: RELEASED }),
        { profile: 'production', platform: 'ios', environment: 'production', certificate: false },
      ],
      [
        'a preview tag',
        request({ ref: PREVIEW_REF, productionCommit: null }),
        { profile: 'preview', platform: 'all', environment: 'staging', certificate: false },
      ],
      [
        'the Android closed test',
        byHand('closed-test', 'android', { productionCommit: null }),
        { profile: 'closed-test', platform: 'android', environment: 'staging' },
      ],
      [
        'a development build',
        byHand('development', 'ios'),
        { profile: 'development', platform: 'ios', environment: 'staging' },
      ],
      [
        'a preview build by hand',
        byHand('preview', 'all', { ref: 'refs/heads/staging' }),
        { profile: 'preview', platform: 'all', environment: 'staging' },
      ],
    ];
    for (const [name, input, plan] of cases) {
      expect(planBuild(input), name).toMatchObject({
        ok: true,
        plan: { ...plan, commit: RELEASED },
      });
    }
  });

  it('refuses everything else, with its reason', () => {
    const tagged = { ref: VERSION_REF, tagCommit: RELEASED };
    const cases: [string, BuildRequest, RefusalReason][] = [
      ['production from a branch', byHand('production', 'all'), 'ref'],
      [
        'production from the production branch',
        byHand('production', 'all', { ref: 'refs/heads/production' }),
        'ref',
      ],
      [
        'production from a preview tag',
        byHand('production', 'all', { ref: PREVIEW_REF, tagCommit: RELEASED }),
        'ref',
      ],
      ['another version', request({ appVersion: '1.2.1' }), 'version'],
      [
        'the right version on another commit',
        request({ productionCommit: OTHER }),
        'not_production',
      ],
      ['no released commit yet', request({ productionCommit: null }), 'no_production'],
      ['a tag that moved', request({ tagCommit: OTHER }), 'tag_moved'],
      ['a tag that is gone', request({ tagCommit: null }), 'tag_moved'],
      ['a test version tag', request({ ref: 'refs/tags/v1.2.0-rc.1' }), 'ref'],
      ['a version with a leading zero', request({ ref: 'refs/tags/v01.2.0' }), 'ref'],
      ['a preview tag without its number', request({ ref: 'refs/tags/preview-20260102' }), 'ref'],
      ['a pushed branch', request({ ref: 'refs/heads/main', tagCommit: null }), 'ref'],
      ['a preview tag off main', request({ ref: PREVIEW_REF, onMain: false }), 'not_on_main'],
      ['a branch commit off main', byHand('preview', 'all', { onMain: false }), 'not_on_main'],
      ['a main nobody could read', byHand('preview', 'all', { onMain: null }), 'main_unknown'],
      ['the closed test on iOS', byHand('closed-test', 'ios'), 'platform'],
      ['the closed test on both', byHand('closed-test', 'all'), 'platform'],
      ['the closed test from a version tag', byHand('closed-test', 'android', tagged), 'profile'],
      ['a preview from a version tag', byHand('preview', 'all', tagged), 'profile'],
      [
        'a development build from a preview tag',
        byHand('development', 'all', { ref: PREVIEW_REF, tagCommit: RELEASED }),
        'profile',
      ],
      [
        'a build from a work branch',
        byHand('preview', 'all', { ref: 'refs/heads/feature/x' }),
        'ref',
      ],
      ['a profile that is not offered', byHand('e2e', 'android'), 'profile'],
      ['no profile', byHand('', 'android'), 'profile'],
      ['a platform that is not offered', byHand('preview', 'web'), 'platform'],
      ['a schedule', request({ event: 'schedule' }), 'event'],
    ];
    for (const [name, input, reason] of cases) {
      expect(planBuild(input), name).toMatchObject({ ok: false, reason });
    }
  });
});

describe('appVersionOf', () => {
  it("reads the store app's version", () => {
    expect(appVersionOf(repoRoot())).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe('main', () => {
  let dir = '';
  let checkout = '';

  function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.test',
        GIT_COMMITTER_NAME: 'fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.test',
      },
    }).trim();
  }

  function commit(text: string): string {
    writeFileSync(join(checkout, 'file.txt'), text);
    git(checkout, 'add', 'file.txt');
    git(checkout, 'commit', '-m', text);
    return git(checkout, 'rev-parse', 'HEAD');
  }

  /** Runs the plan of the checkout; gives back the exit code, the outputs and the summary. */
  function run(env: Record<string, string>): { code: number; output: string; summary: string } {
    const output = join(dir, 'output');
    const summary = join(dir, 'summary');
    writeFileSync(output, '');
    writeFileSync(summary, '');
    const code = main(
      { ...env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
      checkout,
      '1.2.0',
    );
    return {
      code,
      output: readFileSync(output, 'utf8'),
      summary: readFileSync(summary, 'utf8'),
    };
  }

  const push = { EVENT_NAME: 'push', REF: VERSION_REF };

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    dir = mkdtempSync(join(tmpdir(), 'plan-build-'));
    checkout = join(dir, 'checkout');
    mkdirSync(checkout);
    git(dir, 'init', '--bare', '-b', 'main', 'origin.git');
    git(checkout, 'init', '-b', 'main');
    git(checkout, 'remote', 'add', 'origin', join(dir, 'origin.git'));
    commit('one');
    git(checkout, 'push', 'origin', 'main');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('plans the store build of the released commit, by a light and by an annotated tag', () => {
    const head = git(checkout, 'rev-parse', 'HEAD');
    git(checkout, 'push', 'origin', 'main:production');
    for (const annotated of [[], ['-a', '-m', 'fixture']]) {
      git(checkout, 'tag', '-f', ...annotated, 'v1.2.0');
      git(checkout, 'push', '-f', 'origin', 'v1.2.0');
      expect(run(push)).toEqual({
        code: 0,
        output:
          `profile=production\nplatform=all\nenvironment=production\ncommit=${head}\n` +
          'certificate=true\n',
        summary: '',
      });
    }
  });

  it('writes no plan for a refusal, and says why', () => {
    git(checkout, 'tag', 'v1.2.0');
    git(checkout, 'push', 'origin', 'v1.2.0');
    const unreleased = run(push);
    expect(unreleased).toMatchObject({ code: 1, output: '' });
    expect(unreleased.summary).toContain('no production branch');

    // The released commit is another one than the tagged commit.
    commit('two');
    git(checkout, 'push', 'origin', 'main', 'main:production');
    git(checkout, 'checkout', 'v1.2.0');
    expect(run(push)).toMatchObject({ code: 1, output: '' });

    // The tag was moved to the released commit after the run started.
    git(checkout, 'tag', '-f', 'v1.2.0', 'main');
    git(checkout, 'push', '-f', 'origin', 'v1.2.0');
    expect(run(push).summary).toContain('no longer points');
  });

  it('knows whether a commit is on main', () => {
    const closedTest = {
      EVENT_NAME: 'workflow_dispatch',
      REF: 'refs/heads/main',
      INPUT_PROFILE: 'closed-test',
      INPUT_PLATFORM: 'android',
    };
    expect(run(closedTest)).toMatchObject({ code: 0 });
    commit('not pushed');
    const off = run(closedTest);
    expect(off).toMatchObject({ code: 1, output: '' });
    expect(off.summary).toContain('not on main');
  });

  const preview = {
    EVENT_NAME: 'workflow_dispatch',
    REF: 'refs/heads/main',
    INPUT_PROFILE: 'preview',
    INPUT_PLATFORM: 'all',
  };

  it('a main that moved on after the checkout still holds the commit', () => {
    const head = git(checkout, 'rev-parse', 'HEAD');
    const other = join(dir, 'other');
    git(dir, 'clone', 'origin.git', 'other');
    writeFileSync(join(other, 'file.txt'), 'two');
    git(other, 'commit', '-am', 'two');
    git(other, 'push', 'origin', 'main');
    const planned = run(preview);
    expect(planned.code).toBe(0);
    expect(planned.output).toContain(`commit=${head}\n`);
  });

  it('a main that cannot be read is no "not on main"', () => {
    // The name is there, but its commit is not.
    writeFileSync(join(dir, 'origin.git/refs/heads/main'), `${OTHER}\n`);
    const unread = run(preview);
    expect(unread).toMatchObject({ code: 1, output: '' });
    expect(unread.summary).toContain('could not be read');
    expect(unread.summary).not.toContain('not on main');
  });
});
