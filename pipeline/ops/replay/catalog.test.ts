import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { beforeAll, describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { chainMinutes, readWorkflowFacts } from '../resource-plan/index.ts';
import type { JobFacts } from '../resource-plan/index.ts';
import { MANUAL_ROUTES, PARTITIONS, dispatchLine } from './catalog.ts';
import { inputHashOf } from './run.ts';

let facts: JobFacts[] = [];

beforeAll(async () => {
  facts = await readWorkflowFacts(repoRoot());
});

/** The names of a workflow's dispatch inputs, and the options of its `command` or `kind` input. */
async function dispatchInputs(
  workflow: string,
): Promise<{ names: string[]; options: Record<string, string[]> }> {
  const text = await readFile(join(repoRoot(), '.github', 'workflows', workflow), 'utf8');
  const doc = parse(text) as {
    on: { workflow_dispatch: { inputs: Record<string, { options?: string[] }> } };
  };
  const inputs = doc.on.workflow_dispatch.inputs;
  const options: Record<string, string[]> = {};
  for (const [name, spec] of Object.entries(inputs))
    if (spec.options !== undefined) options[name] = spec.options;
  return { names: Object.keys(inputs), options };
}

describe('the partitions the planner may dispatch', () => {
  it('each names a staging job of its workflow, with the job’s chain of time limits and state group', () => {
    for (const partition of PARTITIONS) {
      const job = facts.find(
        (entry) => entry.workflow === partition.workflow && entry.job === partition.job,
      );
      expect(job, partition.id).toBeDefined();
      expect(job?.productionOnly, partition.id).toBe(false);
      expect(chainMinutes(facts, partition.workflow, partition.job), partition.id).toBe(
        partition.minutes,
      );
      const group = job?.jobGroup ?? null;
      expect(group === null ? null : group.name.replace(/-<ST>$/, ''), partition.id).toBe(
        partition.stateResource,
      );
      if (group !== null) expect(group.queue, partition.id).toBe('max');
      for (const step of partition.steps) expect(job?.commands, partition.id).toContain(step);
      if (partition.dispatchCommand !== null) {
        expect(
          job?.dispatch === 'any' || job?.dispatch.includes(partition.dispatchCommand),
          partition.id,
        ).toBe(true);
      }
    }
  });

  it('each dispatch uses only inputs and options its workflow declares', async () => {
    for (const partition of PARTITIONS) {
      const { names, options } = await dispatchInputs(partition.workflow);
      const inputs = {
        ...partition.periodInputs(partition.defaultPeriod('2027-01-05T15:00:00.000Z')),
        states: 'WA',
      };
      if (partition.dispatchCommand !== null) {
        expect(options.command, partition.id).toContain(partition.dispatchCommand);
      }
      for (const name of Object.keys(inputs)) expect(names, partition.id).toContain(name);
    }
    for (const route of MANUAL_ROUTES) {
      const { names, options } = await dispatchInputs(route.workflow);
      for (const [name, value] of Object.entries(route.inputs)) {
        expect(names, route.id).toContain(name);
        expect(options[name], route.id).toContain(value);
      }
      expect(names, route.id).toContain('states');
    }
  });

  it('a publishing partition publishes through its workflow', () => {
    for (const partition of PARTITIONS) {
      if (partition.publishes === null) continue;
      expect(
        facts.some(
          (entry) =>
            entry.workflow === partition.workflow &&
            entry.publishes.includes(partition.publishes ?? 'full'),
        ),
      ).toBe(true);
      expect(partition.resources).toContain(`publish-${partition.publishes}`);
    }
  });

  it('the input generation is a digest of the checked-in inputs', async () => {
    for (const partition of PARTITIONS) {
      const hash = await inputHashOf(repoRoot(), partition.inputs);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(await inputHashOf(repoRoot(), partition.inputs)).toBe(hash);
    }
    expect(await inputHashOf(repoRoot(), ['data/no-such-folder'])).toBe(
      await inputHashOf(repoRoot(), []),
    );
  });

  it('a dispatch line runs on main with the command first and the other inputs in byte order', () => {
    expect(
      dispatchLine('pipeline-results.yml', {
        states: 'KY,WA',
        from_year: '2018',
        command: 'history',
      }),
    ).toBe(
      'gh workflow run pipeline-results.yml --ref main -f command=history -f from_year=2018 -f states=KY,WA',
    );
  });
});
