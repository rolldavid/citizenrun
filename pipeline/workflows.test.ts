import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';
import { withoutTwins } from './engine/twins.ts';
import { compareEffectiveCronSlots, parseCron } from './lib/cron.ts';
import { loadSources } from './lib/data-files.ts';
import { readSources, scheduleBelowTarget } from './lib/freshness.ts';
import { repoRoot } from './lib/paths.ts';
import { findCadenceScheduleViolations } from './lib/sources-audit.ts';
import { DOCUMENT_SCOPES } from './records/documents.ts';
import { RESULTS_STATES, STATE_RESULTS_SOURCES } from './sources/state-results/index.ts';
import { CANVASS_HOUR, resultsDue } from './stages/s07-results-plan.ts';

const OPENLEG_GUARD =
  "${{ github.ref == 'refs/heads/main' && contains(format(',{0},', matrix.group), ',NY,') && secrets.NY_OPENLEG_API_KEY || '' }}";

const StepSchema = z.looseObject({
  uses: z.string().optional(),
  run: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
});

const JobSchema = z.looseObject({
  'runs-on': z.unknown(),
  environment: z.unknown(),
  if: z.string(),
  needs: z.union([z.string(), z.array(z.string())]).optional(),
  'timeout-minutes': z.number(),
  env: z.record(z.string(), z.string()).optional(),
  strategy: z.unknown().optional(),
  services: z.record(z.string(), z.looseObject({ image: z.string() })).optional(),
  permissions: z.unknown().optional(),
  steps: z.array(StepSchema),
});

const WorkflowSchema = z.looseObject({
  name: z.string(),
  on: z.looseObject({
    schedule: z.array(z.strictObject({ cron: z.string() })),
    workflow_dispatch: z.strictObject({
      inputs: z.record(
        z.string(),
        z.looseObject({
          type: z.string().optional(),
          default: z.union([z.string(), z.boolean()]),
          options: z.array(z.string()).optional(),
        }),
      ),
    }),
  }),
  permissions: z.unknown(),
  concurrency: z.unknown(),
  env: z.unknown().optional(),
  jobs: z.record(z.string(), JobSchema),
});

type Workflow = z.infer<typeof WorkflowSchema>;

/** The file without the twins of the engine's switch, which pipeline/engine/twins.test.ts checks. */
function text(file: string): string {
  return withoutTwins(readFileSync(join(repoRoot(), '.github', 'workflows', file), 'utf8'));
}

function workflow(file: string): Workflow {
  return WorkflowSchema.parse(parse(text(file)));
}

const base = workflow('pipeline-base.yml');
const bundle = workflow('pipeline-bundle.yml');
const crawl = workflow('pipeline-crawl.yml');
const submit = workflow('pipeline-ai-submit.yml');
const collect = workflow('pipeline-ai-collect.yml');
const STAGE6: readonly [string, Workflow][] = [
  ['pipeline-crawl.yml', crawl],
  ['pipeline-ai-submit.yml', submit],
  ['pipeline-ai-collect.yml', collect],
];
const BOTH: readonly [string, Workflow][] = [
  ['pipeline-base.yml', base],
  ['pipeline-bundle.yml', bundle],
];

const PG_CLIENT = [
  'sudo rm -f /etc/apt/sources.list.d/microsoft-prod.list /etc/apt/sources.list.d/microsoft-prod.sources',
  'sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y',
  'sudo apt-get install -y --no-install-recommends postgresql-client-17',
  'echo /usr/lib/postgresql/17/bin >> "$GITHUB_PATH"',
] as const;
const YEARLY = '23 6 20 10 *';
const DAILY = '41 5 * * *';
/** The step that gives housekeeping the UTC weekday, so it keeps running on Mondays only. */
const WEEKDAY_STEP = 'echo "weekday=$(pnpm -s run engine:look-back weekday 1)" >> "$GITHUB_OUTPUT"';
const MONTHLY = '13 4 1 * *';
/** The daily pay check, before the nightly bundle at 09:07 (D-945). */
const PAY_DAILY = '29 7 * * *';
/** The daily finance report deadlines and campaign links, before the nightly bundle (D-945). */
const FINANCE_DAILY = '29 8 * * *';
const READY = "vars.RAILWAY_STAGING_READY == 'true'";
/** The pin every workflow of the repository uses for actions/upload-artifact. */
const UPLOAD_ARTIFACT = 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9';
/** The job that copies a published bundle to production's bucket (PIPE-promote). */
const PROMOTE = 'promote';

function job(flow: Workflow, id: string) {
  const found = flow.jobs[id];
  if (found === undefined) {
    throw new Error(`no job ${id}`);
  }
  return found;
}

function trigger(cron: string, command: string): string {
  return `(github.event.schedule == '${cron}' || (github.event_name == 'workflow_dispatch' && inputs.command == '${command}'))`;
}

function runs(flow: Workflow, id: string): string[] {
  return job(flow, id).steps.flatMap((step) => (step.run === undefined ? [] : [step.run.trim()]));
}

describe('pipeline-base.yml', () => {
  it('pipeline-base.yml has the five crons and no push trigger', () => {
    expect(base.on.schedule.map((entry) => entry.cron)).toEqual([
      YEARLY,
      DAILY,
      MONTHLY,
      PAY_DAILY,
      FINANCE_DAILY,
    ]);
    expect(Object.keys(base.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
  });

  it('a dispatch chooses one command and its states', () => {
    const inputs = base.on.workflow_dispatch.inputs;
    expect(inputs.command).toMatchObject({
      type: 'choice',
      options: [
        'base',
        'base-refresh',
        'known',
        'coops',
        'people',
        'housekeeping',
        'local-cycles',
        'contacts',
        'lean',
        'registration',
        'budgets',
        'pay',
        'finance-links',
        'wards',
        'wards-refresh',
        'websites',
      ],
      default: 'base',
    });
    expect(inputs.states).toMatchObject({ type: 'string', default: 'all' });
  });

  it('has the seventeen jobs, each with its trigger and time limit', () => {
    expect(Object.keys(base.jobs)).toEqual([
      'plan',
      'base',
      'wards',
      'base-us',
      'lean',
      'known',
      'people',
      'housekeeping',
      'local-cycles',
      'contacts',
      'coops',
      'registration',
      'budgets',
      'websites',
      'wards-refresh',
      'pay',
      'finance-links-plan',
      'finance-links',
    ]);
    const expected: Record<string, [string, string, number]> = {
      plan: [YEARLY, 'base', 15],
      base: [YEARLY, 'base', 360],
      'base-us': [YEARLY, 'base', 120],
      lean: [YEARLY, 'lean', 360],
      known: [DAILY, 'known', 180],
      people: [DAILY, 'people', 300],
      housekeeping: [DAILY, 'housekeeping', 60],
      'local-cycles': [DAILY, 'local-cycles', 60],
      contacts: [DAILY, 'contacts', 120],
      coops: [MONTHLY, 'coops', 300],
      registration: [MONTHLY, 'registration', 120],
      budgets: [MONTHLY, 'budgets', 300],
      websites: [MONTHLY, 'websites', 360],
      'wards-refresh': [MONTHLY, 'wards-refresh', 180],
      pay: [PAY_DAILY, 'pay', 180],
      'finance-links-plan': [FINANCE_DAILY, 'finance-links', 15],
      'finance-links': [FINANCE_DAILY, 'finance-links', 180],
    };
    for (const [id, [cron, command, minutes]] of Object.entries(expected)) {
      expect(job(base, id).if, id).toContain(trigger(cron, command));
      expect(job(base, id)['timeout-minutes'], id).toBe(minutes);
    }
    // The wards job runs on its dispatch only.
    expect(job(base, 'wards').if).toContain(
      "(github.event_name == 'workflow_dispatch' && inputs.command == 'wards')",
    );
    expect(job(base, 'wards')['timeout-minutes']).toBe(120);
  });

  it('a job whose needs may be skipped still runs unless the run is cancelled', () => {
    expect(job(base, 'base-us').needs).toEqual(['plan', 'base']);
    expect(job(base, 'people').needs).toBe('known');
    expect(job(base, 'base').needs).toBe('plan');
    expect(job(base, 'lean').needs).toEqual(['plan', 'base-us']);
    expect(job(base, 'websites').needs).toEqual(['plan', 'budgets']);
    expect(job(base, 'wards-refresh').needs).toEqual(['plan', 'budgets', 'websites']);
    for (const id of ['base-us', 'people', 'lean', 'websites', 'wards-refresh']) {
      expect(job(base, id).if, id).toMatch(/^\$\{\{ !cancelled\(\) && /);
    }
  });

  it('the plan job writes the states of the base stage, changed states on daily/base-refresh, or lean on a lean dispatch', () => {
    const plan = job(base, 'plan');
    expect(plan.outputs).toEqual({
      states: '${{ steps.plan-changed.outputs.states || steps.plan-full.outputs.states }}',
    });
    expect(runs(base, 'plan')).toEqual([
      'pnpm run pipeline "${{ inputs.command == \'lean\' && \'lean\' || \'base\' }}" --state "$STATES" --plan-out "$RUNNER_TEMP/plan.json"\n' +
        'echo "states=$(jq -c .states "$RUNNER_TEMP/plan.json")" >> "$GITHUB_OUTPUT"',
      'pnpm run pipeline base --state "$STATES" --only-changed --plan-out "$RUNNER_TEMP/plan.json"\n' +
        'echo "states=$(jq -c .states "$RUNNER_TEMP/plan.json")" >> "$GITHUB_OUTPUT"',
    ]);
    // Daily cron and base-refresh dispatch trigger plan (changed-only) and base (only when states != []).
    for (const event of [
      { schedule: DAILY, name: 'schedule', command: '' },
      { schedule: '', name: 'workflow_dispatch', command: 'base-refresh' },
    ]) {
      expect(holds(plan.if, event)).toBe(true);
      expect(holds(job(base, 'base').if, event)).toBe(true);
      expect(holds(job(base, 'base-us').if, event)).toBe(false);
      expect(holds(job(base, 'lean').if, event)).toBe(false);
    }
    expect(
      Object.entries(base.jobs)
        .filter(([, entry]) =>
          holds(entry.if, { schedule: '', name: 'workflow_dispatch', command: 'base-refresh' }),
        )
        .map(([id]) => id),
    ).toEqual(['plan', 'base']);
  });

  it('the base matrix runs at most 20 at once and does not fail fast', () => {
    expect(job(base, 'base').strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.plan.outputs.states) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    expect(runs(base, 'base')).toEqual([
      'pnpm run pipeline wards discover --state "${{ matrix.state }}" --budget-minutes 45',
      'pnpm run pipeline base --state "${{ matrix.state }}"',
    ]);
  });

  it('the yearly base job runs wards discover before base, and a failed search does not stop base', () => {
    const steps = job(base, 'base').steps;
    const discover = steps.findIndex((step) =>
      step.run?.trim().startsWith('pnpm run pipeline wards discover'),
    );
    const load = steps.findIndex((step) => step.run?.trim().startsWith('pnpm run pipeline base '));
    expect(discover).toBeGreaterThan(1);
    expect(discover).toBeLessThan(load);
    expect(steps[discover]?.['continue-on-error']).toBe(true);
    expect(steps[load]?.['continue-on-error']).toBeUndefined();
    // The search is bounded: its budget stops new candidates well before the step's own limit,
    // which leaves base most of the job's time.
    expect(steps[discover]?.run).toContain('--budget-minutes 45');
    expect(steps[discover]?.['timeout-minutes']).toBe(60);
    expect(job(base, 'base')['timeout-minutes'] - 60).toBeGreaterThanOrEqual(240);
    expect(holds(job(base, 'base').if, { schedule: YEARLY, name: 'schedule', command: '' })).toBe(
      true,
    );
  });

  it('a wards dispatch runs only plan and the wards matrix, which runs wards discover alone', () => {
    const dispatch = { schedule: '', name: 'workflow_dispatch', command: 'wards' };
    expect(
      Object.entries(base.jobs)
        .filter(([, entry]) => holds(entry.if, dispatch))
        .map(([id]) => id),
    ).toEqual(['plan', 'wards']);
    for (const cron of [YEARLY, DAILY, MONTHLY, PAY_DAILY, FINANCE_DAILY]) {
      expect(holds(job(base, 'wards').if, { schedule: cron, name: 'schedule', command: '' })).toBe(
        false,
      );
    }
    expect(job(base, 'wards').needs).toBe('plan');
    expect(job(base, 'wards').strategy).toEqual(job(base, 'base').strategy);
    expect(job(base, 'wards').services).toBeUndefined();
    expect(runs(base, 'wards')).toEqual([
      'pnpm run pipeline wards discover --state "${{ matrix.state }}" --budget-minutes 100',
    ]);
    expect(job(base, 'wards')['timeout-minutes']).toBeGreaterThan(100);
  });

  it('the base, base-us, lean and wards-refresh jobs have the postgres service and no other job has a service', () => {
    const services = job(base, 'base').services;
    expect(Object.keys(services ?? {})).toEqual(['postgres']);
    expect(services?.postgres?.image).toMatch(/^postgis\/postgis:17-3\.7@sha256:[0-9a-f]{64}$/);
    expect(job(base, 'lean').services).toEqual(services);
    expect(job(base, 'base-us').services).toEqual(services);
    expect(job(base, 'wards-refresh').services).toEqual(services);
    for (const [id, entry] of Object.entries(base.jobs)) {
      if (id !== 'base' && id !== 'lean' && id !== 'base-us' && id !== 'wards-refresh') {
        expect(entry.services, id).toBeUndefined();
      }
    }
  });

  it('each job runs its command', () => {
    expect(runs(base, 'base-us')).toEqual([...PG_CLIENT, 'pnpm run pipeline base --state US']);
    expect(runs(base, 'lean')).toEqual([
      ...PG_CLIENT,
      'pnpm run pipeline lean --state "${{ matrix.state }}"',
    ]);
    expect(runs(base, 'known')).toEqual([
      'pnpm run pipeline templates --state "$STATES"',
      'pnpm run pipeline known --state "$STATES"',
    ]);
    expect(base.on.workflow_dispatch.inputs.refresh_templates).toMatchObject({
      type: 'boolean',
      default: false,
    });
    expect(
      job(base, 'known').steps.find((step) => step.run?.includes('pipeline templates'))?.if,
    ).toBe("github.event_name == 'workflow_dispatch' && inputs.refresh_templates");
    expect(runs(base, 'people')).toEqual([
      'pnpm run pipeline people --state "$STATES"',
      'pnpm run pipeline people --state US',
    ]);
    expect(runs(base, 'housekeeping')).toEqual([WEEKDAY_STEP, 'pnpm run pipeline housekeeping']);
    expect(runs(base, 'local-cycles')).toEqual([
      'pnpm run pipeline local-cycles --check --state "$STATES"',
    ]);
    expect(runs(base, 'contacts')).toEqual(['pnpm run pipeline contacts --state "$STATES"']);
    expect(runs(base, 'coops')).toEqual(['pnpm run pipeline coops --state "$STATES"']);
    expect(runs(base, 'registration')).toEqual([
      'pnpm run pipeline registration --state "$STATES" --fetch',
    ]);
    expect(runs(base, 'budgets')).toEqual([
      'pnpm run pipeline base --state "$STATES" --refresh budgets',
    ]);
    expect(runs(base, 'pay')).toEqual(['pnpm run pipeline pay --state "$STATES" --fetch']);
    expect(runs(base, 'websites')).toEqual([
      'pnpm run pipeline base --state "${{ matrix.state }}" --part websites',
    ]);
    expect(runs(base, 'wards-refresh')).toEqual([
      'pnpm run pipeline base --state "${{ matrix.state }}" --part wards',
    ]);
    expect(runs(base, 'finance-links')).toEqual([
      'pnpm run pipeline finance-reports --state "${{ matrix.state }}"',
      'pnpm run pipeline campaign-links --state "${{ matrix.state }}"',
    ]);
  });

  it('the finance cron runs the finance-links plan and matrix and no other job, with the staging condition', () => {
    const finance = ['finance-links-plan', 'finance-links'];
    for (const [id, entry] of Object.entries(base.jobs)) {
      const onCron = holds(entry.if, { schedule: FINANCE_DAILY, name: 'schedule', command: '' });
      expect(onCron, id).toBe(finance.includes(id));
      const dispatched = holds(entry.if, {
        schedule: '',
        name: 'workflow_dispatch',
        command: 'finance-links',
      });
      expect(dispatched, id).toBe(finance.includes(id));
    }
    for (const id of finance) {
      for (const cron of [YEARLY, DAILY, MONTHLY, PAY_DAILY]) {
        expect(
          holds(job(base, id).if, { schedule: cron, name: 'schedule', command: '' }),
          `${id} ${cron}`,
        ).toBe(false);
      }
      expect(job(base, id).if, id).toContain(READY);
      expect(job(base, id).environment, id).toBe('staging');
    }
  });

  it('the finance-links plan writes the states of each stage and their union, with the states input only through env', () => {
    const plan = job(base, 'finance-links-plan');
    expect(plan.needs).toBeUndefined();
    expect(plan.outputs).toEqual({
      states: '${{ steps.plan.outputs.states }}',
      finance: '${{ steps.plan.outputs.finance }}',
      links: '${{ steps.plan.outputs.links }}',
    });
    expect(plan.container).toBeUndefined();
    expect(plan.env?.PIPELINE_BROWSER).toBeUndefined();
    // Writing the plan makes no request, so it needs no key.
    expect(plan.env?.FEC_API_KEY).toBeUndefined();
    expect(runs(base, 'finance-links-plan')).toEqual([
      [
        'pnpm run pipeline finance-reports --state "$STATES" --plan-out "$RUNNER_TEMP/finance.json"',
        'pnpm run pipeline campaign-links --state "$STATES" --plan-out "$RUNNER_TEMP/links.json"',
        'echo "finance=$(jq -c .states "$RUNNER_TEMP/finance.json")" >> "$GITHUB_OUTPUT"',
        'echo "links=$(jq -c .states "$RUNNER_TEMP/links.json")" >> "$GITHUB_OUTPUT"',
        `echo "states=$(jq -cn --slurpfile f "$RUNNER_TEMP/finance.json" --slurpfile l "$RUNNER_TEMP/links.json" '$f[0].states + $l[0].states | unique')" >> "$GITHUB_OUTPUT"`,
      ].join('\n'),
    ]);
    expect(job(base, 'finance-links-plan').steps.find((step) => step.id === 'plan')).toBeDefined();
  });

  it('the finance-links matrix runs each planned state, at most four at once, without failing fast', () => {
    const finance = job(base, 'finance-links');
    expect(finance.needs).toBe('finance-links-plan');
    expect(finance.if).toContain("needs.finance-links-plan.outputs.states != '[]'");
    expect(finance.strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.finance-links-plan.outputs.states) }}' },
      'max-parallel': 4,
      'fail-fast': false,
    });
    // Each stage runs only for a state its own plan holds; the links step runs even when the
    // reports step failed.
    const [reports, links] = finance.steps.slice(2);
    expect(reports?.if).toBe(
      '${{ contains(fromJSON(needs.finance-links-plan.outputs.finance), matrix.state) }}',
    );
    expect(reports?.run).toBe('pnpm run pipeline finance-reports --state "${{ matrix.state }}"');
    expect(links?.if).toBe(
      '${{ !cancelled() && contains(fromJSON(needs.finance-links-plan.outputs.links), matrix.state) }}',
    );
    expect(links?.run).toBe('pnpm run pipeline campaign-links --state "${{ matrix.state }}"');
    expect(finance.steps).toHaveLength(4);
    // The matrix job keeps the settings the single job had, with its browser and the key.
    expect(finance.env).toEqual({
      ...job(base, 'finance-links-plan').env,
      PIPELINE_BROWSER: '1',
      FEC_API_KEY: '${{ secrets.FEC_API_KEY }}',
    });
  });

  it('the monthly run adds registration and budgets beside coops, each with the environment coops uses', () => {
    const monthly = Object.entries(base.jobs)
      .filter(([, entry]) => holds(entry.if, { schedule: MONTHLY, name: 'schedule', command: '' }))
      .map(([id]) => id);
    expect(monthly).toEqual([
      'plan',
      'coops',
      'registration',
      'budgets',
      'websites',
      'wards-refresh',
    ]);
    for (const id of ['registration', 'budgets']) {
      const entry = job(base, id);
      expect(entry.if, id).toContain(READY);
      expect(entry['runs-on'], id).toBe('ubuntu-24.04');
      expect(entry.environment, id).toBe('staging');
      expect(entry.env, id).toEqual(job(base, 'coops').env);
      expect(entry.needs, id).toBeUndefined();
      expect(entry.services, id).toBeUndefined();
      // A dispatch of the one command runs that job alone.
      const dispatch = { schedule: '', name: 'workflow_dispatch', command: id };
      expect(
        Object.entries(base.jobs)
          .filter(([, other]) => holds(other.if, dispatch))
          .map(([other]) => other),
        id,
      ).toEqual([id]);
      expect(holds(entry.if, { schedule: DAILY, name: 'schedule', command: '' }), id).toBe(false);
      expect(holds(entry.if, { schedule: YEARLY, name: 'schedule', command: '' }), id).toBe(false);
    }
  });

  it('the monthly job runs website discovery', () => {
    const websites = job(base, 'websites');
    expect(websites.needs).toEqual(['plan', 'budgets']);
    expect(websites['runs-on']).toBe('ubuntu-24.04');
    expect(websites.environment).toBe('staging');
    expect(websites['timeout-minutes']).toBe(360);
    expect(websites.if).toMatch(/^\$\{\{ !cancelled\(\) && /);
    expect(websites.if).toContain("needs.plan.result == 'success'");
    expect(websites.if).toContain(READY);
    expect(websites.if).toContain("needs.plan.outputs.states != '[]'");
    expect(websites.strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.plan.outputs.states) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    expect(runs(base, 'websites')).toEqual([
      'pnpm run pipeline base --state "${{ matrix.state }}" --part websites',
    ]);
    expect(runs(base, 'wards-refresh')).toEqual([
      'pnpm run pipeline base --state "${{ matrix.state }}" --part wards',
    ]);
    // The base job's settings without its PostGIS service: step 10 sums no blocks.
    expect(websites.env).toEqual(job(base, 'base').env);
    expect(websites.services).toBeUndefined();
    // The monthly cron and a websites dispatch run the plan and then the matrix; the yearly base
    // load, which discovers within step 10, and every other command do not run it.
    for (const event of [
      { schedule: MONTHLY, name: 'schedule', command: '' },
      { schedule: '', name: 'workflow_dispatch', command: 'websites' },
    ]) {
      expect(holds(job(base, 'plan').if, event)).toBe(true);
      expect(holds(websites.if, event)).toBe(true);
      expect(holds(job(base, 'base').if, event)).toBe(false);
      expect(holds(job(base, 'base-us').if, event)).toBe(false);
      expect(holds(job(base, 'lean').if, event)).toBe(false);
    }
    const dispatch = { schedule: '', name: 'workflow_dispatch', command: 'websites' };
    expect(
      Object.entries(base.jobs)
        .filter(([, entry]) => holds(entry.if, dispatch))
        .map(([id]) => id),
    ).toEqual(['plan', 'websites']);
    for (const cron of [YEARLY, DAILY, PAY_DAILY, FINANCE_DAILY]) {
      expect(holds(websites.if, { schedule: cron, name: 'schedule', command: '' }), cron).toBe(
        false,
      );
    }
    expect(holds(websites.if, { schedule: '', name: 'workflow_dispatch', command: 'base' })).toBe(
      false,
    );
  });

  it('the monthly job runs ward boundary refresh', () => {
    const wardsRefresh = job(base, 'wards-refresh');
    expect(wardsRefresh.needs).toEqual(['plan', 'budgets', 'websites']);
    expect(wardsRefresh['runs-on']).toBe('ubuntu-24.04');
    expect(wardsRefresh.environment).toBe('staging');
    expect(wardsRefresh['timeout-minutes']).toBe(180);
    expect(wardsRefresh.if).toMatch(/^\$\{\{ !cancelled\(\) && /);
    expect(wardsRefresh.if).toContain("needs.plan.result == 'success'");
    expect(wardsRefresh.if).toContain(READY);
    expect(wardsRefresh.if).toContain("needs.plan.outputs.states != '[]'");
    expect(wardsRefresh.strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.plan.outputs.states) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    expect(runs(base, 'wards-refresh')).toEqual([
      'pnpm run pipeline base --state "${{ matrix.state }}" --part wards',
    ]);
    expect(wardsRefresh.env).toEqual(job(base, 'base').env);
    expect(wardsRefresh.services).toEqual(job(base, 'base').services);
    for (const event of [
      { schedule: MONTHLY, name: 'schedule', command: '' },
      { schedule: '', name: 'workflow_dispatch', command: 'wards-refresh' },
    ]) {
      expect(holds(job(base, 'plan').if, event)).toBe(true);
      expect(holds(wardsRefresh.if, event)).toBe(true);
      expect(holds(job(base, 'base').if, event)).toBe(false);
    }
    const dispatch = { schedule: '', name: 'workflow_dispatch', command: 'wards-refresh' };
    expect(
      Object.entries(base.jobs)
        .filter(([, entry]) => holds(entry.if, dispatch))
        .map(([id]) => id),
    ).toEqual(['plan', 'wards-refresh']);
    for (const cron of [YEARLY, DAILY, PAY_DAILY, FINANCE_DAILY]) {
      expect(holds(wardsRefresh.if, { schedule: cron, name: 'schedule', command: '' }), cron).toBe(
        false,
      );
    }
    expect(
      holds(wardsRefresh.if, {
        schedule: MONTHLY,
        name: 'schedule',
        command: '',
        planResult: 'failure',
      }),
    ).toBe(false);
    expect(
      holds(job(base, 'websites').if, {
        schedule: MONTHLY,
        name: 'schedule',
        command: '',
        planResult: 'failure',
      }),
    ).toBe(false);
  });

  it('the pay cron runs the pay job and no other, and the pay job runs on nothing else', () => {
    for (const [id, entry] of Object.entries(base.jobs)) {
      const onPayCron = holds(entry.if, { schedule: PAY_DAILY, name: 'schedule', command: '' });
      expect(onPayCron, id).toBe(id === 'pay');
    }
    for (const cron of [YEARLY, DAILY, MONTHLY]) {
      expect(holds(job(base, 'pay').if, { schedule: cron, name: 'schedule', command: '' })).toBe(
        false,
      );
    }
    expect(
      holds(job(base, 'pay').if, { schedule: '', name: 'workflow_dispatch', command: 'pay' }),
    ).toBe(true);
    expect(
      holds(job(base, 'known').if, { schedule: '', name: 'workflow_dispatch', command: 'pay' }),
    ).toBe(false);
    // The same Environment and data bucket as the daily known job, and no other secret.
    // ...with the browser on: a pay page the register marks `browser` is rendered (D-1005).
    expect(job(base, 'pay').env).toEqual({ ...job(base, 'known').env, PIPELINE_BROWSER: '1' });
    expect(job(base, 'pay').environment).toBe('staging');
  });

  it('every pay source row is scheduled on the pay job of this workflow', async () => {
    const rows = (await loadSources()).filter(
      (entry) =>
        entry.schedule !== undefined &&
        'job' in entry.schedule &&
        entry.schedule.workflow === 'pipeline-base.yml' &&
        entry.schedule.job === 'pay',
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const entry of rows) {
      expect('cron' in (entry.schedule ?? {}) ? entry.schedule : null, entry.id).toMatchObject({
        cron: PAY_DAILY,
      });
    }
  });

  it('the holder, contact, and local-cycles jobs run daily while housekeeping keeps its Monday', () => {
    for (const id of ['known', 'people', 'housekeeping', 'local-cycles', 'contacts']) {
      expect(holds(job(base, id).if, { schedule: DAILY, name: 'schedule', command: '' }), id).toBe(
        true,
      );
    }
    const mondayCommands: readonly [string, string][] = [
      ['housekeeping', 'pnpm run pipeline housekeeping'],
    ];
    for (const [id, cmd] of mondayCommands) {
      const steps = job(base, id).steps;
      const day = steps.find((step) => step.run?.trim() === WEEKDAY_STEP);
      expect(day?.id, id).toBe('day');
      const command = steps.find((step) => step.run?.trim() === cmd);
      expect(command?.if, id).toBe(
        "${{ github.event_name == 'workflow_dispatch' || steps.day.outputs.weekday == '1' }}",
      );
      expect(steps.indexOf(day ?? {}), id).toBeLessThan(steps.indexOf(command ?? {}));
    }
    // Only housekeeping is gated by the weekday.
    for (const [id, entry] of Object.entries(base.jobs)) {
      if (id === 'housekeeping') continue;
      expect(JSON.stringify(entry), id).not.toContain('steps.day');
    }
  });

  it('every job takes its states from the dispatch input, all by default', () => {
    for (const [id, entry] of Object.entries(base.jobs)) {
      expect(entry.env?.STATES, id).toBe("${{ inputs.states || 'all' }}");
    }
  });

  it("only the people job receives the job's read-only GitHub token", () => {
    // The token's permissions are the workflow's: contents read, and no job widens them.
    expect(base.permissions).toEqual({ contents: 'read' });
    for (const [id, entry] of Object.entries(base.jobs)) {
      expect(entry.permissions, id).toBeUndefined();
      const mentions = /github\.token|GITHUB_TOKEN|GH_TOKEN/.test(JSON.stringify(entry));
      expect(mentions, id).toBe(id === 'people');
    }
    expect(job(base, 'people').env?.GITHUB_TOKEN).toBe('${{ secrets.GITHUB_TOKEN }}');
  });

  it('only the people and finance-links jobs receive FEC_API_KEY', () => {
    expect(base.env).toBeUndefined();
    for (const [id, entry] of Object.entries(base.jobs)) {
      const mentions = JSON.stringify(entry).includes('FEC_API_KEY');
      expect(mentions, id).toBe(id === 'people' || id === 'finance-links');
    }
    expect(job(base, 'people').env?.FEC_API_KEY).toBe('${{ secrets.FEC_API_KEY }}');
    // Form 1's filing list through OpenFEC when the key is set (PIPE-campaign-links).
    expect(job(base, 'finance-links').env?.FEC_API_KEY).toBe('${{ secrets.FEC_API_KEY }}');
    expect(JSON.stringify(bundle)).not.toContain('FEC_API_KEY');
  });
});

/**
 * Whether a job's `if:` holds for an event: the expression with the event's values put in, read by
 * a small reader of `&&`, `||`, `==`, `!=`, parentheses and quoted strings. It reads only the
 * names these conditions use and throws on anything else.
 */
function holds(
  expression: string,
  event: {
    schedule: string;
    name: string;
    command: string;
    kind?: string;
    templatesResult?: string;
    stagesResult?: string;
    planResult?: string;
    states?: string;
    scope?: string;
    ingestResult?: string;
  },
): boolean {
  const values: Record<string, string> = {
    '!cancelled()': 'true',
    'vars.RAILWAY_STAGING_READY': "'true'",
    'vars.RAILWAY_PRODUCTION_READY': "'true'",
    'github.event.schedule': `'${event.schedule}'`,
    'github.event_name': `'${event.name}'`,
    'inputs.command': `'${event.command}'`,
    'inputs.kind': `'${event.kind ?? ''}'`,
    'needs.templates.result': `'${event.templatesResult ?? 'success'}'`,
    'needs.stages.result': `'${event.stagesResult ?? 'success'}'`,
    'inputs.states': `'${event.states ?? 'all'}'`,
    'needs.plan.outputs.groups': `'["NC"]'`,
    'needs.plan.outputs.states': `'["NC"]'`,
    'needs.plan.result': `'${event.planResult ?? 'success'}'`,
    'needs.reports-pull.result': "'skipped'",
    'needs.states-plan.outputs.new': "'true'",
    'inputs.scope': `'${event.scope ?? ''}'`,
    'needs.states-ingest.result': `'${event.ingestResult ?? 'success'}'`,
    'needs.states-plan.result': `'${event.planResult ?? 'success'}'`,
    'needs.finance-links-plan.outputs.states': `'["NC"]'`,
    'needs.documents-plan.outputs.scopes': `'["US"]'`,
    'needs.documents-plan.result': `'${event.planResult ?? 'success'}'`,
  };
  let code = expression
    .trim()
    .replace(/^\$\{\{\s*/, '')
    .replace(/\s*\}\}$/, '');
  for (const [name, value] of Object.entries(values)) {
    code = code.split(name).join(value);
  }
  const tokens = code.match(/'[^']*'|&&|\|\||==|!=|\(|\)|true|\S+/g) ?? [];
  let at = 0;
  const next = (): string => {
    const token = tokens[at];
    if (token === undefined) throw new Error(`an incomplete condition: ${expression}`);
    at += 1;
    return token;
  };
  const atom = (): string | boolean => {
    const token = next();
    if (token === '(') {
      const value = or();
      if (next() !== ')') throw new Error(`an unclosed group in: ${expression}`);
      return value;
    }
    if (token === 'true') return true;
    if (token.startsWith("'")) return token.slice(1, -1);
    throw new Error(`an unread name ${token} in: ${expression}`);
  };
  const compare = (): string | boolean => {
    const left = atom();
    const op = tokens[at];
    if (op === '==' || op === '!=') {
      at += 1;
      const right = atom();
      return op === '==' ? left === right : left !== right;
    }
    return left;
  };
  const and = (): string | boolean => {
    let value = compare();
    while (tokens[at] === '&&') {
      at += 1;
      const right = compare();
      value = Boolean(value) && Boolean(right);
    }
    return value;
  };
  const or = (): string | boolean => {
    let value = and();
    while (tokens[at] === '||') {
      at += 1;
      const right = and();
      value = Boolean(value) || Boolean(right);
    }
    return value;
  };
  const result = or();
  if (at !== tokens.length) throw new Error(`an unread end of: ${expression}`);
  return Boolean(result);
}

/**
 * The concurrency group a workflow-level `group:` gives an event: a plain name as it is, or the
 * dispatch split `${{ (<condition>) && format('<prefix>{0}', inputs.states) || '<name>' }}` that
 * check-workflows admits, its condition read by `holds`.
 */
function groupOf(
  group: unknown,
  event: { schedule: string; name: string; command: string; states: string },
): string {
  if (typeof group !== 'string') throw new Error('no group');
  const split =
    /^\$\{\{ (\(.*\)) && format\('([^']*)\{0\}', inputs\.states\) \|\| '([^']*)' \}\}$/.exec(group);
  if (split === null) return group;
  const [, condition = '', prefix = '', fallback = ''] = split;
  return holds(condition, event) ? `${prefix}${event.states}` : fallback;
}

describe('the lean job of pipeline-base.yml', () => {
  it('pipeline-base.yml has a lean job after base-us with the postgres service and the staging condition', () => {
    const lean = job(base, 'lean');
    expect(lean.needs).toEqual(['plan', 'base-us']);
    expect(lean['runs-on']).toBe('ubuntu-24.04');
    expect(lean.environment).toBe('staging');
    expect(lean['timeout-minutes']).toBe(360);
    expect(lean.if).toContain(READY);
    expect(lean.if).toContain("needs.plan.result == 'success'");
    expect(lean.if).toMatch(/^\$\{\{ !cancelled\(\) && /);
    expect(lean.services?.postgres).toEqual(job(base, 'base').services?.postgres);
    expect(runs(base, 'lean').at(-1)).toBe('pnpm run pipeline lean --state "${{ matrix.state }}"');
    expect(lean.env).toMatchObject({
      DATA_BUCKET: '${{ vars.DATA_BUCKET }}',
      PIPELINE_RUN_ID: '${{ github.run_id }}-${{ github.run_attempt }}',
    });
    expect(JSON.stringify(lean)).not.toMatch(/FEC_API_KEY|ANTHROPIC|artifact/);
    // It runs on the yearly schedule after base-us, and when base-us was skipped by a dispatch.
    expect(holds(lean.if, { schedule: YEARLY, name: 'schedule', command: '' })).toBe(true);
    expect(holds(lean.if, { schedule: DAILY, name: 'schedule', command: '' })).toBe(false);
    expect(
      holds(lean.if, { schedule: YEARLY, name: 'schedule', command: '', planResult: 'failure' }),
    ).toBe(false);
  });

  it('the lean matrix runs at most 20 at once and does not fail fast', () => {
    expect(job(base, 'lean').strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.plan.outputs.states) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
  });

  it('the dispatch command offers lean', () => {
    expect(base.on.workflow_dispatch.inputs.command?.options).toContain('lean');
  });

  it('a lean dispatch runs only plan and lean', () => {
    const dispatch = { schedule: '', name: 'workflow_dispatch', command: 'lean' };
    const running = Object.entries(base.jobs)
      .filter(([, entry]) => holds(entry.if, dispatch))
      .map(([id]) => id);
    expect(running).toEqual(['plan', 'lean']);
    // A base dispatch and the yearly run do not run lean on their own command's plan alone.
    const baseDispatch = { schedule: '', name: 'workflow_dispatch', command: 'base' };
    expect(
      Object.entries(base.jobs)
        .filter(([, entry]) => holds(entry.if, baseDispatch))
        .map(([id]) => id),
    ).toEqual(['plan', 'base', 'base-us']);
    expect(
      Object.entries(base.jobs)
        .filter(([, entry]) => holds(entry.if, { schedule: YEARLY, name: 'schedule', command: '' }))
        .map(([id]) => id),
    ).toEqual(['plan', 'base', 'base-us', 'lean']);
  });
});

describe('pipeline-bundle.yml', () => {
  it("pipeline-bundle.yml has '7 9 * * *' and no push trigger", () => {
    expect(bundle.on.schedule.map((entry) => entry.cron)).toEqual(['7 9 * * *']);
    expect(Object.keys(bundle.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    const inputs = bundle.on.workflow_dispatch.inputs;
    expect(inputs.kind).toMatchObject({
      type: 'choice',
      options: ['full', 'geometry', 'offices'],
      default: 'full',
    });
    expect(inputs.states).toMatchObject({ type: 'string', default: 'all' });
  });

  it('refreshes roster keys before a local collection without moving any publication pointer', () => {
    const offices = job(bundle, 'offices');
    expect(offices.if).toBe(
      `${READY} && github.event_name == 'workflow_dispatch' && inputs.kind == 'offices'`,
    );
    expect(offices.env?.['STATES']).toBe("${{ inputs.states || 'all' }}");
    expect(offices.needs).toBeUndefined();
    expect(runs(bundle, 'offices')).toEqual([
      'pnpm run pipeline expand --state "$STATES"',
      'pnpm run pipeline deadlines --state "$STATES"',
    ]);
    expect(job(bundle, 'bundle').if).toContain("&& inputs.kind != 'offices' &&");
    expect(job(bundle, 'freshness').if).toContain("&& inputs.kind != 'offices'");
    const dispatch = {
      schedule: '',
      name: 'workflow_dispatch',
      command: '',
      kind: 'offices',
      planResult: 'skipped',
      stagesResult: 'skipped',
    };
    expect(holds(offices.if, dispatch)).toBe(true);
    expect(holds(job(bundle, 'bundle').if, dispatch)).toBe(false);
    expect(holds(job(bundle, 'freshness').if, dispatch)).toBe(false);
    for (const kind of ['geometry', 'full', '']) {
      const event = {
        ...dispatch,
        name: kind ? 'workflow_dispatch' : 'schedule',
        kind,
        planResult: 'success',
        stagesResult: 'success',
      };
      expect(holds(offices.if, event)).toBe(false);
      expect(holds(job(bundle, 'bundle').if, event)).toBe(true);
      expect(holds(job(bundle, 'freshness').if, event)).toBe(true);
      expect(holds(job(bundle, 'bundle').if, { ...event, templatesResult: 'failure' })).toBe(true);
      expect(holds(job(bundle, 'bundle').if, { ...event, templatesResult: 'cancelled' })).toBe(
        false,
      );
      expect(holds(job(bundle, 'bundle').if, { ...event, stagesResult: 'failure' })).toBe(true);
      expect(holds(job(bundle, 'bundle').if, { ...event, stagesResult: 'cancelled' })).toBe(false);
    }
    expect(bundle.concurrency).toMatchObject({
      group: 'pipeline-bundle',
      'cancel-in-progress': false,
      queue: 'max',
    });
  });

  it('gives every stage and the separate office repair its own time limit', () => {
    expect(Object.keys(bundle.jobs)).toEqual([
      'offices',
      'plan',
      'pay-repair',
      'templates',
      'stages',
      'bundle',
      PROMOTE,
      'freshness',
    ]);
    expect(job(bundle, 'offices')['timeout-minutes']).toBe(120);
    expect(job(bundle, 'plan')['timeout-minutes']).toBe(15);
    expect(job(bundle, 'templates')['timeout-minutes']).toBe(60);
    expect(job(bundle, 'stages')['timeout-minutes']).toBe(60);
    expect(job(bundle, 'bundle')['timeout-minutes']).toBe(240);
    expect(job(bundle, 'freshness')['timeout-minutes']).toBe(60);
  });

  it('fans templates out by host group and zero-HTTP compute stages out by single state (D-1006)', () => {
    const plan = job(bundle, 'plan');
    expect(plan.if).toBe(`${READY} && (inputs.kind || 'full') == 'full'`);
    expect(plan.outputs).toMatchObject({
      groups: '${{ steps.plan.outputs.groups }}',
      states: '${{ steps.plan.outputs.states }}',
      state_list: '${{ steps.plan.outputs.state_list }}',
    });
    expect(runs(bundle, 'plan').join('\n')).toContain(
      'pnpm run pipeline bundle --kind full --state "$STATES" --plan-out "$RUNNER_TEMP/plan.json"',
    );
    const planScript = runs(bundle, 'plan').join('\n');
    expect(planScript).toContain('GITHUB_STEP_SUMMARY');
    expect(planScript).toContain('.coverage.deadlines');
    expect(planScript).toContain('.stale');
    expect(planScript).toContain('states=\\(.groups | join(",")');
    expect(planScript).toContain('state_list=\\(.groups | map(split(",")) | add // [] | tojson)');

    const templates = job(bundle, 'templates');
    expect(templates.needs).toEqual(['plan', 'pay-repair']);
    expect(templates.if).toContain('!cancelled()');
    expect(templates.if).toContain("needs.plan.result == 'success'");
    expect(templates.if).not.toContain('needs.pay-repair.result');
    expect(templates.strategy).toEqual({
      matrix: { group: '${{ fromJSON(needs.plan.outputs.groups) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    expect(templates.steps.filter((step) => step.env?.NY_OPENLEG_API_KEY)).toEqual([
      expect.objectContaining({
        run: 'pnpm run pipeline templates --state "$GROUP"',
        env: {
          GROUP: '${{ matrix.group }}',
          NY_OPENLEG_API_KEY: OPENLEG_GUARD,
        },
      }),
    ]);
    expect(runs(bundle, 'templates')).toEqual(['pnpm run pipeline templates --state "$GROUP"']);

    const stages = job(bundle, 'stages');
    expect(stages.needs).toEqual(['plan', 'templates']);
    expect(stages.if).toContain('!cancelled()');
    expect(stages.if).toContain("needs.plan.result == 'success'");
    expect(stages.if).toContain("needs.templates.result != 'cancelled'");
    expect(stages.if).not.toContain("needs.templates.result == 'success'");
    expect(stages.container).toBeUndefined();
    expect(stages.strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.plan.outputs.state_list) }}' },
      'max-parallel': 25,
      'fail-fast': false,
    });
    expect(runs(bundle, 'stages')).toEqual([
      'pnpm run pipeline expand --state "$STATE"',
      'pnpm run pipeline deadlines --state "$STATE"',
      'pnpm run pipeline derive --state "$STATE"',
    ]);
    const expandStep = stages.steps.find((step) => step.run?.includes('pipeline expand'));
    expect(expandStep?.if).toContain('!cancelled()');
    expect(expandStep?.['timeout-minutes']).toBe(45);
    const deadlinesStep = stages.steps.find((step) => step.run?.includes('pipeline deadlines'));
    expect(deadlinesStep?.if).toContain('!cancelled()');
    expect(deadlinesStep?.['timeout-minutes']).toBe(35);
    const deriveStep = stages.steps.find((step) => step.run?.includes('pipeline derive'));
    expect(deriveStep?.if).toContain('!cancelled()');
    expect(deriveStep?.['continue-on-error']).toBeUndefined();
    expect(deriveStep?.['timeout-minutes']).toBe(45);

    const bundleJob = job(bundle, 'bundle');
    expect(bundleJob.needs).toEqual(['plan', 'templates', 'stages']);
    expect(bundleJob.if).toContain("needs.templates.result != 'cancelled'");
    expect(bundleJob.if).not.toContain("needs.templates.result != 'failure'");
    expect(bundleJob.if).toContain("needs.stages.result != 'cancelled'");
    expect(bundleJob.if).not.toContain("needs.stages.result != 'failure'");
    // Compute stages share the bundle job's heap; templates keeps the browser on without the larger heap.
    const { NODE_OPTIONS: heap, ...baseBundleEnv } = bundleJob.env ?? {};
    expect(heap).toBeDefined();
    expect(templates.env).toEqual({ ...baseBundleEnv, PIPELINE_BROWSER: '1' });
    expect(stages.env).toEqual(bundleJob.env);
  });

  it('serializes both pay writers and confines the check to the planned states', () => {
    const repair = job(bundle, 'pay-repair');
    const group = { group: 'pipeline-pay-writer', 'cancel-in-progress': false, queue: 'max' };
    expect(job(base, 'pay').concurrency).toEqual(group);
    expect(repair.concurrency).toEqual(group);
    expect(repair.needs).toBe('plan');
    expect(repair.if).toContain("needs.plan.outputs.pay_idle == 'true'");
    expect(repair.env?.STATES).toBe('${{ needs.plan.outputs.states }}');
    expect(repair['timeout-minutes']).toBe(15);
    expect(runs(bundle, 'pay-repair')).toEqual([
      'pnpm run pipeline pay --state "$STATES" --repair statutes',
    ]);
  });

  it.each([
    ['idle', [{ name: 'known', status: 'in_progress' }], true],
    ['finished', [{ name: 'pay', status: 'completed' }], true],
    ['busy', [{ name: 'pay', status: 'in_progress' }], false],
    ['unavailable', null, false],
  ] as const)(
    'checks just the pay job, without waiting or printing payloads (%s)',
    (_, jobs, idle) => {
      const step = job(bundle, 'plan').steps.find((s) => s.id === 'pay');
      expect(step?.env?.GH_TOKEN).toBe('${{ github.token }}');
      expect(step?.['continue-on-error']).toBe(true);
      const script = step?.run?.split('\n').slice(1, -2).join('\n') ?? '';
      expect(script).toContain('AbortSignal.timeout(15000)');
      const dir = mkdtempSync(join(tmpdir(), 'pay-plan-'));
      const output = join(dir, 'result');
      const summary = join(dir, 'summary');
      try {
        const stub = `globalThis.fetch=async path=>({ok:${String(jobs !== null)},json:async()=>path.includes("workflows/")?{total_count:1,workflow_runs:[{id:42}]}:{total_count:1,jobs:${JSON.stringify(jobs)},extra:"Private fixture"}});`;
        const result = spawnSync(process.execPath, ['--input-type=module'], {
          encoding: 'utf8',
          input: stub + script,
          env: { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, STATES: 'KS,MD' },
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout + result.stderr).not.toContain('Private fixture');
        expect(readFileSync(output, 'utf8')).toBe('idle=' + String(idle) + '\n');
        if (!idle)
          expect(readFileSync(summary, 'utf8')).toContain(
            'pipeline-bundle.yml on main with kind=full and states=KS,MD',
          );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it('the freshness job runs after the bundle, reports only and never blocks it', () => {
    const freshness = job(bundle, 'freshness');
    expect(freshness.needs).toBe('bundle');
    expect(freshness.if).toBe(`\${{ !cancelled() && ${READY} && inputs.kind != 'offices' }}`);
    expect(runs(bundle, 'freshness')).toEqual([
      'pnpm run pipeline freshness --out "$RUNNER_TEMP/freshness.json"',
    ]);
    // No --check: a stale source is reported, and the run still succeeds.
    expect(JSON.stringify(freshness)).not.toContain('--check');
    expect(freshness.env).toEqual(job(bundle, 'bundle').env);
    expect(holds(freshness.if, { schedule: '7 9 * * *', name: 'schedule', command: '' })).toBe(
      true,
    );
  });

  it('the bundle job runs the rules tests before the bundle', () => {
    const steps = job(bundle, 'bundle').steps;
    const rules = steps.findIndex((step) => step.run === 'pnpm --filter @citizenrun/rules test');
    const write = steps.findIndex(
      (step) => step.run?.includes('pnpm run pipeline bundle ') === true,
    );
    expect(steps.slice(write + 1).map((step) => step.id ?? step.uses)).toEqual(['artifact']);
    expect(rules).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(rules);
    expect(steps[write]).toEqual({
      env: {
        KIND: "${{ inputs.kind || 'full' }}",
        STATES: "${{ needs.plan.outputs.states || inputs.states || 'all' }}",
        STAGES_RAN:
          "${{ (inputs.kind || 'full') == 'full' && format('--stages-ran {0}', github.run_id) || '' }}",
        PROMOTE_ALL: '${{ inputs.promote_all }}',
        WITHHOLD: '${{ inputs.withhold }}',
      },
      run: [
        'args=(--kind "$KIND" --state "$STATES" --artifact-dir "$RUNNER_TEMP/bundle-artifact")',
        'if [ "$PROMOTE_ALL" = \'true\' ]; then args+=(--artifact-all); fi',
        'if [ -n "${WITHHOLD:-}" ]; then args+=(--withhold "$WITHHOLD"); fi',
        'pnpm run pipeline bundle "${args[@]}" $STAGES_RAN',
        '',
      ].join('\n'),
    });
  });
});

/** Runs an `artifact` step's script in bash with the folder it reads; returns what it outputs. */
function runArtifactStep(script: string, folder: string, promoteJson: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'artifact-step-'));
  const output = join(dir, 'github-output.txt');
  try {
    mkdirSync(join(dir, folder));
    if (promoteJson !== null) writeFileSync(join(dir, folder, 'promote.json'), promoteJson);
    execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
      env: {
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
        RUNNER_TEMP: dir,
        GITHUB_WORKSPACE: dir,
        GITHUB_OUTPUT: output,
      },
    });
    return existsSync(output) ? readFileSync(output, 'utf8') : '';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The bundle job's write step with `pnpm` replaced by a stub that records its arguments. */
function runBundleStep(promoteAll: string, withhold = ''): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-step-'));
  const calls = join(dir, 'calls.txt');
  try {
    writeFileSync(join(dir, 'pnpm'), '#!/usr/bin/env bash\nprintf "%s\\n" "$@" >> "$STUB_CALLS"\n');
    chmodSync(join(dir, 'pnpm'), 0o755);
    const script = runs(bundle, 'bundle').find((run) => run.includes('pipeline bundle ')) ?? '';
    execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
      env: {
        PATH: `${dir}:/usr/bin:/bin`,
        RUNNER_TEMP: '/fixture',
        KIND: 'full',
        STATES: 'all',
        STAGES_RAN: '--stages-ran 42',
        PROMOTE_ALL: promoteAll,
        WITHHOLD: withhold,
        STUB_CALLS: calls,
      },
    });
    return readFileSync(calls, 'utf8').split('\n').slice(0, -1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('the promotion of a published bundle (PIPE-promote)', () => {
  const FULL_VERSION = '20270614T090700Z-full';
  const filingsFlow = workflow('pipeline-filings.yml');
  const cases = [
    {
      file: 'pipeline-bundle.yml',
      flow: bundle,
      publisher: 'bundle',
      minutes: 120,
      folder: 'bundle-artifact',
      hasPromoteAll: true,
    },
    {
      file: 'pipeline-filings.yml',
      flow: filingsFlow,
      publisher: 'publish',
      minutes: 30,
      folder: 'filings-artifact',
      hasPromoteAll: false,
    },
  ] as const;

  for (const { file, flow, publisher, minutes, folder, hasPromoteAll } of cases) {
    it(`${file} has a promote job in production that packs from home and promotes to production`, () => {
      const promote = job(flow, PROMOTE);
      expect(promote.needs).toEqual([publisher]);
      expect(promote.environment).toBe('production');
      expect(promote['runs-on']).toBe('ubuntu-24.04');
      expect(promote['timeout-minutes']).toBe(minutes);
      // The status function keeps the job from being skipped with a skipped job further up; the
      // result keeps it from running after a publisher that did not succeed.
      expect(promote.if).toBe(
        `\${{ !cancelled() && vars.RAILWAY_PRODUCTION_READY == 'true' && needs.${publisher}.result == 'success' && needs.${publisher}.outputs.version != '' }}`,
      );
      expect(promote.steps.some((step) => (step.uses ?? '').includes('artifact'))).toBe(false);
      const homeEnv = {
        VERSION: `\${{ needs.${publisher}.outputs.version }}`,
        ...(hasPromoteAll ? { PROMOTE_ALL: '${{ inputs.promote_all }}' } : {}),
        DATA_BUCKET: '${{ vars.HOME_DATA_BUCKET }}',
        DATA_ENDPOINT: '${{ vars.HOME_DATA_ENDPOINT }}',
        DATA_REGION: '${{ vars.HOME_DATA_REGION }}',
        DATA_ACCESS_KEY_ID: '${{ secrets.HOME_DATA_ACCESS_KEY_ID }}',
        DATA_SECRET_ACCESS_KEY: '${{ secrets.HOME_DATA_SECRET_ACCESS_KEY }}',
        PIPELINE_RUN_ID: '${{ github.run_id }}-${{ github.run_attempt }}',
      };
      const prodEnv = {
        VERSION: `\${{ needs.${publisher}.outputs.version }}`,
        DATA_BUCKET: '${{ vars.DATA_BUCKET }}',
        DATA_ENDPOINT: '${{ vars.DATA_ENDPOINT }}',
        DATA_REGION: '${{ vars.DATA_REGION }}',
        DATA_ACCESS_KEY_ID: '${{ secrets.DATA_ACCESS_KEY_ID }}',
        DATA_SECRET_ACCESS_KEY: '${{ secrets.DATA_SECRET_ACCESS_KEY }}',
        PIPELINE_RUN_ID: '${{ github.run_id }}-${{ github.run_attempt }}',
      };
      const expectedPackRun = hasPromoteAll
        ? [
            'args=(--version "$VERSION" --pack "$RUNNER_TEMP/promote")',
            'if [ "$PROMOTE_ALL" = \'true\' ]; then args+=(--all); fi',
            'pnpm run pipeline promote "${args[@]}"',
            '',
          ].join('\n')
        : 'pnpm run pipeline promote --version "$VERSION" --pack "$RUNNER_TEMP/promote"';
      expect(promote.steps.filter((step) => step.run !== undefined)).toEqual([
        { run: expectedPackRun, env: homeEnv },
        {
          run: 'pnpm run pipeline promote --version "$VERSION" --from "$RUNNER_TEMP/promote"',
          env: prodEnv,
        },
      ]);
    });

    it(`the ${publisher} job of ${file} outputs its version without uploading a workflow artifact`, () => {
      const entry = job(flow, publisher);
      expect(entry.environment).toBe('staging');
      expect(entry.if).toContain(READY);
      expect(entry.if).not.toContain('RAILWAY_PRODUCTION_READY');
      expect(entry['outputs']).toEqual({ version: '${{ steps.artifact.outputs.version }}' });
      expect(entry.steps.some((step) => (step.uses ?? '').includes('artifact'))).toBe(false);
      expect(entry.steps.at(-1)?.id).toBe('artifact');
      const script = entry.steps.find((step) => step.id === 'artifact')?.run ?? '';
      expect(runArtifactStep(script, folder, JSON.stringify({ version: FULL_VERSION }))).toBe(
        `version=${FULL_VERSION}\n`,
      );
      expect(runArtifactStep(script, folder, null)).toBe('');
    });

    it(`the production condition of ${file} is on the promote job only`, () => {
      expect(text(file).split('RAILWAY_PRODUCTION_READY')).toHaveLength(2);
    });

    it(`no run step of ${file} interpolates an expression`, () => {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        for (const step of entry.steps) {
          expect(step.run ?? '', `${file} ${id}`).not.toContain('${{');
        }
      }
    });
  }

  it('no run step of pipeline-crawl.yml interpolates an expression', () => {
    for (const [id, entry] of Object.entries(crawl.jobs)) {
      for (const step of entry.steps) {
        expect(step.run ?? '', id).not.toContain('${{');
      }
    }
  });

  it('the promote_all input is a boolean, off by default, and asks for the complete artifact', () => {
    expect(bundle.on.workflow_dispatch.inputs.promote_all).toMatchObject({
      type: 'boolean',
      required: false,
      default: false,
    });
    const base = [
      ...['run', 'pipeline', 'bundle', '--kind', 'full', '--state', 'all'],
      ...['--artifact-dir', '/fixture/bundle-artifact'],
    ];
    // A schedule gives an empty input.
    for (const off of ['', 'false']) {
      expect(runBundleStep(off)).toEqual([...base, '--stages-ran', '42']);
    }
    expect(runBundleStep('true')).toEqual([...base, '--artifact-all', '--stages-ran', '42']);
  });

  it('the withhold input defaults to empty and forwards --withhold only when set', () => {
    expect(bundle.on.workflow_dispatch.inputs.withhold).toMatchObject({
      type: 'string',
      required: false,
      default: '',
    });
    const base = [
      ...['run', 'pipeline', 'bundle', '--kind', 'full', '--state', 'all'],
      ...['--artifact-dir', '/fixture/bundle-artifact'],
    ];
    expect(runBundleStep('false', '')).toEqual([...base, '--stages-ran', '42']);
    expect(runBundleStep('false', 'results')).toEqual([
      ...base,
      '--withhold',
      'results',
      '--stages-ran',
      '42',
    ]);
  });

  it('the filings publication alone writes the artifact', () => {
    expect(runs(filingsFlow, 'publish')[0]).toBe(
      'pnpm run pipeline filings publish --run "$PIPELINE_RUN_ID" --artifact-dir "$GITHUB_WORKSPACE/filings-artifact"',
    );
    for (const id of ['plan', 'filings', 'national']) {
      expect(runs(filingsFlow, id).join('\n'), id).not.toContain('--artifact-dir');
    }
  });

  it('runs the daily special-election watch check in the filings workflow plan job', () => {
    expect(runs(filingsFlow, 'plan')).toContain('pnpm run pipeline filings special-watch');
  });
});

describe('every pipeline workflow', () => {
  it('runs every job with no daily cap per host (D-996)', () => {
    const files = readdirSync(join(repoRoot(), '.github', 'workflows')).filter((file) =>
      /^pipeline-.*\.yml$/.test(file),
    );
    expect(files.length).toBeGreaterThan(0);
    const JobsOnly = z.looseObject({
      jobs: z.record(
        z.string(),
        z.looseObject({ env: z.record(z.string(), z.string()).optional() }),
      ),
    });
    for (const file of files) {
      const flow = JobsOnly.parse(parse(text(file)));
      for (const [id, entry] of Object.entries(flow.jobs)) {
        expect(entry.env?.PIPELINE_HOST_DAILY_CAP, `${file} ${id}`).toBe('0');
      }
    }
  });

  it('never uploads bundles or exports as workflow artifacts (only the 3 safe small uploads are allowed)', () => {
    const files = readdirSync(join(repoRoot(), '.github', 'workflows'))
      .filter((file) => /^pipeline-.*\.yml$/.test(file))
      .sort();
    expect(files.length).toBeGreaterThan(0);
    const SafeUploadSchema = z.looseObject({
      jobs: z.record(
        z.string(),
        z.looseObject({
          steps: z.array(StepSchema).optional(),
        }),
      ),
    });
    const uploads: { file: string; job: string; name: string }[] = [];
    const downloads: { file: string; job: string; target: string }[] = [];
    for (const file of files) {
      const flow = SafeUploadSchema.parse(parse(text(file)));
      for (const [id, entry] of Object.entries(flow.jobs)) {
        for (const step of entry.steps ?? []) {
          const uses = step.uses ?? '';
          const stepWith =
            typeof step['with'] === 'object' && step['with'] !== null
              ? (step['with'] as Record<string, unknown>)
              : {};
          const artifactName = typeof stepWith['name'] === 'string' ? stepWith['name'] : '';
          const artifactPattern =
            typeof stepWith['pattern'] === 'string' ? stepWith['pattern'] : '';
          if (uses.includes('upload-artifact')) {
            uploads.push({ file, job: id, name: artifactName });
          }
          if (uses.includes('download-artifact')) {
            downloads.push({
              file,
              job: id,
              target: artifactName !== '' ? artifactName : artifactPattern,
            });
          }
        }
      }
    }
    expect(uploads).toEqual([
      { file: 'pipeline-ai-submit.yml', job: 'phrases-draft', name: 'phrases-draft' },
      {
        file: 'pipeline-records.yml',
        job: 'documents',
        name: 'documents-changed-${{ matrix.scope }}',
      },
      {
        file: 'pipeline-snapshots.yml',
        job: 'reachability',
        name: 'reachability-${{ github.run_id }}',
      },
    ]);
    expect(downloads).toEqual([
      {
        file: 'pipeline-records.yml',
        job: 'documents-bundle',
        target: 'documents-changed-*',
      },
    ]);
  });
});

describe('both pipeline workflows', () => {
  it('every job runs on ubuntu-24.04, all but promote in the staging Environment with the RAILWAY_STAGING_READY condition', () => {
    for (const [file, flow] of BOTH) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        expect(entry['runs-on'], `${file} ${id}`).toBe('ubuntu-24.04');
        if (id === PROMOTE) continue;
        expect(entry.environment, `${file} ${id}`).toBe('staging');
        expect(entry.if, `${file} ${id}`).toContain(READY);
      }
    }
  });

  it('every job sets timeout-minutes of at most 360', () => {
    for (const [file, flow] of BOTH) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        const minutes = entry['timeout-minutes'];
        expect(Number.isInteger(minutes) && minutes > 0 && minutes <= 360, `${file} ${id}`).toBe(
          true,
        );
      }
    }
  });

  it('every job checks out, sets up, then runs its commands', () => {
    for (const [file, flow] of BOTH) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        expect(entry.steps[0]?.uses, `${file} ${id}`).toMatch(/^actions\/checkout@/);
        expect(entry.steps[1]?.uses, `${file} ${id}`).toBe('./.github/actions/setup');
        // A job with the PostGIS service first installs the PostgreSQL 17 client.
        const steps = entry.steps.slice(2);
        const client = steps
          .map((step) => step.run?.trim() ?? '')
          .filter((run) => (PG_CLIENT as readonly string[]).includes(run));
        expect(client.length === 0 || entry.services !== undefined, `${file} ${id}`).toBe(true);
        for (const step of steps) {
          // The version-output step has its own case.
          if (step.id === 'artifact') {
            expect(id, `${file} ${id}`).toBe('bundle');
            continue;
          }
          expect(step.uses, `${file} ${id}`).toBeUndefined();
          const run = step.run?.trim() ?? '';
          // The Monday-gated housekeeping job's weekday step is the one other command.
          const weekday =
            file === 'pipeline-base.yml' && id === 'housekeeping' && run === WEEKDAY_STEP;
          if (!(PG_CLIENT as readonly string[]).includes(run) && !weekday) {
            expect(step.run, `${file} ${id}`).toMatch(
              id === 'bundle' || id === PROMOTE ? /^(pnpm |args=)/ : /^pnpm /,
            );
          }
        }
      }
    }
  });

  it('every job has the data bucket and the run id, and secrets only from the Environment', () => {
    for (const [file, flow] of BOTH) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        const env =
          id === PROMOTE
            ? {
                ...entry.env,
                ...entry.steps.find((s) => s.run?.includes('--from ') === true)?.env,
              }
            : entry.env;
        expect(env, `${file} ${id}`).toMatchObject({
          DATA_BUCKET: '${{ vars.DATA_BUCKET }}',
          DATA_ENDPOINT: '${{ vars.DATA_ENDPOINT }}',
          DATA_REGION: '${{ vars.DATA_REGION }}',
          DATA_ACCESS_KEY_ID: '${{ secrets.DATA_ACCESS_KEY_ID }}',
          DATA_SECRET_ACCESS_KEY: '${{ secrets.DATA_SECRET_ACCESS_KEY }}',
          PIPELINE_RUN_ID: '${{ github.run_id }}-${{ github.run_attempt }}',
        });
      }
    }
  });

  it('uses only actions pinned to a 40-character SHA', () => {
    for (const [file, flow] of BOTH) {
      for (const entry of Object.values(flow.jobs)) {
        for (const step of entry.steps) {
          if (step.uses !== undefined && !step.uses.startsWith('./')) {
            expect(step.uses, file).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/);
          }
        }
      }
      for (const line of text(file)
        .split('\n')
        .filter((row) => /uses: (?!\.\/)/.test(row))) {
        expect(line, file).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
      }
    }
  });

  it('permissions are read-only at the top and the concurrency group is the file name with cancel-in-progress false', () => {
    for (const [file, flow] of BOTH) {
      expect(flow.permissions, file).toEqual({ contents: 'read' });
      // The workflow's name is its file name without `.yml`, and check-workflows requires the
      // group to equal that name.
      expect(flow.name, file).toBe(file.replace(/\.yml$/, ''));
      expect(flow.concurrency, file).toEqual({
        group: flow.name,
        'cancel-in-progress': false,
        queue: 'max',
      });
      for (const [id, entry] of Object.entries(flow.jobs)) {
        if (file === 'pipeline-bundle.yml' && id === 'plan')
          expect(entry.permissions).toEqual({ contents: 'read', actions: 'read' });
        else expect(entry.permissions, `${file} ${id}`).toBeUndefined();
      }
    }
  });

  it('no job uploads or downloads a workflow artifact', () => {
    for (const [file, flow] of BOTH) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        for (const step of entry.steps) {
          expect(step.uses ?? '', `${file} ${id}`).not.toMatch(/artifact/);
        }
      }
    }
  });

  it('a job condition names only a cron the workflow schedules', () => {
    for (const [file, flow] of BOTH) {
      const crons = new Set(flow.on.schedule.map((entry) => entry.cron));
      for (const entry of Object.values(flow.jobs)) {
        for (const match of entry.if.matchAll(/github\.event\.schedule == '([^']*)'/g)) {
          expect(crons.has(match[1] ?? ''), file).toBe(true);
        }
      }
    }
  });

  it('holds no pull_request_target and no secret value', () => {
    for (const [file] of BOTH) {
      const body = text(file);
      expect(body, file).not.toContain('pull_request_target');
      // Every secret is read from the Environment by name; no value is written in the file.
      for (const line of body.split('\n').filter((row) => /secret|token|password/i.test(row))) {
        if (file === 'pipeline-bundle.yml' && line.includes('GH_TOKEN')) {
          expect([
            'GH_TOKEN: ${{ github.token }}',
            "signal, redirect: 'error', headers: { Authorization: 'Bearer ' + process.env.GH_TOKEN },",
          ]).toContain(line.trim());
          continue;
        }
        if (file === 'pipeline-bundle.yml' && line.trim().startsWith('NY_OPENLEG_API_KEY:')) {
          expect(line.trim()).toBe('NY_OPENLEG_API_KEY: ' + OPENLEG_GUARD);
          continue;
        }
        expect(line, file).toMatch(/\$\{\{ secrets\.[A-Z_]+ \}\}|POSTGRES_PASSWORD: citizenrun/);
      }
    }
  });
});

const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1';
const DATA_ENV = {
  DATA_BUCKET: '${{ vars.DATA_BUCKET }}',
  DATA_ENDPOINT: '${{ vars.DATA_ENDPOINT }}',
  DATA_REGION: '${{ vars.DATA_REGION }}',
  DATA_ACCESS_KEY_ID: '${{ secrets.DATA_ACCESS_KEY_ID }}',
  DATA_SECRET_ACCESS_KEY: '${{ secrets.DATA_SECRET_ACCESS_KEY }}',
  PIPELINE_RUN_ID: '${{ github.run_id }}-${{ github.run_attempt }}',
  PIPELINE_HOST_DAILY_CAP: '0',
};
const AI_ENV = {
  ...DATA_ENV,
  ANTHROPIC_API_KEY: '${{ secrets.ANTHROPIC_API_KEY }}',
  ANTHROPIC_API_KEY_2: '${{ secrets.ANTHROPIC_API_KEY_2 }}',
  AI_KEY_1_BUDGET_USD: '${{ vars.AI_KEY_1_BUDGET_USD }}',
  AI_KEY_2_BUDGET_USD: '${{ vars.AI_KEY_2_BUDGET_USD }}',
  AI_BUDGET_USD: '${{ vars.AI_BUDGET_USD }}',
  AI_LABELS_BUDGET_USD: '${{ vars.AI_LABELS_BUDGET_USD }}',
};
/**
 * The daily submit job's env: the AI env, the `minutes` sub-cap its minutes step reads (D-942 O-Q)
 * and the `donors` sub-cap its donor step reads (D-946).
 */
const SUBMIT_ENV = {
  ...AI_ENV,
  AI_MINUTES_BUDGET_USD: '${{ vars.AI_MINUTES_BUDGET_USD }}',
  AI_DONORS_BUDGET_USD: '${{ vars.AI_DONORS_BUDGET_USD }}',
  AI_SUMMARY_BUDGET_USD: '${{ vars.AI_SUMMARY_BUDGET_USD }}',
};
/** The env of a job that reads the `summaries` sub-cap (D-943): collect and the measurement. */
const SUMMARY_ENV = {
  ...AI_ENV,
  AI_SUMMARY_BUDGET_USD: '${{ vars.AI_SUMMARY_BUDGET_USD }}',
};
const ONE_WRITER = { group: 'pipeline-ai', 'cancel-in-progress': false, queue: 'max' };
/** The label stage6Jobs gives the phrases-draft job. */
const PHRASES_JOB = 'pipeline-ai-submit.yml phrases-draft';
/** The daily submit job, which also submits the labels queue (PIPE-ai-label). */
const SUBMIT_JOB = 'pipeline-ai-submit.yml ai-submit';
/** The daily submit's schedule (every queued entry) and the hourly one (PIPE-extract-on-change). */
const SUBMIT_DAILY_CRON = '47 13 * * *';
const SUBMIT_HOURLY_CRON = '47 0-12,14-23 * * *';
/** The daily submit job: its own schedule or a dispatch of `ai-submit`, never the hourly one. */
const SUBMIT_DAILY_IF = `${READY} && ${trigger(SUBMIT_DAILY_CRON, 'ai-submit')}`;
/** The jobs that hand production's field-report exports to the correction loop (PIPE-promote). */
const PULL_JOB = 'pipeline-crawl.yml field-reports-pull';
const LOOP_JOB = 'pipeline-crawl.yml field-reports';
/** The daily crawl's schedule, or a dispatch of the crawl command. */
const CRAWL_TRIGGER = trigger('11 6 * * *', 'crawl');
/** The daily filing forms schedule. */
const FORMS_CRON = '23 22 * * *';
/** The weekly browser collection's schedule (PIPE-collect). */
const COLLECT_CRON = '37 2 * * 0';
/** The weekly governing-body discovery's schedule (D-1017 B1). */
const BODIES_CRON = '43 1 * * 6';
/** The browser probe's job: a dispatch with `command: browser-probe` only. */
const PROBE_IF = `${READY} && github.event_name == 'workflow_dispatch' && inputs.command == 'browser-probe'`;

type Job = Workflow['jobs'][string];

/** Every job of the three stage 6 workflows, labelled by file and id. */
function stage6Jobs(): [string, Job][] {
  return STAGE6.flatMap(([file, flow]) =>
    Object.entries(flow.jobs).map(([id, entry]): [string, Job] => [`${file} ${id}`, entry]),
  );
}

/**
 * Runs the crawl plan step's script in bash as the runner would, with `pnpm` and `jq` replaced by
 * stubs: the `pnpm` stub records its arguments and writes a plan file to its `--plan-out` path.
 */
function runPlanScript(event: string, states: string, minutes = '330') {
  const dir = mkdtempSync(join(tmpdir(), 'crawl-plan-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const calls = join(dir, 'calls.txt');
  const output = join(dir, 'github-output.txt');
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$@" >> "$STUB_CALLS"',
      'out=""; prev=""',
      'for arg in "$@"; do if [ "$prev" = "--plan-out" ]; then out="$arg"; fi; prev="$arg"; done',
      'printf \'{"states":["ZZ"]}\' > "$out"',
      '',
    ].join('\n'),
  );
  writeFileSync(join(bin, 'jq'), ['#!/usr/bin/env bash', 'printf \'["ZZ"]\\n\'', ''].join('\n'));
  chmodSync(join(bin, 'pnpm'), 0o755);
  chmodSync(join(bin, 'jq'), 0o755);
  const step = job(crawl, 'plan').steps.find((entry) => entry.id === 'plan');
  if (step?.run === undefined) {
    throw new Error('no plan step');
  }
  execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      EVENT: event,
      CRAWL_MINUTES: minutes,
      STATES: states,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: output,
      STUB_CALLS: calls,
    },
  });
  return {
    dir,
    args: readFileSync(calls, 'utf8').split('\n').slice(0, -1),
    output: readFileSync(output, 'utf8'),
  };
}

describe('the stage 6 workflows', () => {
  it('the crawl runs daily at 06:11 and the AI workflows at 13:47 and hourly at 17', () => {
    expect(crawl.on.schedule.map((entry) => entry.cron)).toEqual([
      '11 6 * * *',
      FORMS_CRON,
      COLLECT_CRON,
      BODIES_CRON,
    ]);
    expect(submit.on.schedule.map((entry) => entry.cron)).toEqual([
      SUBMIT_DAILY_CRON,
      SUBMIT_HOURLY_CRON,
    ]);
    expect(collect.on.schedule.map((entry) => entry.cron)).toEqual(['17 * * * *']);
    for (const [file, flow] of STAGE6) {
      expect(Object.keys(flow.on).sort(), file).toEqual(['schedule', 'workflow_dispatch']);
      expect(flow.name, file).toBe(file.replace(/\.yml$/, ''));
    }
  });

  it('a dispatch takes its states, and the submit dispatch also chooses its command', () => {
    const states = { description: expect.any(String), type: 'string', default: 'all' };
    expect(crawl.on.workflow_dispatch.inputs).toEqual({
      command: {
        description: expect.any(String),
        type: 'choice',
        options: ['crawl', 'forms', 'browser-probe', 'collect', 'bodies'],
        default: 'crawl',
      },
      states,
      crawl_scope: {
        description: expect.any(String),
        type: 'choice',
        options: ['full', 'registered'],
        default: 'full',
      },
      crawl_minutes: { description: expect.any(String), type: 'string', default: '330' },
      hosts: { description: expect.any(String), type: 'string', default: '' },
    });
    expect(collect.on.workflow_dispatch.inputs).toEqual({ states });
    expect(submit.on.workflow_dispatch.inputs).toEqual({
      command: {
        description: expect.any(String),
        type: 'choice',
        options: ['ai-submit', 'ai-calibrate', 'phrases-draft', 'spike-labels', 'summary-measure'],
        default: 'ai-submit',
      },
      part: {
        description: 'spike-labels part',
        type: 'choice',
        options: ['select', 'submit', 'report'],
        default: 'select',
      },
      states,
    });
  });

  it('has its jobs, each with its time limit and command', () => {
    expect(Object.keys(crawl.jobs)).toEqual([
      'plan',
      'crawl',
      'field-reports-pull',
      'field-reports',
      'forms-plan',
      'forms',
      'forms-reconcile',
      'browser-probe',
      'collect-plan',
      'collect',
      'bodies-plan',
      'bodies',
    ]);
    expect(Object.keys(submit.jobs)).toEqual([
      'ai-submit',
      'ai-submit-urgent',
      'ai-calibrate',
      'phrases-draft',
      'spike-labels',
      'summary-measure',
    ]);
    expect(Object.keys(collect.jobs)).toEqual(['ai-collect']);
    expect(job(crawl, 'plan')['timeout-minutes']).toBe(15);
    expect(job(crawl, 'crawl')['timeout-minutes']).toBe(360);
    expect(job(crawl, 'field-reports-pull')['timeout-minutes']).toBe(15);
    expect(job(crawl, 'field-reports')['timeout-minutes']).toBe(60);
    expect(job(crawl, 'forms-plan')['timeout-minutes']).toBe(15);
    expect(job(crawl, 'forms')['timeout-minutes']).toBe(120);
    expect(job(crawl, 'forms-reconcile')['timeout-minutes']).toBe(15);
    expect(job(crawl, 'browser-probe')['timeout-minutes']).toBe(60);
    expect(job(crawl, 'collect-plan')['timeout-minutes']).toBe(15);
    expect(job(crawl, 'collect')['timeout-minutes']).toBe(360);
    expect(job(crawl, 'bodies-plan')['timeout-minutes']).toBe(15);
    expect(job(crawl, 'bodies')['timeout-minutes']).toBe(360);
    expect(job(submit, 'ai-submit')['timeout-minutes']).toBe(120);
    // An hourly urgent submit ends before the next one starts.
    expect(job(submit, 'ai-submit-urgent')['timeout-minutes']).toBe(30);
    expect(job(submit, 'ai-calibrate')['timeout-minutes']).toBe(60);
    expect(job(submit, 'phrases-draft')['timeout-minutes']).toBe(30);
    expect(job(submit, 'spike-labels')['timeout-minutes']).toBe(240);
    expect(job(submit, 'summary-measure')['timeout-minutes']).toBe(60);
    // An hourly collect ends before the next one starts.
    expect(job(collect, 'ai-collect')['timeout-minutes']).toBe(50);
    expect(runs(crawl, 'crawl')).toEqual([
      'pnpm run pipeline crawl --state "$STATE" --budget-minutes "$CRAWL_MINUTES" --crawl-scope "$CRAWL_SCOPE"',
    ]);
    expect(runs(submit, 'ai-submit')).toEqual([
      'pnpm run pipeline ai-submit --budget-minutes 75',
      'pnpm run pipeline ai-submit --kind label',
      'pnpm run pipeline ai-submit --kind minutes',
      'pnpm run pipeline ai-submit --kind donor',
      'pnpm run pipeline summaries-due',
      'pnpm run pipeline ai-submit --kind summary',
    ]);
    expect(runs(submit, 'ai-submit-urgent')).toEqual([
      'pnpm run pipeline ai-submit --hourly --budget-minutes 20',
    ]);
    expect(runs(submit, 'spike-labels')).toEqual(['pnpm run pipeline spike-labels --part "$PART"']);
    expect(runs(submit, 'summary-measure')).toEqual([
      'pnpm run pipeline summary-measure --per-tier 40',
    ]);
    expect(runs(submit, 'ai-calibrate')).toEqual(['pnpm run pipeline ai-calibrate --pages 200']);
    expect(runs(submit, 'phrases-draft')).toEqual([
      'pnpm run pipeline phrases-draft --out "$RUNNER_TEMP/phrases-draft.yaml"',
    ]);
    expect(runs(collect, 'ai-collect')).toEqual([
      'pnpm run pipeline ai-collect --budget-minutes 35',
    ]);
  });

  it('every job but the field-report pull runs on ubuntu-24.04 in the staging Environment with the RAILWAY_STAGING_READY condition', () => {
    for (const [label, entry] of stage6Jobs()) {
      expect(entry['runs-on'], label).toBe('ubuntu-24.04');
      if (label === PULL_JOB || label === LOOP_JOB) continue;
      expect(entry.environment, label).toBe('staging');
      if (label === 'pipeline-crawl.yml forms-reconcile') {
        expect(entry.if.startsWith(`\${{ !cancelled() && ${READY}`), label).toBe(true);
      } else {
        expect(entry.if.startsWith(READY), label).toBe(true);
      }
    }
    // The crawl jobs run on the daily schedule or a dispatch of the crawl command only.
    expect(job(crawl, 'plan').if).toBe(`${READY} && ${CRAWL_TRIGGER}`);
    expect(job(collect, 'ai-collect').if).toBe(READY);
    expect(job(crawl, 'crawl').if).toBe(
      `${READY} && ${CRAWL_TRIGGER} && needs.plan.outputs.states != '[]'`,
    );
    expect(job(crawl, 'crawl').needs).toBe('plan');
    // The correction loop runs after a crawl matrix that ran, whatever its legs' or the pull's
    // result, and never in a cancelled run.
    expect(job(crawl, 'field-reports').environment).toBe('staging');
    expect(job(crawl, 'field-reports').if).toBe(
      `\${{ !cancelled() && ${READY} && needs.crawl.result != 'skipped' }}`,
    );
    expect(job(crawl, 'field-reports').needs).toEqual(['crawl', 'field-reports-pull']);
  });

  it('every job sets timeout-minutes of at most 360', () => {
    for (const [label, entry] of stage6Jobs()) {
      const minutes = entry['timeout-minutes'];
      expect(Number.isInteger(minutes) && minutes > 0 && minutes <= 360, label).toBe(true);
    }
  });

  it('every job checks out, sets up, then runs its command', () => {
    for (const [label, entry] of stage6Jobs()) {
      expect(entry.steps[0]?.uses, label).toBe(CHECKOUT);
      expect(entry.steps[1]?.uses, label).toBe('./.github/actions/setup');
      // The phrases-draft job also uploads its draft after the command; the daily submit job
      // submits the labels queue, then the minutes passes, the donor queue and the position
      // summaries after the pages. The field-report jobs' artifact steps have their own case.
      if (label === PULL_JOB || label === LOOP_JOB) continue;
      expect(entry.steps.length, label).toBe(
        label === SUBMIT_JOB ? 8 : label === PHRASES_JOB ? 4 : 3,
      );
      expect(entry.steps[2]?.uses, label).toBeUndefined();
      expect(entry.steps[2]?.run, label).toMatch(/^(if .*; then )?pnpm run pipeline /);
    }
  });

  it('uses only actions pinned to a 40-character SHA', () => {
    for (const [file, flow] of STAGE6) {
      for (const entry of Object.values(flow.jobs)) {
        for (const step of entry.steps) {
          if (step.uses !== undefined && !step.uses.startsWith('./')) {
            expect(step.uses, file).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/);
          }
        }
      }
      const lines = text(file)
        .split('\n')
        .filter((row) => /uses: (?!\.\/)/.test(row));
      expect(lines.length, file).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line, file).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
      }
    }
  });

  it('permissions are read-only at the top', () => {
    for (const [file, flow] of STAGE6) {
      expect(flow.permissions, file).toEqual({ contents: 'read' });
      for (const [id, entry] of Object.entries(flow.jobs)) {
        expect(entry.permissions, `${file} ${id}`).toBeUndefined();
      }
    }
  });

  it("the crawl's group is its file name and both AI workflows share pipeline-ai, never cancelling in progress", () => {
    // check-workflows requires a scheduled workflow's own group to be its name; the crawl sends a
    // dispatch of crawl or bodies for named states to a group of its own list.
    for (const [file, flow] of [
      ['pipeline-ai-submit.yml', submit],
      ['pipeline-ai-collect.yml', collect],
    ] as const) {
      expect(flow.concurrency, file).toEqual({
        group: flow.name,
        'cancel-in-progress': false,
        queue: 'max',
      });
    }
    expect(crawl.concurrency).toEqual({
      group:
        "${{ (github.event_name == 'workflow_dispatch' && (inputs.command == 'crawl' || inputs.command == 'bodies') && inputs.states != 'all' && inputs.states != '') && format('pipeline-crawl-{0}', inputs.states) || 'pipeline-crawl' }}",
      'cancel-in-progress': false,
      queue: 'max',
    });
    // The crawl writes no AI queue or ledger object, so it runs beside the AI jobs; only the
    // field-reports job writes the AI queue, so it joins their group. The crawl and bodies jobs
    // hold their state's group, so no two runs read one state's sites at once.
    for (const [id, entry] of Object.entries(crawl.jobs)) {
      expect(entry.concurrency, id).toEqual(
        id === 'crawl' || id === 'bodies'
          ? {
              group: 'pipeline-crawl-state-${{ matrix.state }}',
              'cancel-in-progress': false,
              queue: 'max',
            }
          : id === 'field-reports'
            ? ONE_WRITER
            : undefined,
      );
    }
    // Every AI job joins one group across both files, so the ledger has one writer (D-283).
    for (const flow of [submit, collect]) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        expect(entry.concurrency, `${flow.name} ${id}`).toEqual(ONE_WRITER);
      }
    }
  });

  it('only a dispatch of crawl or bodies for named states leaves the serial group', () => {
    const group = (event: { schedule?: string; name?: string; command?: string; states: string }) =>
      groupOf((crawl.concurrency as { group: unknown }).group, {
        schedule: event.schedule ?? '',
        name: event.name ?? 'workflow_dispatch',
        command: event.command ?? '',
        states: event.states,
      });
    // Every schedule, whatever its states would be.
    for (const cron of ['11 6 * * *', COLLECT_CRON, BODIES_CRON]) {
      expect(group({ schedule: cron, name: 'schedule', states: '' }), cron).toBe('pipeline-crawl');
      expect(group({ schedule: cron, name: 'schedule', states: 'CA' }), cron).toBe(
        'pipeline-crawl',
      );
    }
    expect(group({ command: 'crawl', states: 'NC,VA' })).toBe('pipeline-crawl-NC,VA');
    expect(group({ command: 'bodies', states: 'CA' })).toBe('pipeline-crawl-CA');
    // A dispatch of crawl and one of bodies for the same list share its group.
    expect(group({ command: 'crawl', states: 'CA' })).toBe(
      group({ command: 'bodies', states: 'CA' }),
    );
    for (const states of ['all', '']) {
      expect(group({ command: 'crawl', states }), states).toBe('pipeline-crawl');
      expect(group({ command: 'bodies', states }), states).toBe('pipeline-crawl');
    }
    // The commands that group hosts across states, or write one file for every state, stay serial.
    for (const command of ['forms', 'browser-probe', 'collect']) {
      expect(group({ command, states: 'CA' }), command).toBe('pipeline-crawl');
    }
  });

  it('the crawl matrix runs at most 20 at once, does not fail fast, and runs in the Playwright container', () => {
    expect(job(crawl, 'crawl').strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.plan.outputs.states) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    const image = job(workflow('pipeline-snapshots.yml'), 'snapshots').container;
    expect(image).toMatch(/^mcr\.microsoft\.com\/playwright:v\d+\.\d+\.\d+-noble$/);
    expect(job(crawl, 'crawl').container).toBe(image);
    expect(job(crawl, 'plan').container).toBeUndefined();
    for (const flow of [submit, collect]) {
      for (const entry of Object.values(flow.jobs)) {
        expect(entry.container).toBeUndefined();
        expect(entry.strategy).toBeUndefined();
      }
    }
    expect(job(crawl, 'crawl').steps[2]?.env).toEqual({
      STATE: '${{ matrix.state }}',
      CRAWL_SCOPE: "${{ inputs.crawl_scope || 'full' }}",
      CRAWL_MINUTES: "${{ inputs.crawl_minutes || '330' }}",
    });
  });

  it('the scheduled plan asks for the due states; a dispatch passes its states through env', () => {
    const plan = job(crawl, 'plan');
    expect(plan.outputs).toEqual({ states: '${{ steps.plan.outputs.states }}' });
    expect(plan.steps[2]?.env).toEqual({
      EVENT: '${{ github.event_name }}',
      CRAWL_MINUTES: "${{ inputs.crawl_minutes || '330' }}",
      STATES: "${{ inputs.states || 'all' }}",
    });

    const scheduled = runPlanScript('schedule', 'NC');
    expect(scheduled.args).toEqual([
      'run',
      'pipeline',
      'crawl',
      '--state',
      'all',
      '--due',
      '--plan-out',
      join(scheduled.dir, 'plan.json'),
    ]);
    expect(scheduled.output).toBe('states=["ZZ"]\n');

    // A dispatch crawls the states it names, whatever the weekday: no --due.
    const dispatched = runPlanScript('workflow_dispatch', 'NC,WA', '30');
    expect(dispatched.args).toEqual([
      'run',
      'pipeline',
      'crawl',
      '--state',
      'NC,WA',
      '--budget-minutes',
      '30',
      '--plan-out',
      join(dispatched.dir, 'plan.json'),
    ]);
    expect(dispatched.output).toBe('states=["ZZ"]\n');

    // Half-hour :07 schedule runs only due election_night states and never runs money.
    const halfHourNight = runResultsPlan(
      'schedule',
      '',
      'all',
      '3-07',
      '[{"state":"NC","mode":"canvass"},{"state":"WA","mode":"election_night"}]',
      '2018',
      '[]',
      '7 * * * *',
      '[{"state":"WA","mode":"election_night"}]',
    );
    expect(halfHourNight.filters[0]).toBe(
      '[.modes[] | select(.mode == "election_night") | {state, mode}]',
    );
    expect(halfHourNight.output).toBe(
      'run_results=true\nrun_money=false\nrun_history=false\nmatrix=[{"state":"WA","mode":"election_night"}]\nbrowser_matrix=[]\nmoney_due=false\n',
    );
    const halfHourEmpty = runResultsPlan(
      'schedule',
      '',
      'all',
      '3-07',
      '[{"state":"NC","mode":"canvass"}]',
      '2018',
      '[]',
      '7 * * * *',
      '[]',
    );
    expect(halfHourEmpty.output).toBe(
      'run_results=false\nrun_money=false\nrun_history=false\nmatrix=[]\nbrowser_matrix=[]\nmoney_due=false\n',
    );

    // An input that carries shell syntax stays one argument and runs nothing.
    const hostile = 'NC"; touch "$RUNNER_TEMP/ran';
    const injected = runPlanScript('workflow_dispatch', hostile, hostile);
    expect(injected.args[4]).toBe(hostile);
    expect(injected.args[6]).toBe(hostile);
    expect(existsSync(join(injected.dir, 'ran'))).toBe(false);
  });

  it('the crawl jobs have the data bucket and the run id, and the crawl its browser (D-1005)', () => {
    expect(job(crawl, 'plan').env).toEqual(DATA_ENV);
    expect(job(crawl, 'crawl').env).toEqual({ ...DATA_ENV, PIPELINE_BROWSER: '1' });
    // The correction loop fetches through the plain fetcher: no browser and no container.
    expect(job(crawl, 'field-reports').env).toEqual(DATA_ENV);
    expect(job(crawl, 'field-reports')['container']).toBeUndefined();
  });

  it('only the AI jobs receive ANTHROPIC_API_KEY and AI_BUDGET_USD', () => {
    for (const flow of [submit, collect]) {
      expect(flow.env, flow.name).toBeUndefined();
      for (const [id, entry] of Object.entries(flow.jobs)) {
        // Only the daily submit runs the minutes and donor steps, so only it gets their sub-caps;
        // collect and the measurement also read the summaries sub-cap (D-943).
        const expected =
          flow === submit && id === 'ai-submit'
            ? SUBMIT_ENV
            : flow === collect || id === 'summary-measure'
              ? SUMMARY_ENV
              : AI_ENV;
        expect(entry.env, `${flow.name} ${id}`).toEqual(expected);
      }
    }
    expect(crawl.env).toBeUndefined();
    expect(text('pipeline-crawl.yml')).not.toMatch(/ANTHROPIC|AI_BUDGET_USD|FEC_API_KEY/);
    for (const file of ['pipeline-ai-submit.yml', 'pipeline-ai-collect.yml']) {
      expect(text(file), file).not.toContain('FEC_API_KEY');
    }
    for (const file of ['pipeline-base.yml', 'pipeline-bundle.yml', 'pipeline-snapshots.yml']) {
      expect(text(file), file).not.toMatch(/ANTHROPIC|AI_BUDGET_USD/);
    }
  });

  it('no job but phrases-draft uploads an artifact', () => {
    expect(text('pipeline-ai-collect.yml')).not.toMatch(/upload-artifact|actions\/\w*artifact/);
    for (const [label, entry] of stage6Jobs()) {
      if (label === PHRASES_JOB) {
        continue;
      }
      for (const step of entry.steps) {
        expect(step.uses ?? '', label).not.toMatch(/artifact/);
      }
    }
  });

  it('pipeline-crawl.yml pulls field reports from production into the home bucket', () => {
    const pull = job(crawl, 'field-reports-pull');
    expect(pull.environment).toBe('production');
    expect(pull.if).toBe("vars.RAILWAY_PRODUCTION_READY == 'true'");
    expect(pull.needs).toBeUndefined();
    expect(pull.env).toEqual({ PIPELINE_HOST_DAILY_CAP: '0' });
    // Pull reads production's bucket; push writes validated exports to the home bucket.
    const data = {
      DATA_BUCKET: DATA_ENV.DATA_BUCKET,
      DATA_ENDPOINT: DATA_ENV.DATA_ENDPOINT,
      DATA_REGION: DATA_ENV.DATA_REGION,
      DATA_ACCESS_KEY_ID: DATA_ENV.DATA_ACCESS_KEY_ID,
      DATA_SECRET_ACCESS_KEY: DATA_ENV.DATA_SECRET_ACCESS_KEY,
      PIPELINE_RUN_ID: DATA_ENV.PIPELINE_RUN_ID,
    };
    const homeData = {
      DATA_BUCKET: '${{ vars.HOME_DATA_BUCKET }}',
      DATA_ENDPOINT: '${{ vars.HOME_DATA_ENDPOINT }}',
      DATA_REGION: '${{ vars.HOME_DATA_REGION }}',
      DATA_ACCESS_KEY_ID: '${{ secrets.HOME_DATA_ACCESS_KEY_ID }}',
      DATA_SECRET_ACCESS_KEY: '${{ secrets.HOME_DATA_SECRET_ACCESS_KEY }}',
      PIPELINE_RUN_ID: DATA_ENV.PIPELINE_RUN_ID,
    };
    expect(pull.steps).toEqual([
      { uses: CHECKOUT },
      { uses: './.github/actions/setup' },
      {
        run: 'pnpm run pipeline field-reports pull --since-days "$(pnpm -s run engine:look-back days 2 31)" --out "$RUNNER_TEMP/field-reports-production"',
        env: data,
      },
      {
        run: 'pnpm run pipeline field-reports push --from "$RUNNER_TEMP/field-reports-production"',
        env: homeData,
      },
    ]);
    // The condition is on that job and nowhere else.
    expect(text('pipeline-crawl.yml').split('RAILWAY_PRODUCTION_READY')).toHaveLength(2);

    // The loop fetches from the home bucket only when the pull succeeded, and reads it only when present.
    const steps = job(crawl, 'field-reports').steps;
    expect(steps).toHaveLength(4);
    expect(steps[0]?.uses).toBe(CHECKOUT);
    expect(steps[1]?.uses).toBe('./.github/actions/setup');
    expect(steps[2]).toEqual({
      if: "needs.field-reports-pull.result == 'success'",
      run: 'pnpm run pipeline field-reports fetch --out "$RUNNER_TEMP/field-reports-production"',
    });
    const home = ['run', 'pipeline', 'field-reports'];
    expect(runFieldReportsStep(false).args).toEqual(home);
    const pulled = runFieldReportsStep(true);
    expect(pulled.args).toEqual([...home, '--from', join(pulled.dir, 'field-reports-production')]);
  });

  it('no run script interpolates an input directly', () => {
    for (const [label, entry] of stage6Jobs()) {
      for (const step of entry.steps) {
        // Every value reaches a script through env, so no expression is spliced into the shell.
        expect(step.run ?? '', label).not.toContain('${{');
      }
    }
  });

  it('pipeline-ai-submit offers spike-labels with a part input and its job runs only when dispatched with that command', () => {
    expect(job(submit, 'spike-labels').if).toBe(
      `${READY} && github.event_name == 'workflow_dispatch' && inputs.command == 'spike-labels'`,
    );
    expect(submit.on.workflow_dispatch.inputs['command']?.options).toContain('spike-labels');
    expect(submit.on.workflow_dispatch.inputs['part']?.options).toEqual([
      'select',
      'submit',
      'report',
    ]);
    // The part reaches the script through env, never spliced into the shell.
    expect(job(submit, 'spike-labels').steps[2]?.env).toEqual({ PART: '${{ inputs.part }}' });
    expect(job(submit, 'spike-labels').env).toEqual(AI_ENV);
    expect(job(submit, 'spike-labels').concurrency).toEqual(ONE_WRITER);
    // No other job runs on that dispatch: the daily job's condition names its own command.
    for (const id of ['ai-submit', 'ai-submit-urgent', 'ai-calibrate', 'phrases-draft']) {
      expect(job(submit, id).if, id).not.toContain('spike-labels');
    }
  });

  it('the AI submit workflow runs daily and hourly', () => {
    // The daily run submits every entry; the hourly run, at every other hour, only the urgent ones.
    expect(submit.on.schedule.map((entry) => entry.cron)).toEqual([
      SUBMIT_DAILY_CRON,
      SUBMIT_HOURLY_CRON,
    ]);
    const daily = job(submit, 'ai-submit');
    const hourly = job(submit, 'ai-submit-urgent');
    expect(daily.if).toBe(SUBMIT_DAILY_IF);
    expect(hourly.if).toBe(`${READY} && github.event.schedule == '${SUBMIT_HOURLY_CRON}'`);
    expect(hourly.if).not.toContain('workflow_dispatch');
    expect(runs(submit, 'ai-submit-urgent')).toEqual([
      'pnpm run pipeline ai-submit --hourly --budget-minutes 20',
    ]);
    expect(runs(submit, 'ai-submit')).not.toContain('pnpm run pipeline ai-submit --urgent');
    expect(runs(submit, 'ai-submit')).not.toContain('pnpm run pipeline ai-submit --hourly');
    // Both share the ledger's one group with collect; the urgent job has no group of its own.
    expect(daily.concurrency).toEqual(ONE_WRITER);
    expect(hourly.concurrency).toEqual(ONE_WRITER);
    expect(hourly.env).toEqual(AI_ENV);
    // No other job of the file runs on the hourly schedule.
    for (const [id, entry] of Object.entries(submit.jobs)) {
      if (id === 'ai-submit-urgent') continue;
      expect(entry.if, id).not.toContain(SUBMIT_HOURLY_CRON);
      expect(entry.if, id).not.toMatch(/github\.event_name == 'schedule'/);
    }
  });

  it('the daily ai-submit job runs ai-submit --kind label after the page submit, then --kind minutes', () => {
    const steps = job(submit, 'ai-submit').steps;
    expect(steps[2]?.run?.trim()).toBe('pnpm run pipeline ai-submit --budget-minutes 75');
    expect(steps[3]?.run?.trim()).toBe('pnpm run pipeline ai-submit --kind label');
    expect(steps[3]?.if).toBe('${{ !cancelled() }}');
    expect(steps[3]?.uses).toBeUndefined();
    expect(steps[4]?.run?.trim()).toBe('pnpm run pipeline ai-submit --kind minutes');
    expect(steps[4]?.if).toBe('${{ !cancelled() }}');
    expect(steps[4]?.uses).toBeUndefined();
  });

  it('ai-submit --kind donor runs after the label step in the pipeline-ai group', () => {
    const entry = job(submit, 'ai-submit');
    const commands = entry.steps.map((step) => step.run?.trim() ?? '');
    const label = commands.indexOf('pnpm run pipeline ai-submit --kind label');
    const minutes = commands.indexOf('pnpm run pipeline ai-submit --kind minutes');
    const donor = commands.indexOf('pnpm run pipeline ai-submit --kind donor');
    expect(label).toBeGreaterThan(-1);
    // After the labels and the minutes passes, before the summary steps, guarded by !cancelled()
    // so a page submit failure never starves later queues.
    expect(minutes).toBe(label + 1);
    expect(donor).toBe(minutes + 1);
    expect(donor).toBe(entry.steps.length - 3);
    expect(entry.steps[donor]?.if).toBe('${{ !cancelled() }}');
    expect(entry.concurrency).toEqual(ONE_WRITER);
    expect(entry.if).toBe(SUBMIT_DAILY_IF);
    expect(entry.env?.['AI_DONORS_BUDGET_USD']).toBe('${{ vars.AI_DONORS_BUDGET_USD }}');
    // No other job submits the donor queue, and no other job reads its sub-cap.
    for (const flow of [submit, collect]) {
      for (const [id, other] of Object.entries(flow.jobs)) {
        if (flow === submit && id === 'ai-submit') continue;
        expect(JSON.stringify(other.steps), `${flow.name} ${id}`).not.toContain('--kind donor');
        expect(other.env?.['AI_DONORS_BUDGET_USD'], `${flow.name} ${id}`).toBeUndefined();
      }
    }
  });

  it('the daily ai-submit job runs summaries-due then ai-submit --kind summary after the label step, in the pipeline-ai group', () => {
    const entry = job(submit, 'ai-submit');
    const commands = entry.steps.map((step) => step.run?.trim() ?? '');
    const label = commands.indexOf('pnpm run pipeline ai-submit --kind label');
    const due = commands.indexOf('pnpm run pipeline summaries-due');
    const summary = commands.indexOf('pnpm run pipeline ai-submit --kind summary');
    expect(label).toBeGreaterThan(-1);
    expect(due).toBeGreaterThan(label);
    expect(summary).toBe(due + 1);
    expect(summary).toBe(entry.steps.length - 1);
    expect(entry.steps[due]?.if).toBe('${{ !cancelled() }}');
    expect(entry.steps[summary]?.if).toBe('${{ !cancelled() }}');
    // One ledger writer: the summary steps run only in the daily job of the pipeline-ai group.
    expect(entry.concurrency).toEqual(ONE_WRITER);
    expect(entry.if).toBe(SUBMIT_DAILY_IF);
    expect(entry.env?.['AI_SUMMARY_BUDGET_USD']).toBe('${{ vars.AI_SUMMARY_BUDGET_USD }}');
    expect(job(collect, 'ai-collect').env?.['AI_SUMMARY_BUDGET_USD']).toBe(
      '${{ vars.AI_SUMMARY_BUDGET_USD }}',
    );
    for (const flow of [submit, collect]) {
      for (const [id, other] of Object.entries(flow.jobs)) {
        if (flow === submit && id === 'ai-submit') continue;
        const steps = JSON.stringify(other.steps);
        expect(steps, `${flow.name} ${id}`).not.toContain('--kind summary');
        expect(steps, `${flow.name} ${id}`).not.toContain('summaries-due');
      }
    }
  });

  it('summary-measure is a dispatch command whose job submits the sample only when dispatched with it', () => {
    expect(submit.on.workflow_dispatch.inputs['command']?.options).toContain('summary-measure');
    const entry = job(submit, 'summary-measure');
    expect(entry.if).toBe(
      `${READY} && github.event_name == 'workflow_dispatch' && inputs.command == 'summary-measure'`,
    );
    expect(entry.concurrency).toEqual(ONE_WRITER);
    expect(entry.env).toEqual(SUMMARY_ENV);
    expect(runs(submit, 'summary-measure')).toEqual([
      'pnpm run pipeline summary-measure --per-tier 40',
    ]);
    for (const id of [
      'ai-submit',
      'ai-submit-urgent',
      'ai-calibrate',
      'phrases-draft',
      'spike-labels',
    ]) {
      expect(job(submit, id).if, id).not.toContain('summary-measure');
    }
  });

  it('both AI workflows pass AI_LABELS_BUDGET_USD and stay in the pipeline-ai group', () => {
    for (const flow of [submit, collect]) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        expect(entry.env?.['AI_LABELS_BUDGET_USD'], `${flow.name} ${id}`).toBe(
          '${{ vars.AI_LABELS_BUDGET_USD }}',
        );
        expect(entry.concurrency, `${flow.name} ${id}`).toEqual(ONE_WRITER);
      }
    }
    expect(text('pipeline-crawl.yml')).not.toContain('AI_LABELS_BUDGET_USD');
  });

  it('ai-calibrate runs only when dispatched with that command', () => {
    expect(job(submit, 'ai-calibrate').if).toBe(
      `${READY} && github.event_name == 'workflow_dispatch' && inputs.command == 'ai-calibrate'`,
    );
    expect(job(submit, 'ai-submit').if).toBe(SUBMIT_DAILY_IF);
  });

  it('holds no pull_request_target and no secret value', () => {
    for (const [file] of STAGE6) {
      const body = text(file);
      expect(body, file).not.toContain('pull_request_target');
      // Every secret is read from the Environment by name; no value is written in the file.
      const lines = body
        .split('\n')
        .filter((row) => !row.trim().startsWith('#') && /secret|token|password|key/i.test(row));
      expect(lines.length, file).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line, file).toMatch(
          /\$\{\{ (?:secrets\.[A-Z0-9_]+|vars\.AI_KEY_[12]_BUDGET_USD) \}\}/,
        );
      }
    }
  });
});

/**
 * Runs the field-reports step's script in bash with a stub `pnpm` that records its arguments, with
 * or without the folder of a pull.
 */
function runFieldReportsStep(withFolder: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'field-reports-step-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  if (withFolder) mkdirSync(join(dir, 'field-reports-production'));
  const calls = join(dir, 'calls.txt');
  writeFileSync(
    join(bin, 'pnpm'),
    ['#!/usr/bin/env bash', 'printf "%s\\n" "$@" >> "$STUB_CALLS"', ''].join('\n'),
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  const run = job(crawl, 'field-reports').steps.at(-1)?.run;
  if (run === undefined) {
    throw new Error('no field-reports step');
  }
  execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', run], {
    env: { PATH: `${bin}:/usr/bin:/bin`, RUNNER_TEMP: dir, STUB_CALLS: calls },
  });
  return { dir, args: readFileSync(calls, 'utf8').split('\n').slice(0, -1) };
}

/**
 * Runs the browser-probe step's script in bash as the runner would, with `pnpm` replaced by a stub
 * that records its arguments.
 */
function runProbeScript(hosts: string) {
  const dir = mkdtempSync(join(tmpdir(), 'browser-probe-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const calls = join(dir, 'calls.txt');
  writeFileSync(
    join(bin, 'pnpm'),
    ['#!/usr/bin/env bash', 'printf "%s\\n" "$@" >> "$STUB_CALLS"', ''].join('\n'),
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  const step = job(crawl, 'browser-probe').steps[2];
  if (step?.run === undefined) {
    throw new Error('no probe step');
  }
  execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
    env: { PATH: `${bin}:/usr/bin:/bin`, HOSTS: hosts, RUNNER_TEMP: dir, STUB_CALLS: calls },
  });
  return { dir, args: readFileSync(calls, 'utf8').split('\n').slice(0, -1) };
}

describe('the browser-probe job of pipeline-crawl.yml', () => {
  it('runs only when dispatched with its command, never on the schedule', () => {
    const probe = job(crawl, 'browser-probe');
    expect(probe.if).toBe(PROBE_IF);
    expect(probe.needs).toBeUndefined();
    expect(admits(probe.if, '11 6 * * *')).toBe(false);
    // The crawl jobs do not run on a probe dispatch.
    for (const id of ['plan', 'crawl']) {
      expect(job(crawl, id).if, id).toContain("inputs.command == 'crawl'");
      expect(job(crawl, id).if, id).not.toContain('browser-probe');
    }
  });

  it('runs one job in the Playwright container of the crawl with the browser on and a cap of 500', () => {
    const probe = job(crawl, 'browser-probe');
    expect(probe['runs-on']).toBe('ubuntu-24.04');
    expect(probe.environment).toBe('staging');
    expect(probe.container).toBe(job(crawl, 'crawl').container);
    expect(probe.container).toBe('mcr.microsoft.com/playwright:v1.65.1-noble');
    expect(probe.strategy).toBeUndefined();
    expect(probe.concurrency).toBeUndefined();
    expect(probe.env).toEqual({
      ...DATA_ENV,
      PIPELINE_BROWSER: '1',
      PIPELINE_BROWSER_HOST_CAP: '500',
    });
  });

  it('checks out, sets up, then runs the probe with the hosts input only through env', () => {
    const steps = job(crawl, 'browser-probe').steps;
    expect(steps.map((step) => step.uses ?? null)).toEqual([
      CHECKOUT,
      './.github/actions/setup',
      null,
    ]);
    expect(steps[2]?.env).toEqual({ HOSTS: '${{ inputs.hosts }}' });
    expect(steps[2]?.run).not.toContain('${{');
    expect(JSON.stringify(steps)).not.toMatch(/artifact/);
  });

  it('probes the given hosts, else the register, and an input carrying shell syntax stays one argument', () => {
    expect(runProbeScript('www.site.example,other.example').args).toEqual([
      'run',
      'pipeline',
      'browser-probe',
      '--hosts',
      'www.site.example,other.example',
    ]);
    expect(runProbeScript('').args).toEqual([
      'run',
      'pipeline',
      'browser-probe',
      '--from-register',
    ]);
    const hostile = 'a.example"; touch "$RUNNER_TEMP/ran';
    const injected = runProbeScript(hostile);
    expect(injected.args).toEqual(['run', 'pipeline', 'browser-probe', '--hosts', hostile]);
    expect(existsSync(join(injected.dir, 'ran'))).toBe(false);
  });
});

/**
 * Runs the collect plan step's script in bash as the runner would, with `pnpm` and `jq` replaced by
 * stubs: the `pnpm` stub records its arguments and writes a two-shard plan to its `--plan-out` path.
 */
function runCollectPlanScript(states: string) {
  const dir = mkdtempSync(join(tmpdir(), 'collect-plan-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const calls = join(dir, 'calls.txt');
  const output = join(dir, 'github-output.txt');
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$@" >> "$STUB_CALLS"',
      'out=""; prev=""',
      'for arg in "$@"; do if [ "$prev" = "--plan-out" ]; then out="$arg"; fi; prev="$arg"; done',
      'printf \'{"shards":[["zz-a"],["zz-b"]]}\' > "$out"',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(bin, 'jq'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$*" >> "$STUB_CALLS.jq"',
      "printf '[0,1]\\n'",
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  chmodSync(join(bin, 'jq'), 0o755);
  const step = job(crawl, 'collect-plan').steps.find((entry) => entry.id === 'plan');
  if (step?.run === undefined) {
    throw new Error('no collect plan step');
  }
  execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      STATES: states,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: output,
      STUB_CALLS: calls,
    },
  });
  return {
    dir,
    args: readFileSync(calls, 'utf8').split('\n').slice(0, -1),
    jq: readFileSync(`${calls}.jq`, 'utf8'),
    output: readFileSync(output, 'utf8'),
  };
}

const PLAYWRIGHT_IMAGE = 'mcr.microsoft.com/playwright:v1.65.1-noble';
/** The collect jobs: the weekly schedule, or a dispatch of the collect command. */
const COLLECT_TRIGGER = trigger(COLLECT_CRON, 'collect');

describe('the collect jobs of pipeline-crawl.yml', () => {
  it('run on the weekly schedule or a dispatch of collect, and no other job runs then', () => {
    expect(job(crawl, 'collect-plan').if).toBe(`${READY} && ${COLLECT_TRIGGER}`);
    expect(job(crawl, 'collect').if).toBe(
      `${READY} && ${COLLECT_TRIGGER} && needs.collect-plan.outputs.shards != '[]'`,
    );
    expect(job(crawl, 'collect').needs).toBe('collect-plan');
    for (const id of ['collect-plan', 'collect']) {
      expect(admits(job(crawl, id).if, COLLECT_CRON), id).toBe(true);
      expect(admits(job(crawl, id).if, '11 6 * * *'), id).toBe(false);
    }
    for (const id of ['plan', 'crawl', 'browser-probe', 'bodies-plan', 'bodies']) {
      expect(admits(job(crawl, id).if, COLLECT_CRON), id).toBe(false);
      expect(job(crawl, id).if, id).not.toContain("inputs.command == 'collect'");
    }
  });

  it('the plan job writes the shards with the states input only through env', () => {
    const plan = job(crawl, 'collect-plan');
    expect(plan.container).toBeUndefined();
    expect(plan.env).toEqual(DATA_ENV);
    expect(plan.outputs).toEqual({ shards: '${{ steps.plan.outputs.shards }}' });
    expect(plan.steps[2]?.env).toEqual({ STATES: "${{ inputs.states || 'all' }}" });
    expect(plan.steps[2]?.run).not.toContain('${{');

    const planned = runCollectPlanScript('all');
    expect(planned.args).toEqual([
      'run',
      'pipeline',
      'collect',
      '--state',
      'all',
      '--plan-out',
      join(planned.dir, 'collect-plan.json'),
    ]);
    expect(planned.jq).toContain('[range(.shards | length)]');
    expect(planned.output).toBe('shards=[0,1]\n');

    const hostile = 'NC"; touch "$RUNNER_TEMP/ran';
    const injected = runCollectPlanScript(hostile);
    expect(injected.args[4]).toBe(hostile);
    expect(existsSync(join(injected.dir, 'ran'))).toBe(false);
  });

  it('the matrix collects each shard, at most 20 at once, in the Playwright container with the browser on', () => {
    const matrix = job(crawl, 'collect');
    expect(matrix.strategy).toEqual({
      matrix: { shard: '${{ fromJSON(needs.collect-plan.outputs.shards) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    expect(matrix.container).toBe(PLAYWRIGHT_IMAGE);
    expect(matrix.environment).toBe('staging');
    expect(matrix.env).toEqual({
      ...DATA_ENV,
      PIPELINE_BROWSER: '1',
      PIPELINE_BROWSER_HOST_CAP: '500',
      CORPUS_LAW_KEY: '${{ secrets.CORPUS_KEY }}',
    });
    expect(matrix.steps.map((step) => step.uses ?? null)).toEqual([
      CHECKOUT,
      './.github/actions/setup',
      null,
    ]);
    expect(matrix.steps[2]?.env).toEqual({ SHARD: '${{ matrix.shard }}' });
    expect(matrix.steps[2]?.run).toBe('pnpm run pipeline collect --shard "$SHARD"');
  });

  it('only the collect matrix holds the Corpus Law key', () => {
    for (const [id, entry] of Object.entries(crawl.jobs)) {
      if (id === 'collect') continue;
      expect(JSON.stringify(entry), id).not.toContain('CORPUS_LAW_KEY');
      expect(JSON.stringify(entry), id).not.toContain('secrets.CORPUS_KEY');
    }
  });
});

const ConsumerWorkflowSchema = z.looseObject({
  jobs: z.record(
    z.string(),
    z.looseObject({
      container: z.string().optional(),
      defaults: z
        .looseObject({ run: z.looseObject({ shell: z.string().optional() }).optional() })
        .optional(),
      env: z.record(z.string(), z.string()).optional(),
      services: z.unknown().optional(),
      steps: z.array(StepSchema).optional(),
    }),
  ),
});

/** The jobs that may meet a page the register marks `browser` (D-1005), by workflow file. */
const BROWSER_JOBS: readonly (readonly [string, string])[] = [
  ['pipeline-base.yml', 'known'],
  ['pipeline-base.yml', 'coops'],
  ['pipeline-base.yml', 'registration'],
  ['pipeline-base.yml', 'budgets'],
  ['pipeline-base.yml', 'pay'],
  ['pipeline-base.yml', 'finance-links'],
  ['pipeline-bundle.yml', 'pay-repair'],
  ['pipeline-bundle.yml', 'templates'],
  ['pipeline-crawl-daily.yml', 'crawl'],
  ['pipeline-crawl-daily.yml', 'reground'],
  ['pipeline-crawl-registered.yml', 'crawl'],
  ['pipeline-crawl.yml', 'crawl'],
  ['pipeline-crawl.yml', 'forms'],
  ['pipeline-crawl.yml', 'browser-probe'],
  ['pipeline-crawl.yml', 'collect'],
  ['pipeline-filings.yml', 'filings'],
  ['pipeline-local.yml', 'local-bodies'],
  ['pipeline-records.yml', 'weekly-words'],
  ['pipeline-records.yml', 'weekly-words-states'],
  ['pipeline-records.yml', 'documents'],
  ['pipeline-records.yml', 'dispatch'],
  ['pipeline-results.yml', 'browser-exports'],
  ['pipeline-snapshots.yml', 'snapshots'],
  ['pipeline-snapshots.yml', 'reachability'],
];

describe('the jobs that read browser pages (D-1005)', () => {
  const flows = new Map(
    readdirSync(join(repoRoot(), '.github', 'workflows'))
      .filter((file) => /^pipeline-.*\.yml$/.test(file))
      .map((file) => [file, ConsumerWorkflowSchema.parse(parse(text(file)))] as const),
  );

  it('each listed job runs in the Playwright container with PIPELINE_BROWSER on', () => {
    for (const [file, id] of BROWSER_JOBS) {
      const entry = flows.get(file)?.jobs[id];
      expect(entry, `${file} ${id}`).toBeDefined();
      expect(entry?.container, `${file} ${id}`).toBe(PLAYWRIGHT_IMAGE);
      expect(entry?.env?.PIPELINE_BROWSER, `${file} ${id}`).toBe('1');
    }
  });

  it('a job with the browser on has the browser, and the container image is the one pin', () => {
    for (const [file, flow] of flows) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        if (entry.env?.PIPELINE_BROWSER !== undefined) {
          expect(entry.env.PIPELINE_BROWSER, `${file} ${id}`).toBe('1');
          expect(entry.container, `${file} ${id}`).toBe(PLAYWRIGHT_IMAGE);
        }
        if (entry.container !== undefined) {
          expect(entry.container, `${file} ${id}`).toBe(PLAYWRIGHT_IMAGE);
        }
      }
    }
  });

  it('a job with a PostGIS service stays on the runner, where its service and psql are', () => {
    for (const [file, flow] of flows) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        if (entry.services !== undefined) {
          expect(entry.container, `${file} ${id}`).toBeUndefined();
        }
      }
    }
  });

  it('every container job sets bash as its default shell and never invokes jq', () => {
    for (const [file, flow] of flows) {
      for (const [id, entry] of Object.entries(flow.jobs)) {
        if (entry.container === undefined) continue;
        expect(entry.defaults?.run?.shell, `${file} ${id}`).toBe('bash');
        for (const step of entry.steps ?? []) {
          expect(step.run ?? '', `${file} ${id}`).not.toMatch(/\bjq\b/);
        }
      }
    }
  });

  it('pipeline-snapshots splits daily inventory, sharded snapshots, disposition and weekly reachability', () => {
    const snapshots = workflow('pipeline-snapshots.yml');
    expect(snapshots.on.schedule.map((entry) => entry.cron)).toEqual(['53 5 * * *', '23 3 * * 0']);
    expect(Object.keys(snapshots.jobs)).toEqual([
      'inventory',
      'snapshots',
      'disposition',
      'reachability',
    ]);
    expect(job(snapshots, 'snapshots').needs).toBe('inventory');
    expect(job(snapshots, 'disposition').needs).toEqual(['inventory', 'snapshots']);
    expect(runs(snapshots, 'inventory').join('\n')).toContain('--plan-out');
    expect(runs(snapshots, 'snapshots').join('\n')).toContain('--shard');
    expect(runs(snapshots, 'disposition').join('\n')).toContain('--reconcile');
    const steps = job(snapshots, 'reachability').steps;
    const reach = steps.find((step) => step.run?.includes('pipeline reachability') === true);
    expect(reach?.run).toContain('--out "$RUNNER_TEMP/reachability.json"');
    const upload = steps.find((step) => (step.uses ?? '').includes('upload-artifact'));
    expect(upload?.['with']).toMatchObject({
      path: '${{ runner.temp }}/reachability.json',
      'if-no-files-found': 'error',
    });
  });
});

describe('the phrases-draft dispatch', () => {
  it('pipeline-ai-submit.yml offers phrases-draft as a dispatch command', () => {
    const command = submit.on.workflow_dispatch.inputs.command;
    expect(command?.options).toContain('phrases-draft');
    expect(command?.default).toBe('ai-submit');
    expect(command?.options).toEqual([
      'ai-submit',
      'ai-calibrate',
      'phrases-draft',
      'spike-labels',
      'summary-measure',
    ]);
  });

  it('the phrases-draft job runs only on that dispatch, with the staging condition and the pipeline key, and uploads one artifact kept 7 days', () => {
    const entry = job(submit, 'phrases-draft');
    expect(entry.if).toBe(
      `${READY} && github.event_name == 'workflow_dispatch' && inputs.command == 'phrases-draft'`,
    );
    expect(entry['runs-on']).toBe('ubuntu-24.04');
    expect(entry.environment).toBe('staging');
    expect(entry.concurrency).toEqual(ONE_WRITER);
    expect(entry.env).toEqual(AI_ENV);
    expect(entry.env?.ANTHROPIC_API_KEY).toBe('${{ secrets.ANTHROPIC_API_KEY }}');
    const uploads = entry.steps.filter((step) => (step.uses ?? '').includes('upload-artifact'));
    expect(uploads).toHaveLength(1);
    expect(entry.steps[3]).toEqual({
      uses: UPLOAD_ARTIFACT,
      with: {
        name: 'phrases-draft',
        path: '${{ runner.temp }}/phrases-draft.yaml',
        'retention-days': 7,
        'if-no-files-found': 'ignore',
      },
    });
  });

  it('the ai-submit and ai-calibrate jobs do not run for phrases-draft', () => {
    expect(job(submit, 'ai-submit').if).toBe(SUBMIT_DAILY_IF);
    expect(job(submit, 'ai-calibrate').if).toBe(
      `${READY} && github.event_name == 'workflow_dispatch' && inputs.command == 'ai-calibrate'`,
    );
    for (const id of ['ai-submit', 'ai-submit-urgent', 'ai-calibrate']) {
      expect(job(submit, id).if).not.toContain('phrases-draft');
    }
    // A schedule never drafts phrases.
    expect(job(submit, 'phrases-draft').if).not.toContain('schedule');
  });

  it('every action of the file is pinned to a 40-character SHA', () => {
    const lines = text('pipeline-ai-submit.yml')
      .split('\n')
      .filter((row) => /uses: (?!\.\/)/.test(row));
    // One checkout per job (six) and the phrases-draft upload.
    expect(lines).toHaveLength(7);
    for (const line of lines) {
      expect(line).toMatch(
        /uses: [A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/,
      );
    }
    // The upload pin is the one the repository's other workflows use.
    for (const file of ['ci.yml', 'pipeline-snapshots.yml']) {
      expect(text(file), file).toContain(`${UPLOAD_ARTIFACT} # v7.0.2`);
    }
  });
});

const results = workflow('pipeline-results.yml');

let resultsPlanStubs: string | null = null;

/**
 * The stubs of `pnpm`, `jq` and `date`, written once per file: macOS checks each new executable on
 * its first run, which under load cost more than the case's time when every call wrote its own.
 * `date` prints `$STUB_DATE`; `jq` answers the modes filter with `$STUB_MODES` and the states
 * filter with each planned state in weekly mode; `pnpm` records its arguments and writes a plan.
 */
function resultsPlanBin(): string {
  if (resultsPlanStubs !== null) return resultsPlanStubs;
  const bin = join(mkdtempSync(join(tmpdir(), 'results-plan-bin-')), 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$@" >> "$STUB_CALLS"',
      'out=""; prev=""',
      'for arg in "$@"; do if [ "$prev" = "--plan-out" ]; then out="$arg"; fi; prev="$arg"; done',
      'printf \'{"states":["NC","WA"],"modes":%s}\' "$STUB_MODES" > "$out"',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(bin, 'jq'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$2" >> "$STUB_JQ"',
      'case "$2" in',
      '  *election_night*) printf \'%s\\n\' "${STUB_NIGHT_MODES:-$STUB_MODES}" ;;',
      '  *.modes*) printf \'%s\\n\' "$STUB_MODES" ;;',
      '  *select*) printf \'%s\\n\' "$STUB_BROWSER" ;;',
      '  *) printf \'%s\\n\' \'[{"state":"NC","mode":"weekly"},{"state":"WA","mode":"weekly"}]\' ;;',
      'esac',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(bin, 'date'),
    ['#!/usr/bin/env bash', 'printf \'%s\\n\' "$STUB_DATE"', ''].join('\n'),
  );
  for (const name of ['pnpm', 'jq', 'date']) {
    chmodSync(join(bin, name), 0o755);
  }
  resultsPlanStubs = bin;
  return bin;
}

/**
 * Runs the results plan step's script in bash as the runner would, with `pnpm`, `jq` and `date`
 * replaced by stubs: `date -u +%u-%H` prints `date` (weekday and UTC hour), the plan's modes are
 * `modes`, and `pnpm` records its arguments and writes the plan.
 */
function runResultsPlan(
  event: string,
  command: string,
  states: string,
  date: string,
  modes = '[]',
  fromYear = '2018',
  browser = '[]',
  schedule = '37 * * * *',
  nightModes?: string,
) {
  const dir = mkdtempSync(join(tmpdir(), 'results-plan-'));
  const bin = resultsPlanBin();
  const calls = join(dir, 'calls.txt');
  const filters = join(dir, 'jq.txt');
  const output = join(dir, 'github-output.txt');
  const step = job(results, 'plan').steps.find((entry) => entry.id === 'plan');
  if (step?.run === undefined) {
    throw new Error('no plan step');
  }
  execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      EVENT: event,
      SCHEDULE: schedule,
      COMMAND: command,
      STATES: states,
      FROM_YEAR: fromYear,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: output,
      STUB_CALLS: calls,
      STUB_JQ: filters,
      STUB_DATE: date,
      STUB_MODES: modes,
      ...(nightModes === undefined ? {} : { STUB_NIGHT_MODES: nightModes }),
      STUB_BROWSER: browser,
    },
  });
  return {
    dir,
    args: readFileSync(calls, 'utf8').split('\n').slice(0, -1),
    filters: readFileSync(filters, 'utf8').split('\n').slice(0, -1),
    output: readFileSync(output, 'utf8'),
  };
}

/** The money job's one command step: `money --due` in a deadline-window run, else `money`. */
const MONEY_STEP = [
  'if [ "$DUE" = "true" ]; then',
  '  pnpm run pipeline money --state "$STATES" --due',
  'else',
  '  pnpm run pipeline money --state "$STATES"',
  'fi',
].join('\n');

/** A step of the results job by its name. */
function resultsStep(name: string) {
  const found = job(results, 'results').steps.find((step) => step['name'] === name);
  if (found === undefined) throw new Error(`no step ${name}`);
  return found;
}

describe('pipeline-results.yml', () => {
  it('pipeline-results.yml has the hourly :37 and half-hour :07 crons and no push trigger', () => {
    expect(results.on.schedule.map((entry) => entry.cron)).toEqual(['37 * * * *', '7 * * * *']);
    expect(text('pipeline-results.yml')).not.toContain('sleep 1800');
    expect(Object.keys(results.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    expect(Object.keys(results.jobs)).toEqual([
      'plan',
      'results',
      'history',
      'browser-exports',
      'money',
      'spike-fec-selftest',
    ]);
  });

  it("the results job's schedule keeps hourly :37 plus non-sleeping :07 follow-up, and its daily canvass run reads every new reader's state", () => {
    expect(results.on.schedule.map((entry) => entry.cron)).toEqual(['37 * * * *', '7 * * * *']);
    // The state results readers of the results repair are registered, so the plan's daily canvass
    // run (06:00 local, the morning after) reads them with --part state.
    const added = ['AR', 'CO', 'ID', 'MD', 'ND', 'SC'];
    for (const state of added) {
      expect(RESULTS_STATES, state).toContain(state);
      expect(STATE_RESULTS_SOURCES[state as 'AR']?.[0]?.status, state).toBe('export');
    }
    const zone = 'America/Chicago';
    // 2026-11-04 06:37 in Chicago is 12:37 UTC: a run of the hourly schedule.
    const now = new Date('2026-11-04T12:37:00.000Z');
    expect(CANVASS_HOUR).toBe(6);
    const plan = resultsDue({
      states: added.map((state) => ({
        state,
        electionDates: ['2026-11-03'],
        zone,
        pollsCloseLocal: null,
        electionNightReads: false,
        certifiedSeen: new Map(),
      })),
      now,
    });
    expect(plan).toEqual(added.map((state) => ({ state, mode: 'canvass' })));
    const step = job(results, 'results').steps.find((entry) => entry.name === 'Results');
    expect(step?.run).toContain('if [ "$MODE" = "weekly" ]; then part=all; else part=state; fi');
    expect(step?.run).toContain('pnpm run pipeline results --state "$STATE" --part "$part"');
  });

  it('the dispatch command input offers all, results, money, history and spike-fec-selftest, with from_year', () => {
    expect(results.on.workflow_dispatch.inputs).toEqual({
      command: {
        description: expect.any(String),
        type: 'choice',
        options: ['all', 'results', 'money', 'history', 'spike-fec-selftest'],
        default: 'all',
      },
      states: { description: expect.any(String), type: 'string', default: 'all' },
      // History reads from 1 January of this year (D-1016 ruling 2, D-1017).
      from_year: { description: expect.any(String), type: 'string', default: '2018' },
    });
  });

  it('every job runs on ubuntu-24.04 in the staging Environment with the RAILWAY_STAGING_READY condition and a timeout of at most 360', () => {
    for (const [id, entry] of Object.entries(results.jobs)) {
      expect(entry['runs-on'], id).toBe('ubuntu-24.04');
      expect(entry.environment, id).toBe('staging');
      expect(entry.if.startsWith(READY), id).toBe(true);
      const minutes = entry['timeout-minutes'];
      expect(Number.isInteger(minutes) && minutes > 0 && minutes <= 360, id).toBe(true);
    }
    expect(job(results, 'plan')['timeout-minutes']).toBe(45);
    expect(job(results, 'results')['timeout-minutes']).toBe(360);
    expect(job(results, 'history')['timeout-minutes']).toBe(360);
    expect(job(results, 'browser-exports')['timeout-minutes']).toBe(120);
    expect(job(results, 'money')['timeout-minutes']).toBe(60);
    expect(job(results, 'spike-fec-selftest')['timeout-minutes']).toBe(300);
    expect(job(results, 'plan').if).toBe(READY);
    expect(job(results, 'results').if).toBe(`${READY} && needs.plan.outputs.run_results == 'true'`);
    expect(job(results, 'money').if).toBe(`${READY} && needs.plan.outputs.run_money == 'true'`);
    expect(job(results, 'results').needs).toBe('plan');
    expect(job(results, 'history').needs).toBe('plan');
    expect(job(results, 'browser-exports').needs).toBe('plan');
    expect(job(results, 'money').needs).toBe('plan');
  });

  it('permissions are read-only and the concurrency group is the file name', () => {
    expect(results.permissions).toEqual({ contents: 'read' });
    // check-workflows requires the group to be the workflow's name, the file name without `.yml`,
    // for every schedule; a dispatch of results or history for named states has a group of its
    // own list.
    expect(results.name).toBe('pipeline-results');
    expect(results.concurrency).toEqual({
      group:
        "${{ (github.event_name == 'workflow_dispatch' && (inputs.command == 'results' || inputs.command == 'history') && inputs.states != 'all' && inputs.states != '') && format('pipeline-results-{0}', inputs.states) || 'pipeline-results' }}",
      'cancel-in-progress': false,
    });
    // The results and history jobs hold the same group of their state, so no two runs, of either
    // command, read or write one state's exports and output at once. The group queues its waiting
    // jobs in order, so a newer job never cancels one that waits (a history job behind a live one).
    for (const [id, entry] of Object.entries(results.jobs)) {
      expect(entry.permissions, id).toBeUndefined();
      expect(entry.concurrency, id).toEqual(
        id === 'results' || id === 'history' || id === 'browser-exports'
          ? {
              group: 'pipeline-results-state-${{ matrix.state }}',
              'cancel-in-progress': false,
              queue: 'max',
            }
          : undefined,
      );
    }
  });

  it('only a dispatch of results or history for named states leaves the serial group', () => {
    const group = (event: { name: string; command: string; states: string }) =>
      groupOf((results.concurrency as { group: unknown }).group, { schedule: '', ...event });
    expect(group({ name: 'schedule', command: '', states: '' })).toBe('pipeline-results');
    expect(group({ name: 'schedule', command: '', states: 'CA' })).toBe('pipeline-results');
    expect(group({ name: 'workflow_dispatch', command: 'results', states: 'CA,NV' })).toBe(
      'pipeline-results-CA,NV',
    );
    expect(group({ name: 'workflow_dispatch', command: 'history', states: 'NC,VA' })).toBe(
      'pipeline-results-NC,VA',
    );
    // A dispatch of results and one of history for the same list share its group.
    expect(group({ name: 'workflow_dispatch', command: 'history', states: 'CA' })).toBe(
      group({ name: 'workflow_dispatch', command: 'results', states: 'CA' }),
    );
    for (const command of ['results', 'history']) {
      for (const states of ['all', '']) {
        expect(group({ name: 'workflow_dispatch', command, states }), `${command} ${states}`).toBe(
          'pipeline-results',
        );
      }
    }
    // The money job's FEC key keeps one hourly budget, so every command that runs it stays serial.
    for (const command of ['all', 'money', 'spike-fec-selftest']) {
      expect(group({ name: 'workflow_dispatch', command, states: 'CA' }), command).toBe(
        'pipeline-results',
      );
    }
  });

  it('the results matrix runs the planned states in their modes, at most 20 at once, with the postgres service', () => {
    expect(job(results, 'results').strategy).toEqual({
      matrix: { include: '${{ fromJSON(needs.plan.outputs.matrix) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    expect(job(results, 'results').env).toMatchObject({
      GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}',
      STATE: '${{ matrix.state }}',
      MODE: '${{ matrix.mode }}',
    });
    const services = job(results, 'results').services;
    expect(Object.keys(services ?? {})).toEqual(['postgres']);
    // The same service block as the base load's.
    expect(services?.postgres).toEqual(job(base, 'base').services?.postgres);
    expect(job(results, 'plan').services).toBeUndefined();
    expect(job(results, 'money').services).toBeUndefined();
    expect(job(results, 'history').services).toEqual(services);
    expect(runs(results, 'results').slice(0, PG_CLIENT.length)).toEqual(PG_CLIENT);
    expect(runs(results, 'results')[PG_CLIENT.length]).toBe(
      'sudo apt-get install -y --no-install-recommends poppler-utils tesseract-ocr',
    );
    // The inventory first, in the canvass and weekly modes (PIPE-wf-results).
    const inventory = resultsStep('Contest inventory');
    expect(inventory['if']).toBe("matrix.mode != 'election_night' && matrix.state != 'US'");
    expect(inventory.run).toBe('pnpm run pipeline contests --state "$STATE"');
    expect(resultsStep('Results')['if']).toBeUndefined();
    const lean = resultsStep('Lean');
    expect(lean['if']).toBe(
      "matrix.mode != 'election_night' && matrix.state != 'US' && steps.results.outputs.certified_states != ''",
    );
    expect(lean.env).toEqual({ CERTIFIED_STATES: '${{ steps.results.outputs.certified_states }}' });
    expect(lean.run).toBe('pnpm run pipeline lean --state "$CERTIFIED_STATES"');
    const names = job(results, 'results').steps.map((step) => step['name']);
    expect(names).not.toContain('Results 30 minutes later');
    expect(names.indexOf('Contest inventory')).toBeLessThan(names.indexOf('Results'));
    expect(names.indexOf('Results')).toBeLessThan(names.indexOf('Lean'));
    for (const step of job(results, 'results').steps) {
      expect(step.run ?? '').not.toContain('sleep 1800');
      expect(step.run ?? '').not.toContain('${{');
    }
    expect(runs(results, 'money')).toEqual([MONEY_STEP]);
  });

  it('each mode runs its commands', () => {
    const run = (
      mode: string,
      opts: { state?: string; certifiedStates?: readonly string[] } = {},
    ): { calls: string[]; certifiedStates: string } => {
      const state = opts.state ?? 'NC';
      const dir = mkdtempSync(join(tmpdir(), 'results-mode-'));
      const calls = join(dir, 'calls.txt');
      const outputFile = join(dir, 'github-output.txt');
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      writeFileSync(
        join(bin, 'pnpm'),
        [
          '#!/usr/bin/env bash',
          'echo "$*" >> "$STUB_CALLS"',
          'if [ "$1" = "run" ] && [ "$2" = "pipeline" ] && [ "$3" = "results" ]; then',
          '  prev=""',
          '  for arg in "$@"; do',
          '    if [ "$prev" = "--certified-out" ]; then',
          '      printf \'%s\\n\' "$STUB_CERTIFIED_JSON" > "$arg"',
          '    fi',
          '    prev="$arg"',
          '  done',
          'fi',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(bin, 'sleep'),
        ['#!/usr/bin/env bash', 'echo "sleep $*" >> "$STUB_CALLS"', ''].join('\n'),
      );
      writeFileSync(
        join(bin, 'jq'),
        [
          '#!/usr/bin/env bash',
          'set -euo pipefail',
          'test "$1" = "-r"',
          'test "$2" = \'.states | join(",")\'',
          `"${process.execPath}" -e 'const fs = require("node:fs"); console.log(JSON.parse(fs.readFileSync(process.argv[1], "utf8")).states.join(","));' "$3"`,
          '',
        ].join('\n'),
      );
      chmodSync(join(bin, 'pnpm'), 0o755);
      chmodSync(join(bin, 'sleep'), 0o755);
      chmodSync(join(bin, 'jq'), 0o755);
      const env = {
        PATH: `${bin}:/usr/bin:/bin`,
        STATE: state,
        MODE: mode,
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: outputFile,
        STUB_CALLS: calls,
        STUB_CERTIFIED_JSON: JSON.stringify({ states: opts.certifiedStates ?? [] }),
      };
      if (mode !== 'election_night' && state !== 'US') {
        execFileSync(
          'bash',
          [
            '--noprofile',
            '--norc',
            '-eo',
            'pipefail',
            '-c',
            resultsStep('Contest inventory').run ?? '',
          ],
          { env },
        );
      }
      execFileSync(
        'bash',
        ['--noprofile', '--norc', '-eo', 'pipefail', '-c', resultsStep('Results').run ?? ''],
        { env },
      );
      const outText = existsSync(outputFile) ? readFileSync(outputFile, 'utf8') : '';
      const certifiedStates = /^certified_states=(.*)$/m.exec(outText)?.[1] ?? '';
      if (mode !== 'election_night' && state !== 'US' && certifiedStates !== '') {
        execFileSync(
          'bash',
          ['--noprofile', '--norc', '-eo', 'pipefail', '-c', resultsStep('Lean').run ?? ''],
          { env: { ...env, CERTIFIED_STATES: certifiedStates } },
        );
      }
      const recorded = readFileSync(calls, 'utf8').split('\n').slice(0, -1);
      rmSync(dir, { recursive: true, force: true });
      return { calls: recorded, certifiedStates };
    };
    // Weekly with no new certified edition: does not run lean.
    const weeklyUnchanged = run('weekly');
    expect(weeklyUnchanged.certifiedStates).toBe('');
    expect(weeklyUnchanged.calls).toEqual([
      'run pipeline contests --state NC',
      expect.stringMatching(
        /^run pipeline results --state NC --part all --certified-out .+\/certified\.json$/,
      ),
    ]);
    // Weekly with a new certified edition: runs lean for that state.
    const weeklyCertified = run('weekly', { certifiedStates: ['NC'] });
    expect(weeklyCertified.certifiedStates).toBe('NC');
    expect(weeklyCertified.calls).toEqual([
      'run pipeline contests --state NC',
      expect.stringMatching(
        /^run pipeline results --state NC --part all --certified-out .+\/certified\.json$/,
      ),
      'run pipeline lean --state NC',
    ]);
    // Canvass with a new certified edition: runs lean for that state.
    const canvassCertified = run('canvass', { certifiedStates: ['NC'] });
    expect(canvassCertified.certifiedStates).toBe('NC');
    expect(canvassCertified.calls).toEqual([
      'run pipeline contests --state NC',
      expect.stringMatching(
        /^run pipeline results --state NC --part state --certified-out .+\/certified\.json$/,
      ),
      'run pipeline lean --state NC',
    ]);
    // Election night: runs one read per scheduled tick with no runner sleep and never starts lean.
    const electionNight = run('election_night', { certifiedStates: ['NC'] });
    expect(electionNight.certifiedStates).toBe('');
    expect(electionNight.calls).toEqual(['run pipeline results --state NC --part state']);
    // US electoral results: never requests --certified-out and never starts lean.
    const national = run('weekly', { state: 'US', certifiedStates: ['US'] });
    expect(national.certifiedStates).toBe('');
    expect(national.calls).toEqual(['run pipeline results --state US --part all']);
  });

  it('every job checks out, sets up, then runs its commands, with the data bucket and the run id', () => {
    for (const [id, entry] of Object.entries(results.jobs)) {
      expect(entry.steps[0]?.uses, id).toBe(CHECKOUT);
      expect(entry.steps[1]?.uses, id).toBe('./.github/actions/setup');
      for (const step of entry.steps.slice(2)) {
        expect(step.uses, id).toBeUndefined();
      }
      expect(entry.env, id).toMatchObject(
        id === 'spike-fec-selftest'
          ? DATA_ENV
          : { ...DATA_ENV, STATES: "${{ inputs.states || 'all' }}" },
      );
    }
  });

  it('only the money and self-test jobs receive FEC_API_KEY', () => {
    expect(results.env).toBeUndefined();
    for (const [id, entry] of Object.entries(results.jobs)) {
      expect(JSON.stringify(entry).includes('FEC_API_KEY'), id).toBe(
        id === 'money' || id === 'spike-fec-selftest',
      );
    }
    expect(job(results, 'money').env?.FEC_API_KEY).toBe('${{ secrets.FEC_API_KEY }}');
    expect(text('pipeline-results.yml')).not.toMatch(/ANTHROPIC|AI_BUDGET_USD/);
  });

  it('no job uploads an artifact', () => {
    expect(text('pipeline-results.yml')).not.toMatch(/upload-artifact|actions\/\w*artifact/);
    for (const entry of Object.values(results.jobs)) {
      for (const step of entry.steps) {
        expect(step.uses ?? '').not.toMatch(/artifact/);
      }
    }
  });

  it('every action is pinned to a 40-character SHA', () => {
    const lines = text('pipeline-results.yml')
      .split('\n')
      .filter((row) => /uses: (?!\.\/)/.test(row));
    expect(lines).toHaveLength(6);
    for (const line of lines) {
      expect(line).toMatch(
        /uses: [A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/,
      );
    }
  });

  it('holds no pull_request_target and no secret value', () => {
    const body = text('pipeline-results.yml');
    expect(body).not.toContain('pull_request_target');
    for (const line of body.split('\n').filter((row) => /secret|token|password/i.test(row))) {
      expect(line).toMatch(/\$\{\{ secrets\.[A-Z_]+ \}\}|POSTGRES_PASSWORD: citizenrun/);
    }
  });

  it('a scheduled run plans the states of its modes and money at 07 and 08 UTC every day; a dispatch picks its command', () => {
    expect(job(results, 'plan').outputs).toEqual({
      run_results: '${{ steps.plan.outputs.run_results }}',
      run_money: '${{ steps.plan.outputs.run_money }}',
      money_due: '${{ steps.plan.outputs.money_due }}',
      run_history: '${{ steps.plan.outputs.run_history }}',
      matrix: '${{ steps.plan.outputs.matrix }}',
      browser_matrix: '${{ steps.plan.outputs.browser_matrix }}',
    });
    expect(job(results, 'plan').steps[2]?.env).toEqual({
      EVENT: '${{ github.event_name }}',
      SCHEDULE: '${{ github.event.schedule }}',
      COMMAND: "${{ inputs.command || 'all' }}",
      FROM_YEAR: "${{ inputs.from_year || '2018' }}",
    });
    const planned = '[{"state":"NC","mode":"canvass"}]';
    const monday = runResultsPlan('schedule', '', 'all', '1-07', planned);
    expect(monday.args).toEqual([
      'run',
      'pipeline',
      'results',
      '--state',
      'all',
      '--plan-out',
      join(monday.dir, 'plan.json'),
    ]);
    expect(monday.filters).toEqual([
      '[.modes[] | {state, mode}]',
      '[.[] | select(.state == "ND")]',
    ]);
    expect(monday.output).toBe(
      `run_results=true\nrun_money=true\nrun_history=false\nmatrix=${planned}\nbrowser_matrix=[]\nmoney_due=false\n`,
    );
    // 07 and 08 UTC on any day: full money read (federal + state) plus retry hour.
    expect(runResultsPlan('schedule', '', 'all', '3-07', planned).output).toBe(
      `run_results=true\nrun_money=true\nrun_history=false\nmatrix=${planned}\nbrowser_matrix=[]\nmoney_due=false\n`,
    );
    expect(runResultsPlan('schedule', '', 'all', '3-08', planned).output).toBe(
      `run_results=true\nrun_money=true\nrun_history=false\nmatrix=${planned}\nbrowser_matrix=[]\nmoney_due=false\n`,
    );
    // 11 UTC on any day: due-only money check.
    expect(runResultsPlan('schedule', '', 'all', '3-11', planned).output).toBe(
      `run_results=true\nrun_money=true\nrun_history=false\nmatrix=${planned}\nbrowser_matrix=[]\nmoney_due=true\n`,
    );
    // Another hour: the planned states only, and no money.
    expect(runResultsPlan('schedule', '', 'all', '3-04', planned).output).toBe(
      `run_results=true\nrun_money=false\nrun_history=false\nmatrix=${planned}\nbrowser_matrix=[]\nmoney_due=false\n`,
    );
    expect(runResultsPlan('schedule', '', 'all', '1-12', planned).output).toMatch(
      /^run_results=true\nrun_money=false\n/,
    );
    // An hour that plans no state runs no results job.
    expect(runResultsPlan('schedule', '', 'all', '3-04').output).toBe(
      'run_results=false\nrun_money=false\nrun_history=false\nmatrix=[]\nbrowser_matrix=[]\nmoney_due=false\n',
    );
    // A dispatch runs on any day, each named state in full.
    const all = runResultsPlan('workflow_dispatch', 'all', 'NC', '3-04');
    expect(all.filters).toEqual([
      '[.states[] | {state: ., mode: "weekly"}]',
      '[.[] | select(.state == "ND")]',
    ]);
    expect(all.output).toBe(
      'run_results=true\nrun_money=true\nrun_history=false\nmatrix=[{"state":"NC","mode":"weekly"},{"state":"WA","mode":"weekly"}]\nbrowser_matrix=[]\nmoney_due=false\n',
    );
    expect(runResultsPlan('workflow_dispatch', 'results', 'NC', '1-11').output).toMatch(
      /^run_results=true\nrun_money=false\n/,
    );
    expect(runResultsPlan('workflow_dispatch', 'money', 'NC', '1-11').output).toMatch(
      /^run_results=false\nrun_money=true\n/,
    );
    expect(runResultsPlan('workflow_dispatch', 'spike-fec-selftest', 'all', '1-11').output).toMatch(
      /^run_results=false\nrun_money=false\n/,
    );
    // Half-hour :07 schedule runs only due election_night states and never runs money.
    const halfHourNight = runResultsPlan(
      'schedule',
      '',
      'all',
      '3-07',
      '[{"state":"NC","mode":"canvass"},{"state":"WA","mode":"election_night"}]',
      '2018',
      '[]',
      '7 * * * *',
      '[{"state":"WA","mode":"election_night"}]',
    );
    expect(halfHourNight.filters[0]).toBe(
      '[.modes[] | select(.mode == "election_night") | {state, mode}]',
    );
    expect(halfHourNight.output).toBe(
      'run_results=true\nrun_money=false\nrun_history=false\nmatrix=[{"state":"WA","mode":"election_night"}]\nbrowser_matrix=[]\nmoney_due=false\n',
    );
    const halfHourEmpty = runResultsPlan(
      'schedule',
      '',
      'all',
      '3-07',
      '[{"state":"NC","mode":"canvass"}]',
      '2018',
      '[]',
      '7 * * * *',
      '[]',
    );
    expect(halfHourEmpty.output).toBe(
      'run_results=false\nrun_money=false\nrun_history=false\nmatrix=[]\nbrowser_matrix=[]\nmoney_due=false\n',
    );

    // An input that carries shell syntax stays one argument and runs nothing.
    const hostile = 'NC"; touch "$RUNNER_TEMP/ran';
    const injected = runResultsPlan('workflow_dispatch', 'all', hostile, '1-11');
    expect(injected.args[4]).toBe(hostile);
    expect(existsSync(join(injected.dir, 'ran'))).toBe(false);
    for (const step of job(results, 'plan').steps) {
      expect(step.run ?? '').not.toContain('${{');
    }
  });
  it('money runs daily and in deadline windows', () => {
    // The two money schedules are hours of the :37 hourly cron; :07 is election-night only.
    expect(results.on.schedule.map((entry) => entry.cron)).toEqual(['37 * * * *', '7 * * * *']);
    const body = text('pipeline-results.yml');
    expect(body).toContain('(37 7 * * *)');
    expect(body).toContain('(37 8 * * *)');
    expect(body).toContain('(37 2,5,11,14,17,20,23 * * *)');
    const planned = '[{"state":"NC","mode":"canvass"}]';
    const daily: string[] = [];
    const due: string[] = [];
    for (let hour = 0; hour < 24; hour += 1) {
      const hh = String(hour).padStart(2, '0');
      for (const day of ['1', '3', '7']) {
        const { output } = runResultsPlan('schedule', '', 'all', `${day}-${hh}`, planned);
        const money = /\nrun_money=(true|false)\n/.exec(output)?.[1];
        const isDue = /\nmoney_due=(true|false)\n$/.exec(output)?.[1];
        // The results job is planned as every hour plans it, whatever the money schedule.
        expect(output.startsWith('run_results=true\n'), `${day}-${hh}`).toBe(true);
        if (day !== '3') continue;
        if (money === 'true' && isDue === 'false') daily.push(hh);
        if (money === 'true' && isDue === 'true') due.push(hh);
        if (money === 'false') expect(isDue, hh).toBe('false');
      }
    }
    expect(daily).toEqual(['07', '08']);
    expect(due).toEqual(['02', '05', '11', '14', '17', '20', '23']);
    // A dispatch of money or all is never a deadline-window run.
    for (const command of ['all', 'money']) {
      expect(runResultsPlan('workflow_dispatch', command, 'NC', '3-14').output, command).toMatch(
        /\nrun_money=true\n[\s\S]*\nmoney_due=false\n$/,
      );
    }
    // The money job reads the plan's money_due and runs `money --due` only then.
    expect(job(results, 'money').env?.DUE).toBe('${{ needs.plan.outputs.money_due }}');
    const runMoney = (dueValue: string): string[] => {
      const dir = mkdtempSync(join(tmpdir(), 'results-money-'));
      const calls = join(dir, 'calls.txt');
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      writeFileSync(
        join(bin, 'pnpm'),
        ['#!/usr/bin/env bash', 'echo "$*" >> "$STUB_CALLS"', ''].join('\n'),
      );
      chmodSync(join(bin, 'pnpm'), 0o755);
      execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', MONEY_STEP], {
        env: { PATH: `${bin}:/usr/bin:/bin`, STATES: 'all', DUE: dueValue, STUB_CALLS: calls },
      });
      return readFileSync(calls, 'utf8').split('\n').slice(0, -1);
    };
    expect(runMoney('true')).toEqual(['run pipeline money --state all --due']);
    expect(runMoney('false')).toEqual(['run pipeline money --state all']);
    expect(runMoney('')).toEqual(['run pipeline money --state all']);
  }, 120_000);

  it('pipeline-results offers spike-fec-selftest, whose job runs only when dispatched with it and skips results and money', () => {
    expect(results.on.workflow_dispatch.inputs['command']?.options).toContain('spike-fec-selftest');
    const selftest = job(results, 'spike-fec-selftest');
    expect(selftest.if).toBe(
      `${READY} && github.event_name == 'workflow_dispatch' && inputs.command == 'spike-fec-selftest'`,
    );
    expect(selftest.needs).toBeUndefined();
    expect(selftest['runs-on']).toBe('ubuntu-24.04');
    expect(selftest.environment).toBe('staging');
    expect(selftest.services).toBeUndefined();
    expect(selftest.strategy).toBeUndefined();
    expect(selftest.steps.map((step) => step.uses ?? step.run)).toEqual([
      CHECKOUT,
      './.github/actions/setup',
      'pnpm run pipeline spike-fec-selftest',
    ]);
    // The plan job plans neither results nor money for this command, so both skip.
    for (const date of ['1-11', '3-04']) {
      expect(runResultsPlan('workflow_dispatch', 'spike-fec-selftest', 'all', date).output).toMatch(
        /^run_results=false\nrun_money=false\n/,
      );
    }
    // No other job runs the self-test.
    for (const id of Object.keys(results.jobs)) {
      if (id === 'spike-fec-selftest') continue;
      expect(runs(results, id).join('\n'), id).not.toContain('pipeline spike-fec-selftest');
    }
  });

  it('the self-test job gets FEC_API_KEY and uploads no artifact', () => {
    const selftest = job(results, 'spike-fec-selftest');
    expect(selftest.env).toEqual({ ...DATA_ENV, FEC_API_KEY: '${{ secrets.FEC_API_KEY }}' });
    for (const step of selftest.steps) {
      expect(step.uses ?? '').not.toMatch(/artifact/);
      expect(step.env).toBeUndefined();
    }
    expect(JSON.stringify(selftest)).not.toMatch(/artifact|ANTHROPIC/);
  });

  it('every job keeps the RAILWAY_STAGING_READY condition', () => {
    expect(Object.keys(results.jobs)).toHaveLength(6);
    for (const [id, entry] of Object.entries(results.jobs)) {
      expect(entry.if.startsWith(READY), id).toBe(true);
    }
  });
});

describe('the browser-exports job of pipeline-results.yml (D-1005)', () => {
  const browser = job(results, 'browser-exports');

  it('runs after the plan, for the planned states whose exports are pressed in a browser', () => {
    expect(browser.needs).toBe('plan');
    expect(browser.if).toBe(
      `${READY} && needs.plan.outputs.browser_matrix != '[]' && (needs.plan.outputs.run_results == 'true' || needs.plan.outputs.run_history == 'true')`,
    );
    expect(browser.strategy).toEqual({
      matrix: { include: '${{ fromJSON(needs.plan.outputs.browser_matrix) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    // It holds its state's group, as the results and history jobs do, so it never runs beside them.
    expect(browser.concurrency).toEqual(job(results, 'results').concurrency);
  });

  it('runs in the Playwright container with the browser on and no PostGIS service', () => {
    expect(browser.container).toBe('mcr.microsoft.com/playwright:v1.65.1-noble');
    expect(browser.services).toBeUndefined();
    expect(browser.env).toEqual({
      ...DATA_ENV,
      PIPELINE_BROWSER: '1',
      STATES: "${{ inputs.states || 'all' }}",
      STATE: '${{ matrix.state }}',
      HISTORY: '${{ needs.plan.outputs.run_history }}',
      FROM_YEAR: "${{ inputs.from_year || '2018' }}",
    });
    expect(JSON.stringify(browser)).not.toMatch(/FEC_API_KEY|ANTHROPIC|artifact/);
  });

  it('reads the state part alone: from the year in a history dispatch, else the due window', () => {
    const step = browser.steps.find((entry) => entry['name'] === 'State exports in the browser');
    expect(browser.steps.slice(0, 2).map((entry) => entry.uses)).toEqual([
      CHECKOUT,
      './.github/actions/setup',
    ]);
    expect(browser.steps[2]?.run?.trim()).toBe(
      'apt-get update && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr',
    );
    expect(browser.steps).toHaveLength(4);
    const run = (history: string): string[] => {
      const dir = mkdtempSync(join(tmpdir(), 'results-browser-'));
      const calls = join(dir, 'calls.txt');
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      writeFileSync(
        join(bin, 'pnpm'),
        ['#!/usr/bin/env bash', 'printf "%s\\n" "$*" >> "$STUB_CALLS"', ''].join('\n'),
      );
      chmodSync(join(bin, 'pnpm'), 0o755);
      execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step?.run ?? ''], {
        env: {
          PATH: `${bin}:/usr/bin:/bin`,
          STATE: 'ND',
          HISTORY: history,
          FROM_YEAR: '2018',
          STUB_CALLS: calls,
        },
      });
      return readFileSync(calls, 'utf8').split('\n').slice(0, -1);
    };
    expect(run('true')).toEqual(['run pipeline results --state ND --part state --from 2018']);
    expect(run('false')).toEqual(['run pipeline results --state ND --part state']);
    expect(step?.run ?? '').not.toContain('${{');
  });

  it('the plan hands the browser states of its matrix to the job', () => {
    const browserStates = '[{"state":"AR","mode":"weekly"},{"state":"ND","mode":"weekly"}]';
    expect(
      runResultsPlan('workflow_dispatch', 'history', 'AR,ND', '3-04', '[]', '2018', browserStates)
        .output,
    ).toBe(
      'run_results=false\nrun_money=false\nrun_history=true\nmatrix=[{"state":"NC","mode":"weekly"},{"state":"WA","mode":"weekly"}]\nbrowser_matrix=[{"state":"AR","mode":"weekly"},{"state":"ND","mode":"weekly"}]\nmoney_due=false\n',
    );
  });
});

/** A step of the history job by its name. */
function historyStep(name: string) {
  const found = job(results, 'history').steps.find((step) => step['name'] === name);
  if (found === undefined) throw new Error(`no step ${name}`);
  return found;
}

/**
 * Runs the results plan step's script as `runResultsPlan` does, but returns its exit status and
 * stderr instead of throwing, for the inputs the plan refuses.
 */
function tryResultsPlan(event: string, command: string, fromYear: string) {
  const dir = mkdtempSync(join(tmpdir(), 'results-plan-try-'));
  const calls = join(dir, 'calls.txt');
  const step = job(results, 'plan').steps.find((entry) => entry.id === 'plan');
  const done = spawnSync(
    'bash',
    ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step?.run ?? ''],
    {
      env: {
        PATH: `${resultsPlanBin()}:/usr/bin:/bin`,
        EVENT: event,
        COMMAND: command,
        STATES: 'NC',
        FROM_YEAR: fromYear,
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: join(dir, 'github-output.txt'),
        STUB_CALLS: calls,
        STUB_JQ: join(dir, 'jq.txt'),
        STUB_DATE: '3-04',
        STUB_MODES: '[]',
        STUB_BROWSER: '[]',
      },
      encoding: 'utf8',
    },
  );
  return {
    dir,
    status: done.status,
    stderr: done.stderr,
    called: existsSync(calls),
    output: existsSync(join(dir, 'github-output.txt'))
      ? readFileSync(join(dir, 'github-output.txt'), 'utf8')
      : '',
  };
}

describe('the history command of pipeline-results.yml (D-1017)', () => {
  it('runs by dispatch only, after the plan, once the plan asks for it', () => {
    const history = job(results, 'history');
    expect(history.if).toBe(
      `${READY} && github.event_name == 'workflow_dispatch' && inputs.command == 'history' && needs.plan.outputs.run_history == 'true'`,
    );
    expect(history.needs).toBe('plan');
    expect(history['runs-on']).toBe('ubuntu-24.04');
    expect(history.environment).toBe('staging');
    // The largest state's history fits the longest job a hosted runner allows (11.2: at most 360).
    expect(history['timeout-minutes']).toBe(360);
    // Never on the schedule: the condition admits no cron, and no source names the job.
    for (const cron of results.on.schedule.map((entry) => entry.cron)) {
      expect(admits(history.if, cron), cron).toBe(false);
    }
  });

  it('is a matrix of the planned states, at most 20 at once, that does not stop at a failed state', () => {
    // D-1025: the dispatcher keeps every run's state jobs of the workflow at 20 or fewer, the bound
    // for the results hosts several states share. The results matrix has the same strategy.
    const strategy = {
      matrix: { include: '${{ fromJSON(needs.plan.outputs.matrix) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    };
    expect(job(results, 'history').strategy).toEqual(strategy);
    expect(job(results, 'results').strategy).toEqual(strategy);
    // Each history job holds its state's group, the one the results job holds.
    expect(job(results, 'history').concurrency).toEqual(job(results, 'results').concurrency);
    expect(job(results, 'history').env).toEqual({
      ...DATA_ENV,
      GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}',
      STATES: "${{ inputs.states || 'all' }}",
      STATE: '${{ matrix.state }}',
      FROM_YEAR: "${{ inputs.from_year || '2018' }}",
    });
    expect(JSON.stringify(job(results, 'history'))).not.toMatch(/FEC_API_KEY|ANTHROPIC|artifact/);
  });

  it('builds the contest inventory from the year, then reads every results part from the year', () => {
    const steps = job(results, 'history').steps;
    const setup = [
      CHECKOUT,
      './.github/actions/setup',
      ...PG_CLIENT,
      'sudo apt-get install -y --no-install-recommends poppler-utils tesseract-ocr',
    ];
    expect(steps.slice(0, setup.length).map((step) => step.uses ?? step.run?.trim())).toEqual(
      setup,
    );
    expect(steps.slice(setup.length).map((step) => step['name'])).toEqual([
      'Contest inventory from the year',
      'Results from the year',
      'Include newly stored California contest headings',
    ]);
    const revisit = historyStep('Include newly stored California contest headings');
    expect(revisit['if']).toBe("matrix.state == 'CA'");
    expect(revisit.run).toBe('pnpm run pipeline contests --state "$STATE" --from "$FROM_YEAR"');
    const inventory = historyStep('Contest inventory from the year');
    // The national run has no contest inventory (contests refuses US).
    expect(inventory['if']).toBe("matrix.state != 'US'");
    expect(inventory.run).toBe('pnpm run pipeline contests --state "$STATE" --from "$FROM_YEAR"');
    const read = historyStep('Results from the year');
    expect(read['if']).toBeUndefined();
    expect(read.run).toBe(
      'pnpm run pipeline results --state "$STATE" --part all --from "$FROM_YEAR"',
    );
    for (const step of steps) {
      expect(step.run ?? '').not.toContain('${{');
    }
  });

  it('runs contests --from then results --from for a state, and results alone for US', () => {
    const run = (state: string, fromYear: string): string[] => {
      const dir = mkdtempSync(join(tmpdir(), 'results-history-'));
      const calls = join(dir, 'calls.txt');
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      writeFileSync(
        join(bin, 'pnpm'),
        ['#!/usr/bin/env bash', 'printf "%s\\n" "$*" >> "$STUB_CALLS"', ''].join('\n'),
      );
      chmodSync(join(bin, 'pnpm'), 0o755);
      const steps = [
        ...(state === 'US' ? [] : [historyStep('Contest inventory from the year')]),
        historyStep('Results from the year'),
        ...(state === 'CA'
          ? [historyStep('Include newly stored California contest headings')]
          : []),
      ];
      for (const step of steps) {
        execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run ?? ''], {
          env: {
            PATH: `${bin}:/usr/bin:/bin`,
            STATE: state,
            FROM_YEAR: fromYear,
            STUB_CALLS: calls,
          },
        });
      }
      return readFileSync(calls, 'utf8').split('\n').slice(0, -1);
    };
    expect(run('NC', '2018')).toEqual([
      'run pipeline contests --state NC --from 2018',
      'run pipeline results --state NC --part all --from 2018',
    ]);
    expect(run('CA', '2022')).toEqual([
      'run pipeline contests --state CA --from 2022',
      'run pipeline results --state CA --part all --from 2022',
      'run pipeline contests --state CA --from 2022',
    ]);
    expect(run('US', '2018')).toEqual(['run pipeline results --state US --part all --from 2018']);
  });

  it('a history dispatch plans the named states for the history job alone', () => {
    const planned = runResultsPlan('workflow_dispatch', 'history', 'NC', '1-11', '[]', '2018');
    expect(planned.args.slice(0, 5)).toEqual(['run', 'pipeline', 'results', '--state', 'NC']);
    expect(planned.filters).toEqual([
      '[.states[] | {state: ., mode: "weekly"}]',
      '[.[] | select(.state == "ND")]',
    ]);
    expect(planned.output).toBe(
      'run_results=false\nrun_money=false\nrun_history=true\nmatrix=[{"state":"NC","mode":"weekly"},{"state":"WA","mode":"weekly"}]\nbrowser_matrix=[]\nmoney_due=false\n',
    );
    // Even on the Monday hour, history reads no money.
    expect(runResultsPlan('workflow_dispatch', 'history', 'NC', '1-11').output).toMatch(
      /^run_results=false\nrun_money=false\nrun_history=true\n/,
    );
    // Every other command leaves the history job off.
    for (const command of ['all', 'results', 'money', 'spike-fec-selftest']) {
      expect(runResultsPlan('workflow_dispatch', command, 'NC', '3-04').output, command).toMatch(
        /\nrun_history=false\n/,
      );
    }
  });

  it('a scheduled run never plans history, whatever its inputs', () => {
    const planned = '[{"state":"NC","mode":"weekly"}]';
    expect(runResultsPlan('schedule', '', 'all', '1-11', planned).output).toMatch(
      /\nrun_history=false\n/,
    );
    expect(runResultsPlan('schedule', 'history', 'all', '1-11', planned).output).toMatch(
      /^run_results=true\nrun_money=true\nrun_history=false\n/,
    );
    // The scheduled results job never passes --from.
    for (const step of job(results, 'results').steps) {
      expect(step.run ?? '').not.toContain('--from');
    }
  });

  it('a from_year that is not a year stops the plan before any command, and stays one argument', () => {
    for (const value of ['', '18', '20188', 'abcd', '2018; touch "$RUNNER_TEMP/ran"', '$(id)']) {
      const tried = tryResultsPlan('workflow_dispatch', 'history', value);
      expect(tried.status, value).toBe(2);
      expect(tried.stderr, value).toContain('from_year is not a year');
      expect(tried.called, value).toBe(false);
      expect(tried.output, value).toBe('');
      expect(existsSync(join(tried.dir, 'ran')), value).toBe(false);
    }
    // Another command ignores from_year.
    expect(tryResultsPlan('workflow_dispatch', 'results', 'abcd').status).toBe(0);
    // Any four-digit year the CLI takes passes the plan; the CLI reads it again.
    for (const value of ['2018', '2022', '1999']) {
      expect(tryResultsPlan('workflow_dispatch', 'history', value).status, value).toBe(0);
    }
  });

  it('no source of data/sources.yaml is scheduled on the history job', async () => {
    for (const entry of await loadSources()) {
      const schedule = entry.schedule;
      if (schedule === undefined || !('workflow' in schedule)) continue;
      if (schedule.workflow !== 'pipeline-results.yml') continue;
      expect(schedule.job, entry.id).not.toBe('history');
    }
  });
});

const AnyWorkflowSchema = z.looseObject({
  on: z.looseObject({ schedule: z.array(z.strictObject({ cron: z.string() })).optional() }),
  jobs: z.record(z.string(), z.looseObject({ if: z.string().optional() })),
});

/**
 * Whether a job's condition lets a scheduled run with this cron through: it names the cron, or it
 * names no cron and does not ask for a dispatch, so it runs on every schedule.
 */
function admits(condition: string | undefined, cron: string): boolean {
  if (condition === undefined) return true;
  if (condition.includes('github.event.schedule')) {
    return condition.includes(`github.event.schedule == '${cron}'`);
  }
  return (
    !condition.includes("github.event_name == 'workflow_dispatch' &&") ||
    condition.includes("github.event_name == 'schedule'")
  );
}

describe('the schedules of data/sources.yaml', () => {
  it('every schedule names a workflow, job and cron that exist, and the job runs on that cron', async () => {
    const sources = await loadSources();
    const flows = new Map<string, z.infer<typeof AnyWorkflowSchema>>();
    let jobs = 0;
    for (const entry of sources) {
      const schedule = entry.schedule;
      if (schedule === undefined || !('workflow' in schedule)) continue;
      jobs += 1;
      const where = `${entry.id}: ${schedule.workflow} ${schedule.job}`;
      expect(existsSync(join(repoRoot(), '.github', 'workflows', schedule.workflow)), where).toBe(
        true,
      );
      const flow =
        flows.get(schedule.workflow) ??
        AnyWorkflowSchema.parse(parse(text(schedule.workflow)) as unknown);
      flows.set(schedule.workflow, flow);
      const crons = (flow.on.schedule ?? []).map((row) => row.cron);
      const target = flow.jobs[schedule.job];
      expect(target, where).toBeDefined();
      const admitted = crons.filter((cron) => admits(target?.if, cron));
      if (crons.includes(schedule.cron) && admits(target?.if, schedule.cron)) {
        expect(admitted, where).toContain(schedule.cron);
      } else {
        // Semantically equivalent split schedules (such as Congress 01:23 + 03:23-23:23/2)
        // must match the exact effective firing slots over leap year, DST, and year-end.
        const cmp = compareEffectiveCronSlots([schedule.cron], admitted);
        expect(cmp.equivalent, where).toBe(true);
        expect(cmp.missingSlots, where).toEqual([]);
        expect(cmp.extraSlots, where).toEqual([]);
        expect(cmp.duplicateActualSlots, where).toEqual([]);
      }
    }
    expect(jobs).toBeGreaterThan(50);
  });

  it('no read source is scheduled less often than its cadence needs', async () => {
    const below = (await readSources()).filter((entry) => scheduleBelowTarget(entry));
    expect(below.map((entry) => entry.id)).toEqual([]);
  });

  it('every hourly_in_filing_window, daily, and weekly read source matches its declared workflow cadence', async () => {
    const sources = await loadSources();
    expect(findCadenceScheduleViolations(sources)).toEqual([]);

    const hourlyFilingSources = (await readSources()).filter(
      (entry) => entry.cadence === 'hourly_in_filing_window' && 'cron' in entry.schedule,
    );
    expect(hourlyFilingSources.length).toBeGreaterThan(0);
    for (const entry of hourlyFilingSources) {
      if (!('cron' in entry.schedule)) continue;
      // Every hourly filing window source must run every hour (24 firing hours per day).
      expect(parseCron(entry.schedule.cron).hours.size, entry.id).toBe(24);
    }
  });
  it('a job that names other crons does not admit this one', () => {
    expect(admits(job(base, 'coops').if, DAILY)).toBe(false);
    expect(admits(job(base, 'known').if, DAILY)).toBe(true);
    expect(admits(job(bundle, 'bundle').if, '7 9 * * *')).toBe(true);
    expect(admits("github.event_name == 'workflow_dispatch' && inputs.command == 'x'", DAILY)).toBe(
      false,
    );
  });
});

describe('pipeline-ops.yml', () => {
  const OpsWorkflowSchema = z.looseObject({
    name: z.string(),
    on: z.looseObject({
      schedule: z.array(z.strictObject({ cron: z.string() })),
      workflow_dispatch: z.strictObject({
        inputs: z.record(
          z.string(),
          z.looseObject({
            type: z.string(),
            default: z.string(),
            options: z.array(z.string()).optional(),
          }),
        ),
      }),
    }),
    permissions: z.unknown(),
    concurrency: z.unknown(),
    jobs: z.record(z.string(), JobSchema),
  });
  const body = text('pipeline-ops.yml');
  const ops = OpsWorkflowSchema.parse(parse(body));
  const ENV = {
    DATA_BUCKET: '${{ vars.DATA_BUCKET }}',
    DATA_ENDPOINT: '${{ vars.DATA_ENDPOINT }}',
    DATA_REGION: '${{ vars.DATA_REGION }}',
    DATA_ACCESS_KEY_ID: '${{ secrets.DATA_ACCESS_KEY_ID }}',
    DATA_SECRET_ACCESS_KEY: '${{ secrets.DATA_SECRET_ACCESS_KEY }}',
    S3_FORCE_PATH_STYLE: 'false',
    PIPELINE_RUN_ID: '${{ github.run_id }}-${{ github.run_attempt }}',
    PIPELINE_HOST_DAILY_CAP: '0',
  };

  /**
   * Evaluates a GitHub Actions `if` expression composed of `==`, `!=`, `startsWith(...)`, `&&`,
   * `||`, and parentheses against `context`; missing values read as ''.
   */
  function holds(condition: string, context: Readonly<Record<string, string>>): boolean {
    const evalExpr = (raw: string): boolean => {
      let expr = raw.trim();
      while (expr.startsWith('(') && expr.endsWith(')')) {
        let depth = 0;
        let wrapsAll = true;
        for (let i = 0; i < expr.length - 1; i += 1) {
          if (expr[i] === '(') depth += 1;
          else if (expr[i] === ')') depth -= 1;
          if (depth === 0) {
            wrapsAll = false;
            break;
          }
        }
        if (!wrapsAll) break;
        expr = expr.slice(1, -1).trim();
      }
      const splitTop = (op: '||' | '&&'): string[] => {
        const parts: string[] = [];
        let depth = 0;
        let start = 0;
        for (let i = 0; i < expr.length; i += 1) {
          if (expr[i] === '(') depth += 1;
          else if (expr[i] === ')') depth -= 1;
          else if (depth === 0 && expr.slice(i, i + op.length) === op) {
            parts.push(expr.slice(start, i));
            i += op.length - 1;
            start = i + 1;
          }
        }
        parts.push(expr.slice(start));
        return parts;
      };
      const orParts = splitTop('||');
      if (orParts.length > 1) return orParts.some(evalExpr);
      const andParts = splitTop('&&');
      if (andParts.length > 1) return andParts.every(evalExpr);
      const prefix = /^(!?)startsWith\(([a-z_.A-Z]+), '([^']*)'\)$/.exec(expr);
      if (prefix !== null) {
        const [, not = '', name = '', start = ''] = prefix;
        return (context[name] ?? '').startsWith(start) !== (not === '!');
      }
      const match = /^([a-z_.A-Z]+) (==|!=) '([^']*)'$/.exec(expr);
      expect(match, expr).not.toBeNull();
      const [, name = '', op, value] = match ?? [];
      const actual = context[name] ?? '';
      return op === '==' ? actual === value : actual !== value;
    };
    return evalExpr(condition);
  }
  const STAGING = { 'vars.RAILWAY_STAGING_READY': 'true' };
  const SCHEDULE = {
    ...STAGING,
    'github.event_name': 'schedule',
    'github.event.schedule': '43 10 * * *',
  };
  const HOURLY_ALARMS = {
    ...STAGING,
    'github.event_name': 'schedule',
    'github.event.schedule': '13 * * * *',
  };
  const dispatch = (fields: Record<string, string>) => ({
    ...STAGING,
    'github.event_name': 'workflow_dispatch',
    ...fields,
  });

  it('ops workflow', () => {
    expect(ops.name).toBe('pipeline-ops');
    expect(ops.on.schedule).toEqual([{ cron: '43 10 * * *' }, { cron: '13 * * * *' }]);
    expect(Object.keys(ops.on)).toEqual(['schedule', 'workflow_dispatch']);
    expect(ops.permissions).toEqual({ contents: 'read' });
    expect(ops.concurrency).toEqual({
      group: 'pipeline-ops',
      'cancel-in-progress': false,
      queue: 'max',
    });
    expect(Object.keys(ops.jobs)).toEqual([
      'ops',
      'daily-exception-report',
      'job-alarms',
      'coverage-diff',
      'office-coverage',
      'results-rekey',
      'replay',
    ]);
    const entry = ops.jobs.ops;
    expect(entry?.if).toBe(
      "vars.RAILWAY_STAGING_READY == 'true' && (github.event.schedule == '43 10 * * *' || (github.event_name == 'workflow_dispatch' && inputs.command != 'job-alarms' && inputs.command != 'daily-exception-report' && inputs.command != 'coverage-diff' && inputs.command != 'office-coverage' && inputs.command != 'results-rekey' && !startsWith(inputs.command, 'replay-')))",
    );
    expect(entry?.environment).toBe('staging');
    expect(entry?.['runs-on']).toBe('ubuntu-24.04');
    expect(entry?.['timeout-minutes']).toBe(60);
    expect(entry?.env).toEqual(ENV);
    const steps = entry?.steps ?? [];
    expect(steps.map((step) => step.uses ?? step.run)).toEqual([
      'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      './.github/actions/setup',
      'pnpm run pipeline owner-saves load --from bucket',
      'pnpm run pipeline ops-snapshot',
      'pnpm run pipeline ops-reconcile',
      'pnpm run pipeline adapter-health --from-bucket --summary',
      'pnpm run pipeline daily-exception-report --summary',
    ]);
    expect(steps[3]?.env).toEqual({
      GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}',
      GITHUB_REPOSITORY: '${{ github.repository }}',
    });
    const alarmsJob = ops.jobs['job-alarms'];
    expect(alarmsJob?.environment).toBe('staging');
    expect(alarmsJob?.['timeout-minutes']).toBe(10);
    expect(alarmsJob?.env).toEqual(ENV);
    expect((alarmsJob?.steps ?? []).map((step) => step.uses ?? step.run)).toEqual([
      'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      './.github/actions/setup',
      'pnpm run pipeline job-alarms --lookback-hours 3',
    ]);
    expect(holds(alarmsJob?.if ?? '', HOURLY_ALARMS)).toBe(true);
    expect(holds(alarmsJob?.if ?? '', SCHEDULE)).toBe(false);
    expect(holds(alarmsJob?.if ?? '', dispatch({ 'inputs.command': 'job-alarms' }))).toBe(true);
    expect(holds(entry?.if ?? '', HOURLY_ALARMS)).toBe(false);
    expect(holds(entry?.if ?? '', dispatch({ 'inputs.command': 'job-alarms' }))).toBe(false);
    for (const line of body.split('\n').filter((row) => /uses: (?!\.\/)/.test(row))) {
      expect(line).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
    expect(body).not.toContain('upload-artifact');
    for (const job of Object.values(ops.jobs)) {
      for (const step of job.steps) expect(step.uses ?? '').not.toMatch(/artifact/);
    }
    expect(body).not.toContain('pull_request_target');
  });

  it('the command input: ops-snapshot by default, coverage-diff and office-coverage with their inputs', () => {
    const officeCoverage = (description: string) => ({
      description: `office-coverage only, ${description}`,
      type: 'string',
      default: '',
    });
    expect(ops.on.workflow_dispatch.inputs).toEqual({
      command: {
        description: 'Which command to run',
        type: 'choice',
        options: [
          'ops-snapshot',
          'ops-reconcile',
          'adapter-health',
          'job-alarms',
          'daily-exception-report',
          'coverage-diff',
          'office-coverage',
          'results-rekey',
          'replay-plan',
          'replay-shadow',
          'replay-shadow-interruption',
          'replay-stop',
          'replay-resume',
        ],
        default: 'ops-snapshot',
      },
      before: {
        description: 'coverage-diff only, the earlier full bundle version',
        type: 'string',
        default: '',
      },
      after: {
        description: 'coverage-diff only, the later full bundle version',
        type: 'string',
        default: '',
      },
      full: officeCoverage('the full bundle version, or latest'),
      filings: officeCoverage('the filings bundle version, or latest; empty for none'),
      records: officeCoverage('the records bundle version; empty for none'),
      money: officeCoverage('the money bundle version; empty for none'),
      states: {
        description:
          'office-coverage and replay, a comma list of state codes (never all; replay-stop and replay-resume also take all)',
        type: 'string',
        default: '',
      },
      jurisdictions: {
        description:
          'office-coverage, a comma list of jurisdiction keys in those states, empty for every one; replay-plan and replay-shadow, the repair routes as route@period',
        type: 'string',
        default: '',
      },
      baseline: officeCoverage('an earlier office-coverage report id to compare with'),
    });
    // GitHub reads at most ten inputs of a dispatch.
    expect(Object.keys(ops.on.workflow_dispatch.inputs).length).toBeLessThanOrEqual(10);
  });

  it('the command guard: the schedule and ops-snapshot run the snapshot, coverage-diff only the diff', () => {
    const snapshotIf = ops.jobs.ops?.if ?? '';
    const diffIf = ops.jobs['coverage-diff']?.if ?? '';
    const reportIf = ops.jobs['office-coverage']?.if ?? '';
    expect(holds(snapshotIf, SCHEDULE)).toBe(true);
    expect(holds(diffIf, SCHEDULE)).toBe(false);
    expect(holds(reportIf, SCHEDULE)).toBe(false);
    expect(holds(reportIf, dispatch({ 'inputs.command': 'ops-snapshot' }))).toBe(false);
    expect(holds(reportIf, dispatch({ 'inputs.command': 'coverage-diff' }))).toBe(false);
    // The report runs alone: neither the snapshot (which loads owner saves) nor the diff runs with it.
    expect(holds(reportIf, dispatch({ 'inputs.command': 'office-coverage' }))).toBe(true);
    expect(holds(snapshotIf, dispatch({ 'inputs.command': 'office-coverage' }))).toBe(false);
    expect(holds(diffIf, dispatch({ 'inputs.command': 'office-coverage' }))).toBe(false);
    expect(holds(reportIf, dispatch({ 'inputs.command': 'results-rekey' }))).toBe(false);
    expect(
      holds(reportIf, {
        'github.event_name': 'workflow_dispatch',
        'inputs.command': 'office-coverage',
      }),
    ).toBe(false);
    expect(holds(snapshotIf, dispatch({ 'inputs.command': 'ops-snapshot' }))).toBe(true);
    expect(holds(diffIf, dispatch({ 'inputs.command': 'ops-snapshot' }))).toBe(false);
    expect(holds(snapshotIf, dispatch({ 'inputs.command': 'coverage-diff' }))).toBe(false);
    expect(holds(diffIf, dispatch({ 'inputs.command': 'coverage-diff' }))).toBe(true);
    // The one-time results move runs alone, on a dispatch that names it.
    const rekeyIf = ops.jobs['results-rekey']?.if ?? '';
    expect(holds(rekeyIf, SCHEDULE)).toBe(false);
    expect(holds(rekeyIf, dispatch({ 'inputs.command': 'ops-snapshot' }))).toBe(false);
    expect(holds(rekeyIf, dispatch({ 'inputs.command': 'coverage-diff' }))).toBe(false);
    expect(holds(rekeyIf, dispatch({ 'inputs.command': 'office-coverage' }))).toBe(false);
    expect(holds(rekeyIf, dispatch({ 'inputs.command': 'results-rekey' }))).toBe(true);
    expect(holds(snapshotIf, dispatch({ 'inputs.command': 'results-rekey' }))).toBe(false);
    expect(holds(diffIf, dispatch({ 'inputs.command': 'results-rekey' }))).toBe(false);
    // Neither runs before staging exists.
    const notReady = {
      'github.event_name': 'workflow_dispatch',
      'inputs.command': 'coverage-diff',
    };
    expect(holds(diffIf, notReady)).toBe(false);
    expect(holds(snapshotIf, { 'github.event_name': 'schedule' })).toBe(false);
    // Daily exception report runs alone on dispatch and inside ops on schedule.
    const exceptionIf = ops.jobs['daily-exception-report']?.if ?? '';
    expect(holds(exceptionIf, SCHEDULE)).toBe(false);
    expect(holds(exceptionIf, dispatch({ 'inputs.command': 'daily-exception-report' }))).toBe(true);
    expect(holds(snapshotIf, dispatch({ 'inputs.command': 'daily-exception-report' }))).toBe(false);
  });

  it('site-health.yml runs nightly DNS checks against repo hosts with staging bucket snapshot persistence', () => {
    const siteHealthBody = text('site-health.yml');
    const siteHealth = WorkflowSchema.parse(parse(siteHealthBody));
    expect(siteHealth.name).toBe('site-health');
    expect(siteHealth.on.schedule).toEqual([{ cron: '27 4 * * *' }]);
    const entry = siteHealth.jobs['site-health'];
    expect(entry?.environment).toBe('staging');
    expect(entry?.['runs-on']).toBe('ubuntu-24.04');
    expect(entry?.['timeout-minutes']).toBe(45);
    expect(entry?.if).toBe("vars.RAILWAY_STAGING_READY == 'true'");
    expect(entry?.env).toMatchObject({
      DATA_BUCKET: '${{ vars.DATA_BUCKET }}',
      DATA_ENDPOINT: '${{ vars.DATA_ENDPOINT }}',
      DATA_REGION: '${{ vars.DATA_REGION }}',
      DATA_ACCESS_KEY_ID: '${{ secrets.DATA_ACCESS_KEY_ID }}',
      DATA_SECRET_ACCESS_KEY: '${{ secrets.DATA_SECRET_ACCESS_KEY }}',
      S3_FORCE_PATH_STYLE: 'false',
    });
    const runStep = (entry?.steps ?? []).find((s) => s.run?.includes('site-health-cli.ts'));
    expect(runStep?.run).toContain('--from-repo --bucket --rate 6');
    expect(siteHealthBody).not.toContain('upload-artifact');
  });

  it('results-rekey runs the one-time move of the shared results exports on staging', () => {
    const entry = ops.jobs['results-rekey'];
    expect(entry?.environment).toBe('staging');
    expect(entry?.['runs-on']).toBe('ubuntu-24.04');
    expect(entry?.['timeout-minutes']).toBe(30);
    expect(entry?.env).toEqual(ENV);
    expect((entry?.steps ?? []).map((step) => step.uses ?? step.run)).toEqual([
      'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      './.github/actions/setup',
      'pnpm run pipeline results-rekey',
    ]);
  });

  it('coverage-diff reads its inputs only through env', () => {
    const entry = ops.jobs['coverage-diff'];
    expect(entry?.environment).toBe('staging');
    expect(entry?.['runs-on']).toBe('ubuntu-24.04');
    expect(entry?.['timeout-minutes']).toBe(15);
    expect(entry?.env).toEqual(ENV);
    const steps = entry?.steps ?? [];
    expect(steps.map((step) => step.uses ?? step.run)).toEqual([
      'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      './.github/actions/setup',
      'pnpm run pipeline coverage-diff --before "$BEFORE" --after "$AFTER"',
    ]);
    expect(steps[2]?.env).toEqual({
      BEFORE: '${{ inputs.before }}',
      AFTER: '${{ inputs.after }}',
    });
    for (const job of Object.values(ops.jobs)) {
      for (const step of job.steps) expect(step.run ?? '').not.toContain('${{');
    }
  });

  it('office-coverage only reports: its inputs through env, no load, publish, pointer or artifact', () => {
    const entry = ops.jobs['office-coverage'];
    expect(entry?.environment).toBe('staging');
    expect(entry?.['runs-on']).toBe('ubuntu-24.04');
    expect(entry?.['timeout-minutes']).toBe(30);
    expect(entry?.env).toEqual(ENV);
    const steps = entry?.steps ?? [];
    expect(steps.map((step) => step.uses ?? 'run')).toEqual([
      'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      './.github/actions/setup',
      'run',
    ]);
    expect(steps[2]?.env).toEqual({
      FULL: '${{ inputs.full }}',
      FILINGS: '${{ inputs.filings }}',
      RECORDS: '${{ inputs.records }}',
      MONEY: '${{ inputs.money }}',
      STATES: '${{ inputs.states }}',
      JURISDICTIONS: '${{ inputs.jurisdictions }}',
      BASELINE: '${{ inputs.baseline }}',
    });
    const run = steps[2]?.run ?? '';
    expect(run.trim().split('\n')).toEqual([
      'args=(--full "$FULL" --state "$STATES")',
      'if [ -n "$FILINGS" ]; then args+=(--filings "$FILINGS"); fi',
      'if [ -n "$RECORDS" ]; then args+=(--records "$RECORDS"); fi',
      'if [ -n "$MONEY" ]; then args+=(--money "$MONEY"); fi',
      'if [ -n "$JURISDICTIONS" ]; then args+=(--jurisdictions "$JURISDICTIONS"); fi',
      'if [ -n "$BASELINE" ]; then args+=(--baseline "$BASELINE"); fi',
      'pnpm run pipeline office-coverage "${args[@]}"',
    ]);
    // One pipeline command, and none that loads, seeds, publishes or promotes.
    expect(run.match(/pnpm run pipeline /g)).toHaveLength(1);
    expect(run).not.toMatch(/owner-saves|promote|publish|seed|bundle|--dry-run/);
  });

  const REPLAY_COMMANDS = [
    'replay-plan',
    'replay-shadow',
    'replay-shadow-interruption',
    'replay-stop',
    'replay-resume',
  ];

  it('the replay job runs alone, on a dispatch of a replay command only', () => {
    const replayIf = ops.jobs.replay?.if ?? '';
    const others = ['ops', 'coverage-diff', 'office-coverage', 'results-rekey'].map(
      (name) => ops.jobs[name]?.if ?? '',
    );
    expect(holds(replayIf, SCHEDULE)).toBe(false);
    for (const command of REPLAY_COMMANDS) {
      expect(holds(replayIf, dispatch({ 'inputs.command': command })), command).toBe(true);
      for (const other of others) {
        expect(holds(other, dispatch({ 'inputs.command': command })), command).toBe(false);
      }
      expect(
        holds(replayIf, { 'github.event_name': 'workflow_dispatch', 'inputs.command': command }),
      ).toBe(false);
    }
    for (const command of ['ops-snapshot', 'coverage-diff', 'office-coverage', 'results-rekey']) {
      expect(holds(replayIf, dispatch({ 'inputs.command': command })), command).toBe(false);
    }
    // The schedule still runs the snapshot.
    expect(holds(ops.jobs.ops?.if ?? '', SCHEDULE)).toBe(true);
  });

  it('the replay job holds no permission to dispatch and reads its inputs only through env', () => {
    const entry = ops.jobs.replay;
    expect(ops.permissions).toEqual({ contents: 'read' });
    expect(entry?.environment).toBe('staging');
    expect(entry?.['runs-on']).toBe('ubuntu-24.04');
    expect(entry?.['timeout-minutes']).toBe(15);
    expect(entry?.env).toEqual(ENV);
    const steps = entry?.steps ?? [];
    expect(steps.map((step) => step.uses ?? 'run')).toEqual([
      'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      './.github/actions/setup',
      'run',
    ]);
    expect(steps[2]?.env).toEqual({
      COMMAND: '${{ inputs.command }}',
      STATES: '${{ inputs.states }}',
      REPAIRS: '${{ inputs.jurisdictions }}',
    });
    const run = steps[2]?.run ?? '';
    expect(run.match(/pnpm run pipeline /g)).toHaveLength(1);
    expect(run).not.toMatch(/gh |execute|owner-saves|promote|publish|seed|bundle/);
  });

  /** Runs the replay step in bash with `pnpm` stubbed: its exit status and the pipeline call. */
  function runReplayStep(env: Readonly<Record<string, string>>): {
    status: number;
    args: string[];
  } {
    const dir = mkdtempSync(join(tmpdir(), 'ops-replay-'));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const calls = join(dir, 'calls.txt');
    writeFileSync(join(bin, 'pnpm'), '#!/usr/bin/env bash\nprintf "%s\\n" "$@" >> "$STUB_CALLS"\n');
    chmodSync(join(bin, 'pnpm'), 0o755);
    const result = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-e', '-c', ops.jobs.replay?.steps[2]?.run ?? 'exit 9'],
      { env: { PATH: `${bin}:/usr/bin:/bin`, STUB_CALLS: calls, ...env } },
    );
    const recorded = existsSync(calls) ? readFileSync(calls, 'utf8') : '';
    return { status: result.status ?? -1, args: recorded.split('\n').filter((arg) => arg !== '') };
  }

  it('the replay step passes named states and repairs, and never widens an empty scope', () => {
    const base = ['run', 'pipeline'];
    expect(runReplayStep({ COMMAND: 'replay-plan', STATES: 'KY,WA', REPAIRS: '' })).toEqual({
      status: 0,
      args: [...base, 'replay', 'plan', '--state', 'KY,WA'],
    });
    expect(
      runReplayStep({
        COMMAND: 'replay-shadow',
        STATES: 'WA',
        REPAIRS: 'results.history@from-2018',
      }),
    ).toEqual({
      status: 0,
      args: [
        ...base,
        'replay',
        'shadow',
        '--state',
        'WA',
        '--cycle',
        'normal',
        '--repair',
        'results.history@from-2018',
      ],
    });
    expect(
      runReplayStep({ COMMAND: 'replay-shadow-interruption', STATES: 'WA', REPAIRS: '' }).args,
    ).toEqual([...base, 'replay', 'shadow', '--state', 'WA', '--cycle', 'interruption']);
    // A stop or resume takes no repairs.
    expect(
      runReplayStep({ COMMAND: 'replay-stop', STATES: 'all', REPAIRS: 'results.history' }).args,
    ).toEqual([...base, 'replay', 'stop', '--state', 'all']);
    expect(runReplayStep({ COMMAND: 'replay-resume', STATES: 'WA', REPAIRS: '' }).args).toEqual([
      ...base,
      'replay',
      'resume',
      '--state',
      'WA',
    ]);
    for (const env of [
      { COMMAND: 'replay-plan', STATES: '', REPAIRS: '' },
      { COMMAND: 'replay-stop', STATES: '', REPAIRS: '' },
      { COMMAND: 'replay-execute', STATES: 'WA', REPAIRS: '' },
    ]) {
      expect(runReplayStep(env), JSON.stringify(env)).toEqual({ status: 2, args: [] });
    }
  });
});

/** Records jobs also expose outputs consumed by their publishers. */
const records = z
  .looseObject({
    on: WorkflowSchema.shape.on,
    jobs: z.record(z.string(), JobSchema.extend({ outputs: z.unknown().optional() })),
  })
  .parse(parse(text('pipeline-records.yml')));
const DOCUMENTS_DAILY = '47 16 * * *';
const DOCUMENT_SOURCES = [
  'house-fd',
  'house-ethics',
  'senate-ethics',
  'wa-pdc-f1',
  'wa-pdc-enforcement',
  'wa-pdc-enforcement-attachments',
] as const;

/**
 * Runs a records step in bash, with `pnpm` replaced by a stub printing `lines`: the exit status, each
 * call's arguments (one per line, a call ending in a blank line) and what reached $GITHUB_OUTPUT.
 */
function runRecordsStep(
  job: string,
  find: (step: { id?: string | undefined; run?: string | undefined }) => boolean,
  lines: readonly string[],
  env: Readonly<Record<string, string>> = {},
): { status: number; calls: string[][]; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'records-documents-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const calls = join(dir, 'calls.txt');
  const output = join(dir, 'github-output.txt');
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$@" "" >> "$STUB_CALLS"',
      ...lines.map((line) => `printf '%s\\n' '${line}'`),
      'exit "${STUB_EXIT:-0}"',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  const step = records.jobs[job]?.steps.find(find);
  if (step?.run === undefined) {
    throw new Error(`no step in ${job}`);
  }
  // GitHub's default shell: bash -e, without pipefail unless the script sets it.
  const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', step.run], {
    env: { PATH: `${bin}:/usr/bin:/bin`, GITHUB_OUTPUT: output, STUB_CALLS: calls, ...env },
  });
  const recorded = existsSync(calls) ? readFileSync(calls, 'utf8') : '';
  return {
    status: result.status ?? -1,
    calls: recorded
      .split('\n\n')
      .filter((call) => call !== '')
      .map((call) => call.split('\n').filter((arg) => arg !== '')),
    output: existsSync(output) ? readFileSync(output, 'utf8') : '',
  };
}

function runDocumentsStep(
  lines: readonly string[],
  env: Readonly<Record<string, string>> = {},
): { status: number; args: string[]; output: string } {
  const run = runRecordsStep('documents', (step) => step.id === 'documents', lines, {
    EVENT: 'schedule',
    SCOPE: 'US',
    ...env,
  });
  return { status: run.status, args: run.calls.flat(), output: run.output };
}

/** Runs the documents plan's step: the exit status and what reached $GITHUB_OUTPUT. */
function runDocumentsPlan(env: Readonly<Record<string, string>>): {
  status: number;
  output: string;
} {
  const plan = records.jobs['documents-plan']?.steps.find((step) => step.id === 'plan');
  const run = runRecordsStep('documents-plan', (step) => step.id === 'plan', [], {
    EVENT: 'schedule',
    SCOPE: '',
    DOCUMENT_SCOPES: plan?.env?.DOCUMENT_SCOPES ?? '',
    ...env,
  });
  return { status: run.status, output: run.output };
}

/** Runs documents-bundle's step that reads the marks, over a folder holding `marks`. */
function runChangedStep(marks: readonly string[] | null): string {
  const temp = mkdtempSync(join(tmpdir(), 'documents-marks-'));
  if (marks !== null) {
    mkdirSync(join(temp, 'documents-changed'));
    for (const mark of marks) writeFileSync(join(temp, 'documents-changed', mark), `${mark}\n`);
  }
  const run = runRecordsStep('documents-bundle', (step) => step.id === 'changed', [], {
    RUNNER_TEMP: temp,
  });
  expect(run.status).toBe(0);
  expect(run.calls).toEqual([]);
  return run.output;
}

function runDispatchStep(env: Readonly<Record<string, string>>): {
  status: number;
  calls: string[][];
} {
  const run = runRecordsStep(
    'dispatch',
    (step) => step.run?.includes('"${args[@]}"') === true,
    [],
    {
      COMMAND: '',
      BODY: '',
      DRAW: '',
      CHECK: 'false',
      SCOPE: '',
      BUNDLE_AFTER_BUILD: 'false',
      ...env,
    },
  );
  return { status: run.status, calls: run.calls };
}

describe('the records workflow', () => {
  it('the documents plan, matrix and bundle run daily, and no other cron or dispatch starts them', () => {
    expect(records.on.schedule.map((entry) => entry.cron)).toContain(DOCUMENTS_DAILY);
    const daily = { schedule: DOCUMENTS_DAILY, name: 'schedule', command: '' };
    for (const id of ['documents-plan', 'documents', 'documents-bundle']) {
      const entry = records.jobs[id];
      if (entry === undefined) throw new Error(`no ${id} job`);
      expect(holds(entry.if, daily), id).toBe(true);
      expect(holds(entry.if, { ...daily, schedule: '11 7 * * *' }), id).toBe(false);
      expect(holds(entry.if, { ...daily, schedule: '19 8 * * 3' }), id).toBe(false);
      expect(holds(entry.if, { schedule: '', name: 'workflow_dispatch', command: '' }), id).toBe(
        false,
      );
      expect(
        holds(entry.if, { schedule: '', name: 'workflow_dispatch', command: 'records-build' }),
        id,
      ).toBe(false);
    }
    // No bundle when the plan failed.
    expect(
      holds(records.jobs['documents-bundle']?.if ?? '', { ...daily, planResult: 'failure' }),
    ).toBe(false);
  });

  it('the documents plan lists every scope the stage reads, and a dispatch its checked scopes once each', () => {
    const plan = records.jobs['documents-plan']?.steps.find((step) => step.id === 'plan');
    // The workflow's list is the stage's: a new scope in the stage needs its matrix entry here.
    expect(plan?.env?.DOCUMENT_SCOPES).toBe(DOCUMENT_SCOPES.join(','));
    expect(plan?.env?.EVENT).toBe('${{ github.event_name }}');
    expect(plan?.env?.SCOPE).toBe('${{ inputs.scope }}');
    const all = `scopes=${JSON.stringify(DOCUMENT_SCOPES)}\n`;
    expect(runDocumentsPlan({})).toEqual({ status: 0, output: all });
    // A scheduled run ignores any scope value; a dispatch with none, or all, reads every scope.
    expect(runDocumentsPlan({ SCOPE: 'WA' }).output).toBe(all);
    expect(runDocumentsPlan({ EVENT: 'workflow_dispatch' }).output).toBe(all);
    expect(runDocumentsPlan({ EVENT: 'workflow_dispatch', SCOPE: 'all' }).output).toBe(all);
    expect(runDocumentsPlan({ EVENT: 'workflow_dispatch', SCOPE: 'US,WA' })).toEqual({
      status: 0,
      output: 'scopes=["US","WA"]\n',
    });
    // A scope named twice runs once, so two jobs never write one scope.
    expect(runDocumentsPlan({ EVENT: 'workflow_dispatch', SCOPE: 'WA,US,WA' }).output).toBe(
      'scopes=["WA","US"]\n',
    );
    // A value that is not a list of codes, or names a scope the stage does not read, plans nothing.
    for (const scope of ['US;WA', 'us', 'US,', ',WA', 'US WA', '$(id)', 'ZZ', 'US,ZZ']) {
      const refused = runDocumentsPlan({ EVENT: 'workflow_dispatch', SCOPE: scope });
      expect(refused.status, scope).toBe(1);
      expect(refused.output, scope).toBe('');
    }
  });

  it('each documents job reads its one scope, only when it changed on the schedule, and marks a change', () => {
    const documents = records.jobs.documents;
    if (documents === undefined) throw new Error('no documents job');
    expect(documents.needs).toBe('documents-plan');
    expect(documents.strategy).toEqual({
      matrix: { scope: '${{ fromJSON(needs.documents-plan.outputs.scopes) }}' },
      'max-parallel': 5,
      'fail-fast': false,
    });
    expect(documents.steps.find((step) => step.id === 'documents')?.env).toEqual({
      EVENT: '${{ github.event_name }}',
      SCOPE: '${{ matrix.scope }}',
    });
    // The command's own changed= line reaches the step output, and the logger's lines do not.
    const changed = runDocumentsStep(['{"event":"cli.start"}', 'changed=true'], { SCOPE: 'WA' });
    expect(changed.args).toEqual([
      '-s',
      'run',
      'pipeline',
      'records-documents',
      '--scope',
      'WA',
      '--if-changed',
    ]);
    expect(changed.output).toBe('changed=true\n');
    expect(runDocumentsStep(['changed=false']).output).toBe('changed=false\n');
    // A scope that fails fails the step, and its changed= line still reaches the output.
    const failed = runDocumentsStep(['changed=true'], { STUB_EXIT: '1' });
    expect(failed.status).toBe(1);
    expect(failed.output).toBe('changed=true\n');
    // A dispatch reads the scope whether or not it changed.
    const dispatched = runDocumentsStep(['changed=true'], { EVENT: 'workflow_dispatch' });
    expect(dispatched.args).toEqual([
      '-s',
      'run',
      'pipeline',
      'records-documents',
      '--scope',
      'US',
    ]);
    // Anything but one code runs nothing.
    for (const scope of ['', 'US,WA', 'us', '$(id)']) {
      const refused = runDocumentsStep([], { SCOPE: scope });
      expect(refused.status, scope).toBe(1);
      expect(refused.args, scope).toEqual([]);
    }
    // The mark holds only the scope's code and is uploaded only for a changed scope.
    const gated = "${{ !cancelled() && steps.documents.outputs.changed == 'true' }}";
    const at = documents.steps.findIndex((step) => step.id === 'documents');
    const after = documents.steps.slice(at + 1);
    expect(after).toHaveLength(2);
    for (const step of after) expect(step.if).toBe(gated);
    expect(after[0]?.run?.trim()).toBe(
      [
        'mkdir -p "$RUNNER_TEMP/documents-changed"',
        'printf \'%s\\n\' "$SCOPE" > "$RUNNER_TEMP/documents-changed/$SCOPE"',
      ].join('\n'),
    );
    expect(after[1]?.uses).toMatch(/^actions\/upload-artifact@[0-9a-f]{40}$/);
    expect(after[1]?.['with']).toEqual({
      name: 'documents-changed-${{ matrix.scope }}',
      path: '${{ runner.temp }}/documents-changed',
      'retention-days': 1,
      'if-no-files-found': 'error',
    });
    // The matrix job reads; it neither bundles nor builds.
    const scripts = documents.steps.map((step) => step.run ?? '').join('\n');
    expect(scripts).not.toContain('records-bundle');
    expect(scripts).not.toContain('records-build');
  });

  it('documents-bundle bundles once when any scope left a mark, and not otherwise', () => {
    const bundleJob = records.jobs['documents-bundle'];
    if (bundleJob === undefined) throw new Error('no documents-bundle job');
    expect(bundleJob.needs).toEqual(['documents-plan', 'documents', 'reports-pull']);
    // A failed scope's job does not stop the bundle of the scopes that changed.
    expect(bundleJob.if).not.toContain('needs.documents.result');
    const steps = bundleJob.steps;
    const marks = steps.findIndex((step) =>
      JSON.stringify(step['with'] ?? {}).includes('"pattern":"documents-changed-*"'),
    );
    expect(steps[marks]?.['with']).toEqual({
      pattern: 'documents-changed-*',
      path: '${{ runner.temp }}/documents-changed',
      'merge-multiple': true,
    });
    expect(steps[marks]?.['continue-on-error']).toBe(true);
    const changed = steps.findIndex((step) => step.id === 'changed');
    expect(changed).toBeGreaterThan(marks);
    expect(runChangedStep(['US', 'WA'])).toBe('changed=true\n');
    expect(runChangedStep(['NY'])).toBe('changed=true\n');
    expect(runChangedStep([])).toBe('changed=false\n');
    expect(runChangedStep(null)).toBe('changed=false\n');
    // The exports fetch and the bundle wait for a mark; the exports fetch also waits for a
    // reports-pull that ran.
    const gated = "${{ !cancelled() && steps.changed.outputs.changed == 'true' }}";
    const exports = steps.findIndex(
      (step) =>
        step.run?.includes('money-exports fetch --out "$RUNNER_TEMP/records-exports"') === true,
    );
    const write = steps.findIndex((step) => step.run?.includes('records-bundle') === true);
    expect(exports).toBeGreaterThan(changed);
    expect(write).toBeGreaterThan(exports);
    expect(steps[exports]?.if).toBe(
      "${{ !cancelled() && steps.changed.outputs.changed == 'true' && needs.reports-pull.result == 'success' }}",
    );
    expect(steps[exports]?.['continue-on-error']).toBe(true);
    expect(steps[write]?.if).toBe(gated);
  });

  it('a dispatch of records-local, records-minutes or records-socrata-catalog runs its one job as its cron does, and the dispatch job leaves it to that job', () => {
    const owners: Record<string, string> = {
      'records-local': 'local',
      'records-minutes': 'minutes',
      'records-socrata-catalog': 'socrata-catalog',
    };
    const chains = [
      'reports-pull',
      'congress',
      'congress-build',
      'states-plan',
      'documents-plan',
      'committees',
    ];
    for (const [command, owner] of Object.entries(owners)) {
      const dispatch = { schedule: '', name: 'workflow_dispatch', command };
      expect(holds(records.jobs[owner]?.if ?? '', dispatch), command).toBe(true);
      expect(holds(records.jobs.dispatch?.if ?? '', dispatch), command).toBe(false);
      for (const id of [...chains, ...Object.values(owners).filter((other) => other !== owner)]) {
        expect(holds(records.jobs[id]?.if ?? '', dispatch), `${command} ${id}`).toBe(false);
      }
      // Another command never starts the job.
      const other = { schedule: '', name: 'workflow_dispatch', command: 'records-build' };
      expect(holds(records.jobs[owner]?.if ?? '', other), command).toBe(false);
    }
  });

  it('a dispatch of records-documents runs the documents jobs for its scopes, and the dispatch job leaves it to them', () => {
    const dispatch = { schedule: '', name: 'workflow_dispatch', command: 'records-documents' };
    for (const id of ['documents-plan', 'documents', 'documents-bundle']) {
      expect(holds(records.jobs[id]?.if ?? '', dispatch), id).toBe(true);
    }
    expect(holds(records.jobs.dispatch?.if ?? '', dispatch)).toBe(false);
    // No job that starts a chain of its own answers the command.
    for (const id of [
      'reports-pull',
      'congress',
      'congress-build',
      'states-plan',
      'weekly-words',
      'weekly-words-states',
    ]) {
      expect(holds(records.jobs[id]?.if ?? '', dispatch), id).toBe(false);
    }
  });

  it('publishes a requested staging replay once and only after the entire build succeeds', () => {
    expect(records.on.workflow_dispatch.inputs.bundle_after_build).toMatchObject({
      type: 'boolean',
      default: false,
    });
    const request = { COMMAND: 'records-build', SCOPE: 'VA,DC', BUNDLE_AFTER_BUILD: 'true' };
    const build = ['run', 'pipeline', 'records-build', '--scope', 'VA,DC'];
    expect(runDispatchStep(request)).toEqual({
      status: 0,
      calls: [build, ['run', 'pipeline', 'records-bundle']],
    });
    expect(runDispatchStep({ ...request, STUB_EXIT: '1' })).toEqual({ status: 1, calls: [build] });
    expect(runDispatchStep({ ...request, SCOPE: 'DC;WA' })).toEqual({ status: 1, calls: [] });
    expect(runDispatchStep({ ...request, COMMAND: 'records-bundle', SCOPE: '' }).calls).toEqual([
      ['run', 'pipeline', 'records-bundle'],
    ]);
  });

  it('the dispatch job pins a batch for records-build, splits own-words and runs records-bundle alone', () => {
    const dispatch = records.jobs.dispatch;
    if (dispatch === undefined) throw new Error('no dispatch job');
    for (const command of ['records-build', 'records-bundle', 'own-words', 'records-audit']) {
      expect(
        holds(dispatch.if, { schedule: '', name: 'workflow_dispatch', command }),
        command,
      ).toBe(true);
    }
    expect(runDispatchStep({ COMMAND: 'records-build', SCOPE: 'US,WA,NY' }).calls).toEqual([
      ['run', 'pipeline', 'records-build', '--scope', 'US,WA,NY'],
    ]);
    expect(runDispatchStep({ COMMAND: 'own-words', SCOPE: 'US,WA' }).calls).toEqual([
      ['run', 'pipeline', 'own-words'],
      ['run', 'pipeline', 'own-words', '--state', 'WA'],
    ]);
    expect(runDispatchStep({ COMMAND: 'own-words' }).calls).toEqual([
      ['run', 'pipeline', 'own-words'],
    ]);
    expect(runDispatchStep({ COMMAND: 'records-bundle' }).calls).toEqual([
      ['run', 'pipeline', 'records-bundle'],
    ]);
    expect(runDispatchStep({ COMMAND: 'records-audit', DRAW: 'fairness' }).calls).toEqual([
      ['run', 'pipeline', 'records-audit', '--draw', 'fairness'],
    ]);
    // Refused before any run: a bad list, a bundle with a scope, a build with none, a stop after a failure.
    for (const env of [
      { COMMAND: 'records-build', SCOPE: 'US;WA' },
      { COMMAND: 'records-build', SCOPE: 'US,,WA' },
      { COMMAND: 'records-build', SCOPE: '' },
      { COMMAND: 'records-bundle', SCOPE: 'US' },
      { COMMAND: 'records-documents', SCOPE: 'US' },
    ]) {
      const refused = runDispatchStep(env);
      expect(refused.status, JSON.stringify(env)).toBe(1);
      expect(refused.calls, JSON.stringify(env)).toEqual([]);
    }
    const stopped = runDispatchStep({ COMMAND: 'records-build', SCOPE: 'US,WA', STUB_EXIT: '1' });
    expect(stopped.status).toBe(1);
    expect(stopped.calls).toEqual([['run', 'pipeline', 'records-build', '--scope', 'US,WA']]);
  });

  it('limits a repair to the checked state list and leaves other executive scopes alone', () => {
    const plan = (scope: string, states = '["AK"]', exit = '0') =>
      runRecordsStep(
        'states-plan',
        (step) => step.id === 'plan',
        ['log noise', 'new=true', `states=${states}`],
        { SCOPE: scope, STUB_EXIT: exit },
      );
    const command = ['-s', 'run', 'pipeline', 'records-dump-check'];
    expect(plan('AK')).toEqual({
      status: 0,
      calls: [[...command, '--scope', 'AK']],
      output: 'new=true\nstates=["AK"]\n',
    });
    expect(plan('').calls).toEqual([command]);
    expect(plan('AK,NC', '["NC","AK"]').status).toBe(0);
    expect(plan('AK,NC').status).not.toBe(0);
    expect(plan('AK', '["AK","NY"]').status).not.toBe(0);
    expect(plan('AK', '[]').status).not.toBe(0);
    expect(plan('AK', '["AK"]', '1').output).toBe('');
    for (const scope of ['AK,', 'ak', 'AK;exit', '$(id)']) {
      expect(plan(scope)).toEqual({ status: 1, calls: [], output: '' });
    }
    const build = (scope: string, states = '["AK"]') =>
      runRecordsStep('states-build', (step) => step.run?.includes('records-build') === true, [], {
        SCOPE: scope,
        STATES: states,
        EXECUTIVE_STATES: 'AK NC',
      });
    const alaska = ['run', 'pipeline', 'records-build', '--scope', 'AK'];
    expect(build('AK').calls).toEqual([alaska]);
    expect(build('AK,NC', '["NC","AK"]').calls).toEqual([
      ['run', 'pipeline', 'records-build', '--scope', 'NC,AK'],
    ]);
    expect(build('AK,NC', '["AK","NC;exit"]').calls).toEqual([]);
    expect(build('').calls).toEqual([
      ['run', 'pipeline', 'records-executive', '--scope', 'NC'],
      alaska,
    ]);
    expect(build('AK', '').status).not.toBe(0);
  });

  it('requests per-state revision checks only on an explicit batch comprised of reviewed readers', () => {
    const ingest = (state: string, scope: string) =>
      runRecordsStep(
        'states-ingest',
        (step) => step.run?.includes('records-openstates') === true,
        [],
        {
          STATE: state,
          SCOPE: scope,
        },
      ).calls;
    const normal = ['run', 'pipeline', 'records-openstates', '--state'];
    expect(ingest('CA', 'CA')).toEqual([
      ['run', 'pipeline', 'records-openstates', '--scope', 'CA'],
      ['run', 'pipeline', 'records-executive', '--scope', 'CA'],
    ]);
    expect(ingest('IA', 'IA')[0]).toEqual([
      'run',
      'pipeline',
      'records-openstates',
      '--scope',
      'IA',
    ]);
    for (const state of ['CO', 'FL', 'GA', 'MA', 'MD', 'MS', 'NH', 'NM', 'OK', 'VA', 'VT']) {
      expect(ingest(state, state)[0]).toEqual([
        'run',
        'pipeline',
        'records-openstates',
        '--scope',
        state,
      ]);
      expect(ingest(state, 'CO,FL,GA,MA,MD,MS,NH,NM,OK,VA,VT')[0]).toEqual([
        'run',
        'pipeline',
        'records-openstates',
        '--scope',
        state,
      ]);
      expect(ingest(state, 'CO,FL,GA,MA,MD,MS,NC,NH,NM,OK,VA,VT')[0]).toEqual([...normal, state]);
    }
    expect(ingest('IA', 'CA,IA')[0]).toEqual([
      'run',
      'pipeline',
      'records-openstates',
      '--scope',
      'IA',
    ]);
    expect(ingest('IA', 'CA')[0]).toEqual([...normal, 'IA']);
    expect(ingest('CA', '')[0]).toEqual([...normal, 'CA']);
    expect(ingest('CA', 'CA,NC')[0]).toEqual([...normal, 'CA']);
    expect(ingest('NC', 'NC')[0]).toEqual([...normal, 'NC']);
  });

  it('a dispatch of records-states runs the weekly states chain, without the own words or the dispatch job', () => {
    const weekly = { schedule: '19 8 * * 3', name: 'schedule', command: '' };
    const dispatch = { schedule: '', name: 'workflow_dispatch', command: 'records-states' };
    const condition = (job: string): string => {
      const found = records.jobs[job];
      if (found?.if === undefined) throw new Error(`no condition on ${job}`);
      return found.if;
    };
    // reports-pull reads as skipped here (no production yet), and states-build still runs.
    for (const job of ['reports-pull', 'states-plan', 'states-ingest', 'states-build']) {
      expect(holds(condition(job), weekly), job).toBe(true);
      expect(holds(condition(job), dispatch), job).toBe(true);
    }
    const build = condition('states-build');
    const retry = { ...dispatch, scope: 'AK' };
    expect(holds(build, retry)).toBe(true);
    for (const ingestResult of ['skipped', 'failure', 'cancelled']) {
      expect(holds(build, { ...retry, ingestResult })).toBe(false);
      expect(holds(build, { ...weekly, ingestResult })).toBe(true);
    }
    expect(holds(build, { ...retry, planResult: 'failure' })).toBe(false);
    for (const job of [
      'weekly-words',
      'weekly-words-states',
      'congress',
      'congress-build',
      'documents-plan',
      'documents',
      'documents-bundle',
      'dispatch',
    ]) {
      expect(holds(condition(job), dispatch), job).toBe(false);
    }
    expect(holds(condition('weekly-words'), weekly)).toBe(true);
    expect(holds(condition('weekly-words-states'), weekly)).toBe(true);
    // Only the weekly cron and this command start the states: not another dispatch or cron.
    for (const command of [
      'records-audit',
      'records-notice-list',
      'own-words',
      'records-build',
      'records-documents',
      'records-bundle',
      'records-committees',
    ]) {
      const other = { schedule: '', name: 'workflow_dispatch', command };
      expect(holds(condition('states-plan'), other), command).toBe(false);
      expect(holds(condition('reports-pull'), other), command).toBe(false);
    }
    for (const cron of ['11 7 * * *', DOCUMENTS_DAILY]) {
      expect(holds(condition('states-plan'), { ...weekly, schedule: cron }), cron).toBe(false);
    }
    // The dispatch job's script refuses the command if it were ever reached.
    const refused = runDispatchStep({ COMMAND: 'records-states' });
    expect(refused.status).toBe(1);
    expect(refused.calls).toEqual([]);
  });

  it('a dispatch of records-committees runs the committees job alone, as its daily cron does', () => {
    const daily = { schedule: '17 10 * * *', name: 'schedule', command: '' };
    const dispatch = { schedule: '', name: 'workflow_dispatch', command: 'records-committees' };
    const condition = (job: string): string => {
      const found = records.jobs[job];
      if (found?.if === undefined) throw new Error(`no condition on ${job}`);
      return found.if;
    };
    expect(holds(condition('committees'), daily)).toBe(true);
    expect(holds(condition('committees'), dispatch)).toBe(true);
    for (const job of [
      'reports-pull',
      'congress',
      'congress-build',
      'states-plan',
      'weekly-words',
      'weekly-words-states',
      'documents-plan',
      'documents',
      'documents-bundle',
      'executive-checks',
      'local',
      'dispatch',
    ]) {
      expect(holds(condition(job), dispatch), job).toBe(false);
    }
    // No other dispatch or cron starts it.
    for (const command of [
      'records-audit',
      'records-notice-list',
      'own-words',
      'records-build',
      'records-documents',
      'records-bundle',
      'records-states',
    ]) {
      const other = { schedule: '', name: 'workflow_dispatch', command };
      expect(holds(condition('committees'), other), command).toBe(false);
    }
    for (const cron of [
      '11 7 * * *',
      '19 8 * * 3',
      DOCUMENTS_DAILY,
      '17 6 * * *',
      '29 9 * * *',
      '17 16 * * *',
      '41 9 3 * *',
    ]) {
      expect(holds(condition('committees'), { ...daily, schedule: cron }), cron).toBe(false);
    }
    // The dispatch job's script refuses the command if it were ever reached.
    const refused = runDispatchStep({ COMMAND: 'records-committees' });
    expect(refused.status).toBe(1);
    expect(refused.calls).toEqual([]);
  });

  it('every disclosure and ethics source is scheduled on the documents job', async () => {
    const rows = (await loadSources()).filter((entry) =>
      (DOCUMENT_SOURCES as readonly string[]).includes(entry.id),
    );
    expect(rows.map((entry) => entry.id).sort()).toEqual([...DOCUMENT_SOURCES].sort());
    for (const entry of rows) {
      expect(entry.schedule, entry.id).toEqual({
        workflow: 'pipeline-records.yml',
        job: 'documents',
        cron: DOCUMENTS_DAILY,
      });
    }
  });
});

/** The money workflow, read loosely like the records workflow. */
const money = z
  .looseObject({
    on: z.looseObject({ schedule: z.array(z.strictObject({ cron: z.string() })) }),
    jobs: z.record(z.string(), JobSchema.extend({ outputs: z.unknown().optional() })),
  })
  .parse(parse(text('pipeline-money.yml')));
const LOBBYING_DAILY = '47 10 * * *';
/** The datasets of the state lobbying run (PIPE-money-lobbying-state). */
const LOBBYING_SOURCES = [
  'wa-pdc-lobby-employers',
  'wa-pdc-lobby-sources',
  'wa-pdc-lobby-l7',
  'ny-lobby-client-semiannual',
  'ny-lobby-bimonthly',
  'tx-lobby-activities',
  'ca-lobby-calaccess',
] as const;

/**
 * Runs the change-test step of the money workflow's lobbying job in bash, with `pnpm` replaced by
 * a stub printing `lines`: the exit status, the stub's arguments and what reached $GITHUB_OUTPUT.
 */
function runLobbyingStep(
  lines: readonly string[],
  env: Readonly<Record<string, string>> = {},
): { status: number; args: string[]; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'money-lobbying-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const calls = join(dir, 'calls.txt');
  const output = join(dir, 'github-output.txt');
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$@" >> "$STUB_CALLS"',
      ...lines.map((line) => `printf '%s\\n' '${line}'`),
      'exit "${STUB_EXIT:-0}"',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  const step = money.jobs.lobbying?.steps.find((s) => (s as { id?: string }).id === 'lobbying');
  if (step?.run === undefined) {
    throw new Error('no lobbying step');
  }
  // GitHub's default shell: bash -e, without pipefail unless the script sets it.
  const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', step.run], {
    env: { PATH: `${bin}:/usr/bin:/bin`, GITHUB_OUTPUT: output, STUB_CALLS: calls, ...env },
  });
  return {
    status: result.status ?? -1,
    args: existsSync(calls)
      ? readFileSync(calls, 'utf8')
          .split('\n')
          .filter((arg) => arg !== '')
      : [],
    output: existsSync(output) ? readFileSync(output, 'utf8') : '',
  };
}

describe('the money workflow', () => {
  it('gives own-spending a 180-minute timeout budget', () => {
    expect(money.jobs['own-spending']?.['timeout-minutes']).toBe(180);
  });

  it('the daily job runs money-lobbying --if-changed and builds the bundle only on changed=true', () => {
    expect(money.on.schedule.map((entry) => entry.cron)).toContain(LOBBYING_DAILY);
    const lobbying = money.jobs.lobbying;
    if (lobbying === undefined) throw new Error('no lobbying job');
    const daily = { schedule: LOBBYING_DAILY, name: 'schedule', command: '' };
    expect(holds(lobbying.if, daily)).toBe(true);
    expect(holds(lobbying.if, { ...daily, schedule: '37 11 * * *' })).toBe(false);
    expect(holds(lobbying.if, { ...daily, schedule: '37 10 * * 1' })).toBe(false);
    expect(holds(lobbying.if, { schedule: '', name: 'workflow_dispatch', command: '' })).toBe(
      false,
    );
    // The command's own changed= line reaches the step output, and the logger's lines do not.
    const changed = runLobbyingStep(['{"event":"cli.start"}', 'changed=true']);
    expect(changed.args).toEqual([
      '-s',
      'run',
      'pipeline',
      'money-lobbying',
      '--state',
      'all',
      '--if-changed',
    ]);
    expect(changed.output).toBe('changed=true\n');
    expect(runLobbyingStep(['changed=false']).output).toBe('changed=false\n');
    // A state that fails fails the step, and its changed= line still reaches the output.
    const failed = runLobbyingStep(['changed=true'], { STUB_EXIT: '1' });
    expect(failed.status).toBe(1);
    expect(failed.output).toBe('changed=true\n');
    // Every step that bundles or fetches exports waits for changed=true.
    const steps = lobbying.steps as { id?: string; if?: string; run?: string; uses?: string }[];
    const at = steps.findIndex((step) => step.id === 'lobbying');
    const after = steps.slice(at + 1);
    for (const step of after) {
      if (
        step.run?.includes('money-bundle') === true ||
        step.run?.includes('money-exports fetch') === true
      ) {
        expect(step.if).toBe("${{ !cancelled() && steps.lobbying.outputs.changed == 'true' }}");
      }
    }
    expect(after.some((step) => step.run?.includes('money-bundle') === true)).toBe(true);
    // The Monday job dispatches the resumable chain starting from conduits via hand-off, and the
    // chain's build phase runs money-build, money-categories --build, money-lobbying, then money-bundle.
    const weekly = runs(money as unknown as Workflow, 'weekly').join('\n');
    expect(weekly).toContain('next=conduits');
    const handOff = money.jobs['hand-off'];
    expect(handOff?.needs).toEqual(['dispatch', 'weekly']);
    const dispatchScript = runs(money as unknown as Workflow, 'dispatch').join('\n');
    const buildLine = dispatchScript.split('\n').find((line) => /^\s*build\)/.test(line)) ?? '';
    const buildIdx = buildLine.indexOf('p money-build');
    const categoriesIdx = buildLine.indexOf('p money-categories --build');
    const lobbyingIdx = buildLine.indexOf('p money-lobbying --state all');
    const bundleIdx = buildLine.indexOf('p money-bundle');
    expect(buildIdx).toBeGreaterThan(-1);
    expect(categoriesIdx).toBeGreaterThan(buildIdx);
    expect(lobbyingIdx).toBeGreaterThan(categoriesIdx);
    expect(bundleIdx).toBeGreaterThan(lobbyingIdx);
  });

  it('every state lobbying dataset is scheduled on the daily lobbying job', async () => {
    const rows = (await loadSources()).filter((entry) =>
      (LOBBYING_SOURCES as readonly string[]).includes(entry.id),
    );
    expect(rows.map((entry) => entry.id).sort()).toEqual([...LOBBYING_SOURCES].sort());
    for (const entry of rows) {
      expect(entry.schedule, entry.id).toEqual({
        workflow: 'pipeline-money.yml',
        job: 'lobbying',
        cron: LOBBYING_DAILY,
      });
    }
  });

  it('the daily categories job runs on its cron with a 300-minute timeout and 12 GB heap', () => {
    const CATEGORIES_DAILY = '07 13 * * *';
    expect(money.on.schedule.map((entry) => entry.cron)).toContain(CATEGORIES_DAILY);
    const categories = money.jobs.categories;
    if (categories === undefined) throw new Error('no categories job');
    expect(categories['timeout-minutes']).toBe(300);
    expect(categories.env?.NODE_OPTIONS).toBe('--max-old-space-size=12288');
    const daily = { schedule: CATEGORIES_DAILY, name: 'schedule', command: '' };
    expect(holds(categories.if, daily)).toBe(true);
    expect(holds(categories.if, { ...daily, schedule: LOBBYING_DAILY })).toBe(false);
    expect(holds(categories.if, { schedule: '', name: 'workflow_dispatch', command: '' })).toBe(
      false,
    );
    const commands = runs(money as unknown as Workflow, 'categories');
    expect(commands).toContain('pnpm run pipeline money-categories --increments');
    expect(commands).toContain('pnpm run pipeline money-categories --bulk --if-changed');
  });
});

/**
 * Runs a plan step's script in bash as the runner would, with `pnpm` replaced by a stub that
 * records its arguments and writes `plan` to its `--plan-out` path; `jq` is the system's.
 */
function runStatesPlanScript(script: string, env: Record<string, string>, plan: string) {
  const dir = mkdtempSync(join(tmpdir(), 'states-plan-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const calls = join(dir, 'calls.txt');
  const output = join(dir, 'github-output.txt');
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$@" >> "$STUB_CALLS"',
      'out=""; prev=""',
      'for arg in "$@"; do if [ "$prev" = "--plan-out" ]; then out="$arg"; fi; prev="$arg"; done',
      'printf \'%s\' "$STUB_PLAN" > "$out"',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
    env: {
      ...env,
      PATH: `${bin}:/usr/bin:/bin`,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: output,
      STUB_CALLS: calls,
      STUB_PLAN: plan,
    },
  });
  return {
    dir,
    args: readFileSync(calls, 'utf8').split('\n').slice(0, -1),
    output: readFileSync(output, 'utf8'),
  };
}

/** The governing-body discovery jobs: the weekly schedule, or a dispatch of the bodies command. */
const BODIES_TRIGGER = trigger(BODIES_CRON, 'bodies');

describe('the governing-body discovery jobs of pipeline-crawl.yml', () => {
  it('run on their weekly schedule or a dispatch of bodies, and on nothing else', () => {
    expect(job(crawl, 'bodies-plan').if).toBe(`${READY} && ${BODIES_TRIGGER}`);
    expect(job(crawl, 'bodies').if).toBe(
      `${READY} && ${BODIES_TRIGGER} && needs.bodies-plan.outputs.states != '[]'`,
    );
    expect(job(crawl, 'bodies').needs).toBe('bodies-plan');
    for (const id of ['bodies-plan', 'bodies']) {
      expect(admits(job(crawl, id).if, BODIES_CRON), id).toBe(true);
      expect(admits(job(crawl, id).if, '11 6 * * *'), id).toBe(false);
    }
    for (const id of ['plan', 'crawl', 'forms', 'browser-probe', 'collect-plan', 'collect']) {
      expect(admits(job(crawl, id).if, BODIES_CRON), id).toBe(false);
      expect(job(crawl, id).if, id).not.toContain("inputs.command == 'bodies'");
    }
  });

  it('the plan job lists the states with the states input only through env', () => {
    const plan = job(crawl, 'bodies-plan');
    expect(plan.container).toBeUndefined();
    expect(plan.env).toEqual(DATA_ENV);
    expect(plan.outputs).toEqual({ states: '${{ steps.plan.outputs.states }}' });
    expect(plan.steps.map((step) => step.uses ?? null)).toEqual([
      CHECKOUT,
      './.github/actions/setup',
      null,
    ]);
    const step = plan.steps[2];
    expect(step?.env).toEqual({ STATES: "${{ inputs.states || 'all' }}" });
    const script = step?.run ?? '';
    expect(script).not.toContain('${{');

    const planned = runStatesPlanScript(script, { STATES: 'all' }, '{"states":["CA","NC"]}');
    expect(planned.args).toEqual([
      'run',
      'pipeline',
      'bodies-discover',
      '--state',
      'all',
      '--plan-out',
      join(planned.dir, 'bodies-plan.json'),
    ]);
    expect(planned.output).toBe('states=["CA","NC"]\n');

    const hostile = 'NC"; touch "$RUNNER_TEMP/ran';
    const injected = runStatesPlanScript(script, { STATES: hostile }, '{"states":[]}');
    expect(injected.args[4]).toBe(hostile);
    expect(existsSync(join(injected.dir, 'ran'))).toBe(false);
  });

  it('the matrix discovers each state, at most 20 at once, in the Playwright container with the browser on', () => {
    const matrix = job(crawl, 'bodies');
    expect(matrix.strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.bodies-plan.outputs.states) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    expect(matrix.container).toBe(PLAYWRIGHT_IMAGE);
    expect(matrix.env).toEqual({ ...DATA_ENV, PIPELINE_BROWSER: '1' });
    expect(matrix.steps.map((step) => step.uses ?? null)).toEqual([
      CHECKOUT,
      './.github/actions/setup',
      null,
    ]);
    expect(matrix.steps[2]?.env).toEqual({ STATE: '${{ matrix.state }}' });
    expect(matrix.steps[2]?.run).toBe(
      'pnpm run pipeline bodies-discover --state "$STATE" --budget-minutes 330',
    );
  });
});

/**
 * The container step that gives the CourtListener readers their `bzip2`: the judges read of
 * local-bodies (courtlistener.ts) and the federal judges' disclosures of the US documents
 * (judicial-disclosures.ts).
 */
const BZIP2_INSTALL = 'apt-get update && apt-get install -y --no-install-recommends bzip2';
const LOCAL_BODIES_APT_INSTALL =
  'apt-get update && apt-get install -y --no-install-recommends bzip2 poppler-utils tesseract-ocr';
/** The calls that can reach a CourtListener bulk file. */
const BZIP2_READERS = [/pipeline local-bodies --state "\$STATE"/, /\bargs=\(records-documents /];

describe('the jobs that unpack CourtListener bulk files', () => {
  it('every container job that runs local-bodies or records-documents installs bzip2 before it', () => {
    const found: string[] = [];
    const contained: string[] = [];
    for (const file of readdirSync(join(repoRoot(), '.github', 'workflows'))) {
      if (!/^pipeline-.*\.yml$/.test(file)) continue;
      const flow = ConsumerWorkflowSchema.parse(parse(text(file)));
      for (const [id, entry] of Object.entries(flow.jobs)) {
        const steps = entry.steps ?? [];
        const reads = steps.findIndex((step) =>
          BZIP2_READERS.some((reader) => reader.test(step.run ?? '')),
        );
        if (reads === -1) continue;
        found.push(`${file} ${id}`);
        // On the runner the image has bzip2; the Playwright container does not.
        if (entry.container === undefined) continue;
        contained.push(`${file} ${id}`);
        const installs = steps.findIndex(
          (step) => step.run === BZIP2_INSTALL || step.run === LOCAL_BODIES_APT_INSTALL,
        );
        expect(installs, `${file} ${id}`).toBeGreaterThan(-1);
        expect(installs, `${file} ${id}`).toBeLessThan(reads);
      }
    }
    const readers = ['pipeline-local.yml local-bodies', 'pipeline-records.yml documents'];
    expect(found.sort()).toEqual(readers);
    // Both run in the container, the documents job for every scope (US among them).
    expect(contained.sort()).toEqual(readers);
  });
});

const GhWorkflowSchema = z.looseObject({
  jobs: z.record(
    z.string(),
    z.looseObject({
      container: z.unknown().optional(),
      steps: z
        .array(z.looseObject({ uses: z.string().optional(), run: z.string().optional() }))
        .optional(),
    }),
  ),
});

/** A shell line that runs the GitHub CLI: `gh` as a word with a sub-command. */
const GH_CALL = /(?<![\w./$-])gh\s+[a-z]/;
/** A step that installs the GitHub CLI from the image's apt sources. */
const GH_INSTALL = /\bapt-get install\b[^\n]*\sgh(\s|$)/m;

/** A step's shell text, the run steps of a local composite action included; comment lines dropped. */
function stepShell(step: { uses?: string | undefined; run?: string | undefined }): string {
  let script = step.run ?? '';
  if (step.uses?.startsWith('./.github/actions/') === true) {
    const action = z
      .looseObject({
        runs: z.looseObject({
          steps: z.array(z.looseObject({ run: z.string().optional() })).optional(),
        }),
      })
      .parse(parse(readFileSync(join(repoRoot(), step.uses, 'action.yml'), 'utf8')));
    script = (action.runs.steps ?? []).map((inner) => inner.run ?? '').join('\n');
  }
  return script
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

/**
 * The jobs of a workflow that run `gh`, and those of them that run it in a container without
 * installing it first: the runner image has the GitHub CLI, the Playwright container does not.
 */
function ghJobs(file: string, source: string): { calls: string[]; missing: string[] } {
  const calls: string[] = [];
  const missing: string[] = [];
  for (const [id, entry] of Object.entries(GhWorkflowSchema.parse(parse(source)).jobs)) {
    const shells = (entry.steps ?? []).map(stepShell);
    const call = shells.findIndex((script) => GH_CALL.test(script));
    if (call === -1) continue;
    calls.push(`${file} ${id}`);
    if (entry.container === undefined) continue;
    const install = shells.findIndex((script) => GH_INSTALL.test(script));
    if (install === -1 || install > call) {
      missing.push(`${file} ${id}`);
    }
  }
  return { calls, missing };
}

describe('the jobs that run the GitHub CLI', () => {
  it('every job that runs gh runs on the runner or installs gh in its container before it', () => {
    const calls: string[] = [];
    const missing: string[] = [];
    const files = readdirSync(join(repoRoot(), '.github', 'workflows'))
      .filter((file) => /\.ya?ml$/.test(file))
      .sort();
    for (const file of files) {
      const found = ghJobs(file, text(file));
      calls.push(...found.calls);
      missing.push(...found.missing);
    }
    expect(missing).toEqual([]);
    // The job that re-enables schedules and the Railway config jobs of both
    // environments, each on the runner.
    expect(calls).toEqual([
      'keepalive.yml enable',
      'railway-config.yml plan-staging',
      'railway-config.yml plan-production',
      'railway-config.yml apply-staging',
      'railway-config.yml apply-production',
    ]);
  });

  it('reads a container job that runs gh without installing it as missing gh', () => {
    const job = (container: string, steps: string): string =>
      `jobs:\n  one:\n    runs-on: ubuntu-24.04\n${container}    steps:\n${steps}`;
    const inContainer = `    container: ${PLAYWRIGHT_IMAGE}\n`;
    const dispatch =
      '      - run: gh workflow run pipeline-money.yml --ref "$GITHUB_REF_NAME" -f from="$NEXT"\n';
    const install =
      '      - run: apt-get update && apt-get install -y --no-install-recommends gh\n';
    expect(ghJobs('x.yml', job(inContainer, dispatch))).toEqual({
      calls: ['x.yml one'],
      missing: ['x.yml one'],
    });
    expect(ghJobs('x.yml', job(inContainer, `${dispatch}${install}`)).missing).toEqual([
      'x.yml one',
    ]);
    expect(ghJobs('x.yml', job(inContainer, `${install}${dispatch}`)).missing).toEqual([]);
    expect(ghJobs('x.yml', job('', dispatch))).toEqual({ calls: ['x.yml one'], missing: [] });
    // A comment or another word that holds gh is no call.
    expect(
      ghJobs(
        'x.yml',
        job(inContainer, '      - run: |\n          # fetched with gh api\n          echo high\n'),
      ).calls,
    ).toEqual([]);
  });
});

describe('pipeline-local.yml', () => {
  const local = workflow('pipeline-local.yml');

  it('runs daily at 03:17, snapshots rosters on Dec 31 at 23:17, and supports dispatch inputs', () => {
    expect(local.name).toBe('pipeline-local');
    expect(Object.keys(local.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    expect(local.on.schedule.map((entry) => entry.cron)).toEqual(['17 3 * * *', '17 23 31 12 *']);
    expect(local.on.workflow_dispatch.inputs).toEqual({
      command: {
        description: expect.any(String),
        type: 'choice',
        options: ['local-bodies', 'snapshot-rosters'],
        default: 'local-bodies',
      },
      period: { description: expect.any(String), type: 'string', default: '' },
      reuse_charters: {
        description: expect.any(String),
        type: 'choice',
        options: ['false', 'true'],
        default: 'false',
      },
      states: { description: expect.any(String), type: 'string', default: 'all' },
    });
    expect(local.permissions).toEqual({ contents: 'read' });
    expect(local.concurrency).toEqual({
      group: 'pipeline-local',
      'cancel-in-progress': false,
      queue: 'max',
    });
    expect(text('pipeline-local.yml')).not.toMatch(/upload-artifact|pull_request_target/);
  });

  it('has a plan job, a per-state matrix, and a year-end snapshot-rosters job on staging', () => {
    expect(Object.keys(local.jobs)).toEqual([
      'plan',
      'charters',
      'local-bodies',
      'snapshot-rosters',
    ]);
    for (const [id, entry] of Object.entries(local.jobs)) {
      expect(entry['runs-on'], id).toBe('ubuntu-24.04');
      expect(entry.environment, id).toBe('staging');
      expect(entry.if.startsWith(READY), id).toBe(true);
      expect(entry.steps[0]?.uses, id).toBe(CHECKOUT);
      expect(entry.steps[1]?.uses, id).toBe('./.github/actions/setup');
      for (const step of entry.steps.slice(2)) {
        expect(step.uses, id).toBeUndefined();
        expect(step.run ?? '', id).not.toContain('${{');
      }
    }
    expect(job(local, 'plan')['timeout-minutes']).toBe(15);
    expect(job(local, 'local-bodies')['timeout-minutes']).toBe(240);
    expect(job(local, 'snapshot-rosters')['timeout-minutes']).toBe(30);
    expect(job(local, 'plan').if).toBe(
      `${READY} && (github.event.schedule == '17 3 * * *' || (github.event_name == 'workflow_dispatch' && inputs.command != 'snapshot-rosters'))`,
    );
    expect(job(local, 'snapshot-rosters').if).toBe(
      `${READY} && (github.event.schedule == '17 23 31 12 *' || (github.event_name == 'workflow_dispatch' && inputs.command == 'snapshot-rosters'))`,
    );
    expect(admits(job(local, 'plan').if, '17 3 * * *')).toBe(true);
    expect(admits(job(local, 'plan').if, '17 23 31 12 *')).toBe(false);
    expect(admits(job(local, 'snapshot-rosters').if, '17 23 31 12 *')).toBe(true);
    expect(admits(job(local, 'snapshot-rosters').if, '17 3 * * *')).toBe(false);
    expect(job(local, 'snapshot-rosters').steps[2]?.env).toEqual({
      STATES: "${{ inputs.states || 'all' }}",
      PERIOD: "${{ inputs.period || '' }}",
    });
    expect(job(local, 'snapshot-rosters').steps[2]?.run).toContain(
      `period="\${PERIOD:-$(pnpm -s run engine:look-back last '17 23 31 12 *')}"`,
    );
    expect(job(local, 'snapshot-rosters').steps[2]?.run).toContain(
      'pnpm run pipeline snapshot-rosters --period "$period" --state "$STATES"',
    );
    expect(job(local, 'local-bodies').if).toBe(
      `${READY} && !cancelled() && needs.plan.result == 'success' && needs.plan.outputs.states != '[]'`,
    );
    expect(job(local, 'local-bodies').needs).toEqual(['plan', 'charters']);
    const pass = job(local, 'charters');
    expect(pass.if).toBe(
      `${READY} && needs.plan.outputs.corpus == 'true' && needs.plan.outputs.states != '[]'`,
    );
    expect(pass.needs).toBe('plan');
    expect(pass['timeout-minutes']).toBe(60);
    expect(pass.env).toEqual(DATA_ENV);
    expect(pass.strategy).toBeUndefined();
    expect(pass.steps[2]?.env).toEqual({
      STATES: "${{ join(fromJSON(needs.plan.outputs.states), ',') }}",
      CORPUS_LAW_KEY: '${{ secrets.CORPUS_KEY }}',
    });
    expect(pass.steps[2]?.run).toBe(
      'pnpm run pipeline local-bodies --state "$STATES" --charters-only',
    );
    expect(JSON.stringify(job(local, 'local-bodies'))).not.toContain('CORPUS');
    expect(JSON.stringify(pass)).not.toContain('NYC_LEGISTAR_TOKEN');
    // The daily schedule reaches both jobs (the legistar source is scheduled on the matrix).
    expect(admits(job(local, 'local-bodies').if, '17 3 * * *')).toBe(true);
  });

  it('the matrix runs one state per process at the width the plan sets, without failing fast (D-1016)', () => {
    const matrix = job(local, 'local-bodies');
    expect(matrix.strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.plan.outputs.states) }}' },
      'max-parallel': '${{ fromJSON(needs.plan.outputs.parallel) }}',
      'fail-fast': false,
    });
    expect(matrix.container).toBe(PLAYWRIGHT_IMAGE);
    // The matrix never gets the charter key, including on a failed serial pass.
    expect(matrix.env).toEqual({
      ...DATA_ENV,
      NODE_OPTIONS: '--max-old-space-size=12288',
      PIPELINE_BROWSER: '1',
    });
    expect(matrix.steps[2]?.run).toBe(LOCAL_BODIES_APT_INSTALL);
    expect(matrix.steps[3]?.env).toEqual({
      STATE: '${{ matrix.state }}',
      LEGISTAR_BUDGET: '${{ needs.plan.outputs.budget }}',
      NYC_LEGISTAR_TOKEN:
        "${{ github.ref == 'refs/heads/main' && matrix.state == 'NY' && secrets.NYC_LEGISTAR_TOKEN || '' }}",
    });
    expect(matrix.steps[3]?.run).toBe(
      'pnpm run pipeline local-bodies --state "$STATE" --legistar-budget "$LEGISTAR_BUDGET"',
    );
    expect(matrix.steps).toHaveLength(4);
    // The plan job holds no key and runs no browser.
    expect(job(local, 'plan').env).toEqual(DATA_ENV);
    expect(job(local, 'plan').container).toBeUndefined();
  });

  it('the plan lists the states and splits the 700 Legistar requests among them (D-770)', () => {
    const plan = job(local, 'plan');
    expect(plan.outputs).toEqual({
      states: '${{ steps.plan.outputs.states }}',
      budget: '${{ steps.plan.outputs.budget }}',
      parallel: '${{ steps.plan.outputs.parallel }}',
      corpus: '${{ steps.plan.outputs.corpus }}',
    });
    const step = plan.steps[2];
    // The plan sees whether the key is set, never the key.
    expect(step?.env).toEqual({
      STATES: "${{ inputs.states || 'all' }}",
      EVENT: '${{ github.event_name }}',
      REUSE_CHARTERS: "${{ inputs.reuse_charters || 'false' }}",
      CORPUS_KEY_SET: "${{ secrets.CORPUS_KEY != '' }}",
    });
    const script = step?.run ?? '';

    const three = runStatesPlanScript(script, { STATES: 'all' }, '{"states":["CA","TX","WA"]}');
    expect(three.args).toEqual([
      'run',
      'pipeline',
      'local-bodies',
      '--state',
      'all',
      '--plan-out',
      join(three.dir, 'local-plan.json'),
    ]);
    const NO_KEY = 'corpus=false\nparallel=12\n';
    expect(three.output).toBe(`states=["CA","TX","WA"]\nbudget=233\n${NO_KEY}`);
    // Together the shares never pass 700, and a single state keeps the whole budget.
    expect(runStatesPlanScript(script, { STATES: 'WA' }, '{"states":["WA"]}').output).toBe(
      `states=["WA"]\nbudget=700\n${NO_KEY}`,
    );
    const many = JSON.stringify({ states: Array.from({ length: 51 }, (_, i) => `S${String(i)}`) });
    expect(runStatesPlanScript(script, { STATES: 'all' }, many).output).toMatch(
      /budget=13\ncorpus=false\nparallel=12\n$/,
    );
    expect(runStatesPlanScript(script, { STATES: 'all' }, '{"states":[]}').output).toBe(
      `states=[]\nbudget=700\n${NO_KEY}`,
    );

    const hostile = 'WA"; touch "$RUNNER_TEMP/ran';
    const injected = runStatesPlanScript(script, { STATES: hostile }, '{"states":[]}');
    expect(injected.args[4]).toBe(hostile);
    expect(existsSync(join(injected.dir, 'ran'))).toBe(false);
  });

  it('keeps one writer of the Corpus Law ledger: serial with the key, and keyless on the Sunday schedule', () => {
    const script = job(local, 'plan').steps[2]?.run ?? '';
    // `date -u +%u` prints the weekday the stub is given (7 is Sunday, the weekly collect's day).
    const plan = (event: string, keySet: string, weekday: string): string => {
      const dir = mkdtempSync(join(tmpdir(), 'local-corpus-'));
      writeFileSync(join(dir, 'date'), `#!/usr/bin/env bash\nprintf '%s\\n' '${weekday}'\n`);
      chmodSync(join(dir, 'date'), 0o755);
      const prefixed = `export PATH="${dir}:$PATH"\n${script}`;
      return runStatesPlanScript(
        prefixed,
        { STATES: 'all', EVENT: event, CORPUS_KEY_SET: keySet },
        '{"states":["CA","WA"]}',
      )
        .output.split('\n')
        .filter((line) => line.startsWith('corpus=') || line.startsWith('parallel='))
        .join(' ');
    };
    expect(plan('schedule', 'true', '3')).toBe('corpus=true parallel=12');
    expect(plan('workflow_dispatch', 'true', '7')).toBe('corpus=true parallel=12');
    expect(plan('schedule', 'true', '7')).toBe('corpus=false parallel=12');
    expect(plan('schedule', 'false', '3')).toBe('corpus=false parallel=12');
    expect(plan('workflow_dispatch', '', '1')).toBe('corpus=false parallel=12');
  });

  it('uses twelve workers without a shared key for explicit replay or a confirmed quota pause', () => {
    const script = job(local, 'plan').steps[2]?.run ?? '';
    for (const [reuse, paused] of [
      ['true', false],
      ['false', true],
    ] as const) {
      const { output } = runStatesPlanScript(
        script,
        {
          STATES: 'FL,NC',
          EVENT: 'workflow_dispatch',
          CORPUS_KEY_SET: 'true',
          REUSE_CHARTERS: reuse,
        },
        JSON.stringify({ states: ['FL', 'NC'], corpusPaused: paused }),
      );
      expect(output).toContain('budget=350\ncorpus=false\nparallel=12');
    }
  });

  it('the Sunday that the plan keeps keyless is the day pipeline-crawl collects', () => {
    expect(crawl.on.schedule.map((entry) => entry.cron)).toContain('37 2 * * 0');
    expect(job(crawl, 'collect').if).toContain("github.event.schedule == '37 2 * * 0'");
  });
});

describe('pipeline-crawl-registered.yml', () => {
  const registered = workflow('pipeline-crawl-registered.yml');

  it('runs daily at 23:17 before daily local in its own queued concurrency group', () => {
    expect(registered.name).toBe('pipeline-crawl-registered');
    expect(Object.keys(registered.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    expect(registered.on.schedule.map((entry) => entry.cron)).toEqual(['17 23 * * *']);
    expect(registered.on.workflow_dispatch.inputs).toEqual({
      states: { description: expect.any(String), type: 'string', default: 'all' },
      crawl_minutes: { description: expect.any(String), type: 'string', default: '45' },
    });
    expect(registered.permissions).toEqual({ contents: 'read' });
    expect(registered.concurrency).toEqual({
      group: 'pipeline-crawl-registered',
      'cancel-in-progress': false,
      queue: 'max',
    });
    expect(text('pipeline-crawl-registered.yml')).not.toMatch(
      /upload-artifact|pull_request_target|ANTHROPIC|AI_BUDGET_USD|FEC_API_KEY/,
    );
  });

  it('plans all states and runs registered-scope crawl in the shared per-state crawl group', () => {
    expect(Object.keys(registered.jobs)).toEqual(['plan', 'crawl']);
    for (const [id, entry] of Object.entries(registered.jobs)) {
      expect(entry['runs-on'], id).toBe('ubuntu-24.04');
      expect(entry.environment, id).toBe('staging');
      expect(entry.if.startsWith(READY), id).toBe(true);
      expect(entry.steps[0]?.uses, id).toBe(CHECKOUT);
      expect(entry.steps[1]?.uses, id).toBe('./.github/actions/setup');
      for (const step of entry.steps.slice(2)) {
        expect(step.uses, id).toBeUndefined();
        expect(step.run ?? '', id).not.toContain('${{');
      }
    }
    const plan = job(registered, 'plan');
    expect(plan['timeout-minutes']).toBe(15);
    expect(plan.env).toEqual(DATA_ENV);
    expect(plan.outputs).toEqual({ states: '${{ steps.plan.outputs.states }}' });
    expect(plan.steps[2]?.env).toEqual({
      STATES: "${{ inputs.states || 'all' }}",
      CRAWL_MINUTES: "${{ inputs.crawl_minutes || '45' }}",
    });
    const planned = runStatesPlanScript(
      plan.steps[2]?.run ?? '',
      { STATES: 'all', CRAWL_MINUTES: '45' },
      '{"states":["FL","TX"]}',
    );
    expect(planned.args).toEqual([
      'run',
      'pipeline',
      'crawl',
      '--state',
      'all',
      '--crawl-scope',
      'registered',
      '--budget-minutes',
      '45',
      '--plan-out',
      join(planned.dir, 'plan.json'),
    ]);
    expect(planned.output).toBe('states=["FL","TX"]\n');

    const matrix = job(registered, 'crawl');
    expect(matrix.needs).toBe('plan');
    expect(matrix['timeout-minutes']).toBe(360);
    expect(matrix.container).toBe(PLAYWRIGHT_IMAGE);
    expect(matrix.env).toEqual({ ...DATA_ENV, PIPELINE_BROWSER: '1' });
    expect(matrix.strategy).toEqual({
      matrix: { state: '${{ fromJSON(needs.plan.outputs.states) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    expect(matrix.concurrency).toEqual({
      group: 'pipeline-crawl-state-${{ matrix.state }}',
      'cancel-in-progress': false,
      queue: 'max',
    });
    expect(matrix.steps[2]?.env).toEqual({
      STATE: '${{ matrix.state }}',
      CRAWL_MINUTES: "${{ inputs.crawl_minutes || '45' }}",
    });
    expect(matrix.steps[2]?.run).toBe(
      'pnpm run pipeline crawl --state "$STATE" --budget-minutes "$CRAWL_MINUTES" --crawl-scope registered',
    );
  });
});

describe('pipeline-crawl-daily.yml', () => {
  const daily = workflow('pipeline-crawl-daily.yml');

  it('orders planned shards longest first by estimated_minutes and keeps plan order on ties', () => {
    const plan = job(daily, 'plan');
    expect(plan.outputs).toEqual({ shards: '${{ steps.plan.outputs.shards }}' });
    const step = plan.steps.find((entry) => entry.id === 'plan');
    expect(step?.env).toEqual({ STATES: "${{ inputs.states || 'all' }}" });
    const script = step?.run ?? '';
    expect(script).not.toContain('${{');

    const mixed = runStatesPlanScript(
      script,
      { STATES: 'all' },
      JSON.stringify({
        shards: [
          { key: 'AK-0', estimated_minutes: 0 },
          { key: 'AL-0', estimated_minutes: 15 },
          { key: 'CA-0', estimated_minutes: 85 },
          { key: 'FL-0', estimated_minutes: 45 },
          { key: 'NC-0', estimated_minutes: 15 },
          { key: 'TX-0', estimated_minutes: 134 },
          { key: 'TX-1', estimated_minutes: 85 },
          { key: 'WY-0', estimated_minutes: 5 },
        ],
      }),
    );
    try {
      expect(mixed.args).toEqual([
        'run',
        'pipeline',
        'crawl-daily',
        '--plan-out',
        join(mixed.dir, 'plan.json'),
        '--states',
        'all',
      ]);
      expect(mixed.output).toBe(
        'shards=["TX-0","CA-0","TX-1","FL-0","AL-0","NC-0","WY-0","AK-0"]\n',
      );
    } finally {
      rmSync(mixed.dir, { recursive: true, force: true });
    }

    const fallback = runStatesPlanScript(
      script,
      { STATES: 'AK,CA,TX' },
      JSON.stringify({
        shards: [{ key: 'AK-0' }, { key: 'CA-0', estimated_minutes: null }, { key: 'TX-0' }],
      }),
    );
    try {
      expect(fallback.output).toBe('shards=["AK-0","CA-0","TX-0"]\n');
    } finally {
      rmSync(fallback.dir, { recursive: true, force: true });
    }

    const empty = runStatesPlanScript(script, { STATES: 'all' }, JSON.stringify({ shards: [] }));
    try {
      expect(empty.output).toBe('shards=[]\n');
    } finally {
      rmSync(empty.dir, { recursive: true, force: true });
    }

    const hostile = 'NC"; touch "$RUNNER_TEMP/ran';
    const injected = runStatesPlanScript(
      script,
      { STATES: hostile },
      JSON.stringify({ shards: [] }),
    );
    try {
      expect(injected.args[6]).toBe(hostile);
      expect(existsSync(join(injected.dir, 'ran'))).toBe(false);
    } finally {
      rmSync(injected.dir, { recursive: true, force: true });
    }

    expect(job(daily, 'crawl').strategy).toEqual({
      matrix: { shard: '${{ fromJSON(needs.plan.outputs.shards) }}' },
      'max-parallel': 20,
      'fail-fast': false,
    });
    expect(job(daily, 'crawl')['timeout-minutes']).toBe(150);
  });

  it('reground runs daily law watch plus Missouri and Minnesota filing notice collectors', () => {
    expect(runs(daily, 'reground')).toEqual([
      'pnpm run pipeline templates-reground --state all --since "$(pnpm -s run engine:look-back since 1)"',
      'pnpm run pipeline law-watch',
      'pnpm run pipeline mo-filing-notices',
      'pnpm run pipeline mn-filing-notices',
    ]);
  });
});

describe('pipeline-exa-pilot.yml', () => {
  const DispatchWorkflowSchema = z.looseObject({
    name: z.string(),
    on: z.strictObject({
      workflow_dispatch: z.strictObject({
        inputs: z.record(
          z.string(),
          z.looseObject({
            type: z.string(),
            default: z.union([z.string(), z.boolean()]),
            options: z.array(z.string()).optional(),
          }),
        ),
      }),
    }),
    permissions: z.unknown(),
    concurrency: z.unknown(),
    jobs: z.record(z.string(), JobSchema),
  });

  const exaPilot = DispatchWorkflowSchema.parse(parse(text('pipeline-exa-pilot.yml')));

  it('is dispatch-only, defaults to dry-run, pins actions, uses staging env, and uploads no artifact', () => {
    expect(exaPilot.name).toBe('pipeline-exa-pilot');
    expect(Object.keys(exaPilot.on)).toEqual(['workflow_dispatch']);
    expect(exaPilot.permissions).toEqual({ contents: 'read' });
    expect(exaPilot.concurrency).toEqual({
      group: 'pipeline-exa',
      'cancel-in-progress': false,
    });

    const inputs = exaPilot.on.workflow_dispatch.inputs;
    expect(inputs.mode).toMatchObject({
      type: 'choice',
      options: ['dry-run', 'live'],
      default: 'dry-run',
    });
    expect(inputs.max_requests).toMatchObject({ type: 'string', default: '100' });
    expect(inputs.max_dollars).toMatchObject({ type: 'string', default: '0.75' });
    expect(inputs.gap_classes).toMatchObject({ type: 'string', default: 'all' });
    expect(inputs.states).toMatchObject({ type: 'string', default: 'all' });
    expect(inputs.verify_live).toMatchObject({ type: 'boolean', default: true });

    expect(Object.keys(exaPilot.jobs)).toEqual(['pilot']);
    const pilot = exaPilot.jobs.pilot;
    expect(pilot).toBeDefined();
    expect(pilot?.['runs-on']).toBe('ubuntu-24.04');
    expect(pilot?.environment).toBe('staging');
    expect(pilot?.if).toBe(READY);
    expect(pilot?.['timeout-minutes']).toBe(45);
    expect(pilot?.env).toMatchObject({
      PIPELINE_HOST_DAILY_CAP: '0',
      EXA_API_KEY: '${{ secrets.EXA_API_KEY }}',
      DATA_BUCKET: '${{ vars.DATA_BUCKET }}',
    });

    const runStep = pilot?.steps.find((s) => s.run !== undefined);
    expect(runStep?.run).toContain('exa-pilot');
    expect(runStep?.run).not.toContain('${{');
    expect(runStep?.env).toMatchObject({
      MODE: '${{ inputs.mode }}',
      MAX_REQUESTS: '${{ inputs.max_requests }}',
      MAX_DOLLARS: '${{ inputs.max_dollars }}',
      GAP_CLASSES: '${{ inputs.gap_classes }}',
      STATES: '${{ inputs.states }}',
      VERIFY_LIVE: '${{ inputs.verify_live }}',
    });
    expect(text('pipeline-exa-pilot.yml')).not.toContain('upload-artifact');
  });
});

describe('keepalive.yml safety pause protection', () => {
  it('only re-enables unpaused workflows disabled by inactivity and skips paused or manually disabled workflows', () => {
    const keepaliveRaw = text('keepalive.yml');
    const parsed = parse(keepaliveRaw) as {
      jobs: { enable: { steps: { run?: string; env?: Record<string, string> }[] } };
    };
    const step = parsed.jobs.enable.steps.find((s) => typeof s.run === 'string');
    expect(step?.run).toBeDefined();
    expect(step?.env?.PAUSE_REGISTRY).toBe('data/workflow-pauses.yaml');

    const dir = mkdtempSync(join(tmpdir(), 'keepalive-test-'));
    try {
      const wfDir = join(dir, '.github', 'workflows');
      const dataDir = join(dir, 'data');
      const binDir = join(dir, 'bin');
      mkdirSync(wfDir, { recursive: true });
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(binDir, { recursive: true });

      const stubWorkflow = (name: string) =>
        `name: ${name}\non:\n  schedule:\n    - cron: '17 3 * * *'\n`;
      writeFileSync(join(wfDir, 'pipeline-paused.yml'), stubWorkflow('pipeline-paused'));
      writeFileSync(join(wfDir, 'pipeline-manual.yml'), stubWorkflow('pipeline-manual'));
      writeFileSync(join(wfDir, 'pipeline-inactive.yml'), stubWorkflow('pipeline-inactive'));
      writeFileSync(join(wfDir, 'pipeline-active.yml'), stubWorkflow('pipeline-active'));

      writeFileSync(
        join(dataDir, 'workflow-pauses.yaml'),
        [
          'version: 1',
          'paused:',
          '  - workflow: pipeline-paused.yml',
          '    reason: Deliberate safety pause during testing.',
          '    paused_by: rolldavid',
          "    paused_on: '2026-12-30'",
          '',
        ].join('\n'),
      );

      const enabledLog = join(dir, 'enabled.txt');
      writeFileSync(
        join(binDir, 'gh'),
        [
          '#!/usr/bin/env bash',
          'set -euo pipefail',
          'if [ "$1" = "api" ]; then',
          '  case "$2" in',
          '    */pipeline-paused.yml) echo "disabled_inactivity" ;;',
          '    */pipeline-manual.yml) echo "disabled_manually" ;;',
          '    */pipeline-inactive.yml) echo "disabled_inactivity" ;;',
          '    */pipeline-active.yml) echo "active" ;;',
          '    *) echo "missing" ;;',
          '  esac',
          'elif [ "$1" = "workflow" ] && [ "$2" = "enable" ]; then',
          '  echo "$3" >> "$STUB_ENABLED"',
          'fi',
          '',
        ].join('\n'),
      );
      chmodSync(join(binDir, 'gh'), 0o755);

      const stdout = execFileSync('bash', ['-c', step?.run ?? ''], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          PATH: `${binDir}:/usr/bin:/bin`,
          GITHUB_REPOSITORY: 'example/repo',
          PAUSE_REGISTRY: 'data/workflow-pauses.yaml',
          STUB_ENABLED: enabledLog,
        },
      });

      const enabled = existsSync(enabledLog)
        ? readFileSync(enabledLog, 'utf8').trim().split('\n').filter(Boolean)
        : [];
      // Only pipeline-inactive.yml is re-enabled; paused, manual, and active are untouched.
      expect(enabled).toEqual(['pipeline-inactive.yml']);
      expect(stdout).toContain('Skipping deliberately paused workflow: pipeline-paused.yml');
      expect(stdout).toContain(
        'Skipping manually disabled workflow (not inactivity): pipeline-manual.yml',
      );
      expect(stdout).toContain('Re-enabling inactive workflow: pipeline-inactive.yml');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
