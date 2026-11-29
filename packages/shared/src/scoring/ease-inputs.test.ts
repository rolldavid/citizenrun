import { describe, expect, it } from 'vitest';
import { EASE_INPUT_KEYS, EaseInputRowSchema, EaseInputsSchema } from './ease-inputs.ts';
import { EASE_WEIGHTS } from './ease-weights.ts';
import * as fixtures from './score-office.fixtures.ts';
import { scoreOffice, type OfficeScoringInput } from './score-office.ts';

const FIXTURES: readonly [string, OfficeScoringInput, Date][] = [
  ['E1', fixtures.fixtureOfficeE1, fixtures.fixtureNowE1],
  ['E2', fixtures.fixtureOfficeE2, fixtures.fixtureNowE2],
  ['E3', fixtures.fixtureOfficeE3, fixtures.fixtureNowE3],
  ['E4', fixtures.fixtureOfficeE4, fixtures.fixtureNowE4],
  ['E5', fixtures.fixtureOfficeE5, fixtures.fixtureNowE5],
  ['E6', fixtures.fixtureOfficeE6, fixtures.fixtureNowE6],
  ['E7', fixtures.fixtureOfficeE7, fixtures.fixtureNowE7],
  ['E8', fixtures.fixtureOfficeE8, fixtures.fixtureNowE8],
  ['E9', fixtures.fixtureOfficeE9, fixtures.fixtureNowE9],
  ['E10', fixtures.fixtureOfficeE10, fixtures.fixtureNowE10],
  ['E11', fixtures.fixtureOfficeE11, fixtures.fixtureNowE11],
];

const ROW = {
  key: 'lean',
  value: 17,
  known: true,
  source_url: 'https://example.test/fixture-lean',
  checked_at: '2027-01-04T00:00:00.000Z',
  contribution: 0,
  note: 'lean_approximate',
};

describe('EaseInputsSchema', () => {
  it.each(FIXTURES)('the schema accepts every row ease() produces for %s', (_id, input, now) => {
    const rows = scoreOffice(input, EASE_WEIGHTS, now).easeInputs;
    expect(rows).not.toBeNull();
    expect(EaseInputsSchema.parse(rows)).toEqual(rows);
  });

  it('the schema refuses a seventh note value', () => {
    expect(EaseInputRowSchema.safeParse(ROW).success).toBe(true);
    expect(EaseInputRowSchema.safeParse({ ...ROW, note: 'other' }).success).toBe(false);
  });

  it('the schema refuses seven rows', () => {
    const rows = EASE_INPUT_KEYS.map((key) => ({ ...ROW, key }));
    expect(EaseInputsSchema.safeParse(rows).success).toBe(true);
    expect(EaseInputsSchema.safeParse(rows.slice(0, 7)).success).toBe(false);
  });

  it('the schema refuses an unknown key, a field it does not define and a date that is not an instant', () => {
    expect(EaseInputRowSchema.safeParse({ ...ROW, key: 'pay' }).success).toBe(false);
    expect(EaseInputRowSchema.safeParse({ ...ROW, extra: 1 }).success).toBe(false);
    expect(EaseInputRowSchema.safeParse({ ...ROW, checked_at: '2027-01-04' }).success).toBe(false);
  });

  it('the keys are in stored order', () => {
    expect(EASE_INPUT_KEYS).toEqual([
      'votes_to_win',
      'uncontested',
      'open_seat',
      'margin_pct',
      'incumbent_cash',
      'ballot_cost',
      'deadline_pressure',
      'lean',
    ]);
  });
});
