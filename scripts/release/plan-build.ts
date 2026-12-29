// The release plan of a phone build: the first job of eas.yml, before an environment is chosen or the
// build service is called.
//   node scripts/release/plan-build.ts
// Reads EVENT_NAME, REF, INPUT_PROFILE and INPUT_PLATFORM from the environment, the commit from the
// checkout and the branches and tags from its remote. Uses no secret and no installed package.
// Either writes one plan to GITHUB_OUTPUT (profile, platform, environment, commit, certificate) and
// exits 0, or says why the build is refused, writes no plan and exits 1.
//
// The commit a store build may have is the one the remote's `production` branch points to: that
// branch only moves to a released commit, with the owner's yes (OPS-branches).
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig } from '../../apps/mobile/app.config.ts';
import type { BrandJson, BuildInput } from '../../apps/mobile/app.config.ts';

export const BUILD_PROFILES = ['development', 'preview', 'production', 'closed-test'] as const;
export const BUILD_PLATFORMS = ['ios', 'android', 'all'] as const;

export type BuildProfile = (typeof BUILD_PROFILES)[number];
export type BuildPlatform = (typeof BUILD_PLATFORMS)[number];

/** What a run asks for, and what the repository says about it. */
export type BuildRequest = {
  event: string;
  /** The full name, such as `refs/tags/v1.0.0`. */
  ref: string;
  /** The checked-out commit. */
  commit: string;
  /** The commit the remote's tag of this name points to now; null for a branch or a tag that is gone. */
  tagCommit: string | null;
  /** Whether the commit is on the remote's `main`; null when that could not be found out. */
  onMain: boolean | null;
  /** The dispatch's own choices; empty on a push. */
  profile: string;
  platform: string;
  /** The version the store app has at this commit. */
  appVersion: string;
  /** The remote's `production` branch; null while there is none. */
  productionCommit: string | null;
};

export type BuildPlan = {
  profile: BuildProfile;
  platform: BuildPlatform;
  /** The GitHub Environment whose build token the run may use. */
  environment: 'production' | 'staging';
  commit: string;
  /** Whether the production site must first name the Android signing certificate (D-1078). */
  certificate: boolean;
};

export type RefusalReason =
  | 'event'
  | 'ref'
  | 'profile'
  | 'platform'
  | 'tag_moved'
  | 'not_on_main'
  | 'main_unknown'
  | 'version'
  | 'no_production'
  | 'not_production';

export type PlanResult =
  { ok: true; plan: BuildPlan } | { ok: false; reason: RefusalReason; why: string };

const VERSION_TAG = /^refs\/tags\/v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
const PREVIEW_TAG = /^refs\/tags\/preview-\d{8}-[1-9]\d*$/;
// The branches a preview, development or closed-test build may be asked for from.
const BUILD_BRANCHES: readonly string[] = ['refs/heads/main', 'refs/heads/staging'];

function isProfile(value: string): value is BuildProfile {
  return (BUILD_PROFILES as readonly string[]).includes(value);
}

function isPlatform(value: string): value is BuildPlatform {
  return (BUILD_PLATFORMS as readonly string[]).includes(value);
}

function refuse(reason: RefusalReason, why: string): PlanResult {
  return { ok: false, reason, why };
}

/** Pure: the one plan of a request, or the reason there is none. */
export function planBuild(request: BuildRequest): PlanResult {
  const { event, ref, commit, tagCommit, onMain, appVersion, productionCommit } = request;
  const version = VERSION_TAG.exec(ref)?.[1] ?? null;
  const isPreviewTag = PREVIEW_TAG.test(ref);

  let profile: string;
  let platform: string;
  if (event === 'push') {
    if (version === null && !isPreviewTag) {
      return refuse('ref', 'a push builds from a v<version> or preview-<YYYYMMDD>-<n> tag only');
    }
    profile = version === null ? 'preview' : 'production';
    platform = 'all';
  } else if (event === 'workflow_dispatch') {
    ({ profile, platform } = request);
  } else {
    return refuse('event', 'a build starts from a pushed tag or by hand only');
  }
  if (!isProfile(profile)) {
    return refuse('profile', `the profile must be one of ${BUILD_PROFILES.join(', ')}`);
  }
  if (!isPlatform(platform)) {
    return refuse('platform', `the platform must be one of ${BUILD_PLATFORMS.join(', ')}`);
  }
  if (ref.startsWith('refs/tags/') && tagCommit !== commit) {
    return refuse('tag_moved', 'the tag no longer points to the commit of this run');
  }

  if (profile === 'production') {
    if (version === null) {
      return refuse('ref', 'a production build needs a v<version> tag; a branch is not enough');
    }
    if (version !== appVersion) {
      return refuse('version', `the tag says ${version}, but the app's version is ${appVersion}`);
    }
    if (productionCommit === null) {
      return refuse(
        'no_production',
        'the repository has no production branch, so no commit is released yet: ' +
          'promote staging to production first, then tag that commit',
      );
    }
    if (productionCommit !== commit) {
      return refuse(
        'not_production',
        'the tag is not on the released commit, which is the one the production branch points to',
      );
    }
    return {
      ok: true,
      plan: {
        profile,
        platform,
        environment: 'production',
        commit,
        certificate: platform !== 'ios',
      },
    };
  }

  if (version !== null) {
    return refuse('profile', 'a v<version> tag builds the production profile only');
  }
  if (profile === 'closed-test' && platform !== 'android') {
    return refuse('platform', 'the closed test is for Android only');
  }
  if (isPreviewTag ? profile !== 'preview' : !BUILD_BRANCHES.includes(ref)) {
    return refuse(
      isPreviewTag ? 'profile' : 'ref',
      isPreviewTag
        ? 'a preview tag builds the preview profile only'
        : `a ${profile} build starts from main or staging`,
    );
  }
  if (onMain === null) {
    return refuse('main_unknown', 'main could not be read, so nobody knows if the commit is on it');
  }
  if (!onMain) {
    return refuse('not_on_main', 'the commit is not on main');
  }
  return {
    ok: true,
    plan: { profile, platform, environment: 'staging', commit, certificate: false },
  };
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

/** The commits the remote's names point to now, an annotated tag by the commit it stands for. */
function remoteCommits(cwd: string, names: readonly string[]): Map<string, string> {
  const listed = git(cwd, [
    'ls-remote',
    'origin',
    ...names.flatMap((name) => [name, `${name}^{}`]),
  ]);
  const commits = new Map<string, string>();
  for (const line of listed.split('\n')) {
    const [sha = '', name = ''] = line.split('\t');
    if (name.endsWith('^{}')) {
      commits.set(name.slice(0, -3), sha);
    } else if (name !== '' && !commits.has(name)) {
      commits.set(name, sha);
    }
  }
  return commits;
}

/**
 * Whether the commit is on the remote's `main` of this moment, which is fetched first: it may have
 * moved since the checkout. Null when git cannot tell; only its exit code 1 means no.
 */
function isOnMain(cwd: string, commit: string): boolean | null {
  try {
    git(cwd, ['fetch', '--quiet', '--no-tags', 'origin', 'refs/heads/main']);
    git(cwd, ['merge-base', '--is-ancestor', commit, 'FETCH_HEAD']);
    return true;
  } catch (error) {
    return error instanceof Error && 'status' in error && error.status === 1 ? false : null;
  }
}

/** The store app's version in the checkout. */
export function appVersionOf(root: string): string {
  const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), 'utf8'));
  const version = buildConfig({
    variant: 'production',
    brand: read('brand.json') as BrandJson, // its shape is checked by app.config.test.ts
    strings: read('apps/mobile/native-strings.en.json') as BuildInput['strings'], // as above
    env: {},
  }).version;
  if (version === undefined) {
    throw new Error('app.config.ts names no version');
  }
  return version;
}

/** Collects the request from the environment and the checkout in `cwd`. */
export function readRequest(env: NodeJS.ProcessEnv, cwd: string, appVersion: string): BuildRequest {
  const ref = env.REF ?? '';
  const commit = git(cwd, ['rev-parse', 'HEAD']).trim();
  const isTag = ref.startsWith('refs/tags/');
  const remote = remoteCommits(cwd, ['refs/heads/production', ...(isTag ? [ref] : [])]);
  return {
    event: env.EVENT_NAME ?? '',
    ref,
    commit,
    tagCommit: isTag ? (remote.get(ref) ?? null) : null,
    onMain: isOnMain(cwd, commit),
    profile: env.INPUT_PROFILE ?? '',
    platform: env.INPUT_PLATFORM ?? '',
    appVersion,
    productionCommit: remote.get('refs/heads/production') ?? null,
  };
}

function append(file: string | undefined, text: string): void {
  if (file !== undefined && file !== '') {
    appendFileSync(file, text);
  }
}

/** Plans the build of the checkout in `cwd`; returns the exit code. */
export function main(env: NodeJS.ProcessEnv, cwd: string, appVersion = appVersionOf(cwd)): number {
  const result = planBuild(readRequest(env, cwd, appVersion));
  if (!result.ok) {
    console.log(`release-plan: refused ${result.reason}: ${result.why}`);
    append(env.GITHUB_STEP_SUMMARY, `### Refused\n\nNo build was asked for: ${result.why}.\n`);
    return 1;
  }
  const { profile, platform, environment, commit, certificate } = result.plan;
  console.log(
    `release-plan: ${profile} for ${platform} at ${commit}, with the ${environment} environment`,
  );
  append(
    env.GITHUB_OUTPUT,
    `profile=${profile}\nplatform=${platform}\nenvironment=${environment}\n` +
      `commit=${commit}\ncertificate=${String(certificate)}\n`,
  );
  return 0;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.env, join(fileURLToPath(import.meta.url), '../../..'));
}
