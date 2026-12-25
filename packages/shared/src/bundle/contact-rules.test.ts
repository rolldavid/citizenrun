import { describe, expect, it } from 'vitest';
import {
  OFFICIAL_BUT_REFUSED,
  OFFICIAL_ROWS,
  PRIVATE_ROWS,
  RULES,
  TOWN,
  point,
} from './contact-rows.fixtures.ts';
import type { RowCase } from './contact-rows.fixtures.ts';
import { BContactPointSchema, contactPointProblem } from './contact-points.ts';

/** Why a row is refused, or null; a row that is not of the file's shape is refused before the rules. */
function verdict([, change, unit = TOWN]: RowCase): string | null {
  const row = point(change);
  return BContactPointSchema.safeParse(row).success
    ? contactPointProblem(row, unit, RULES)
    : 'row_not_valid';
}

const passing = (rows: readonly RowCase[]): string[] =>
  rows
    .filter((row) => verdict(row) === null)
    .map(([what, change]) => `${what}: ${JSON.stringify(change)}`);

describe('the rules of a contact point', () => {
  it('let no private row through', () => {
    expect(PRIVATE_ROWS.length).toBeGreaterThan(600);
    expect(passing(PRIVATE_ROWS)).toEqual([]);
  });

  it('take the official rows', () => {
    const refused = OFFICIAL_ROWS.filter((row) => verdict(row) !== null).map(
      (row) => `${String(verdict(row))} ${row[0]}: ${JSON.stringify(row[1])}`,
    );
    expect(refused).toEqual([]);
  });

  it('refuse few official rows, and those that are known', () => {
    expect(passing(OFFICIAL_BUT_REFUSED)).toEqual([]);
    const all = OFFICIAL_ROWS.length + OFFICIAL_BUT_REFUSED.length;
    expect(OFFICIAL_BUT_REFUSED.length / all).toBeLessThan(0.06);
  });
});
