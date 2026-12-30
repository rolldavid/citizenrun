import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from './lib/repo-root.ts';

type YamlMap = Record<string, unknown>;

const WORKFLOWS = join(repoRoot(), '.github/workflows');
const BOTH = ['uptime', 'keepalive'] as const;

function isMap(value: unknown): value is YamlMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asMap(value: unknown, what: string): YamlMap {
  if (!isMap(value)) {
    throw new Error(`${what} is not a map`);
  }
  return value;
}

function read(file: string): { text: string; workflow: YamlMap } {
  const text = readFileSync(join(WORKFLOWS, file), 'utf8');
  return { text, workflow: asMap(parse(text) as unknown, file) };
}

function triggers(file: string): YamlMap {
  return asMap(read(file).workflow.on, `${file} on`);
}

function jobsOf(file: string): YamlMap {
  return asMap(read(file).workflow.jobs, `${file} jobs`);
}

function jobOf(file: string, id: string): YamlMap {
  return asMap(jobsOf(file)[id], `${file} ${id}`);
}

function stepsOf(job: unknown): YamlMap[] {
  const steps = isMap(job) ? job.steps : undefined;
  return Array.isArray(steps) ? steps.filter(isMap) : [];
}

/** The one step of a job that runs a script. */
function runStep(job: YamlMap): { step: YamlMap; run: string } {
  const [step, ...others] = stepsOf(job).filter((item) => typeof item.run === 'string');
  if (step === undefined || others.length > 0) {
    throw new Error('the job does not have exactly one run step');
  }
  return { step, run: String(step.run) };
}

describe('uptime and keepalive workflows', () => {
  it('uptime runs every ten minutes off the hour, by hand too, never on push', () => {
    const on = triggers('uptime.yml');
    expect(on.schedule).toEqual([{ cron: '3-59/10 * * * *' }]);
    expect(on).toHaveProperty('workflow_dispatch');
    expect(on).not.toHaveProperty('push');
    expect(on).not.toHaveProperty('pull_request');
  });

  it('uptime probes only once production exists', () => {
    const probe = jobOf('uptime.yml', 'probe');
    expect(probe.if).toBe("vars.RAILWAY_PRODUCTION_READY == 'true'");
    expect(probe).not.toHaveProperty('environment');
    expect(probe['timeout-minutes']).toBe(5);
    expect(probe['runs-on']).toBe('ubuntu-24.04');
  });

  it('uptime retries three times and fails on a stale worker', () => {
    const { run } = runStep(jobOf('uptime.yml', 'probe'));
    for (const part of [
      'for attempt in 1 2 3;',
      'sleep 30',
      '--max-time 20',
      'https://${host}/readyz',
      `jq -e '.db == "ok" and .worker == "ok"'`,
      "jq -r '.variants.production.host' brand.json",
    ]) {
      expect(run).toContain(part);
    }
    // A run that never saw a healthy answer ends in failure.
    expect(run.trim().split('\n').at(-1)).toBe('exit 1');
  });

  it('uptime checks out brand.json alone', () => {
    const checkout = stepsOf(jobOf('uptime.yml', 'probe')).find((step) =>
      String(step.uses).startsWith('actions/checkout@'),
    );
    expect(checkout?.with).toEqual({
      'sparse-checkout': 'brand.json',
      'sparse-checkout-cone-mode': false,
    });
  });

  it('keepalive runs monthly and may enable workflows', () => {
    const on = triggers('keepalive.yml');
    expect(on.schedule).toEqual([{ cron: '41 6 1 * *' }]);
    expect(on).toHaveProperty('workflow_dispatch');
    const enable = jobOf('keepalive.yml', 'enable');
    expect(enable.permissions).toEqual({ contents: 'read', actions: 'write' });
    const { step, run } = runStep(enable);
    expect(asMap(step.env, 'env').GH_TOKEN).toBe('${{ github.token }}');
    expect(run).toContain("grep -l '^  schedule:' .github/workflows/*.yml");
    expect(run).toContain('gh workflow enable');
  });

  it('keepalive turns on only what went inactive, never what somebody turned off', () => {
    const dir = mkdtempSync(join(tmpdir(), 'keepalive-'));
    const gh = `#!/bin/bash
if [ "$1" = api ]; then
  case "$2" in
    */nightly.yml) echo disabled_inactivity ;;
    */pipeline-base.yml) echo disabled_manually ;;
    *) echo active ;;
  esac
else
  echo "$3"
fi
`;
    writeFileSync(join(dir, 'gh'), gh, { mode: 0o755 });
    const { run } = runStep(jobOf('keepalive.yml', 'enable'));
    const enabled = execFileSync(
      'bash',
      ['-c', `export PATH="$0:$PATH" GITHUB_REPOSITORY=example/fixture\n${run}`, dir],
      { cwd: repoRoot(), encoding: 'utf8' },
    );
    rmSync(dir, { recursive: true });
    expect(enabled).toBe('nightly.yml\n');
  });

  // keepalive.yml finds its workflows by that literal line, so none may write `on` in flow style.
  it('every scheduled workflow is found by the keepalive pattern', () => {
    const scheduled: string[] = [];
    for (const file of readdirSync(WORKFLOWS).sort()) {
      if (!/\.ya?ml$/.test(file)) {
        continue;
      }
      const { text, workflow } = read(file);
      if (!isMap(workflow.on) || !('schedule' in workflow.on)) {
        continue;
      }
      scheduled.push(file);
      expect(file).toMatch(/\.yml$/);
      expect(text, file).toMatch(/^ {2}schedule:/m);
    }
    expect(scheduled).toEqual(
      expect.arrayContaining([
        'nightly.yml',
        'railway-drift.yml',
        'uptime.yml',
        'keepalive.yml',
        'pipeline-ai-collect.yml',
        'pipeline-ai-submit.yml',
        'pipeline-base.yml',
        'pipeline-bundle.yml',
        'pipeline-crawl.yml',
        'pipeline-filings.yml',
        'pipeline-results.yml',
        'pipeline-snapshots.yml',
        'voting-pages.yml',
      ]),
    );
  });

  it('both workflows follow the repository rules', () => {
    for (const name of BOTH) {
      const file = `${name}.yml`;
      const { workflow } = read(file);
      expect(workflow.name).toBe(name);
      expect(workflow.permissions, name).toEqual({ contents: 'read' });
      expect(workflow.concurrency, name).toEqual({ group: name, 'cancel-in-progress': false });
      const jobs = Object.entries(jobsOf(file));
      expect(jobs.length, name).toBeGreaterThan(0);
      for (const [id, job] of jobs) {
        expect(asMap(job, id)['timeout-minutes'], `${name} ${id}`).toBeGreaterThan(0);
        for (const step of stepsOf(job)) {
          if (typeof step.uses !== 'string' || step.uses.startsWith('./')) {
            continue;
          }
          expect(step.uses, `${name} ${id}`).toMatch(/@[0-9a-f]{40}( |$)/);
        }
      }
    }
  });
});
