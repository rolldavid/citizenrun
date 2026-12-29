import { describe, expect, it } from 'vitest';

import { districtTitle } from './district-title.ts';

describe('districtTitle', () => {
  it('tells the number of a body from the number of its district', () => {
    expect(districtTitle('Public Utility District 1 District 1')).toBe(
      'Public Utility District 1, District 1',
    );
    expect(districtTitle('Water District 12 District 3, ZZ')).toBe(
      'Water District 12, District 3, ZZ',
    );
  });

  it('leaves every other name as it is written', () => {
    for (const name of ['District 1', 'Wren County', 'School District 12', 'Precinct 4 North']) {
      expect(districtTitle(name)).toBe(name);
    }
  });
});
