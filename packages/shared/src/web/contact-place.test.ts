import { describe, expect, it } from 'vitest';
import { createI18n } from '../i18n/index.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { JurisdictionKind } from '../schemas/civic.ts';
import { contactLinkLabel } from './contact-place.ts';

const t = createI18n().getFixedT('en') as unknown as TFunction;

describe('contactLinkLabel', () => {
  const said = (kind: JurisdictionKind, name: string, state = 'ZZ'): string =>
    contactLinkLabel({ kind, name, state }, t);

  it("names the government, and a town's as a town whatever its stored kind", () => {
    expect(said('city', 'Alder city')).toBe('Contact the city');
    expect(said('city', 'Alder town')).toBe('Contact the town');
    expect(said('township', 'Alder town')).toBe('Contact the town');
    expect(said('township', 'Alder township')).toBe('Contact the township');
    expect(said('city', 'Alder village')).toBe('Contact the village');
    expect(said('city', 'Alder borough')).toBe('Contact the borough');
    expect(said('county', 'Wren County')).toBe('Contact the county');
    expect(said('county', 'Wren Parish')).toBe('Contact the parish');
    expect(said('state', 'Fixture State')).toBe('Contact the state');
    expect(said('school_district', 'Wren Unified School District')).toBe(
      'Contact the school district',
    );
    expect(said('school_district', 'Wren County Schools')).toBe('Contact the school district');
    expect(said('special_district', 'Wren Water District')).toBe('Contact the district');
    expect(said('coop', 'Wren Electric Coop')).toBe('Contact the cooperative');
    expect(said('party', 'Fixture Party')).toBe('Contact the party');
  });

  it('a government whose name says no unit is called none', () => {
    expect(said('city', 'Alder')).toBe('Official contact page');
    expect(said('city', 'Alder unified government')).toBe('Official contact page');
    expect(said('special_district', 'Wren Port Authority')).toBe('Official contact page');
    expect(said('nation', 'Fixture Nation')).toBe('Official contact page');
    expect(said('school_district', 'Wren Unified')).toBe('Official contact page');
  });

  it('a college is not called a school district', () => {
    expect(said('school_district', 'Alder Comm College')).toBe('Official contact page');
    expect(said('school_district', 'Alder Community College District')).toBe(
      'Contact the district',
    );
  });

  it('the District of Columbia and the territories are not called states', () => {
    for (const code of ['DC', 'PR', 'GU', 'VI', 'AS', 'MP']) {
      expect(said('state', 'Fixture Place', code), code).toBe('Official contact page');
    }
  });
});
