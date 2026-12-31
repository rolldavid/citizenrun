import { describe, expect, it } from 'vitest';
import {
  censusEditionSpec,
  censusGazetteerSpec,
  compareCensusUnits,
  formatCensusUnitDiffLines,
  parseCensusGazetteerTsv,
} from './census-unit-diff.ts';
import type { ComparableUnit } from './census-unit-diff.ts';

describe('censusEditionSpec', () => {
  it('builds parameterized URLs and filenames for future Census GUS editions', () => {
    expect(censusEditionSpec(2027)).toEqual({
      edition: '2027',
      url: 'https://www2.census.gov/programs-surveys/gus/datasets/2027/gov_units_2027.zip',
      zipFile: 'gov_units_2027.zip',
      workbookFile: 'Govt_Units_2027_Final.xlsx',
    });
    expect(() => censusEditionSpec('2020')).toThrow(RangeError);
  });
});

describe('compareCensusUnits', () => {
  it('detects equal-total unit turnover (ended + added) instead of comparing totals', () => {
    const baseline: ComparableUnit[] = [
      { pid6: '177520', state: 'WI', kind: 'township', name: 'Town of Campbell', status: 'active' },
      {
        pid6: '136798',
        state: 'WI',
        kind: 'township',
        name: 'Town of Bloomfield',
        status: 'active',
      },
      { pid6: '100001', state: 'IL', kind: 'city', name: 'North City', status: 'active' },
      {
        pid6: '100002',
        state: 'IL',
        kind: 'township',
        name: 'Oak Park Township',
        status: 'active',
      },
      {
        pid6: '100003',
        state: 'NY',
        kind: 'school_district',
        name: 'New Suffolk UFSD',
        status: 'active',
      },
      {
        pid6: '100004',
        state: 'AL',
        kind: 'school_district',
        name: 'Dallas County Schools',
        status: 'active',
        dependentParent: null,
      },
      { pid6: '110630', state: 'ND', kind: 'school_district', name: 'Bakker 10', status: 'active' },
    ];

    const candidate: ComparableUnit[] = [
      // Same WI total (2), but 2 ended and 2 added!
      {
        pid6: '999001',
        state: 'WI',
        kind: 'city',
        name: 'Village of French Island',
        status: 'active',
      },
      { pid6: '999002', state: 'WI', kind: 'township', name: 'Town of Harrison', status: 'active' },
      // Renamed by PID6
      { pid6: '100001', state: 'IL', kind: 'city', name: 'Coello', status: 'active' },
      // Oak Park Township absent from active township map layer -> coterminous allowlist protects it!
      // New Suffolk marked inactive (dormant) -> retained, NOT ended!
      {
        pid6: '100003',
        state: 'NY',
        kind: 'school_district',
        name: 'New Suffolk UFSD',
        status: 'inactive',
      },
      // School district moved to dependent state parent (state takeover signal)
      {
        pid6: '100004',
        state: 'AL',
        kind: 'school_district',
        name: 'Dallas County Schools',
        status: 'active',
        dependentParent: 'State of Alabama',
      },
      // School district marked closed (status 2) -> ended
      { pid6: '110630', state: 'ND', kind: 'school_district', name: 'Bakker 10', status: 'closed' },
    ];

    const diff = compareCensusUnits(baseline, candidate, {
      comparedOn: '2027-01-11',
      baselineEdition: '2026',
      candidateEdition: '2027',
    });

    expect(diff.baselineCount).toBe(7);
    expect(diff.candidateCount).toBe(6);
    expect(diff.allowlistedCoterminousSkipped).toBe(1);
    expect(diff.dormantRetained).toBe(1);

    expect(diff.ended).toEqual([
      {
        kind: 'ended',
        state: 'ND',
        unitKind: 'school_district',
        pid6: '110630',
        fipsCode: null,
        name: 'Bakker 10',
        reason: 'census_closed',
      },
      {
        kind: 'ended',
        state: 'WI',
        unitKind: 'township',
        pid6: '136798',
        fipsCode: null,
        name: 'Town of Bloomfield',
        reason: 'missing_from_census',
      },
      {
        kind: 'ended',
        state: 'WI',
        unitKind: 'township',
        pid6: '177520',
        fipsCode: null,
        name: 'Town of Campbell',
        reason: 'missing_from_census',
      },
    ]);

    expect(diff.added.map((u) => u.name)).toEqual(['Town of Harrison', 'Village of French Island']);

    expect(diff.renamed).toEqual([
      {
        kind: 'renamed',
        state: 'IL',
        unitKind: 'city',
        pid6: '100001',
        fipsCode: null,
        previousName: 'North City',
        currentName: 'Coello',
      },
    ]);

    expect(diff.statusChanged).toEqual([
      {
        kind: 'status_changed',
        state: 'AL',
        unitKind: 'school_district',
        pid6: '100004',
        fipsCode: null,
        name: 'Dallas County Schools',
        previousStatus: 'active',
        currentStatus: 'active',
        dependentParent: 'State of Alabama',
      },
      {
        kind: 'status_changed',
        state: 'NY',
        unitKind: 'school_district',
        pid6: '100003',
        fipsCode: null,
        name: 'New Suffolk UFSD',
        previousStatus: 'active',
        currentStatus: 'inactive',
        dependentParent: null,
      },
    ]);

    const lines = formatCensusUnitDiffLines(diff).join('\n');
    expect(lines).toContain('Monthly Census unit diff (2026 -> 2027, 2027-01-11)');
    expect(lines).toContain('Town of Campbell');
    expect(lines).toContain('Village of French Island');
  });

  it('builds parameterized Gazetteer URLs and parses active vs inactive places while skipping CDPs', () => {
    expect(censusGazetteerSpec(2026)).toEqual({
      edition: '2026',
      placesUrl:
        'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_place_national.zip',
      cousubsUrl:
        'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_cousubs_national.zip',
    });

    const tsv = [
      'USPS\tGEOID\tANSICODE\tNAME\tLSAD\tFUNCSTAT',
      'KS\t2033250\t02394430\tHoward city\t25\tA',
      'OH\t3966222\t02399057\tRendville village\t47\tI',
      'KS\t2099999\t02399999\tSample Unincorporated CDP\t57\tS',
    ].join('\n');
    const parsed = parseCensusGazetteerTsv(tsv, 'city');
    expect(parsed).toEqual([
      {
        pid6: null,
        state: 'KS',
        kind: 'city',
        name: 'Howard city',
        fipsCode: '2033250',
        status: 'active',
        funcstat: 'A',
        dependentParent: null,
      },
      {
        pid6: null,
        state: 'OH',
        kind: 'city',
        name: 'Rendville village',
        fipsCode: '3966222',
        status: 'inactive',
        funcstat: 'I',
        dependentParent: null,
      },
    ]);
  });
});
