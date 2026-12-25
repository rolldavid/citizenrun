import { describe, expect, it } from 'vitest';

import { inStoreNames, withTexts } from './store-names';

describe('inStoreNames', () => {
  it('names every place in the store art as an ordinary one, at any depth', () => {
    const onPress = (): void => undefined;
    expect(
      inStoreNames({
        title: 'Fixture County Treasurer',
        places: [{ name: 'Fixture Wren County' }, { name: '100 Fixture Street' }],
        form: 'Fixture Declaration of Candidacy',
        count: 6,
        none: null,
        onPress,
      }),
    ).toEqual({
      title: 'Wren County Treasurer',
      places: [{ name: 'Wren County' }, { name: '100 Main Street' }],
      form: 'Declaration of Candidacy',
      count: 6,
      none: null,
      onPress,
    });
  });
});

describe('withTexts', () => {
  it('changes the texts of a value and leaves the value it was given alone', () => {
    const given = { on: '2026-11-15', days: [12] };
    expect(withTexts(given, (text) => text.replace('2026', '2027'))).toEqual({
      on: '2027-11-15',
      days: [12],
    });
    expect(given.on).toBe('2026-11-15');
  });
});
