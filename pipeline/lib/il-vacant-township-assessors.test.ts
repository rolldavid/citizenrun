import { describe, expect, it } from 'vitest';
import {
  ilVacantAssessorCountyByGeoid,
  loadIlVacantTownshipAssessorsSync,
  totalIlVacantAssessorSeats,
} from './il-vacant-township-assessors.ts';

describe('Illinois documented vacant township assessor seats registry', () => {
  it('validates data/il-vacant-township-assessors.yaml and accounts for all 95 documented vacant seats across 13 counties', () => {
    const file = loadIlVacantTownshipAssessorsSync();
    expect(file).not.toBeNull();
    if (file === null) return;

    expect(file.state).toBe('IL');
    expect(file.counties).toHaveLength(13);
    expect(totalIlVacantAssessorSeats(file)).toBe(95);

    const byCounty = new Map(file.counties.map((c) => [c.county, c.vacant_count]));
    expect(Object.fromEntries(byCounty)).toEqual({
      Fulton: 25,
      Stephenson: 16,
      Montgomery: 14,
      Iroquois: 10,
      Grundy: 8,
      Madison: 6,
      Crawford: 4,
      Brown: 3,
      Fayette: 3,
      'Jo Daviess': 2,
      Macoupin: 2,
      Moultrie: 1,
      Will: 1,
    });

    const fulton = ilVacantAssessorCountyByGeoid('17057', file);
    expect(fulton?.source_url).toBe(
      'https://fultoncountyil.gov/officials/appointed/about-the-supervisor-of-assessment/township-assessors/',
    );
    expect(fulton?.status_note).toContain('No Candidate, assessed by the county');
  });
});
