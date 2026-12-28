import { describe, expect, it } from 'vitest';
import { BPersonMergeSchema, pairDoubt, personPairKey } from './person-pairs.ts';
import type { PairSeat, PairSide } from './person-pairs.ts';

// A pair sends every reader of one page to another. Each case here is two people whose pages must
// stay two, beside the one record written twice that the pair is for.

const seat = (over: Partial<PairSeat> = {}): PairSeat => ({
  officeKey: 'zz-elm-mayor',
  seatLabel: null,
  since: '2023-01-09',
  until: null,
  ...over,
});

const side = (
  name: string,
  seats: readonly PairSeat[] = [seat()],
  over: { suffix?: string | null; parties?: string[] } = {},
): PairSide => ({
  names: [{ name, first: null, middle: null, last: null, suffix: over.suffix ?? null }],
  parties: over.parties ?? [],
  seats,
});

describe('a father and his son are never one person', () => {
  const father = side('Orrin Vale', [seat({ since: '2011-01-10', until: '2023-01-09' })]);
  const son = side('Orrin Vale');

  it('when the son came after his father, with and without a proof', () => {
    expect(pairDoubt(father, son, null)).toBe('other_term');
    expect(pairDoubt(father, son, 'shared_id')).toBe('other_term');
    expect(pairDoubt(father, son, 'official_page')).toBe('other_term');
  });

  it('when the record of the father does not say that he left', () => {
    expect(pairDoubt(side('Orrin Vale', [seat({ since: '2011-01-10' })]), son, 'shared_id')).toBe(
      'other_term',
    );
  });

  it('when one of the two, or neither, has a first day', () => {
    const undated = side('Orrin Vale', [seat({ since: null })]);
    expect(pairDoubt(undated, son, null)).toBe('not_proven');
    expect(pairDoubt(son, undated, null)).toBe('not_proven');
    expect(pairDoubt(undated, undated, null)).toBe('not_proven');
  });

  it('when a suffix stands on one side alone, or is another', () => {
    expect(pairDoubt(side('Orrin Vale'), side('Orrin Vale Jr.'), 'shared_id')).toBe('two_people');
    expect(pairDoubt(side('Orrin Vale Sr.'), side('Orrin Vale'), null)).toBe('two_people');
    expect(pairDoubt(side('Orrin Vale Sr.'), side('Orrin Vale, Jr.'), null)).toBe('two_people');
    expect(
      pairDoubt(
        side('Orrin Vale', [seat()], { suffix: 'III' }),
        side('Orrin Vale', [seat()], { suffix: 'II' }),
        'official_page',
      ),
    ).toBe('two_people');
  });

  it('when the middle initials are two', () => {
    expect(pairDoubt(side('Orrin A. Vale'), side('Orrin B. Vale'), 'shared_id')).toBe('two_people');
  });

  it('when neither has a seat left to compare', () => {
    expect(pairDoubt(side('Orrin Vale', []), son, null)).toBe('not_proven');
    expect(pairDoubt(side('Orrin Vale', []), side('Orrin Vale', []), null)).toBe('not_proven');
  });

  it('when a name of a record joined earlier says so', () => {
    const joined: PairSide = {
      ...son,
      names: [...son.names, ...side('Orrin Vale Sr.').names],
    };
    expect(pairDoubt(side('Orrin Vale'), joined, null)).toBe('two_people');
  });
});

describe('two people with one name are not one person', () => {
  it.each([null, 'shared_id', 'official_page'] as const)(
    'when they hold different seats at the same time (%s)',
    (proof) => {
      const mayor = side('Tess Holm');
      expect(
        pairDoubt(mayor, side('Tess Holm', [seat({ officeKey: 'zz-oak-mayor' })]), proof),
      ).toBe('other_seat');
      expect(
        pairDoubt(
          side('Tess Holm', [seat({ officeKey: 'zz-elm-council', seatLabel: 'Ward 1' })]),
          side('Tess Holm', [seat({ officeKey: 'zz-elm-council', seatLabel: 'Ward 2' })]),
          proof,
        ),
      ).toBe('other_seat');
    },
  );

  it('but one of the two records may know a second seat', () => {
    const council = seat({ officeKey: 'zz-elm-council' });
    const board = seat({ officeKey: 'zz-elm-water-board' });
    const school = seat({ officeKey: 'zz-elm-school-board' });
    const one = side('Tess Holm', [council]);
    expect(pairDoubt(one, side('Tess Holm', [council, board]), 'shared_id')).toBeNull();
    expect(
      pairDoubt(
        side('Tess Holm', [council, school]),
        side('Tess Holm', [council, board]),
        'shared_id',
      ),
    ).toBe('other_seat');
  });

  it('and a seat whose days are not known counts as held at the same time', () => {
    expect(
      pairDoubt(
        side('Tess Holm', [seat({ officeKey: 'zz-oak-mayor', since: null, until: '2025-01-01' })]),
        side('Tess Holm'),
        'shared_id',
      ),
    ).toBe('other_seat');
  });

  it('when their parties are two and nothing proves them one', () => {
    const one = side('Tess Holm', [seat()], { parties: ['democratic'] });
    const other = side('Tess Holm', [seat()], { parties: ['republican'] });
    expect(pairDoubt(one, other, null)).toBe('two_people');
    expect(pairDoubt(one, other, 'shared_id')).toBeNull();
  });

  it('when a board seated two people on one day', () => {
    const board = seat({ officeKey: 'zz-elm-council' });
    expect(pairDoubt(side('Tess Holm', [board]), side('Ivo Holm', [board]), null)).toBe(
      'not_proven',
    );
    expect(pairDoubt(side('Tess Holm', [board]), side('Tess Reyes', [board]), null)).toBe(
      'not_proven',
    );
  });
});

describe('one person written twice', () => {
  it('has one seat from one day, or a day a source wrote within a week of it', () => {
    expect(pairDoubt(side('Tess Holm'), side('Tess Holm'), null)).toBeNull();
    expect(
      pairDoubt(side('Tess Holm'), side('Tess M. Holm', [seat({ since: '2023-01-16' })]), null),
    ).toBeNull();
    expect(
      pairDoubt(side('Tess Holm'), side('Tess Holm', [seat({ since: '2023-01-17' })]), null),
    ).toBe('other_term');
  });

  it('may have one record with an older term beside the same one', () => {
    const both = [seat({ since: '2019-01-07', until: '2023-01-09' }), seat()];
    expect(pairDoubt(side('Tess Holm', both), side('Tess Holm'), null)).toBeNull();
  });

  it('is told by a proof where the days are not known', () => {
    const undated = side('Tess Holm', [seat({ since: null })]);
    expect(pairDoubt(undated, side('Tess Holm'), 'shared_id')).toBeNull();
    expect(pairDoubt(side('Tess Holm', []), side('Tess Reyes'), 'official_page')).toBeNull();
  });

  it('may have moved to another seat, which a proof has to say', () => {
    const before = side('Tess Holm', [
      seat({ officeKey: 'zz-elm-council', since: '2019-01-07', until: '2023-01-09' }),
    ]);
    expect(pairDoubt(before, side('Tess Holm'), null)).toBe('not_proven');
    expect(pairDoubt(before, side('Tess Holm'), 'shared_id')).toBeNull();
  });
});

describe('BPersonMergeSchema', () => {
  const row = {
    source_key: personPairKey('list:a', 'openstates:b'),
    old_key: 'list:a',
    new_key: 'openstates:b',
    proof: null,
    source_url: null,
    quote: null,
  };

  it('takes a bare pair and a pair with its proof', () => {
    expect(BPersonMergeSchema.safeParse(row).success).toBe(true);
    expect(
      BPersonMergeSchema.safeParse({
        ...row,
        proof: 'shared_id',
        source_url: 'https://example.gov/register',
        quote: 'a = b',
      }).success,
    ).toBe(true);
  });

  it.each([
    ['another key', { source_key: 'openstates:b|list:a' }],
    ['one key twice', { source_key: 'list:a|list:a', new_key: 'list:a' }],
    ['a proof without its source', { proof: 'shared_id' }],
    ['a source without a proof', { source_url: 'https://example.gov/register' }],
    ['an unknown proof', { proof: 'same_name', source_url: 'https://example.gov/', quote: 'x' }],
  ])('refuses %s', (_, over) => {
    expect(BPersonMergeSchema.safeParse({ ...row, ...over }).success).toBe(false);
  });
});
