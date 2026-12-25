import { describe, expect, expectTypeOf, it } from 'vitest';
import { LOCAL_VOTE_VALUES, digitsId, isAttendanceOnly, localOption } from './legistar-model.ts';
import type {
  LegistarBody,
  LegistarEvent,
  LegistarOfficeRecord,
  LegistarPerson,
  LocalItem,
  LocalVoteRow,
} from './legistar-model.ts';
import type * as reader from './legistar.ts';

describe('the local vote values', () => {
  it('every listed value maps', () => {
    const keys = Object.keys(LOCAL_VOTE_VALUES);
    expect(keys).toHaveLength(37);
    for (const key of keys) {
      const option = LOCAL_VOTE_VALUES[key];
      expect(localOption(key)).toBe(option);
      expect(localOption(key.toUpperCase())).toBe(option);
      expect(localOption(`  ${key.replaceAll(' ', '   ')}\t`)).toBe(option);
    }
    expect(localOption('In Favor')).toBe('yes');
    expect(localOption('Opposed')).toBe('no');
    expect(localOption('Absent(NV)')).toBe('absent');
    expect(localOption('Late Arv(NV)')).toBe('absent');
    expect(localOption('Disqualified')).toBe('not_voting');
    expect(localOption('Recused')).toBe('not_voting');
    expect(localOption('Excused Absence')).toBe('excused');
    expect(localOption('ABSNT')).toBe('absent');
    expect(localOption('ABSNT_CB')).toBe('absent');
    expect(localOption('ABST')).toBe('abstain');
    expect(localOption('AWVT')).toBe('absent');
    expect(localOption('N/A')).toBe('not_voting');
    expect(localOption('Off Dais')).toBe('absent');
    expect(localOption('Withdrawn')).toBe('not_voting');
    expect(localOption('No Action')).toBe('not_voting');
  });

  it('blank and unknown values give null', () => {
    for (const value of ['', '   ', 'Yea?', 'Excused (NV) Late', 'toString', 'constructor']) {
      expect(localOption(value)).toBeNull();
    }
  });

  it('attendance only', () => {
    expect(isAttendanceOnly(['present', 'absent'])).toBe(true);
    expect(isAttendanceOnly(['present', 'no'])).toBe(false);
    expect(isAttendanceOnly(['yes', 'absent'])).toBe(false);
    expect(isAttendanceOnly([])).toBe(false);
  });

  it('digitsId keeps digits and derives the rest', () => {
    expect(digitsId('legistar', '12345')).toBe('12345');
    expect(digitsId('civicclerk', '000123')).toBe('000123');
    const once = digitsId('civicclerk', 'A-17');
    expect(once).toMatch(/^[0-9]{1,15}$/);
    expect(digitsId('civicclerk', 'A-17')).toBe(once);
    expect(digitsId('socrata', 'A-17')).toMatch(/^[0-9]{1,15}$/);
    expect(digitsId('socrata', 'A-17')).not.toBe(once);
    // Sixteen digits are not an id of digits: they are derived like any other text.
    expect(digitsId('socrata', '1234567890123456')).not.toBe('1234567890123456');
    expect(digitsId('socrata', '251120_RG_044')).toBe(digitsId('socrata', '251120_RG_044'));
  });

  it('a minutes item id derives under its own source, the same on every run', () => {
    const raw = `${'a'.repeat(64)}:3`;
    const id = digitsId('minutes', raw);
    expect(id).toMatch(/^[0-9]{1,15}$/);
    expect(digitsId('minutes', raw)).toBe(id);
    expect(digitsId('socrata', raw)).not.toBe(id);
    expect(digitsId('minutes', `${'a'.repeat(64)}:4`)).not.toBe(id);
  });

  it('local items and vote rows carry no contact field', () => {
    type Keys = keyof LocalItem | keyof LocalVoteRow;
    expectTypeOf<Extract<Keys, `${string}${'mail' | 'hone' | 'ddress'}${string}`>>().toBeNever();
    expectTypeOf<ReturnType<typeof reader.parseLegistarVotes>>().toEqualTypeOf<LocalVoteRow[]>();
    expectTypeOf<Awaited<ReturnType<typeof reader.legistarEventItems>>>().toEqualTypeOf<
      LocalItem[]
    >();
  });
});

describe('the Legistar model', () => {
  it('the model types compile with the parsers output', () => {
    expectTypeOf<ReturnType<typeof reader.parseLegistarBodies>>().toEqualTypeOf<LegistarBody[]>();
    expectTypeOf<ReturnType<typeof reader.parseLegistarOfficeRecords>>().toEqualTypeOf<
      LegistarOfficeRecord[]
    >();
    expectTypeOf<ReturnType<typeof reader.parseLegistarPersons>>().toEqualTypeOf<
      LegistarPerson[]
    >();
    expectTypeOf<ReturnType<typeof reader.parseLegistarEvents>>().toEqualTypeOf<LegistarEvent[]>();
    expectTypeOf<Awaited<ReturnType<typeof reader.legistarBodies>>>().toEqualTypeOf<
      LegistarBody[]
    >();
    expectTypeOf<Awaited<ReturnType<typeof reader.legistarOfficeRecords>>>().toEqualTypeOf<
      LegistarOfficeRecord[]
    >();
    expectTypeOf<Awaited<ReturnType<typeof reader.legistarPersons>>>().toEqualTypeOf<
      LegistarPerson[]
    >();
    expectTypeOf<Awaited<ReturnType<typeof reader.legistarEvents>>>().toEqualTypeOf<
      LegistarEvent[]
    >();
    // The reader re-exports the model under the same names.
    expectTypeOf<reader.LegistarBody>().toEqualTypeOf<LegistarBody>();
    expectTypeOf<reader.LegistarOfficeRecord>().toEqualTypeOf<LegistarOfficeRecord>();
    expectTypeOf<reader.LegistarPerson>().toEqualTypeOf<LegistarPerson>();
    expectTypeOf<reader.LegistarEvent>().toEqualTypeOf<LegistarEvent>();
  });

  it('records, persons and events carry no contact field', () => {
    type Keys = keyof LegistarOfficeRecord | keyof LegistarPerson | keyof LegistarEvent;
    expectTypeOf<Extract<Keys, `${string}${'mail' | 'hone' | 'ddress'}${string}`>>().toBeNever();
  });
});
