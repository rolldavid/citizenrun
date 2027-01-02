import { describe, expect, it } from 'vitest';
import { directoryRow } from '../../sources/state-local-rosters/types.ts';
import type { UnitRecord } from '../../sources/state-local-rosters/official-site.ts';
import {
  DEFAULT_ONBOARDGOV_MAX_TENANTS,
  matchOnBoardGovTenantsToUnits,
  mergeOnBoardGovRows,
  selectOnBoardGovRotatingSlice,
} from './shared-systems.ts';

function makeOnBoardRow(host: string, unitName: string, full: string) {
  const [first, last] = full.split(' ');
  return directoryRow({
    directory: 'onboardgov',
    unit: { state: 'MA', kind: 'city', name: unitName, county: null },
    officeTitle: 'Select Board Member',
    bodyName: 'Select Board',
    holder: {
      full,
      first: first ?? null,
      middle: null,
      last: last ?? null,
      suffix: null,
      nickname: null,
    },
    selection: 'elected',
    sourceUrl: `https://${host}/board/101`,
    quote: `${unitName} | ${full}`,
    readOn: '2026-12-30',
  });
}

describe('shared-systems OnBoardGOV rotation and incremental merge', () => {
  it('matches elected OnBoardGOV tenants deterministically by unitKey or parent host and rotates nightly slices', () => {
    expect(DEFAULT_ONBOARDGOV_MAX_TENANTS).toBe(20);
    const units: UnitRecord[] = [
      {
        source_key: 'census:250001',
        state: 'MA',
        kind: 'city',
        name: 'Cedarville town',
        website: 'https://www.cedarville-ma.gov',
        census_active: true,
      },
      {
        source_key: 'census:250002',
        state: 'MA',
        kind: 'city',
        name: 'Oakham town',
        website: 'https://oakham.example.gov',
        census_active: true,
      },
      {
        source_key: 'census:250003',
        state: 'MA',
        kind: 'city',
        name: 'Pinehurst town',
        website: 'https://pinehurst.example.gov',
        census_active: true,
      },
    ];
    const tenants = [
      { host: 'pinehurstma.onboardgov.com', electedSeatsCurrent: 5, unitKey: 'census:250003' },
      { host: 'boards.cedarville-ma.gov', electedSeatsCurrent: 3 },
      { host: 'oakham.onboardgov.com', electedSeatsCurrent: 4, unitKey: 'census:250002' },
      { host: 'inactive.onboardgov.com', electedSeatsCurrent: 0, unitKey: 'census:250001' },
    ];

    const matched = matchOnBoardGovTenantsToUnits(tenants, units);
    expect(matched.map((m) => m.tenant.host)).toEqual([
      'boards.cedarville-ma.gov',
      'oakham.onboardgov.com',
      'pinehurstma.onboardgov.com',
    ]);

    const sliceDay1 = selectOnBoardGovRotatingSlice(matched, 2, '2026-12-30');
    const sliceDay2 = selectOnBoardGovRotatingSlice(matched, 2, '2026-12-31');
    expect(sliceDay1).toHaveLength(2);
    expect(sliceDay2).toHaveLength(2);
    expect(sliceDay1.map((m) => m.tenant.host)).not.toEqual(sliceDay2.map((m) => m.tenant.host));
  });

  it('merges OnBoardGOV rows by host without dropping unvisited tenants from prior nights', () => {
    const night1 = [
      makeOnBoardRow('cedar.onboardgov.com', 'Cedarville town', 'Avery Vance'),
      makeOnBoardRow('cedar.onboardgov.com', 'Cedarville town', 'Jordan Mercer'),
      makeOnBoardRow('oak.onboardgov.com', 'Oakham town', 'Elena Brooks'),
    ];
    const night2 = [
      makeOnBoardRow('cedar.onboardgov.com', 'Cedarville town', 'Avery Vance'),
      makeOnBoardRow('cedar.onboardgov.com', 'Cedarville town', 'Morgan Ellis'),
      makeOnBoardRow('pine.onboardgov.com', 'Pinehurst town', 'Nadia Okafor'),
    ];

    const merged = mergeOnBoardGovRows(night1, night2);
    expect(merged.map((r) => `${r.unit.name}:${r.holder?.full ?? ''}`).sort()).toEqual([
      'Cedarville town:Avery Vance',
      'Cedarville town:Morgan Ellis',
      'Oakham town:Elena Brooks',
      'Pinehurst town:Nadia Okafor',
    ]);
  });
});
