import { describe, expect, it } from 'vitest';
import { rulesFor } from '../rules-for.ts';
import type { OfficeRef } from '../types.ts';
import { STATE_MODULES, TERRITORY_MODULES } from './index.ts';
import { PR_GENERAL, PR_MUNI_GENERAL, PR_MUNI_PARTISAN, PR_PARTISAN, prRules } from './pr.ts';

function sampleOffice(overrides: Partial<OfficeRef> = {}): OfficeRef {
  return {
    state: 'PR',
    templateKey: 'governor',
    officeTypeId: 'governor',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: PR_GENERAL,
    trackSet: PR_PARTISAN,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

describe('Puerto Rico rules module', () => {
  it('registers PR in TERRITORY_MODULES while keeping STATE_MODULES at 51 jurisdictions', () => {
    expect(STATE_MODULES.size).toBe(51);
    expect(STATE_MODULES.has('PR')).toBe(false);
    expect(TERRITORY_MODULES.get('PR')).toBe(prRules);
    expect(rulesFor('PR')).toBe(prRules);
  });

  it('computes quadrennial general and June primary contests for Governor and municipalities', () => {
    const gov2028 = prRules.contests({ office: sampleOffice(), year: 2028 });
    expect(gov2028.map((c) => [c.kind, c.date])).toEqual([
      ['primary', '2028-06-04'],
      ['general', '2028-11-07'],
    ]);

    const gov2026 = prRules.contests({ office: sampleOffice(), year: 2026 });
    expect(gov2026).toEqual([]);

    const muniOffice = sampleOffice({
      templateKey: 'pr-municipal-legislature-16',
      officeTypeId: 'city-council',
      jurisdictionKind: 'city',
      schedule: PR_MUNI_GENERAL,
      trackSet: PR_MUNI_PARTISAN,
    });
    const muni2028 = prRules.contests({ office: muniOffice, year: 2028 });
    expect(muni2028.map((c) => [c.kind, c.date])).toEqual([
      ['primary', '2028-06-04'],
      ['general', '2028-11-07'],
    ]);
  });

  it('computes December candidacy filing window and February endorsement deadline for 2028', () => {
    const office = sampleOffice();
    const tracks = prRules.filingTracks({
      office,
      contest: { kind: 'primary', party: 'other', date: '2028-06-04' },
    });
    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.opensOn).toMatchObject({ value: '2027-12-01' });
    expect(tracks[0]?.closesOn.value).toBe('2027-12-30');
    expect(tracks[0]?.closesTime?.value).toBe('12:00');
    expect(tracks[0]?.petitionDue?.value).toBe('2028-02-15');
  });
});
