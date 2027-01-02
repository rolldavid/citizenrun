import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CLOSED_TEST_PROFILE,
  EAS_DISPATCH_PROFILES,
  EAS_JSON_FILE,
  EAS_WORKFLOW_FILE,
  PERF_WORKFLOW_FILE,
  checkActionText,
  checkEasPlan,
  checkEasProfiles,
  checkPerfDispatch,
  checkWorkflowText,
  cronMinutes,
  migrationBuilds,
  workflowFiles,
} from './check-workflows.ts';
import type { Violation } from './check-workflows.ts';
import { repoRoot } from './lib/repo-root.ts';

// Made-up commit SHAs: the fixtures only need the shape of a pin.
const SHA_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const SHA_B = '0123456789abcdef0123456789abcdef01234567';

const CHECKOUT = `      - uses: actions/checkout@${SHA_A} # v9.9.9`;

type Parts = {
  name?: string;
  on?: string;
  permissions?: string | null;
  extraTop?: string;
  job?: string;
};

/** A workflow that passes every rule unless a part replaces one of its sections. */
function workflow(parts: Parts = {}): string {
  const lines = [`name: ${parts.name ?? 'sample'}`, parts.on ?? 'on:\n  pull_request:'];
  if (parts.permissions !== null) {
    lines.push(parts.permissions ?? 'permissions:\n  contents: read');
  }
  if (parts.extraTop !== undefined) {
    lines.push(parts.extraTop);
  }
  lines.push(
    'jobs:',
    parts.job ??
      [
        '  build:',
        '    runs-on: ubuntu-24.04',
        '    timeout-minutes: 5',
        '    steps:',
        CHECKOUT,
      ].join('\n'),
  );
  return `${lines.join('\n')}\n`;
}

function job(settings: readonly string[], steps: readonly string[] = [CHECKOUT]): string {
  return ['  build:', ...settings.map((line) => `    ${line}`), '    steps:', ...steps].join('\n');
}

const BASE_JOB = ['runs-on: ubuntu-24.04', 'timeout-minutes: 5'];

function rules(violations: readonly Violation[]): string[] {
  return violations.map((violation) => violation.rule);
}

function scheduled(overrides: { on?: string; concurrency?: string | null } = {}): string {
  return workflow({
    name: 'nightly',
    on: overrides.on ?? "on:\n  schedule:\n    - cron: '17 7 * * *'\n  workflow_dispatch:",
    ...(overrides.concurrency === null
      ? {}
      : {
          extraTop:
            overrides.concurrency ?? 'concurrency:\n  group: nightly\n  cancel-in-progress: false',
        }),
  });
}

describe('checkWorkflowText', () => {
  it('passes the fixture workflow', () => {
    expect(checkWorkflowText('sample.yml', workflow())).toEqual([]);
  });

  it('a workflow without top-level read permissions fails', () => {
    for (const permissions of [null, 'permissions: write-all', 'permissions:\n  contents: write']) {
      const text = workflow({ permissions });
      expect(rules(checkWorkflowText('sample.yml', text)), String(permissions)).toEqual([
        'permissions',
      ]);
    }
  });

  it('an extra top-level permission fails', () => {
    const text = workflow({ permissions: 'permissions:\n  contents: read\n  issues: write' });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['permissions']);
  });

  it('an action pinned by tag fails', () => {
    const text = workflow({ job: job(BASE_JOB, ['      - uses: actions/checkout@v5']) });
    expect(checkWorkflowText('sample.yml', text)).toEqual([
      {
        file: 'sample.yml',
        rule: 'pin',
        message: 'actions/checkout@v5 is not pinned to a commit SHA',
      },
    ]);
  });

  it('an upper-case or short SHA fails', () => {
    for (const ref of [SHA_A.toUpperCase(), SHA_A.slice(0, 12)]) {
      const text = workflow({ job: job(BASE_JOB, [`      - uses: actions/checkout@${ref} # v1`]) });
      expect(rules(checkWorkflowText('sample.yml', text)), ref).toEqual(['pin']);
    }
  });

  it('pull_request_target fails', () => {
    for (const on of [
      'on: [pull_request_target]',
      'on:\n  pull_request_target:\n    types: [opened]',
      'on: pull_request_target',
    ]) {
      expect(rules(checkWorkflowText('sample.yml', workflow({ on }))), on).toEqual(['trigger']);
    }
  });

  it('a Mac is for the one job that compiles the iOS app', () => {
    const settings = ['runs-on: macos-26', 'timeout-minutes: 5'];
    const text = workflow({ job: job(settings) });
    const ios = text.replace('  build:\n', '  ios:\n');
    expect(rules(checkWorkflowText('sample.yml', ios))).toEqual(['runner']);
    expect(rules(checkWorkflowText('.github/workflows/phone-apps.yml', text))).toEqual(['runner']);
    expect(checkWorkflowText('.github/workflows/phone-apps.yml', ios)).toEqual([]);
  });

  it('a job without timeout-minutes fails', () => {
    const text = workflow({ job: job(['runs-on: ubuntu-24.04']) });
    const violations = checkWorkflowText('sample.yml', text);
    expect(rules(violations)).toEqual(['timeout']);
    expect(violations[0]?.message).toContain('job build');
  });

  it('a timeout that is not a positive integer fails', () => {
    for (const value of ['0', '2.5', "'10'", '-1']) {
      const text = workflow({ job: job(['runs-on: ubuntu-24.04', `timeout-minutes: ${value}`]) });
      expect(rules(checkWorkflowText('sample.yml', text)), value).toEqual(['timeout']);
    }
  });

  it('a pinned action without its version comment fails', () => {
    for (const line of [
      `      - uses: actions/checkout@${SHA_A}`,
      `      - uses: actions/checkout@${SHA_A} # latest`,
    ]) {
      const text = workflow({ job: job(BASE_JOB, [line]) });
      expect(checkWorkflowText('sample.yml', text), line).toEqual([
        {
          file: 'sample.yml',
          rule: 'pin',
          message: `actions/checkout@${SHA_A} has no "# v<version>" comment`,
        },
      ]);
    }
  });

  it('every line of a repeated action needs its comment', () => {
    const steps = [CHECKOUT, `      - uses: actions/checkout@${SHA_A}`];
    const text = workflow({ job: job(BASE_JOB, steps) });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['pin']);
  });

  it('a pinned sub-path action and a local action pass', () => {
    const steps = [
      `      - uses: github/codeql-action/init@${SHA_B} # v3.1.0`,
      '      - uses: ./.github/actions/setup',
    ];
    expect(checkWorkflowText('sample.yml', workflow({ job: job(BASE_JOB, steps) }))).toEqual([]);
  });

  it('a docker image without a digest fails', () => {
    const text = workflow({ job: job(BASE_JOB, ['      - uses: docker://alpine:3']) });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['pin']);
    const pinned = workflow({
      job: job(BASE_JOB, [`      - uses: docker://alpine:3@sha256:${'ab'.repeat(32)}`]),
    });
    expect(checkWorkflowText('sample.yml', pinned)).toEqual([]);
  });

  it('a reusable workflow at job level is checked for its pin', () => {
    const text = workflow({
      job: '  call:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    uses: owner/repo/.github/workflows/x.yml@main',
    });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['pin']);
  });

  it('another runner fails', () => {
    for (const runner of ['ubuntu-latest', '[self-hosted]', 'ubuntu-22.04']) {
      const text = workflow({ job: job([`runs-on: ${runner}`, 'timeout-minutes: 5']) });
      expect(rules(checkWorkflowText('sample.yml', text)), runner).toEqual(['runner']);
    }
  });

  it('a write permission outside the allow-list fails', () => {
    for (const permission of ['contents: write', 'id-token: write']) {
      const text = workflow({
        job: job([...BASE_JOB, 'permissions:', `  ${permission}`]),
      });
      expect(rules(checkWorkflowText('sample.yml', text)), permission).toEqual(['job-permissions']);
    }
    const allowed = workflow({
      job: job([...BASE_JOB, 'permissions:', '  pull-requests: write', '  actions: read']),
    });
    expect(checkWorkflowText('sample.yml', allowed)).toEqual([]);
  });

  it('a job permission given as a string fails', () => {
    const text = workflow({ job: job([...BASE_JOB, 'permissions: read-all']) });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['job-permissions']);
  });

  it('a scheduled workflow needs dispatch, no push, a non-zero minute and its own concurrency', () => {
    expect(checkWorkflowText('nightly.yml', scheduled())).toEqual([]);
    const cases = [
      scheduled({ on: "on:\n  schedule:\n    - cron: '17 7 * * *'" }),
      scheduled({
        on: "on:\n  schedule:\n    - cron: '17 7 * * *'\n  workflow_dispatch:\n  push:\n    branches: [main]",
      }),
      scheduled({ on: "on:\n  schedule:\n    - cron: '0 7 * * *'\n  workflow_dispatch:" }),
      scheduled({ concurrency: 'concurrency:\n  group: other\n  cancel-in-progress: false' }),
      scheduled({ concurrency: 'concurrency:\n  group: nightly\n  cancel-in-progress: true' }),
    ];
    for (const text of cases) {
      expect(rules(checkWorkflowText('nightly.yml', text)), text).toEqual(['schedule']);
    }
    const noConcurrency = rules(checkWorkflowText('nightly.yml', scheduled({ concurrency: null })));
    expect(noConcurrency).toEqual(['schedule', 'schedule']);
  });

  it('a scheduled workflow may send a dispatch for named states to a group of its own list', () => {
    const group = (expression: string): string =>
      scheduled({
        concurrency: `concurrency:\n  group: "${expression}"\n  cancel-in-progress: false`,
      });
    const split = (condition: string, name = 'nightly', fallback = name): string =>
      `\${{ (github.event_name == 'workflow_dispatch' && ${condition}) && format('${name}-{0}', inputs.states) || '${fallback}' }}`;
    const passing = [
      split("inputs.states != 'all'"),
      split("(inputs.command == 'crawl' || inputs.command == 'bodies') && inputs.states != 'all'"),
    ];
    for (const expression of passing) {
      expect(checkWorkflowText('nightly.yml', group(expression)), expression).toEqual([]);
    }
    const failing = [
      // A schedule could reach another group: an `||` outside the parentheses, or an unclosed one.
      split("inputs.states != 'all' || true"),
      split("(inputs.states != 'all'"),
      // Another workflow's name, in the list's group or as the fallback.
      split("inputs.states != 'all'", 'other'),
      split("inputs.states != 'all'", 'nightly', 'other'),
      // No dispatch guard, an empty condition, or a nested expression.
      `\${{ (inputs.states != 'all') && format('nightly-{0}', inputs.states) || 'nightly' }}`,
      split(''),
      split("inputs.states != '${{ vars.X }}'"),
      'nightly-${{ inputs.states }}',
    ];
    for (const expression of failing) {
      expect(rules(checkWorkflowText('nightly.yml', group(expression))), expression).toEqual([
        'schedule',
      ]);
    }
  });

  it('a cron that can fire at minute 0 fails and others pass', () => {
    const withCron = (cron: string): string =>
      scheduled({ on: `on:\n  schedule:\n    - cron: '${cron}'\n  workflow_dispatch:` });
    expect(rules(checkWorkflowText('nightly.yml', withCron('*/5 * * * *')))).toEqual(['schedule']);
    expect(rules(checkWorkflowText('nightly.yml', withCron('* * * * *')))).toEqual(['schedule']);
    expect(checkWorkflowText('nightly.yml', withCron('3-59/10 * * * *'))).toEqual([]);
    expect(checkWorkflowText('nightly.yml', withCron('19 7 * * 1'))).toEqual([]);
  });

  it('a secret outside an Environment fails', () => {
    const step = (name: string): string[] => [
      CHECKOUT,
      '      - run: echo deploy',
      '        env:',
      `          TOKEN: \${{ secrets.${name} }}`,
    ];
    const bare = workflow({ job: job(BASE_JOB, step('RAILWAY_TOKEN_STAGING')) });
    expect(rules(checkWorkflowText('sample.yml', bare))).toEqual(['secrets']);
    const inEnvironment = workflow({
      job: job([...BASE_JOB, 'environment: staging'], step('RAILWAY_TOKEN_STAGING')),
    });
    expect(checkWorkflowText('sample.yml', inEnvironment)).toEqual([]);
    const githubToken = workflow({ job: job(BASE_JOB, step('GITHUB_TOKEN')) });
    expect(checkWorkflowText('sample.yml', githubToken)).toEqual([]);
  });

  it('a secret read by index outside an Environment fails', () => {
    const steps = [CHECKOUT, "      - run: echo ${{ secrets['RAILWAY_TOKEN_STAGING'] }}"];
    const text = workflow({ job: job(BASE_JOB, steps) });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['secrets']);
  });

  it('the whole secrets context outside an Environment fails', () => {
    const steps = [CHECKOUT, '      - run: echo "${{ toJSON(secrets) }}" > all.json'];
    const text = workflow({ job: job(BASE_JOB, steps) });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['secrets', 'eas-token']);
    const inEnvironment = workflow({ job: job([...BASE_JOB, 'environment: staging'], steps) });
    // All secrets at once hold the build service's token, in an Environment too.
    expect(rules(checkWorkflowText('sample.yml', inEnvironment))).toEqual(['eas-token']);
    const plainWords = workflow({
      job: job(BASE_JOB, [
        CHECKOUT,
        '      - name: Check that no secrets leak',
        '        run: echo ok',
      ]),
    });
    expect(checkWorkflowText('sample.yml', plainWords)).toEqual([]);
  });

  it("a secret in the workflow's top-level env is given to every job", () => {
    const text = workflow({ extraTop: 'env:\n  TOKEN: ${{ secrets.RAILWAY_TOKEN_STAGING }}' });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['secrets']);
    expect(rules(checkWorkflowText('.github/workflows/ci.yml', text))).toEqual([
      'secrets',
      'ci-secrets',
    ]);
    const inEnvironment = workflow({
      extraTop: 'env:\n  TOKEN: ${{ secrets.RAILWAY_TOKEN_STAGING }}',
      job: job([...BASE_JOB, 'environment: staging']),
    });
    expect(checkWorkflowText('sample.yml', inEnvironment)).toEqual([]);
  });

  it('a job that hands on secrets with secrets: inherit fails', () => {
    const text = workflow({
      job: [
        '  build:',
        '    runs-on: ubuntu-24.04',
        '    timeout-minutes: 5',
        '    secrets: inherit',
        '    steps:',
        CHECKOUT,
      ].join('\n'),
    });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['secrets']);
    expect(rules(checkWorkflowText('.github/workflows/ci.yml', text))).toEqual([
      'secrets',
      'ci-secrets',
    ]);
  });

  it('ci.yml may use no secret', () => {
    const steps = [CHECKOUT, '      - run: echo ${{ secrets.RAILWAY_TOKEN_STAGING }}'];
    const text = workflow({ job: job([...BASE_JOB, 'environment: staging'], steps) });
    expect(rules(checkWorkflowText('.github/workflows/ci.yml', text))).toEqual(['ci-secrets']);
    expect(checkWorkflowText('.github/workflows/eas.yml', text)).toEqual([]);
  });

  it('a job that builds the migration tool more than once fails', () => {
    const building = (...runs: string[]): string =>
      workflow({ job: job(BASE_JOB, [CHECKOUT, ...runs.map((run) => `      - run: ${run}`)]) });
    for (const text of [
      building('pnpm build:api', 'pnpm build:worker'),
      building('pnpm build:web && pnpm build:api && pnpm build:worker'),
      building('pnpm build:services', 'pnpm build:worker'),
      building('pnpm --filter @citizenrun/db run build', 'pnpm build:api'),
    ]) {
      expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['service-builds']);
    }
    for (const text of [
      building('pnpm build:services'),
      building('pnpm build:web && pnpm build:services'),
      building('pnpm build:api'),
      building('pnpm build:worker'),
    ]) {
      expect(checkWorkflowText('sample.yml', text)).toEqual([]);
    }
  });

  it('a file that does not parse or lacks a section fails', () => {
    expect(rules(checkWorkflowText('bad.yml', 'name: [unclosed\n'))).toEqual(['parse']);
    expect(rules(checkWorkflowText('bad.yml', 'name: x\non: push\n'))).toEqual(['parse']);
    expect(rules(checkWorkflowText('bad.yml', '- a\n- b\n'))).toEqual(['parse']);
  });

  it('keeps the key on as a string (YAML 1.2)', () => {
    const text = workflow({ on: 'on:\n  pull_request_target:' });
    expect(rules(checkWorkflowText('sample.yml', text))).toEqual(['trigger']);
  });
});

describe('checkActionText', () => {
  const action = (step: string): string =>
    `name: setup\ndescription: x\nruns:\n  using: composite\n  steps:\n${step}\n      with:\n        a: b\n`;

  it('checks the pins of a composite action', () => {
    expect(
      checkActionText('action.yml', action(`    - uses: pnpm/action-setup@${SHA_B} # v6.1.1`)),
    ).toEqual([]);
    expect(
      rules(checkActionText('action.yml', action('    - uses: pnpm/action-setup@v6'))),
    ).toEqual(['pin']);
    expect(
      rules(checkActionText('action.yml', action(`    - uses: pnpm/action-setup@${SHA_B}`))),
    ).toEqual(['pin']);
  });

  it('an action without runs fails', () => {
    expect(rules(checkActionText('action.yml', 'name: x\n'))).toEqual(['parse']);
  });
});

describe('cronMinutes', () => {
  it('cronMinutes expands the minute field', () => {
    expect(cronMinutes('17')).toEqual([17]);
    expect(cronMinutes('3-59/10')).toEqual([3, 13, 23, 33, 43, 53]);
    expect(cronMinutes('*/30')).toEqual([0, 30]);
    expect(cronMinutes('5,35')).toEqual([5, 35]);
    expect(cronMinutes('10-12')).toEqual([10, 11, 12]);
    expect(cronMinutes('*')).toHaveLength(60);
  });

  it('refuses a field it cannot read', () => {
    for (const field of ['60', 'x', '*/0', '9-3', '1/2/3', '']) {
      expect(() => cronMinutes(field), field).toThrow();
    }
  });
});

describe('the repository', () => {
  it('builds every service on its own, and both with one migration tool', () => {
    const root = repoRoot();
    const { scripts } = z
      .object({ scripts: z.record(z.string(), z.string()) })
      .parse(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')));
    const built = (name: string): string[] =>
      [...(scripts[name] ?? '').matchAll(/@citizenrun\/(\w+) run build/g)].map(
        (match) => match[1] ?? '',
      );
    expect(built('build:api')).toEqual(['db', 'api']);
    expect(built('build:worker')).toEqual(['db', 'worker']);
    expect(built('build:services')).toEqual(['db', 'api', 'worker']);
  });

  it('every image that holds a service builds the migration tool once', () => {
    const root = repoRoot();
    for (const name of ['api', 'worker', 'backup', 'e2e']) {
      const text = readFileSync(join(root, `docker/${name}.Dockerfile`), 'utf8');
      expect(migrationBuilds(text), name).toBe(1);
    }
  });

  it("the repository's workflows and actions pass", () => {
    const root = repoRoot();
    const { workflows, actions } = workflowFiles(root);
    expect(workflows).toContain('.github/workflows/ci.yml');
    expect(actions).toContain('.github/actions/setup/action.yml');
    const violations = [
      ...workflows.flatMap((file) =>
        checkWorkflowText(file, readFileSync(join(root, file), 'utf8')),
      ),
      ...actions.flatMap((file) => checkActionText(file, readFileSync(join(root, file), 'utf8'))),
    ];
    expect(violations).toEqual([]);
  });
});

/** An eas.yml with the given profile options. */
function easWorkflow(options: readonly string[] = EAS_DISPATCH_PROFILES): string {
  return [
    'name: eas',
    'on:',
    '  workflow_dispatch:',
    '    inputs:',
    '      profile:',
    '        type: choice',
    `        options: [${options.join(', ')}]`,
    '      platform:',
    '        type: choice',
    '        options: [ios, android, all]',
    'permissions:',
    '  contents: read',
    'jobs:',
    '  build:',
    '    runs-on: ubuntu-24.04',
    '    timeout-minutes: 20',
    '    steps:',
    CHECKOUT,
    '      - name: Start the EAS build',
    '        run: eas build --profile "$PROFILE" --platform "$PLATFORM" --non-interactive --no-wait',
    '',
  ].join('\n');
}

type Profiles = Record<string, Record<string, unknown>>;

/** The build profiles of an eas.json, with closed-test as the contract writes it. */
function easProfiles(): Profiles {
  return {
    base: { node: '24.22.3', pnpm: '12.21.0' },
    development: {
      extends: 'base',
      developmentClient: true,
      distribution: 'internal',
      channel: 'development',
      environment: 'development',
      env: { APP_VARIANT: 'development' },
    },
    'development-simulator': { extends: 'development', ios: { simulator: true } },
    preview: {
      extends: 'base',
      distribution: 'internal',
      channel: 'preview',
      environment: 'preview',
      env: { APP_VARIANT: 'staging' },
      android: { buildType: 'apk' },
    },
    e2e: {
      extends: 'base',
      withoutCredentials: true,
      env: { APP_VARIANT: 'development' },
      ios: { simulator: true },
      android: { buildType: 'apk' },
    },
    production: {
      extends: 'base',
      channel: 'production',
      environment: 'production',
      autoIncrement: true,
      env: { APP_VARIANT: 'production' },
    },
    'closed-test': {
      extends: 'base',
      channel: 'closed-test',
      environment: 'production',
      autoIncrement: true,
      env: { APP_VARIANT: 'production', API_VARIANT: 'staging' },
      android: { buildType: 'app-bundle' },
    },
  };
}

function easJson(change: (profiles: Profiles) => void = () => undefined): string {
  const profiles = easProfiles();
  change(profiles);
  return JSON.stringify({
    cli: { version: '>= 27.0.0', appVersionSource: 'remote' },
    build: profiles,
    submit: { production: {} },
  });
}

function closedTest(profiles: Profiles): Record<string, unknown> {
  const profile = profiles['closed-test'];
  if (profile === undefined) {
    throw new Error('the fixture has no closed-test profile');
  }
  return profile;
}

const ORDER = 'node ../../scripts/release/build-status.ts order';

describe('checkEasPlan', () => {
  const text = readFileSync(join(repoRoot(), EAS_WORKFLOW_FILE), 'utf8');
  const changed = (from: string, to: string): string => {
    expect(text).toContain(from);
    return text.replace(from, to);
  };

  it("the repository's workflow builds only what was planned", () => {
    expect(checkEasPlan(text)).toEqual([]);
  });

  it('a way round the plan fails', () => {
    const cases: Record<string, string> = {
      'no plan': changed('run: node scripts/release/plan-build.ts', 'run: echo planned'),
      'a plan with an environment': changed('  plan:\n', '  plan:\n    environment: production\n'),
      'a plan with a secret': changed(
        '          REF: ${{ github.ref }}\n',
        '          REF: ${{ github.ref }}\n          TOKEN: ${{ secrets.EXPO_TOKEN }}\n',
      ),
      'a plan whose refusal is passed over': changed(
        '      - id: plan\n',
        '      - id: plan\n        continue-on-error: true\n',
      ),
      'a job that does not need the plan': changed('    needs: plan\n', ''),
      'a job that runs after a refusal': changed(
        '    needs: plan\n',
        '    needs: plan\n    if: always()\n',
      ),
      'an environment of its own': changed(
        'environment: ${{ needs.plan.outputs.environment }}',
        'environment: production',
      ),
      'the profile of the request': changed(
        'PROFILE: ${{ needs.plan.outputs.profile }}',
        'PROFILE: ${{ inputs.profile }}',
      ),
      'no second look': changed(
        '      - name: Check that the plan still holds\n',
        '      - name: Check that the plan still holds\n        if: false\n',
      ),
      'an order after a failed second look': changed(
        '      - name: Ask for the builds\n',
        '      - name: Ask for the builds\n        if: always()\n',
      ),
      'an order whose failure is passed over': changed(
        '      - name: Ask for the builds\n',
        '      - name: Ask for the builds\n        continue-on-error: true\n',
      ),
      'a second order': changed(
        '      - name: Ask for the builds\n',
        `      - run: ${ORDER}\n      - name: Ask for the builds\n`,
      ),
      'no order': changed(`run: ${ORDER}`, 'run: echo ordered'),
      'an order in the job that may run after a failure': changed(
        'build-status.ts outcome',
        'build-status.ts order',
      ),
      'a wider condition of the last job': changed(
        "if: ${{ !cancelled() && needs.build.outputs.builds != '' }}",
        'if: ${{ !cancelled() }}',
      ),
    };
    for (const [name, workflowText] of Object.entries(cases)) {
      expect(rules(checkEasPlan(workflowText)), name).toContain('eas-plan');
    }
  });

  it('an empty file fails', () => {
    expect(rules(checkEasPlan(''))).toContain('eas-plan');
  });
});

describe('the build service', () => {
  const job = (step: string): string =>
    [
      'name: other',
      'on: { workflow_dispatch: {} }',
      'permissions: { contents: read }',
      'jobs:',
      '  one:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      step,
      '',
    ].join('\n');
  const OTHER = '.github/workflows/other.yml';
  const eas = readFileSync(join(repoRoot(), EAS_WORKFLOW_FILE), 'utf8');

  it('is called by no other workflow or action', () => {
    expect(checkWorkflowText(OTHER, job('      - run: echo "see eas.yml"'))).toEqual([]);
    const cases = [
      '      - run: eas build --profile preview --platform ios',
      '      - run: npx eas-cli build --profile preview',
      '      - run: pnpm dlx eas-cli@27.11.0 build',
      '      - run: |\n          cd apps/mobile\n          node_modules/.bin/eas \\\n            build',
      '      - run: echo hi\n        env: { EXPO_TOKEN: "${{ secrets.EXPO_TOKEN }}" }',
      '      - run: echo hi\n        env: { T: "${{ secrets.EXPO_TOKEN }}" }',
      '      - run: echo hi\n        env: { T: "${{ secrets[\'EXPO_TOKEN\'] }}" }',
      '      - run: echo hi\n        env: { T: "${{ toJSON(secrets) }}" }',
      '      - run: echo hi\n        env: { T: "${{ secrets[inputs.name] }}" }',
    ];
    for (const step of cases) {
      expect(rules(checkWorkflowText(OTHER, job(step))), step).toContain('eas-token');
    }
    const action = 'name: a\nruns:\n  using: composite\n  steps:\n    - run: npx eas-cli build\n';
    expect(rules(checkActionText('.github/actions/a/action.yml', action))).toContain('eas-token');
  });

  it('gets its token in two steps of eas.yml only', () => {
    expect(checkWorkflowText(EAS_WORKFLOW_FILE, eas)).toEqual([]);
    const token = 'EXPO_TOKEN: ${{ secrets.EXPO_TOKEN }}';
    const cases = [
      eas.replace('\njobs:\n', `\nenv:\n  ${token}\njobs:\n`),
      eas.replace(
        '          eas-version: 27.11.0\n',
        '$&          token: ${{ secrets.EXPO_TOKEN }}\n',
      ),
      eas.replace(`run: ${ORDER}`, 'run: eas build --profile "$PROFILE" --platform "$PLATFORM"'),
      eas.replace(`run: ${ORDER}`, 'run: npx eas-cli build'),
      eas.replace(`run: ${ORDER}`, `run: ${ORDER} && npx eas-cli build`),
    ];
    for (const text of cases) {
      expect(text).not.toBe(eas);
      expect(rules(checkWorkflowText(EAS_WORKFLOW_FILE, text))).toContain('eas-token');
    }
  });
});

describe('checkEasProfiles', () => {
  it('eas profiles match the build profiles', () => {
    expect(checkEasProfiles(easWorkflow(), easJson())).toEqual([]);
    // The fixture's closed-test profile is the exported contract block.
    expect(closedTest(easProfiles())).toEqual(CLOSED_TEST_PROFILE);
  });

  it('a missing closed-test option fails', () => {
    const violations = checkEasProfiles(
      easWorkflow(['development', 'preview', 'production']),
      easJson(),
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ file: EAS_WORKFLOW_FILE, rule: 'eas-profiles' });
  });

  it('options in another order fail', () => {
    const violations = checkEasProfiles(
      easWorkflow(['preview', 'development', 'production', 'closed-test']),
      easJson(),
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ file: EAS_WORKFLOW_FILE, rule: 'eas-profiles' });
  });

  it('an option with no profile fails', () => {
    const violations = checkEasProfiles(
      easWorkflow(),
      easJson((profiles) => {
        delete profiles['closed-test'];
      }),
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ file: EAS_JSON_FILE, rule: 'eas-profiles' });
    expect(violations[0]?.message).toContain('closed-test');
  });

  it('a closed-test profile unlike the contract fails', () => {
    const cases: [string, (profile: Record<string, unknown>) => void][] = [
      [
        'channel',
        (profile) => {
          profile.channel = 'preview';
        },
      ],
      [
        'env.API_VARIANT',
        (profile) => {
          profile.env = { APP_VARIANT: 'production' };
        },
      ],
      [
        'android.buildType',
        (profile) => {
          profile.android = { buildType: 'apk' };
        },
      ],
      [
        'ios',
        (profile) => {
          profile.ios = { simulator: true };
        },
      ],
      [
        'autoIncrement',
        (profile) => {
          delete profile.autoIncrement;
        },
      ],
    ];
    for (const [path, change] of cases) {
      const violations = checkEasProfiles(
        easWorkflow(),
        easJson((profiles) => {
          change(closedTest(profiles));
        }),
      );
      expect(violations, path).toHaveLength(1);
      expect(violations[0], path).toMatchObject({ file: EAS_JSON_FILE, rule: 'eas-profiles' });
      expect(violations[0]?.message, path).toMatch(new RegExp(`at ${path.replace('.', '\\.')}$`));
    }
  });

  it('names no value of another profile', () => {
    const violations = checkEasProfiles(
      easWorkflow(),
      easJson((profiles) => {
        closedTest(profiles).env = { APP_VARIANT: 'staging' };
      }),
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).not.toContain('staging');
  });

  it('invalid JSON is a violation', () => {
    let violations: Violation[] = [];
    expect(() => {
      violations = checkEasProfiles(easWorkflow(), '{');
    }).not.toThrow();
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ file: EAS_JSON_FILE, rule: 'eas-profiles' });
    expect(violations[0]?.message).toMatch(/^does not parse: ./);
  });

  it("the repository's files pass", () => {
    const root = repoRoot();
    expect(
      checkEasProfiles(
        readFileSync(join(root, EAS_WORKFLOW_FILE), 'utf8'),
        readFileSync(join(root, EAS_JSON_FILE), 'utf8'),
      ),
    ).toEqual([]);
  });
});

describe('checkPerfDispatch', () => {
  const perf = (run: string, milestone: string, mediaIf: string): string =>
    [
      'on:',
      '  workflow_dispatch:',
      '    inputs:',
      '      run:',
      '        type: choice',
      run,
      '      milestone:',
      '        type: string',
      milestone,
      '      media:',
      '        type: boolean',
      '        default: false',
      'jobs:',
      '  media:',
      `    if: ${mediaIf}`,
      '',
    ].join('\n');
  const RUN_OK =
    '        options: [none, api, api-address, tiles]\n        default: none\n        required: false';
  const MILESTONE_OK = "        default: ''\n        required: false";
  const MEDIA_OK = "vars.RAILWAY_STAGING_READY == 'true' && inputs.media && inputs.run == 'none'";

  it('each measurement can be dispatched alone', () => {
    expect(checkPerfDispatch(perf(RUN_OK, MILESTONE_OK, MEDIA_OK))).toEqual([]);
  });

  it('a required input fails, because a media dispatch would be refused', () => {
    const violations = checkPerfDispatch(
      perf(
        '        options: [api, api-address, tiles]\n        required: true',
        '        required: true',
        MEDIA_OK,
      ),
    );
    expect(violations.map((v) => v.message)).toEqual([
      'workflow_dispatch input run is required, so no job can be dispatched without it',
      'workflow_dispatch input milestone is required, so no job can be dispatched without it',
      'workflow_dispatch input run must offer none and default to it',
    ]);
    expect(
      violations.every((v) => v.file === PERF_WORKFLOW_FILE && v.rule === 'perf-dispatch'),
    ).toBe(true);
  });

  it('a media job that can run beside another measurement fails', () => {
    const violations = checkPerfDispatch(
      perf(RUN_OK, MILESTONE_OK, "vars.RAILWAY_STAGING_READY == 'true' && inputs.media"),
    );
    expect(violations.map((v) => v.message)).toEqual([
      "job media must run only while inputs.run == 'none'",
    ]);
  });

  it("the repository's perf.yml passes", () => {
    const text = readFileSync(join(repoRoot(), PERF_WORKFLOW_FILE), 'utf8');
    expect(checkPerfDispatch(text)).toEqual([]);
  });
});
