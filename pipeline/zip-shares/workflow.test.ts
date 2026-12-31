import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const WORKFLOW = new URL('../../.github/workflows/zip-shares.yml', import.meta.url);

describe('zip-shares.yml', () => {
  it('starts by hand only, and works the shares out on staging alone', () => {
    const flow = parse(readFileSync(WORKFLOW, 'utf8')) as {
      on: Record<string, unknown>;
      jobs: Record<string, { environment: string; steps: { run?: string }[] }>;
    };
    expect(Object.keys(flow.on)).toEqual(['workflow_dispatch']);
    const commands = Object.values(flow.jobs).map((job) => [
      job.environment,
      job.steps.flatMap((step) => /zip-shares\/index\.ts (\w+)/.exec(step.run ?? '')?.[1] ?? []),
    ]);
    expect(commands).toEqual([
      ['staging', ['make', 'put']],
      ['production', ['get', 'put']],
    ]);
  });
});
