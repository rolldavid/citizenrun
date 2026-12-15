// The one `unit` or `integration` verdict over its shards (D-1038):
//   node scripts/ci-timing/aggregate.ts --suite <unit|integration> --count <n> --dir <records>
// with MODE (split, unsplit, parity or reuse), REUSE_RUN, SHARDS_RESULT and FULL_RESULT (the
// needs results of the shard and unsplit jobs) in the environment. It fails on a missing, red,
// cancelled or extra shard, on shards that disagree about the full discovery, on a file run twice
// or never, and on any failed test; in parity mode the shards' tests must equal the unsplit run's.
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, distinctSorted } from './partition.ts';
import { isPlanRecord, isResultRecord } from './records.ts';
import type { ModuleRecord, PlanRecord, ResultRecord } from './records.ts';

export type Mode = 'split' | 'unsplit' | 'parity' | 'reuse';

export type AggregateInput = {
  readonly suite: string;
  readonly count: number;
  readonly mode: Mode;
  readonly reuseRun: string;
  /** The needs result of the shard jobs: success, failure, cancelled or skipped. */
  readonly shardsResult: string;
  /** The needs result of the unsplit job. */
  readonly fullResult: string;
  /** Every JSON document found in the records folder. */
  readonly documents: readonly unknown[];
};

export type ShardLine = {
  readonly index: number;
  readonly files: number;
  readonly estimateSeconds: number;
  readonly measuredSeconds: number;
};

export type AggregateReport = {
  readonly ok: boolean;
  readonly errors: string[];
  readonly warnings: string[];
  readonly files: number;
  readonly tests: Readonly<Record<string, number>>;
  readonly shards: ShardLine[];
};

const SHOWN = 20;

function listed(label: string, items: readonly string[]): string {
  const shown = items.slice(0, SHOWN).join(', ');
  const more = items.length > SHOWN ? ` and ${String(items.length - SHOWN)} more` : '';
  return `${label}: ${shown}${more}`;
}

/** Problems with one run's result: an interrupted or failed run, an unhandled error, a red test. */
function resultProblems(label: string, result: ResultRecord): string[] {
  const problems: string[] = [];
  if (result.reason !== 'passed') {
    problems.push(`${label} ended ${result.reason}`);
  }
  if (result.unhandledErrors > 0) {
    problems.push(`${label} had ${String(result.unhandledErrors)} unhandled errors`);
  }
  const badModules = result.modules
    .filter((module) => module.state !== 'passed' && module.state !== 'skipped')
    .map((module) => `${module.id} (${module.state})`);
  if (badModules.length > 0) {
    problems.push(listed(`${label} has files that did not pass`, badModules));
  }
  const badTests = result.modules.flatMap((module) =>
    module.tests
      .filter((test) => test.state !== 'passed' && test.state !== 'skipped')
      .map((test) => `${module.id} > ${test.name} (${test.state})`),
  );
  if (badTests.length > 0) {
    problems.push(listed(`${label} has tests that did not pass`, badTests));
  }
  return problems;
}

function countTests(modules: readonly ModuleRecord[], into: Record<string, number>): void {
  for (const module of modules) {
    for (const test of module.tests) {
      into[test.state] = (into[test.state] ?? 0) + 1;
    }
  }
}

function flakyTests(modules: readonly ModuleRecord[]): string[] {
  return modules.flatMap((module) =>
    module.tests.filter((test) => test.flaky).map((test) => `${module.id} > ${test.name}`),
  );
}

/** `<module>|<test id>|<full name>` of every test. */
function testKeys(modules: readonly ModuleRecord[]): string[] {
  return modules.flatMap((module) =>
    module.tests.map((test) => `${module.id}|${test.id}|${test.name}`),
  );
}

function difference(left: readonly string[], right: ReadonlySet<string>): string[] {
  return left.filter((item) => !right.has(item));
}

/** Items that occur more than once. */
function repeated(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const item of items) {
    if (seen.has(item)) {
      twice.add(item);
    }
    seen.add(item);
  }
  return [...twice].sort();
}

export function aggregate(input: AggregateInput): AggregateReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const tests: Record<string, number> = {};
  const shardLines: ShardLine[] = [];
  const { suite, count, mode } = input;

  if (mode === 'reuse') {
    if (!/^\d+$/.test(input.reuseRun)) {
      errors.push('reuse mode names no earlier run');
    }
    return { ok: errors.length === 0, errors, warnings, files: 0, tests, shards: shardLines };
  }

  const plans = input.documents.filter(isPlanRecord).filter((plan) => plan.suite === suite);
  const results = input.documents.filter(isResultRecord).filter((result) => result.suite === suite);
  const fullResults = results.filter((result) => result.shard === null);
  let files = 0;
  let discovery: string[] = [];
  const shardModules: ModuleRecord[] = [];

  if (mode === 'split' || mode === 'parity') {
    if (input.shardsResult !== 'success') {
      errors.push(`the ${suite} shard jobs ended ${input.shardsResult || 'without a result'}`);
    }
    const byIndex = new Map<number, PlanRecord[]>();
    for (const plan of plans) {
      if (plan.shard.count !== count) {
        errors.push(
          `a ${suite} plan is for ${String(plan.shard.count)} shards, not ${String(count)}`,
        );
        continue;
      }
      byIndex.set(plan.shard.index, [...(byIndex.get(plan.shard.index) ?? []), plan]);
    }
    const chosen: PlanRecord[] = [];
    for (let index = 1; index <= count; index += 1) {
      const found = byIndex.get(index) ?? [];
      if (found.length === 0) {
        errors.push(`shard ${String(index)}/${String(count)} of ${suite} left no plan`);
      } else if (found.length > 1) {
        errors.push(
          `shard ${String(index)}/${String(count)} of ${suite} left ${String(found.length)} plans`,
        );
      } else if (found[0] !== undefined) {
        chosen.push(found[0]);
      }
    }
    const digests = new Set(chosen.map((plan) => digest(plan.discovery)));
    if (digests.size > 1) {
      errors.push(`the ${suite} shards discovered different test files`);
    }
    discovery = distinctSorted(chosen[0]?.discovery ?? []);
    if (chosen.length > 0 && discovery.length === 0) {
      errors.push(`the ${suite} shards discovered no test file`);
    }
    files = discovery.length;
    const assignedAll = chosen.flatMap((plan) => plan.assigned);
    const twice = repeated(assignedAll);
    if (twice.length > 0) {
      errors.push(listed(`files assigned to more than one ${suite} shard`, twice));
    }
    const assignedSet = new Set(assignedAll);
    const unassigned = difference(discovery, assignedSet);
    if (unassigned.length > 0) {
      errors.push(listed(`discovered ${suite} files no shard runs`, unassigned));
    }
    const discoverySet = new Set(discovery);
    const stray = difference(distinctSorted(assignedAll), discoverySet);
    if (stray.length > 0) {
      errors.push(listed(`${suite} files a shard runs that discovery does not hold`, stray));
    }

    for (const plan of chosen) {
      const label = `${suite} shard ${String(plan.shard.index)}/${String(count)}`;
      const own = results.filter(
        (result) => result.shard?.index === plan.shard.index && result.shard.count === count,
      );
      if (own.length !== 1) {
        errors.push(
          own.length === 0
            ? `${label} left no result`
            : `${label} left ${String(own.length)} results`,
        );
        continue;
      }
      const result = own[0];
      if (result === undefined) {
        continue;
      }
      errors.push(...resultProblems(label, result));
      const ran = result.modules.map((module) => module.id);
      const ranTwice = repeated(ran);
      if (ranTwice.length > 0) {
        errors.push(listed(`${label} ran files twice`, ranTwice));
      }
      const ranSet = new Set(ran);
      const notRun = difference(plan.assigned, ranSet);
      if (notRun.length > 0) {
        errors.push(listed(`${label} did not run`, notRun));
      }
      const extra = difference(distinctSorted(ran), new Set(plan.assigned));
      if (extra.length > 0) {
        errors.push(listed(`${label} ran files it was not given`, extra));
      }
      countTests(result.modules, tests);
      shardModules.push(...result.modules);
      warnings.push(...flakyTests(result.modules).map((name) => `flaky in ${label}: ${name}`));
      shardLines.push({
        index: plan.shard.index,
        files: plan.assigned.length,
        estimateSeconds: Math.round((plan.estimatesMs[plan.shard.index - 1] ?? 0) / 1000),
        measuredSeconds: Math.round(
          result.modules.reduce((sum, module) => sum + module.durationMs, 0) / 1000,
        ),
      });
    }
    const strayResults = results.filter(
      (result) =>
        result.shard !== null && (result.shard.count !== count || result.shard.index > count),
    );
    if (strayResults.length > 0) {
      errors.push(
        `${String(strayResults.length)} ${suite} results belong to no shard of ${String(count)}`,
      );
    }
  }

  if (mode === 'unsplit' || mode === 'parity') {
    if (input.fullResult !== 'success') {
      errors.push(`the unsplit ${suite} job ended ${input.fullResult || 'without a result'}`);
    }
    const full = fullResults[0];
    if (fullResults.length !== 1 || full === undefined) {
      errors.push(`the unsplit ${suite} run left ${String(fullResults.length)} results, not 1`);
    } else {
      errors.push(...resultProblems(`the unsplit ${suite} run`, full));
      if (full.modules.length === 0) {
        errors.push(`the unsplit ${suite} run ran no test file`);
      }
      warnings.push(...flakyTests(full.modules).map((name) => `flaky in the unsplit run: ${name}`));
      if (mode === 'unsplit') {
        files = full.modules.length;
        countTests(full.modules, tests);
      } else {
        const fullFiles = full.modules.map((module) => module.id);
        const missingFromShards = difference(fullFiles, new Set(discovery));
        const missingFromFull = difference(discovery, new Set(fullFiles));
        if (missingFromShards.length > 0) {
          errors.push(
            listed(`files the unsplit run ran that no shard discovered`, missingFromShards),
          );
        }
        if (missingFromFull.length > 0) {
          errors.push(
            listed(`files the shards discovered that the unsplit run did not run`, missingFromFull),
          );
        }
        const fullKeys = testKeys(full.modules);
        const shardKeys = testKeys(shardModules);
        const onlyFull = difference(fullKeys, new Set(shardKeys));
        const onlyShards = difference(shardKeys, new Set(fullKeys));
        if (onlyFull.length > 0) {
          errors.push(listed('tests only the unsplit run has', onlyFull));
        }
        if (onlyShards.length > 0) {
          errors.push(listed('tests only the shards have', onlyShards));
        }
        const fullTotals: Record<string, number> = {};
        countTests(full.modules, fullTotals);
        const states = distinctSorted([...Object.keys(fullTotals), ...Object.keys(tests)]);
        for (const state of states) {
          if ((fullTotals[state] ?? 0) !== (tests[state] ?? 0)) {
            errors.push(
              `${state} tests: ${String(tests[state] ?? 0)} in the shards, ${String(fullTotals[state] ?? 0)} unsplit`,
            );
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings, files, tests, shards: shardLines };
}

/** Every JSON file under a folder, read recursively; unreadable files are skipped. */
export function readDocuments(dir: string): unknown[] {
  if (!existsSync(dir)) {
    return [];
  }
  const documents: unknown[] = [];
  for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()) {
    if (!name.endsWith('.json')) {
      continue;
    }
    try {
      documents.push(JSON.parse(readFileSync(join(dir, name), 'utf8')));
    } catch {
      // Not a record.
    }
  }
  return documents;
}

/** The report as Markdown for the job summary. */
export function summaryText(suite: string, mode: Mode, report: AggregateReport): string {
  const lines = [`### ${suite}: ${report.ok ? 'passed' : 'failed'} (${mode})`, ''];
  if (mode !== 'reuse') {
    const totals = Object.entries(report.tests)
      .map(([state, n]) => `${String(n)} ${state}`)
      .join(', ');
    lines.push(`${String(report.files)} files; tests: ${totals || 'none'}`, '');
  }
  if (report.shards.length > 0) {
    lines.push(
      '| Shard | Files | Estimate (s) | Measured file time (s) |',
      '| --- | ---: | ---: | ---: |',
    );
    for (const shard of report.shards) {
      lines.push(
        `| ${String(shard.index)} | ${String(shard.files)} | ${String(shard.estimateSeconds)} | ${String(shard.measuredSeconds)} |`,
      );
    }
    lines.push('');
  }
  for (const error of report.errors) {
    lines.push(`- error: ${error}`);
  }
  for (const warning of report.warnings) {
    lines.push(`- warning: ${warning}`);
  }
  return `${lines.join('\n')}\n`;
}

function argValue(argv: readonly string[], name: string): string | null {
  const at = argv.indexOf(name);
  const value = at < 0 ? undefined : argv[at + 1];
  return value === undefined || value.startsWith('--') ? null : value;
}

export function parseMode(text: string | undefined): Mode | null {
  return text === 'split' || text === 'unsplit' || text === 'parity' || text === 'reuse'
    ? text
    : null;
}

function main(argv: readonly string[], env: NodeJS.ProcessEnv): number {
  const suite = argValue(argv, '--suite');
  const count = Number(argValue(argv, '--count'));
  const dir = argValue(argv, '--dir');
  const mode = parseMode(env.MODE);
  if (suite === null || dir === null || !Number.isInteger(count) || count < 1 || mode === null) {
    console.error(
      'usage: MODE=<split|unsplit|parity|reuse> node scripts/ci-timing/aggregate.ts --suite <name> --count <n> --dir <records>',
    );
    return 2;
  }
  const report = aggregate({
    suite,
    count,
    mode,
    reuseRun: env.REUSE_RUN ?? '',
    shardsResult: env.SHARDS_RESULT ?? '',
    fullResult: env.FULL_RESULT ?? '',
    documents: readDocuments(dir),
  });
  const text = summaryText(suite, mode, report);
  console.log(text);
  for (const warning of report.warnings) {
    console.log(`::warning title=${suite}::${warning}`);
  }
  for (const error of report.errors) {
    console.log(`::error title=${suite}::${error}`);
  }
  if (env.GITHUB_STEP_SUMMARY !== undefined && env.GITHUB_STEP_SUMMARY !== '') {
    appendFileSync(env.GITHUB_STEP_SUMMARY, text);
  }
  if (mode === 'reuse' && report.ok) {
    console.log(`${suite}: the green run ${env.REUSE_RUN ?? ''} of this commit stands (D-1038)`);
  }
  return report.ok ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2), process.env);
}
