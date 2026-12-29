// The shard sequencer (D-1038): with --shard it splits the discovered test files by measured
// duration instead of by hash, and writes the plan it chose beside the run's result. The longest
// files run first. Vitest gives up its own random file order for a custom sequencer, so with
// TEST_SHUFFLE=1 this one shuffles.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { BaseSequencer } from 'vitest/node';
import type { TestSpecification } from 'vitest/node';
import { readDurationTable } from './durations.ts';
import {
  byText,
  distinctSorted,
  longestFirst,
  partition,
  shuffled,
  testIdentity,
} from './partition.ts';
import { OUT_VARIABLE, SUITE_VARIABLE, planFileName } from './records.ts';
import type { PlanRecord } from './records.ts';

/** A path from the repository root with forward slashes. */
export function repositoryPath(root: string, moduleId: string): string {
  return relative(root, moduleId).split(sep).join('/');
}

export class DurationSequencer extends BaseSequencer {
  override shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const shard = this.ctx.config.shard;
    if (shard === undefined) {
      return Promise.resolve(files);
    }
    const root = this.ctx.config.root;
    const identity = (spec: TestSpecification): string =>
      testIdentity(spec.project.name, repositoryPath(root, spec.moduleId));
    const discovery = distinctSorted(files.map(identity));
    const plan = partition(discovery, readDurationTable(), shard.count);
    const assigned = plan.shards[shard.index - 1] ?? [];
    const out = process.env[OUT_VARIABLE];
    if (out !== undefined && out !== '') {
      const suite = process.env[SUITE_VARIABLE] ?? 'tests';
      const record: PlanRecord = {
        kind: 'plan',
        suite,
        shard: { index: shard.index, count: shard.count },
        discovery,
        assigned,
        estimatesMs: plan.estimatesMs,
        unseen: plan.unseen,
      };
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, planFileName(suite, record.shard)), JSON.stringify(record));
    }
    const chosen = new Set(assigned);
    return Promise.resolve(files.filter((spec) => chosen.has(identity(spec))));
  }

  override sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { shuffle, seed } = this.ctx.config.sequence;
    if (shuffle !== true) {
      const root = this.ctx.config.root;
      const identity = (spec: TestSpecification): string =>
        testIdentity(spec.project.name, repositoryPath(root, spec.moduleId));
      const order = longestFirst(files.map(identity), readDurationTable());
      const place = new Map(order.map((id, index) => [id, index]));
      return Promise.resolve(
        [...files].sort(
          (a, b) =>
            a.project.config.sequence.groupOrder - b.project.config.sequence.groupOrder ||
            (place.get(identity(a)) ?? 0) - (place.get(identity(b)) ?? 0),
        ),
      );
    }
    // The order files are found in can differ between runs, so only the seed may decide.
    const found = [...files].sort(
      (a, b) => byText(a.project.name, b.project.name) || byText(a.moduleId, b.moduleId),
    );
    return Promise.resolve(shuffled(found, seed));
  }
}
