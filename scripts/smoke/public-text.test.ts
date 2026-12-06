import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The repository is public: the smoke tool's files and the worker's stack actions name contract
// elements and decisions by id only, never a document of the plan, a section of one, a stage or a
// milestone (D-508).

const SMOKE_DIR = fileURLToPath(new URL('./', import.meta.url));
const STACK_ACTIONS = fileURLToPath(
  new URL('../../apps/worker/src/testing/stack-actions.ts', import.meta.url),
);
const THIS_FILE = 'public-text.test.ts';

const PLAN_REFERENCES: readonly RegExp[] = [
  /\b(0[0-9]|1[0-3])[a-e]? sections? [0-9]/,
  /\bsections? [0-9]+\.[0-9]/,
  /§/,
  /\bplans\//,
  /\bcontracts\//,
  /\bdecisions\.md\b/,
  /\bmilestones?\b/i,
  /\bstage file\b/i,
  /\bm[0-9]{2}(-|\b)/i,
  /\bM[0-9]{2}-S[0-9]/,
  /-WP[0-9]/,
];

function planReferences(name: string, text: string): string[] {
  const names = (line: string): boolean => PLAN_REFERENCES.some((pattern) => pattern.test(line));
  const found: string[] = names(name) ? [`${name}: the file name`] : [];
  text.split('\n').forEach((line, index) => {
    if (names(line)) {
      found.push(`${name}:${String(index + 1)}: ${line.trim()}`);
    }
  });
  return found;
}

describe('the smoke tool names no plan document', () => {
  it('finds a citation of a plan section, a stage and a milestone', () => {
    // Made-up references of each form; none points at a real part of the plan.
    expect(planReferences('x.ts', '// a feed URL (09 section 99).')).toHaveLength(1);
    expect(planReferences('x.ts', '// (07 sections 98.1 and 98.2)')).toHaveLength(1);
    expect(planReferences('x.ts', '// L-x-match (05c section 97.1)')).toHaveLength(1);
    expect(planReferences('x.ts', "'/tmp/m99-out.json',")).toHaveLength(1);
    expect(planReferences('m99-run.ts', '')).toHaveLength(1);
    // Split so that a search of the repository for stage ids does not find this made-up one.
    expect(planReferences('x.ts', '// M99-' + 'S9-WP9 step 9')).toHaveLength(1);
  });

  it('lets a contract element or a decision be named by its id', () => {
    expect(
      planReferences('x.ts', '// L-forms-match, in E-FORM-01 order (TEST-quiet-hours, D-252).'),
    ).toEqual([]);
    expect(planReferences('x.ts', 'const ONBOARDING_LIMIT = 6; // TC-32, PM-links')).toEqual([]);
  });

  it('holds for every file under scripts/smoke and the stack actions', () => {
    const files = readdirSync(SMOKE_DIR)
      .filter((name) => name !== THIS_FILE)
      .map((name) => ({
        name: `scripts/smoke/${name}`,
        text: readFileSync(`${SMOKE_DIR}${name}`, 'utf8'),
      }));
    files.push({
      name: 'apps/worker/src/testing/stack-actions.ts',
      text: readFileSync(STACK_ACTIONS, 'utf8'),
    });
    expect(files.length).toBeGreaterThan(2);
    expect(files.flatMap((file) => planReferences(file.name, file.text))).toEqual([]);
  });
});
