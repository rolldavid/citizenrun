import { describe, expect, it } from 'vitest';
import type { RegistryBoundary } from '../../lib/data-files.ts';
import {
  districtNameKey,
  layerFeatures,
  maTownHousingAuthorityTown,
  matchRegistryFeatures,
  registryUnits,
} from './registry-boundaries.ts';
import type { RegistryFeature } from './registry-boundaries.ts';

describe('special-district boundary matching, dissolve, and MA town housing coterminous rules', () => {
  it('expands Metro., Dist., Vly., Cen., and Sw and drops # and No. in districtNameKey when expandAbbreviations is set', () => {
    expect(districtNameKey('Rendezvous Metro. Dist. No. 4', { expandAbbreviations: true })).toBe(
      'rendezvous 4',
    );
    expect(
      districtNameKey('Rendezvous Metropolitan District #4', { expandAbbreviations: true }),
    ).toBe('rendezvous 4');
    expect(districtNameKey('Sw Vly. Cen. Water Dist.', { expandAbbreviations: true })).toBe(
      'southwest valley central',
    );
    expect(
      districtNameKey('Southwest Valley Central Water District', { expandAbbreviations: true }),
    ).toBe('southwest valley central');
  });

  it('matches Colorado DOLA districts in order: lgid -> lgname -> prev_name', () => {
    const units = registryUnits([
      {
        key: 'county_approx:co_dola:68101',
        jurisdictionKey: 'co_dola:68101',
        name: 'Alpha Metropolitan District No. 1',
        level: 'special',
        quality: 'county_approx',
        via: 'tiger:county:08001',
      },
      {
        key: 'county_approx:census:123456',
        jurisdictionKey: 'census:123456',
        name: 'Rendezvous Metropolitan District No. 4',
        level: 'special',
        quality: 'county_approx',
        via: 'tiger:county:08049',
      },
      {
        key: 'county_approx:census:654321',
        jurisdictionKey: 'census:654321',
        name: 'Southwest Valley Central Water District',
        level: 'special',
        quality: 'county_approx',
        via: 'tiger:county:08059',
      },
    ]);
    expect(units.length).toBe(3);

    const features: RegistryFeature[] = [
      {
        rid: 'f1',
        name: 'Renamed Alpha Metro Dist 1',
        prevName: null,
        featureId: '68101',
        unitIdPrefix: 'co_dola:',
        layer: 'Colorado Special District Mapping Project',
      },
      {
        rid: 'f2',
        name: 'Trailside Metropolitan District No. 4',
        prevName: 'Rendezvous Metro. Dist. #4',
        featureId: '99999',
        unitIdPrefix: 'co_dola:',
        layer: 'Colorado Special District Mapping Project',
      },
      {
        rid: 'f3',
        name: 'Sw Vly. Cen. Water Dist.',
        prevName: null,
        featureId: '88888',
        unitIdPrefix: 'co_dola:',
        layer: 'Colorado Special District Mapping Project',
      },
    ];

    const res = matchRegistryFeatures(features, units, () => true);
    expect(res.unmatched).toBe(0);
    expect(res.ambiguous).toBe(0);
    expect(res.matched.get('68101')?.rid).toBe('f1');
    expect(res.matched.get('123456')?.rid).toBe('f2');
    expect(res.matched.get('654321')?.rid).toBe('f3');
  });

  it('dissolves multi-parcel layers by district name and excludes Ventura Fillmore-Piru', async () => {
    const sq = (x: number, y: number) => ({
      type: 'Polygon',
      coordinates: [
        [
          [x, y],
          [x + 0.01, y],
          [x + 0.01, y + 0.01],
          [x, y + 0.01],
          [x, y],
        ],
      ],
    });
    const boundary: RegistryBoundary = {
      url: 'https://gis.example.gov/arcgis/rest/services/Tax/MapServer/2',
      format: 'geojson',
      name_field: 'FireProtection',
      id_field: 'FireProtection',
      dissolve_by_name: true,
      exclude_names: ['Fillmore-Piru'],
      type_field: null,
      type_values: null,
      licence_text: 'Public fixture',
      retrieved_on: '2026-12-30',
    };
    const out = await layerFeatures(
      [
        {
          properties: { FireProtection: 'Brimfield Fire Protection District' },
          geometry: sq(-89.8, 40.8),
        },
        {
          properties: { FireProtection: 'Brimfield Fire Protection District' },
          geometry: sq(-89.7, 40.8),
        },
        { properties: { FireProtection: 'Fillmore-Piru' }, geometry: sq(-118.9, 34.4) },
      ],
      boundary,
      'Peoria Fixture',
      'l0',
    );
    expect(out.features.length).toBe(1);
    expect(out.features[0]?.name).toBe('Brimfield Fire Protection District');
    expect(out.features[0]?.coords.length).toBe(2);
  });

  it('applies the Massachusetts town housing authority coterminous rule to towns only', () => {
    expect(maTownHousingAuthorityTown('Concord Housing Authority')).toBe('concord');
    expect(maTownHousingAuthorityTown('Lexington Housing Authority')).toBe('lexington');
    expect(maTownHousingAuthorityTown('Boston Housing Authority')).toBeNull();
    expect(maTownHousingAuthorityTown('Cambridge Housing Authority')).toBeNull();
    expect(maTownHousingAuthorityTown('Amherst Housing Authority')).toBeNull();
    expect(maTownHousingAuthorityTown('Berkshire Regional Housing Authority')).toBeNull();
  });
});
