import { describe, expect, it } from 'vitest';
import { BPersonMergeSchema, pairDoubt, personPairKey } from './person-pairs.ts';
import type { PairProof, PairSeat, PairSide } from './person-pairs.ts';

// A pair sends every reader of one page to another. Each case here is two people whose pages must
// stay two, beside the one person written twice that the pair is for.

const seat = (over: Partial<PairSeat> = {}): PairSeat => ({
  officeKey: 'zz-elm-council',
  seatLabel: null,
  since: '2023-01-09',
  until: null,
  open: true,
  onlySeat: false,
  ...over,
});

const side = (
  name: string,
  seats: readonly PairSeat[] = [seat()],
  suffix: string | null = null,
): PairSide => ({ name, first: null, middle: null, last: null, suffix, seats });

const nicknames = new Set([
  'christina|chris',
  'christopher|chris',
  'daniel|dan',
  'donald|don',
  'donna|dona',
  'robert|bob',
]);

const doubt = (
  a: PairSide,
  b: PairSide,
  proof: PairProof | null = 'shared_id',
  formerSurname: string | null = null,
) => pairDoubt(a, b, { proof, formerSurname, nicknames });

describe('without a proof no two records are one person', () => {
  it.each([
    ['one name, one seat, one day', side('Tess Holm'), side('Tess Holm')],
    ['two names that begin alike', side('Don Elm'), side('Donna Elm')],
    [
      'a father and the son who came three days after he left',
      side('Orrin Vale', [seat({ since: '2023-01-02', until: '2023-01-05' })]),
      side('Orrin Vale', [seat({ since: '2023-01-08' })]),
    ],
    ['nothing to compare', side('Tess Holm', []), side('Tess Holm', [])],
  ])('%s', (_, a, b) => {
    expect(doubt(a, b, null)).toBe('not_proven');
    expect(doubt(b, a, null)).toBe('not_proven');
  });
});

describe('names of two people are not taken for one, whatever the proof', () => {
  it.each([
    ['Don Elm', 'Donna Elm'],
    ['Dan Elm', 'Dana Elm'],
    ['Jo Elm', 'John Elm'],
    ['John Elm', 'Mary Reyes'],
    ['Mary Elm', 'Mary Reyes'],
    ['Joan Elm', 'K. Elm'],
    // The table has no name that both are short for.
    ['Don Elm', 'Dona Elm'],
    // One surname is not the other for a word that many begin with.
    ['Ana de la Cruz', 'Ana de la Vega'],
    ['Orrin A. Vale', 'Orrin B. Vale'],
    ['Orrin Albert Vale', 'Orrin Andrew Vale'],
    ['Orrin Vale', 'Orrin Vale Jr.'],
    ['Orrin Vale Sr.', 'Orrin Vale Jr.'],
    ['Orrin Vale Jr.', 'Orrin Vale II'],
    ['Orrin Vale 3rd', 'Orrin Vale'],
    // Nothing says who it is.
    ['Vale', 'Vale'],
    ['Vale', 'Orrin Vale'],
  ])('%s and %s', (a, b) => {
    for (const proof of ['shared_id', 'official_page'] as const) {
      expect(doubt(side(a), side(b), proof)).toBe('two_people');
      expect(doubt(side(b), side(a), proof)).toBe('two_people');
    }
  });

  it.each([
    ['2nd', null],
    ['3rd', null],
    ['Jr.', 'II'],
    // Nobody can read it, not even where both have it.
    ['the younger', null],
    ['the younger', 'the younger'],
  ])('with the suffixes %s and %s in their columns', (a, b) => {
    expect(doubt(side('Orrin Vale', [seat()], a), side('Orrin Vale', [seat()], b))).toBe(
      'two_people',
    );
  });

  it('with a suffix in the name that the column says otherwise', () => {
    const torn = side('Orrin Vale Jr.', [seat()], 'III');
    expect(doubt(torn, side('Orrin Vale III'))).toBe('two_people');
  });
});

describe('names that can be one person, with a proof', () => {
  it.each([
    ['Tess Holm', 'Tess Holm'],
    ['Tess Holm', 'Tess M. Holm'],
    ['Tess Marie Holm', 'Tess M. Holm'],
    ['T. Holm', 'Tess Holm'],
    ['Bob Vale', 'Robert Vale'],
    ['Tess Holm', 'Tess Holm-Reyes'],
    ['Tess Holm Reyes', 'Tess Reyes'],
    ['Ana de la Cruz', 'Ana Delacruz'],
    // The table knows Chris for both: the proof decides.
    ['Chris Elm', 'Christina Elm'],
  ])('%s and %s', (a, b) => {
    expect(doubt(side(a), side(b))).toBeNull();
    expect(doubt(side(b), side(a))).toBeNull();
  });

  it('and the same suffix, in the name or in its column', () => {
    expect(doubt(side('Orrin Vale Jr.'), side('Orrin Vale', [seat()], 'Jr'))).toBeNull();
    expect(doubt(side('Orrin Vale', [seat()], '3rd'), side('Orrin Vale III'))).toBeNull();
  });

  it('and a surname the pair says one of them had before', () => {
    const [before, after] = [side('Mary Elm'), side('Mary Reyes')];
    expect(doubt(before, after, 'official_page', 'Elm')).toBeNull();
    expect(doubt(after, before, 'official_page', 'Elm')).toBeNull();
    expect(doubt(before, after, 'official_page', 'Holm')).toBe('two_people');
    expect(doubt(before, side('John Reyes'), 'official_page', 'Elm')).toBe('two_people');
  });
});

describe('seats speak against a proof', () => {
  it('when they are two at one time', () => {
    const one = side('Tess Holm', [seat({ seatLabel: 'Ward 1' })]);
    expect(doubt(one, side('Tess Holm', [seat({ seatLabel: 'Ward 2' })]))).toBe('other_seat');
    expect(doubt(one, side('Tess Holm', [seat({ officeKey: 'zz-oak-mayor' })]))).toBe('other_seat');
    expect(doubt(one, side('Tess Holm', [seat({ seatLabel: 'WARD #1' })]))).toBeNull();
    expect(doubt(one, side('Tess Holm'))).toBeNull();
  });

  it('but one of the two records may know a second seat', () => {
    const board = seat({ officeKey: 'zz-elm-water-board' });
    const school = seat({ officeKey: 'zz-elm-school-board' });
    expect(doubt(side('Tess Holm'), side('Tess Holm', [seat(), board]))).toBeNull();
    expect(doubt(side('Tess Holm', [seat(), school]), side('Tess Holm', [seat(), board]))).toBe(
      'other_seat',
    );
  });

  it('and a seat whose days are not known counts as held at the same time', () => {
    const undated = seat({ officeKey: 'zz-oak-mayor', since: null, until: '2025-01-01' });
    expect(doubt(side('Tess Holm', [undated]), side('Tess Holm'))).toBe('other_seat');
  });

  it('when both came into one office on different days, however near', () => {
    const son = side('Orrin Vale');
    for (const since of ['2011-01-10', '2023-01-06', '2023-01-10']) {
      expect(doubt(side('Orrin Vale', [seat({ since })]), son)).toBe('other_term');
    }
    const father = [seat({ since: '2015-01-05', until: '2018-12-31' }), seat()];
    expect(doubt(side('Orrin Vale', father), son)).toBeNull();
  });

  it('but not when a day is not known, or the first seat was over before the next', () => {
    expect(doubt(side('Tess Holm', [seat({ since: null })]), side('Tess Holm'))).toBeNull();
    const before = seat({ officeKey: 'zz-oak-mayor', since: '2019-01-07', until: '2023-01-09' });
    expect(doubt(side('Tess Holm', [before]), side('Tess Holm'))).toBeNull();
  });
});

describe('the one seat of an office as the proof', () => {
  const mayor = (over: Partial<PairSeat> = {}): PairSeat =>
    seat({ officeKey: 'zz-elm-mayor', onlySeat: true, ...over });
  const holds = (name: string, over: Partial<PairSeat> = {}, more: readonly PairSeat[] = []) =>
    side(name, [mayor(over), ...more]);
  const other = holds('Tess Holm', { since: '2023-01-16' });

  it('shows that two lists name one holder', () => {
    expect(doubt(holds('Tess Holm'), other, 'one_seat')).toBeNull();
    expect(doubt(other, holds('Tess M. Holm'), 'one_seat')).toBeNull();
    expect(doubt(holds('Bob Vale'), holds('Robert Vale'), 'one_seat')).toBeNull();
    const earlier = mayor({ since: '2015-01-05', until: '2018-12-31', open: false });
    expect(doubt(holds('Tess Holm', {}, [earlier]), other, 'one_seat')).toBeNull();
  });

  it.each<[string, PairSide]>([
    [
      'the office has more seats, or nobody knows how many',
      holds('Tess Holm', { onlySeat: false }),
    ],
    ['a first day is missing', holds('Tess Holm', { since: null })],
    ['the first days are more than seven days apart', holds('Tess Holm', { since: '2023-01-08' })],
    ['the term of one is over', holds('Tess Holm', { open: false })],
    ['they are in two offices', side('Tess Holm')],
    ['one holds nothing', side('Tess Holm', [])],
    ['the names are of two people', holds('Joan Holm')],
    ['a middle initial differs', holds('Tess A. Holm')],
    ['one of them has a suffix', holds('Tess Holm Jr.')],
    ['a first name is an initial', holds('T. Holm')],
    ['a first name is two initials', holds('T.M. Holm')],
    ['a first name is an initial before a middle name', holds('T. Marie Holm')],
  ])('shows nothing where %s', (what, one) => {
    const second = what.startsWith('a middle') ? holds('Tess B. Holm') : other;
    expect(doubt(one, second, 'one_seat')).toBe('not_proven');
    expect(doubt(second, one, 'one_seat')).toBe('not_proven');
  });

  it('and other seats still speak against it', () => {
    const council = seat({ officeKey: 'zz-elm-council' });
    const school = seat({ officeKey: 'zz-elm-school-board' });
    expect(
      doubt(holds('Tess Holm', {}, [council]), holds('Tess Holm', {}, [school]), 'one_seat'),
    ).toBe('other_seat');
    const later = seat({ officeKey: 'zz-elm-council', since: '2024-01-08' });
    expect(
      doubt(holds('Tess Holm', {}, [council]), holds('Tess Holm', {}, [later]), 'one_seat'),
    ).toBe('other_term');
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
    former_surname: null,
  };
  const proof = { proof: 'shared_id', source_url: 'https://example.gov/register', quote: 'a = b' };

  it('takes a bare pair and a pair with its proof', () => {
    expect(BPersonMergeSchema.safeParse(row).success).toBe(true);
    expect(BPersonMergeSchema.safeParse({ ...row, ...proof }).success).toBe(true);
    expect(BPersonMergeSchema.safeParse({ ...row, ...proof, former_surname: 'Elm' }).success).toBe(
      true,
    );
  });

  it('takes the one seat of an office as a proof with and without a source', () => {
    expect(BPersonMergeSchema.safeParse({ ...row, proof: 'one_seat' }).success).toBe(true);
    expect(BPersonMergeSchema.safeParse({ ...row, ...proof, proof: 'one_seat' }).success).toBe(
      true,
    );
  });

  it.each([
    ['another key', { source_key: 'openstates:b|list:a' }],
    ['one key twice', { source_key: 'list:a|list:a', new_key: 'list:a' }],
    ['a proof without its source', { proof: 'shared_id' }],
    ['a source without a proof', { source_url: 'https://example.gov/register' }],
    ['a former surname without a source', { former_surname: 'Elm' }],
    ['an unknown proof', { ...proof, proof: 'same_name' }],
    ['a source without its words', { proof: 'one_seat', source_url: proof.source_url }],
    [
      'another surname on the word of the seat',
      { ...proof, proof: 'one_seat', former_surname: 'Elm' },
    ],
  ])('refuses %s', (_, over) => {
    expect(BPersonMergeSchema.safeParse({ ...row, ...over }).success).toBe(false);
  });
});
