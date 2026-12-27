import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from './lib/repo-root.ts';
import { PRODUCTION_GITHUB_VALUES, readyVariable } from './railway-bootstrap.ts';

const WORKFLOW = '.github/workflows/railway-config.yml';
const PLAN_COMMAND = 'pnpm exec railway config plan --out railway-plan.json';

type YamlMap = Record<string, unknown>;

function isMap(value: unknown): value is YamlMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asMap(value: unknown, what: string): YamlMap {
  if (!isMap(value)) {
    throw new Error(`${what} is not a map`);
  }
  return value;
}

function workflow(): YamlMap {
  return asMap(parse(readFileSync(join(repoRoot(), WORKFLOW), 'utf8')) as unknown, WORKFLOW);
}

function jobSteps(job: unknown): YamlMap[] {
  const steps = isMap(job) ? job.steps : undefined;
  return Array.isArray(steps) ? steps.filter(isMap) : [];
}

function allSteps(): YamlMap[] {
  return Object.values(asMap(workflow().jobs, 'jobs')).flatMap(jobSteps);
}

function usesAction(step: YamlMap, action: string): boolean {
  return typeof step.uses === 'string' && step.uses.startsWith(`${action}@`);
}

function withInputs(step: YamlMap): YamlMap {
  return isMap(step.with) ? step.with : {};
}

function envOf(step: YamlMap): YamlMap {
  return isMap(step.env) ? step.env : {};
}

describe('railway-config workflow', () => {
  it('applies the reviewed plan with the pinned CLI and hands no token to an action', () => {
    expect(allSteps().filter((step) => usesAction(step, 'railwayapp/config'))).toEqual([]);
    const steps = jobSteps(asMap(workflow().jobs, 'jobs')['apply-staging']);
    const download = steps.findIndex((step) => step.name === 'Download the reviewed plan');
    const apply = steps.findIndex(
      (step) => step.run === 'pnpm exec railway config apply --plan railway-plan.json --yes',
    );
    expect(download).toBeGreaterThan(-1);
    expect(apply).toBeGreaterThan(download);
    expect(envOf(steps[apply] ?? {}).RAILWAY_TOKEN).toMatch(
      /^\$\{\{\s*secrets\.RAILWAY_TOKEN_STAGING\s*\}\}$/,
    );
    expect(String(steps[download]?.run)).toContain('railway-plan-staging');
    // A commit with no merged pull request skips the apply instead of failing the push.
    expect(steps[download]?.id).toBe('reviewed');
    expect(String(steps[download]?.run)).toContain('found=false');
    expect(String(steps[apply]?.if)).toBe("steps.reviewed.outputs.found == 'true'");
    // A step that is given a secret runs a command of this repository, never an action.
    for (const step of allSteps()) {
      if (JSON.stringify({ with: step.with, env: step.env }).includes('secrets.')) {
        expect(step.uses, String(step.name)).toBeUndefined();
      }
    }
  });

  it('plans the pull request with the pinned CLI and uploads the plan for the apply job', () => {
    const steps = jobSteps(asMap(workflow().jobs, 'jobs')['plan-staging']);
    const plan = steps.filter(
      (step) => typeof step.run === 'string' && step.run.includes(PLAN_COMMAND),
    );
    expect(plan).toHaveLength(1);
    expect(envOf(plan[0] ?? {}).RAILWAY_TOKEN).toMatch(
      /^\$\{\{\s*secrets\.RAILWAY_TOKEN_STAGING\s*\}\}$/,
    );
    const uploads = steps.filter((step) => usesAction(step, 'actions/upload-artifact'));
    expect(uploads).toHaveLength(1);
    const upload = withInputs(uploads[0] ?? {});
    expect(upload.name).toBe('railway-plan-staging');
    expect(upload.path).toBe('railway-plan.json');
    expect(upload['if-no-files-found']).toBe('error');
    expect(steps.indexOf(plan[0] ?? {})).toBeLessThan(steps.indexOf(uploads[0] ?? {}));
  });

  it('passes no flag that prints values or allows a destructive change on any run line', () => {
    const runLines = allSteps().flatMap((step) =>
      typeof step.run === 'string' ? step.run.split('\n') : [],
    );
    const planRunSteps = jobSteps(asMap(workflow().jobs, 'jobs')['plan-staging']).filter(
      (step) => typeof step.run === 'string',
    );
    expect(planRunSteps.length).toBeGreaterThan(0);
    for (const line of runLines) {
      expect(line).not.toContain('--show-values');
      expect(line).not.toContain('--confirm-destructive');
    }
  });

  it('passes event values to the plan comment through env, not into the script', () => {
    const steps = jobSteps(asMap(workflow().jobs, 'jobs')['plan-staging']);
    for (const step of steps) {
      if (typeof step.run === 'string') {
        expect(step.run).not.toContain('${{');
      }
    }
  });
});

const DRIFT = '.github/workflows/railway-drift.yml';
const WORKFLOWS = [WORKFLOW, DRIFT] as const;
const PLAN_STAGING_IF =
  "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && vars.RAILWAY_STAGING_READY == 'true'";
const PLAN_PRODUCTION_IF =
  "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && vars.RAILWAY_PRODUCTION_READY == 'true'";
const APPLY_PRODUCTION_IF =
  "github.event_name == 'push' && vars.RAILWAY_PRODUCTION_READY == 'true'";
const STAGING_TOKEN = '${{ secrets.RAILWAY_TOKEN_STAGING }}';
const PRODUCTION_TOKEN = '${{ secrets.RAILWAY_TOKEN_PRODUCTION }}';

function text(file: string): string {
  return readFileSync(join(repoRoot(), file), 'utf8');
}

function jobsOf(file: string): YamlMap {
  return asMap(asMap(parse(text(file)) as unknown, file).jobs, `${file} jobs`);
}

function job(file: string, name: string): YamlMap {
  return asMap(jobsOf(file)[name], `${file} ${name}`);
}

/** A staging value as production carries it: only the environment's names change. */
function asProduction(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value)
      .replaceAll('<!-- railway-config-plan -->', '<!-- railway-config-plan-production -->')
      .replaceAll('railway-plan-staging', 'railway-plan-production')
      .replaceAll('Railway config plan: staging', 'Railway config plan: production')
      .replaceAll('RAILWAY_TOKEN_STAGING', 'RAILWAY_TOKEN_PRODUCTION'),
  ) as unknown;
}

function uploadedArtifact(name: string): unknown {
  const upload = jobSteps(job(WORKFLOW, name)).find((step) =>
    usesAction(step, 'actions/upload-artifact'),
  );
  return withInputs(upload ?? {}).name;
}

function downloadScript(name: string): string {
  return String(jobSteps(job(WORKFLOW, name)).find((step) => step.id === 'reviewed')?.run);
}

describe('the production jobs', () => {
  it('railway-config plans production after staging', () => {
    const staging = job(WORKFLOW, 'plan-staging');
    const production = job(WORKFLOW, 'plan-production');
    expect(production.needs).toBe('plan-staging');
    expect(production.environment).toBe('production');
    expect(production['runs-on']).toBe('ubuntu-24.04');
    expect(production['timeout-minutes']).toBe(15);
    expect(production.permissions).toEqual({ contents: 'read', 'pull-requests': 'write' });
    expect(production.if).toBe(PLAN_PRODUCTION_IF);
    expect(staging.if).toBe(PLAN_STAGING_IF);
    const steps = jobSteps(production);
    expect(steps.map((step) => step.uses)).toEqual(jobSteps(staging).map((step) => step.uses));
    expect(steps.flatMap((step) => (typeof step.uses === 'string' ? [step.uses] : []))).toEqual([
      'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      './.github/actions/setup',
      'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9',
    ]);
    const plan = steps.find((step) => step.name === 'Plan');
    expect(envOf(plan ?? {}).RAILWAY_TOKEN).toBe(PRODUCTION_TOKEN);
    expect(String(plan?.run)).toContain(PLAN_COMMAND);
    expect(uploadedArtifact('plan-production')).toBe('railway-plan-production');
    // Every step is staging's with only the environment's names changed.
    expect(steps).toEqual(asProduction(jobSteps(staging)));
  });

  it('railway-config applies production after staging', () => {
    const staging = job(WORKFLOW, 'apply-staging');
    const production = job(WORKFLOW, 'apply-production');
    expect(production.needs).toBe('apply-staging');
    expect(production.if).toBe(APPLY_PRODUCTION_IF);
    expect(production.environment).toBe('production');
    expect(production['runs-on']).toBe('ubuntu-24.04');
    expect(production['timeout-minutes']).toBe(20);
    expect(production.permissions).toEqual({
      contents: 'read',
      actions: 'read',
      'pull-requests': 'read',
    });
    const steps = jobSteps(production);
    expect(steps).toEqual(asProduction(jobSteps(staging)));
    const apply = steps.find((step) => step.name === 'Apply the reviewed plan');
    expect(apply?.run).toBe('pnpm exec railway config apply --plan railway-plan.json --yes');
    expect(envOf(apply ?? {}).RAILWAY_TOKEN).toBe(PRODUCTION_TOKEN);
    expect(downloadScript('apply-production')).toContain('name=railway-plan-production&');
  });

  it('each environment pins one plan for its own apply', () => {
    expect(uploadedArtifact('plan-staging')).toBe('railway-plan-staging');
    expect(downloadScript('apply-staging')).toContain('railway-plan-staging');
    expect(downloadScript('apply-staging')).not.toContain('railway-plan-production');
    expect(uploadedArtifact('plan-production')).toBe('railway-plan-production');
    expect(downloadScript('apply-production')).toContain('railway-plan-production');
    expect(downloadScript('apply-production')).not.toContain('railway-plan-staging');
    expect(uploadedArtifact('plan-staging')).not.toBe(uploadedArtifact('plan-production'));
  });

  it('a production job reads only the production token', () => {
    const both: string[] = [];
    for (const file of WORKFLOWS) {
      for (const [name, value] of Object.entries(jobsOf(file))) {
        const body = JSON.stringify(value);
        const environment = asMap(value, name).environment;
        if (body.includes('RAILWAY_TOKEN_STAGING') && body.includes('RAILWAY_TOKEN_PRODUCTION')) {
          both.push(`${file} ${name}`);
        }
        if (environment === 'production') {
          expect(body, name).toContain('RAILWAY_TOKEN_PRODUCTION');
          expect(body, name).not.toContain('RAILWAY_TOKEN_STAGING');
        } else if (environment === 'staging') {
          expect(body, name).toContain('RAILWAY_TOKEN_STAGING');
          expect(body, name).not.toContain('RAILWAY_TOKEN_PRODUCTION');
        } else {
          expect(`${file} ${name}`).toBe(`${WORKFLOW} dispatch`);
          expect(environment).toBe('${{ inputs.environment }}');
        }
      }
    }
    expect(both).toEqual([`${WORKFLOW} dispatch`]);
  });

  it('every environment job waits for its environment', () => {
    for (const file of WORKFLOWS) {
      for (const [name, value] of Object.entries(jobsOf(file))) {
        if (name === 'dispatch') {
          continue;
        }
        const entry = asMap(value, name);
        const condition = String(entry.if);
        if (entry.environment === 'staging') {
          expect(condition, name).toContain("vars.RAILWAY_STAGING_READY == 'true'");
          expect(condition, name).not.toContain('RAILWAY_PRODUCTION_READY');
        } else {
          expect(entry.environment, name).toBe('production');
          expect(condition, name).toContain("vars.RAILWAY_PRODUCTION_READY == 'true'");
          expect(condition, name).not.toContain('RAILWAY_STAGING_READY');
          // A skipped staging job skips the production job after it; nothing overrides that.
          expect(condition, name).not.toMatch(/always\(\)|cancelled\(\)/);
        }
      }
    }
  });

  it('fork pull requests never plan', () => {
    for (const name of ['plan-staging', 'plan-production']) {
      expect(String(job(WORKFLOW, name).if), name).toContain(
        'github.event.pull_request.head.repo.full_name == github.repository',
      );
    }
  });

  it('no job applies destructively or prints values', () => {
    // Every value of the file, comments aside: the apply jobs' comment names the flag they omit.
    for (const file of WORKFLOWS) {
      const values = JSON.stringify(parse(text(file)));
      expect(values, file).not.toContain('--confirm-destructive');
      expect(values, file).not.toContain('--show-values');
    }
  });

  it('railway-drift checks production on its own', () => {
    const drift = asMap(parse(text(DRIFT)) as unknown, DRIFT);
    const staging = job(DRIFT, 'drift-staging');
    const production = job(DRIFT, 'drift-production');
    expect(production.if).toBe("vars.RAILWAY_PRODUCTION_READY == 'true'");
    expect(production.environment).toBe('production');
    expect(production['runs-on']).toBe('ubuntu-24.04');
    expect(production['timeout-minutes']).toBe(15);
    expect(production.needs).toBeUndefined();
    const steps = jobSteps(production);
    expect(steps.map((step) => step.uses)).toEqual(jobSteps(staging).map((step) => step.uses));
    const runs = steps.filter((step) => typeof step.run === 'string');
    expect(runs.map((step) => step.run)).toEqual([
      'pnpm exec railway config plan --detailed-exit-code',
    ]);
    expect(envOf(runs[0] ?? {}).RAILWAY_TOKEN).toBe(PRODUCTION_TOKEN);
    expect(envOf(jobSteps(staging).at(-1) ?? {}).RAILWAY_TOKEN).toBe(STAGING_TOKEN);
    const on = asMap(drift.on, 'on');
    const schedule = Array.isArray(on.schedule) ? (on.schedule as unknown[]) : [];
    expect(asMap(schedule[0], 'schedule').cron).toBe('19 7 * * 1');
    expect('workflow_dispatch' in on).toBe(true);
    const concurrency = asMap(drift.concurrency, 'concurrency');
    expect(concurrency.group).toBe('railway-drift');
    expect(concurrency['cancel-in-progress']).toBe(false);
  });

  it('the committed workflows carry no plan marker', () => {
    for (const file of WORKFLOWS) {
      expect(text(file), file).not.toMatch(/#\s*M\d/);
    }
  });
});

const WORKFLOW_FOLDER = '.github/workflows';

/** Read by a job that can run in the `production` Environment, and set by no production bootstrap run. */
const SET_ELSEWHERE = [
  'secrets.EXPO_TOKEN', // The owner sets it by hand in both Environments.
  'secrets.RAILWAY_TOKEN_STAGING', // The dispatch jobs pick the token of the environment they are given.
  'vars.RAILWAY_STAGING_READY', // A repository variable, set by staging's own bootstrap run.
];

/** The `vars.X` and `secrets.X` of every job whose Environment is, or can be, `production`. */
function productionReads(): string[] {
  const names = new Set<string>();
  for (const file of readdirSync(join(repoRoot(), WORKFLOW_FOLDER))) {
    if (!/\.ya?ml$/.test(file)) {
      continue;
    }
    const path = `${WORKFLOW_FOLDER}/${file}`;
    const shared = JSON.stringify(asMap(parse(text(path)) as unknown, path).env ?? {});
    for (const [name, value] of Object.entries(jobsOf(path))) {
      const entry = asMap(value, name);
      const environment = isMap(entry.environment) ? entry.environment.name : entry.environment;
      if (environment === undefined || environment === 'staging') {
        continue;
      }
      for (const match of (shared + JSON.stringify(entry)).matchAll(/\b(?:vars|secrets)\.\w+/g)) {
        names.add(match[0]);
      }
    }
  }
  return [...names].sort();
}

describe('the values of the production Environment', () => {
  it('every value a production job reads is set by the bootstrap or listed as set elsewhere', () => {
    const written = new Set([
      ...PRODUCTION_GITHUB_VALUES.secrets.map((name) => `secrets.${name}`),
      ...PRODUCTION_GITHUB_VALUES.variables.map((name) => `vars.${name}`),
      `vars.${readyVariable('production')}`,
    ]);
    const reads = productionReads();
    expect(reads.filter((name) => !written.has(name))).toEqual(SET_ELSEWHERE);
    // The bootstrap writes nothing there that no job reads.
    expect([...written].filter((name) => !reads.includes(name))).toEqual([]);
  });
});
