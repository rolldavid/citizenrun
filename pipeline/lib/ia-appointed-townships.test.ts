import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  IA_APPOINTED_TOWNSHIPS_FILE,
  IowaAppointedTownshipsFileSchema,
  isIowaAppointedTownship,
  normalizeIowaTownshipName,
} from './ia-appointed-townships.ts';
import { repoRoot } from './paths.ts';

describe('Iowa appointed townships registry', () => {
  it('validates data/ia-appointed-townships.yaml and covers both countywide and per-township exclusions', () => {
    const raw = readFileSync(join(repoRoot(), 'data', IA_APPOINTED_TOWNSHIPS_FILE), 'utf8');
    const parsed = IowaAppointedTownshipsFileSchema.parse(parse(raw));
    expect(parsed.state).toBe('IA');
    expect(parsed.counties.length).toBe(15);

    const countywide = parsed.counties
      .filter((c) => c.all_townships === true)
      .map((c) => [c.county_geoid, c.county]);
    expect(countywide).toEqual([
      ['19137', 'Montgomery'],
      ['19143', 'Osceola'],
    ]);

    const namedCount = parsed.counties.reduce((sum, c) => sum + (c.townships?.length ?? 0), 0);
    expect(namedCount).toBe(157);
  });

  it('excludes every township in Osceola (19143) and Montgomery (19137) counties', () => {
    expect(isIowaAppointedTownship('19143', 'Baker township')).toBe(true);
    expect(isIowaAppointedTownship('19143', 'Holman Township')).toBe(true);
    expect(isIowaAppointedTownship('19137', 'Red Oak township')).toBe(true);
    expect(isIowaAppointedTownship('19137', 'Washington township')).toBe(true);
  });

  it('matches per-township appointed entries strictly inside their county', () => {
    // Adair (19001): Eureka and Walnut are appointed; Richland and Washington are elected.
    expect(isIowaAppointedTownship('19001', 'Eureka township')).toBe(true);
    expect(isIowaAppointedTownship('19001', 'Walnut Twp.')).toBe(true);
    expect(isIowaAppointedTownship('19001', 'Richland township')).toBe(false);
    expect(isIowaAppointedTownship('19001', 'Washington township')).toBe(false);

    // Cerro Gordo (19033): Mt. Vernon normalizes to Mount Vernon township.
    expect(isIowaAppointedTownship('19033', 'Mount Vernon township')).toBe(true);
    expect(isIowaAppointedTownship('19033', 'Clear Lake township')).toBe(false);

    // Same-name township in an elected county (Boone 19015 Washington) is never excluded.
    expect(isIowaAppointedTownship('19015', 'Washington township')).toBe(false);
    expect(isIowaAppointedTownship(null, 'Washington township')).toBe(false);
  });

  it('normalizes township name variants consistently', () => {
    expect(normalizeIowaTownshipName('Mt. Valley Township')).toBe('mount valley');
    expect(normalizeIowaTownshipName('St. Ansgar Twp.')).toBe('saint ansgar');
    expect(normalizeIowaTownshipName("Allen's Grove township")).toBe('allens grove');
  });
});
