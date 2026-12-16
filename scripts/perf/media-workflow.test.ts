import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from '../lib/repo-root.ts';

// post.create (10 a fixed UTC minute per user) and the post read's address rule count in fixed
// minutes. perf.yml's media job runs perf:media photo and then perf:media video as one account
// from one address, so the video step must start more than a minute after the photo step ends.
const FIXED_WINDOW_S = 60;

type Step = { name?: unknown; run?: unknown };

function mediaSteps(): Step[] {
  const text = readFileSync(join(repoRoot(), '.github/workflows/perf.yml'), 'utf8');
  const workflow = parse(text) as { jobs?: { media?: { steps?: unknown } } };
  const steps = workflow.jobs?.media?.steps;
  if (!Array.isArray(steps)) throw new Error('perf.yml has no media job steps');
  return steps as Step[];
}

const runText = (step: Step): string => (typeof step.run === 'string' ? step.run : '');

describe("perf.yml's media job", () => {
  it('waits out a fixed minute between the photo and the video measurement', () => {
    const steps = mediaSteps();
    const photo = steps.findIndex((s) => /pnpm perf:media photo\b/.test(runText(s)));
    const video = steps.findIndex((s) => /pnpm perf:media video\b/.test(runText(s)));
    expect(photo).toBeGreaterThanOrEqual(0);
    expect(video).toBeGreaterThan(photo);
    const between = steps.slice(photo + 1, video);
    // The wait is the only step between the two measurements, and it is longer than a minute.
    expect(between.length).toBe(1);
    const wait = /^\s*sleep\s+([0-9]+)\s*$/.exec(runText(between[0] ?? {}));
    expect(wait).not.toBeNull();
    expect(Number(wait?.[1])).toBeGreaterThan(FIXED_WINDOW_S);
  });
});
