import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from '../lib/repo-root.ts';

// perf:media measures how fast a new post goes live, and posting is closed (D-1176): no job may start
// it. Whoever opens posting again puts the job back with its minute between the photo and the video
// measurement, which post as one account inside the fixed-minute limits.

type Workflow = {
  on?: { workflow_dispatch?: { inputs?: Record<string, unknown> } };
  jobs?: Record<string, { steps?: { run?: unknown }[] }>;
};

describe('perf.yml', () => {
  it('starts no measurement that posts', () => {
    const text = readFileSync(join(repoRoot(), '.github/workflows/perf.yml'), 'utf8');
    const workflow = parse(text) as Workflow;
    const runs = Object.values(workflow.jobs ?? {}).flatMap((job) =>
      (job.steps ?? []).map((step) => (typeof step.run === 'string' ? step.run : '')),
    );
    expect(runs.some((run) => run.includes('pnpm perf:'))).toBe(true);
    expect(runs.filter((run) => run.includes('perf:media'))).toEqual([]);
    expect(Object.keys(workflow.on?.workflow_dispatch?.inputs ?? {})).not.toContain('media');
  });
});
