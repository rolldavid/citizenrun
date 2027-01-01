import { describe, expect, it } from 'vitest';
import {
  GoverningBodyRowSchema,
  forbiddenPlatformOfUrl,
  personalMatch,
} from '../../crawl/registry-schema.ts';
import { looksLikePdf } from '../../crawlers/discover.ts';
import { isForbiddenDiscoveredHost } from '../../lib/exa-discovered.ts';
import { discoveredBodiesForState, loadExcludedDiscoveredHosts } from './discovered-bodies.ts';

describe('discoveredBodiesForState', () => {
  it('synthesizes thousands of valid official municipal and school-board GoverningBodyRows from data/discovered/', async () => {
    const excludedHosts = await loadExcludedDiscoveredHosts();
    const states = ['CA', 'OH', 'PA', 'TX', 'WI', 'MN', 'MA', 'MI', 'IL', 'NY'];
    let totalUnits = 0;
    let schoolUnits = 0;
    let municipalUnits = 0;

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
        // Never includes unverified special districts.
        expect(row.office_type_ids).not.toContain('special-district-other');
        expect(row.office_type_ids).not.toContain('water-district-board');
        expect(row.office_type_ids).not.toContain('fire-district-board');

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
  });

  it('returns empty for synthetic fixture state ZZ', () => {
    expect(discoveredBodiesForState('ZZ')).toEqual([]);
  });
});
