import { describe, expect, it } from 'vitest';
import {
  GoverningBodyRowSchema,
  forbiddenPlatformOfUrl,
  personalMatch,
} from '../../crawl/registry-schema.ts';
import { looksLikePdf } from '../../crawlers/discover.ts';
import { isForbiddenDiscoveredHost } from '../../lib/exa-discovered.ts';
import {
  discoveredBodiesForState,
  isConditionedVoteDistrict,
  loadExcludedDiscoveredHosts,
} from './discovered-bodies.ts';

describe('discoveredBodiesForState', () => {
  it('synthesizes thousands of valid official municipal, school-board, and resident-voter special-district GoverningBodyRows', async () => {
    const excludedHosts = await loadExcludedDiscoveredHosts();
    const states = ['CA', 'OH', 'PA', 'TX', 'WI', 'MN', 'MA', 'MI', 'IL', 'NY', 'VT'];
    let totalUnits = 0;
    let schoolUnits = 0;
    let municipalUnits = 0;
    let fireUnits = 0;
    let civicSpecialUnits = 0;

    for (const state of states) {
      const rows = discoveredBodiesForState(state, { excludedHosts });
      totalUnits += rows.length;
      const seenUnits = new Set<string>();
      for (const row of rows) {
        expect(() => GoverningBodyRowSchema.parse(row)).not.toThrow();
        expect(seenUnits.has(row.unit_key)).toBe(false);
        seenUnits.add(row.unit_key);
        if (row.office_type_ids.includes('school-board')) schoolUnits += 1;
        if (
          row.office_type_ids.includes('city-council') ||
          row.office_type_ids.includes('township-board')
        ) {
          municipalUnits += 1;
        }
        if (row.office_type_ids.includes('fire-district-board')) fireUnits += 1;
        if (row.office_type_ids.includes('special-district-other')) civicSpecialUnits += 1;

        // Water/conditioned-vote districts stay strictly excluded.
        expect(row.office_type_ids).not.toContain('water-district-board');
        expect(isConditionedVoteDistrict(row.name)).toBe(false);

        for (const page of row.pages) {
          expect(page.role).toBe('members');
          expect(page.page_kind).toBe('roster');
          expect(looksLikePdf(page.url)).toBe(false);
          expect(forbiddenPlatformOfUrl(page.url)).toBeNull();
          expect(personalMatch(page.url)).toBeNull();
          const host = new URL(page.url).hostname.toLowerCase().replace(/^www\./u, '');
          expect(isForbiddenDiscoveredHost(host)).toBe(false);
          expect(excludedHosts.has(host)).toBe(false);
        }
      }
    }

    expect(totalUnits).toBeGreaterThan(2000);
    expect(municipalUnits).toBeGreaterThan(1500);
    expect(schoolUnits).toBeGreaterThan(500);
    expect(fireUnits).toBeGreaterThan(50);
    expect(civicSpecialUnits).toBeGreaterThanOrEqual(2);
  });

  it('includes vt_selectboard (VT), mi_township (MI), ny_fire_district (NY), and resident-elected IL districts', async () => {
    const excludedHosts = await loadExcludedDiscoveredHosts();

    const vt = discoveredBodiesForState('VT', { excludedHosts });
    expect(
      vt.some(
        (r) => r.unit_key === 'census:202719' && r.office_type_ids.includes('township-board'),
      ),
    ).toBe(true);

    const mi = discoveredBodiesForState('MI', { excludedHosts });
    expect(
      mi.some(
        (r) => r.unit_key === 'census:208437' && r.office_type_ids.includes('township-board'),
      ),
    ).toBe(true);

    const ny = discoveredBodiesForState('NY', { excludedHosts });
    expect(
      ny.some(
        (r) => r.unit_key === 'census:152935' && r.office_type_ids.includes('fire-district-board'),
      ),
    ).toBe(true);

    const il = discoveredBodiesForState('IL', { excludedHosts });
    expect(
      il.some(
        (r) => r.unit_key === 'census:145821' && r.office_type_ids.includes('fire-district-board'),
      ),
    ).toBe(true);
    expect(
      il.some(
        (r) =>
          r.unit_key === 'census:234244' && r.office_type_ids.includes('special-district-other'),
      ),
    ).toBe(true);
    // Fox Waterway Agency and water districts must stay excluded.
    expect(il.some((r) => r.name.toLowerCase().includes('waterway'))).toBe(false);
    expect(il.some((r) => r.name.toLowerCase().includes('water service district'))).toBe(false);
    expect(il.some((r) => r.name.toLowerCase().includes('public water district'))).toBe(false);
  });

  it('strictly filters out conditioned-vote districts (drainage, levee, irrigation, reclamation, landowner, water-user, livestock, utility-member, bid, tid)', () => {
    const excluded = [
      'Cedar Creek Drainage District',
      'River Valley Levee District',
      'Westside Irrigation District',
      'Delta Reclamation District 42',
      'Valley Water-User Association District',
      'North County Landowner Improvement District',
      'Plains Livestock Sanitary Board',
      'Rural Utility-Member Electric District',
      'Downtown Main Street BID',
      'Harbor Tourism TID',
      'Fox Waterway Agency',
    ];
    for (const name of excluded) {
      expect(isConditionedVoteDistrict(name)).toBe(true);
    }

    const allowed = [
      'Addison Fire Protection District 1',
      'Ancram Fire District 1',
      'Dupage County Forest Preserve District',
      'Oak Park Library District',
      'Valley Hospital District',
      'North Shore Sanitary District',
    ];
    for (const name of allowed) {
      expect(isConditionedVoteDistrict(name)).toBe(false);
    }
  });

  it('returns empty for synthetic fixture state ZZ', () => {
    expect(discoveredBodiesForState('ZZ')).toEqual([]);
  });
});
