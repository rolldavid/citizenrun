import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// `contested` false says that no other candidate is listed, never that nobody else ran: whoever writes
// words from it asks soleRunOf, and whoever scores by it scoredContested. Everyone who reads the field
// itself stands here with the reason.
const SOURCES = ['apps/*/{app,src}/**/*.{ts,tsx}', 'packages/*/src/**/*.{ts,tsx}'];
const NOT_READERS =
  /\.test\.tsx?$|fixtures|\/(?:testing|generated)\/|^packages\/shared\/src\/api\//;

const READERS = {
  // The rule.
  'packages/shared/src/office/result-people.ts': 'the rule',
  'packages/shared/src/bundle/schemas.ts': 'validates unopposed no_vote and contested consistency',
  // The answers carry the field as it is stored, and the verdict beside it.
  'apps/api/src/services/civic/loaders.ts': 'passes it on',
  'apps/api/src/services/feed/sources/stage-result.ts': 'passes it on',
  'packages/db/src/sql/civic.ts': 'passes it on',
  'packages/db/src/sql/funding.ts': 'passes it on',
  // Whether a race without a vote is one: it takes a law on file.
  'apps/api/src/services/civic/no-vote.ts': 'proves a race that a law decided',
  // The votes beside the money of a seat's last races: without another candidate there is no lead to say.
  'apps/api/src/services/funding/seat-campaigns.ts': 'says no lead',
  // Which card an office gets; the card's words come from its result.
  'apps/api/src/services/feed/sources/office-cards.ts': 'chooses the kind of a card',
  // The scores.
  'apps/worker/src/jobs/ml/export-civic.ts': 'gives it to scoredContested',
  'apps/worker/src/jobs/score/offices-inputs.ts': 'gives it to scoredContested',
  // The order of the contests of one day.
  'packages/db/src/sql/result-seat.ts': 'orders',
  'packages/shared/src/scoring/votes.ts': 'orders',
} as const;

const COMMENTS = /\/\*[\s\S]*?\*\/|(?:^|\s)\/\/.*$/gm;

/** Whether the code reads the field of a result. That somebody did stand against the winner needs no rule. */
function readsField(source: string): boolean {
  const code = source.replaceAll(COMMENTS, '').replaceAll(/\.contested\s*===\s*true\b/g, '');
  return /\.contested\b(?!['"])|\[['"]contested['"]\]|[{,]\s*contested\b[^{}()]*\}\s*=[^=>]/.test(
    code,
  );
}

describe('whether a race was contested', () => {
  it('is put into words through the shared rule, never from the field alone', () => {
    const files = SOURCES.flatMap((pattern) => globSync(pattern, { cwd: repoRoot() })).filter(
      (file) => !NOT_READERS.test(file),
    );
    expect(files).toContain('packages/cards/src/model/run-against.ts');
    expect(files).toContain('apps/mobile/src/ui/present/present-last-result.ts');
    const readers = files.filter((file) =>
      readsField(readFileSync(join(repoRoot(), file), 'utf8')),
    );
    expect(readers.sort()).toEqual(Object.keys(READERS).sort());
  });

  it.each([
    'if (result.contested === false) {',
    "return general?.contested ? 'fought' : 'alone';",
    'const { contested } = result;',
    'const { marginVotes, contested: fought, totalVotes } = result;',
    "result['contested']",
  ])('finds the field in %s', (code) => {
    expect(readsField(code)).toBe(true);
  });

  it.each([
    '// result.contested is false',
    '/** `result.contested` as it is stored. */',
    'people.length === 1 && result.contested === true',
    'const row = { contested: null };',
    "t('method:counting.contested')",
    'const sole = soleRunOf(result);',
  ])('finds no reading in %s', (code) => {
    expect(readsField(code)).toBe(false);
  });
});
