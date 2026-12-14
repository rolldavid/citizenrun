import { describe, expect, it } from 'vitest';
import { nameKey, nameKeyReadings, namesShareKey, sourceKeyName } from './name-key.ts';

/**
 * The thirty names of L-name-key-mirror, in order. The database's parity test holds the same
 * constant and compares each row with os_name_key.
 */
const NAME_KEY_FIXTURES: readonly (readonly [string | null, string | null, string | null])[] = [
  ['JOHN', 'SMITH', 'john smith'],
  ['Mary', 'Kopechne', 'mary kopechne'],
  ['Maria', 'Garcia Lopez', 'maria garcia lopez'],
  ['Robert', 'Smith', 'robert smith'],
  ['Katherine', "O'Brien", 'katherine obrien'],
  ['Juan', 'de la Cruz', 'juan de la cruz'],
  ['Jane', 'Doe', 'jane doe'],
  [null, 'Cher', 'cher'],
  ['Mary', 'V', 'mary v'],
  ['Ann', 'Lee', 'ann lee'],
  ['Anne', 'Lee', 'anne lee'],
  ['James', 'Miller', 'james miller'],
  ['James', 'Milner', 'james milner'],
  ['Jon', 'Smith', 'jon smith'],
  ['Joan', 'Smith', 'joan smith'],
  ['William', 'Johnson', 'william johnson'],
  ['Bill', 'Johnson', 'bill johnson'],
  ['Bob', 'Smith', 'bob smith'],
  ['José', "O'Brien-García", 'jose obrien garcia'],
  ['Zoë', 'Saldaña', 'zoe saldana'],
  ['François', 'Côté', 'francois cote'],
  ['Renée', 'Fleming-Núñez', 'renee fleming nunez'],
  ['Björn', 'Ångström', 'bjorn angstrom'],
  ['Łukasz', 'Wróbel', 'lukasz wrobel'],
  ['Søren', 'Kierkegaard', 'soren kierkegaard'],
  ['Hans', 'Groß', 'hans gross'],
  ['Mary-Kate', 'Olsen', 'mary kate olsen'],
  ['  Ana  ', ' María ', 'ana maria'],
  [null, null, null],
  ['', '', null],
];

describe('nameKey', () => {
  it('has thirty fixture names', () => {
    expect(NAME_KEY_FIXTURES).toHaveLength(30);
  });

  for (const [index, [first, last, expected]] of NAME_KEY_FIXTURES.entries()) {
    it(`name ${String(index + 1)} gives its key`, () => {
      expect(nameKey(first, last)).toBe(expected);
    });
  }

  it('José O’Brien-García', () => {
    expect(nameKey('José', "O'Brien-García")).toBe('jose obrien garcia');
  });

  it('maps the letters that have no decomposition', () => {
    expect(nameKey('Æsa Œuvre', 'Đorđe Þór Ðan Kıvanç')).toBe('aesa oeuvre dorde thor dan kivanc');
  });

  it('maps letters as the database unaccent rules do, past the decomposable ones', () => {
    expect(nameKey('Ħasan', 'Ŧomić')).toBe('hasan tomic');
    expect(nameKey('Ŀuka', 'Ŋgata')).toBe('luka ngata');
    expect(nameKey('Ĳsbrand', 'ſmith')).toBe('ijsbrand smith');
  });

  it('drops a letter the database unaccent rules leave alone', () => {
    expect(nameKey('Ǽsa', 'Ǿlsen')).toBe('sa lsen');
  });

  it('keeps digits and drops other symbols', () => {
    expect(nameKey('Agent 47', 'Smith!')).toBe('agent 47 smith');
  });

  it('returns null when nothing but symbols remains', () => {
    expect(nameKey('---', '')).toBeNull();
  });
});

describe('nameKey with hyphenated and multi-part surnames (D-1016)', () => {
  it('reads a hyphen as a space, so a hyphenated surname matches it written with a space', () => {
    expect(nameKey('Quinna', 'Talvoro-Brisk')).toBe('quinna talvoro brisk');
    expect(nameKey('QUINNA', 'TALVORO BRISK')).toBe('quinna talvoro brisk');
    expect(nameKey('Jean-Pell', 'Ostrander')).toBe('jean pell ostrander');
  });

  it('reads every dash the unaccent rules turn into a hyphen as a space', () => {
    for (const dash of ['\u2010', '\u2011', '\u2013', '\u2014', '\u2212', '\uff0d', '\u00ad']) {
      expect(nameKey('Quinna', `Talvoro${dash}Brisk`)).toBe('quinna talvoro brisk');
    }
  });

  it('joins an apostrophe and keeps particles as words', () => {
    expect(nameKey('Orlan', "D'Vessary")).toBe('orlan dvessary');
    expect(nameKey('Orlan', 'de la Vessary')).toBe('orlan de la vessary');
    expect(nameKey('Orlan', 'van Brisk')).toBe('orlan van brisk');
    expect(nameKey('Orlan', 'St. Vessary')).toBe('orlan st vessary');
  });
});

describe('sourceKeyName', () => {
  it('keeps the first form of person source keys: a hyphen removed, not split', () => {
    expect(sourceKeyName('Quinna', 'Talvoro-Brisk')).toBe('quinna talvorobrisk');
    expect(sourceKeyName('Quinna', 'Talvoro\u2013Brisk')).toBe('quinna talvorobrisk');
    expect(sourceKeyName('José', "O'Brien-García")).toBe('jose obriengarcia');
  });

  it('equals nameKey for a name with no hyphen or dash', () => {
    for (const [first, last] of [
      ['Orlan', "D'Vessary"],
      ['Zoë', 'Saldaña'],
      ['Orlan', 'de la Vessary'],
    ] as const) {
      expect(sourceKeyName(first, last)).toBe(nameKey(first, last));
    }
  });

  it('is null exactly when nameKey is', () => {
    expect(sourceKeyName('---', '')).toBeNull();
    expect(sourceKeyName(null, null)).toBeNull();
  });
});

describe('nameKeyReadings', () => {
  it('reads a middle word before the last name as the first part of a two-part surname', () => {
    expect(nameKeyReadings({ first: 'QUINNA', middle: 'TALVORO', last: 'BRISK' })).toEqual([
      'quinna brisk',
      'quinna talvoro brisk',
    ]);
  });

  it('never reads an initial as part of a surname', () => {
    expect(nameKeyReadings({ first: 'Quinna', middle: 'T.', last: 'Brisk' })).toEqual([
      'quinna brisk',
    ]);
  });

  it('matches a hyphenated surname with the same surname written with a space', () => {
    expect(
      namesShareKey(
        { first: 'Quinna', middle: null, last: 'Talvoro-Brisk' },
        { first: 'QUINNA', middle: 'TALVORO', last: 'BRISK' },
      ),
    ).toBe(true);
    expect(
      namesShareKey(
        { first: 'Quinna', middle: null, last: 'Talvoro-Brisk' },
        { first: 'Quinna', middle: null, last: 'Brisk' },
      ),
    ).toBe(false);
  });
});
