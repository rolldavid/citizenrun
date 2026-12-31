import { describe, expect, it } from 'vitest';
import { createI18n } from '../i18n/index.ts';
import type { TFunction } from '../i18n/index.ts';
import {
  describeDistrictBoundary,
  presentDistrictBoundaryNotice,
} from './boundary-transparency.ts';

describe('boundary-transparency', () => {
  it('describes all four exact boundary kinds and never calls an unmapped district "your district"', () => {
    expect(
      describeDistrictBoundary({
        geometryQuality: 'exact',
        boundaryKind: 'tax_map',
        mapYear: '2025',
      }),
    ).toEqual({
      kind: 'tax_map',
      mayServeOnly: false,
      sectionHeading: null,
      sentence: 'Border from the county tax map, 2025.',
    });

    expect(
      describeDistrictBoundary({
        geometryQuality: 'exact',
        boundaryKind: 'tax_map',
        mapYear: 'January 2022',
      }).sentence,
    ).toBe('Map of January 2022, the border may have moved since.');

    expect(
      describeDistrictBoundary({
        geometryQuality: 'exact',
        boundaryKind: 'service_area',
      }).sentence,
    ).toBe('Area where this fire department answers, the tax border can differ.');

    expect(
      describeDistrictBoundary({
        geometryQuality: 'exact',
        boundaryKind: 'coterminous',
        coterminousScope: 'town',
      }).sentence,
    ).toBe('This district covers the whole town.');

    const unmapped = describeDistrictBoundary({
      geometryQuality: 'county_approx',
      countyName: 'Fulton County',
    });
    expect(unmapped).toEqual({
      kind: 'none',
      mayServeOnly: true,
      sectionHeading: 'May serve your address',
      sentence:
        'This district covers parts of Fulton County. We do not know yet if your address lies in it. Your property tax bill usually names the districts that tax you.',
    });
    expect(unmapped.sentence.toLowerCase()).not.toContain('your district');
  });

  it('presents matching translated notices from the office i18n catalog', () => {
    const t = createI18n().getFixedT('en') as unknown as TFunction;
    const notice = presentDistrictBoundaryNotice(
      { geometryQuality: 'county_approx', countyName: 'Fulton County' },
      t,
    );
    expect(notice.sectionHeading).toBe('May serve your address');
    expect(notice.sentence).toBe(
      'This district covers parts of Fulton County. We do not know yet if your address lies in it. Your property tax bill usually names the districts that tax you.',
    );
  });
});
