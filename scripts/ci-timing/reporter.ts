// The shard reporter (D-1038): at the end of a run it writes every module and test it saw, with
// states and durations, so the checking job can prove what ran.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Reporter, TestModule, TestRunEndReason, Vitest } from 'vitest/node';
import { testIdentity } from './partition.ts';
import { OUT_VARIABLE, SUITE_VARIABLE, resultFileName } from './records.ts';
import type { ModuleRecord, ResultRecord } from './records.ts';
import { repositoryPath } from './sequencer.ts';

export class ShardReporter implements Reporter {
  private vitest: Vitest | null = null;

  onInit(vitest: Vitest): void {
    this.vitest = vitest;
  }

  onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<unknown>,
    reason: TestRunEndReason,
  ): void {
    const out = process.env[OUT_VARIABLE];
    if (out === undefined || out === '' || this.vitest === null) {
      return;
    }
    const root = this.vitest.config.root;
    const shard = this.vitest.config.shard;
    const suite = process.env[SUITE_VARIABLE] ?? 'tests';
    const modules: ModuleRecord[] = testModules.map((module) => ({
      id: testIdentity(module.project.name, repositoryPath(root, module.moduleId)),
      state: module.state(),
      durationMs: Math.round(module.diagnostic().duration),
      tests: [...module.children.allTests()].map((test) => ({
        id: test.id,
        name: test.fullName,
        state: test.result().state,
        flaky: test.diagnostic()?.flaky ?? false,
      })),
    }));
    const record: ResultRecord = {
      kind: 'result',
      suite,
      shard: shard === undefined ? null : { index: shard.index, count: shard.count },
      reason,
      unhandledErrors: unhandledErrors.length,
      modules,
    };
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, resultFileName(suite, record.shard)), JSON.stringify(record));
  }
}
