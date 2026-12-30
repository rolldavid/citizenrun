import { describe, expect, it } from 'vitest';
import {
  loadOfficialSiteTables,
  officialSiteTableCandidatesForState,
  parseOfficialSiteTables,
} from './official-site-tables.ts';

describe('official site tables', () => {
  it('loads data/official-site-tables.json with thousands of unique units and clean invariants', () => {
    const index = loadOfficialSiteTables();
    expect(index.uniqueUnits).toBeGreaterThan(10_000);
    expect(index.totalEntries).toBeGreaterThanOrEqual(index.uniqueUnits);
    expect(index.curatedEntries).toBeGreaterThan(5_000);
    expect(index.strictEntries).toBeGreaterThan(1_000);
    expect(index.byState.size).toBeGreaterThanOrEqual(45);

    const tx = officialSiteTableCandidatesForState('TX', index);
    expect(tx.size).toBeGreaterThan(100);
    for (const [unitKey, candidates] of tx) {
      expect(unitKey).toMatch(/^census:\d{6}$/u);
      expect(candidates.length).toBeGreaterThan(0);
      for (const candidate of candidates) {
        expect(candidate.found_via).toBe('site_table');
        expect(candidate.url.startsWith('https://')).toBe(true);
      }
    }

    // Fixture state has no entries.
    expect(officialSiteTableCandidatesForState('ZZ', index).size).toBe(0);
  });

  it('drops shared hosts (county portals and management firms), parked domains, and forbidden platforms', () => {
    const parsed = parseOfficialSiteTables({
      version: 1,
      entries: [
        ['MN', 'census:168141', 'https://www.millelacs.mn.gov/2352/Bogus-Brook-Township', 0],
        ['MN', 'census:168143', 'https://www.millelacs.mn.gov/2518/Dailey-Township', 0],
        ['AL', 'census:100021', 'https://clioal.com/', 0],
        ['AL', 'census:100023', 'https://www.townofwestblocton.org/', 1],
        ['AL', 'census:100024', 'https://chamberscounty.com/', 0],
        ['AL', 'census:100025', 'https://go.boarddocs.com/al/x/Board.nsf/Public', 0],
      ],
    });
    expect(officialSiteTableCandidatesForState('MN', parsed).size).toBe(0);
    const al = officialSiteTableCandidatesForState('AL', parsed);
    expect([...al.keys()]).toEqual(['census:100021', 'census:100023']);
    expect(al.get('census:100021')).toEqual([
      { url: 'https://clioal.com/', found_via: 'site_table', requireStrictIdentity: false },
    ]);
    expect(al.get('census:100023')).toEqual([
      {
        url: 'https://www.townofwestblocton.org/',
        found_via: 'site_table',
        requireStrictIdentity: true,
      },
    ]);
  });

  it('rejects malformed official site table payloads', () => {
    expect(() => parseOfficialSiteTables({ version: 2, entries: [] })).toThrow();
    expect(() =>
      parseOfficialSiteTables({
        version: 1,
        entries: [['AL', 'bad-key', 'https://example.org/', 0]],
      }),
    ).toThrow();
  });
});
