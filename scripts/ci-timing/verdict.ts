// The last job of ci.yml: one verdict over every required job (D-1038, D-1039, D-1041).
//   NEEDS_JSON='${{ toJSON(needs) }}' node scripts/ci-timing/verdict.ts
// Every required job must have passed. The plan's scoped run may skip web and e2e, and its
// images=skip may skip images; its reuse of an earlier green run of the commit may skip all of
// them and static. Anything else fails.
import { appendFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const REQUIRED_JOBS: readonly string[] = [
  'static',
  'unit',
  'integration',
  'web',
  'images',
  'e2e',
  'audit',
  'secrets',
];

/** The jobs a scoped run skips (D-1039); images follows the plan's own images output (D-1041). */
const APP_JOBS: readonly string[] = ['web', 'e2e'];

export type Verdict = { readonly ok: boolean; readonly lines: string[]; readonly errors: string[] };

type Loose = Record<string, unknown>;

function isLoose(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A job result as text; anything but a string reads as missing. */
function named(value: unknown): string {
  return typeof value === 'string' ? value : 'missing';
}

function field(value: unknown, key: string): unknown {
  return isLoose(value) ? value[key] : undefined;
}

export function verdict(needs: unknown): Verdict {
  const lines: string[] = [];
  const errors: string[] = [];
  const plan = field(needs, 'plan');
  const planResult = field(plan, 'result');
  const outputs = field(plan, 'outputs');
  const scope = field(outputs, 'scope');
  const reuse = field(outputs, 'reuse');
  const images = field(outputs, 'images');
  const reuseRun = typeof reuse === 'string' && /^\d+$/.test(reuse) ? reuse : null;
  const reused = reuseRun !== null;
  if (planResult !== 'success') {
    errors.push(`plan: ${named(planResult)}`);
  }
  for (const name of REQUIRED_JOBS) {
    const result = field(field(needs, name), 'result');
    if (result === 'success') {
      lines.push(`${name}: success`);
    } else if (result === 'skipped' && APP_JOBS.includes(name) && (scope === 'scoped' || reused)) {
      lines.push(`${name}: skipped (${reused ? `run ${reuseRun} stands` : 'scoped change'})`);
    } else if (result === 'skipped' && name === 'images' && (images === 'skip' || reused)) {
      lines.push(
        `${name}: skipped (${reused ? `run ${reuseRun} stands` : 'no image input changed'})`,
      );
    } else if (result === 'skipped' && name === 'static' && reused) {
      lines.push(`${name}: skipped (run ${reuseRun} stands)`);
    } else {
      errors.push(`${name}: ${named(result)}`);
    }
  }
  return { ok: errors.length === 0, lines, errors };
}

function main(env: NodeJS.ProcessEnv): number {
  let needs: unknown;
  try {
    needs = JSON.parse(env.NEEDS_JSON ?? '');
  } catch {
    console.log('::error title=verdict::NEEDS_JSON is not JSON');
    return 1;
  }
  const result = verdict(needs);
  const text = [
    `### ci verdict: ${result.ok ? 'passed' : 'failed'}`,
    '',
    ...result.lines.map((line) => `- ${line}`),
    ...result.errors.map((line) => `- not green: ${line}`),
  ].join('\n');
  console.log(text);
  for (const error of result.errors) {
    console.log(`::error title=verdict::${error}`);
  }
  if (env.GITHUB_STEP_SUMMARY !== undefined && env.GITHUB_STEP_SUMMARY !== '') {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n`);
  }
  return result.ok ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.env);
}
