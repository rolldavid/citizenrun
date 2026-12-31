import { describe, expect, it } from 'vitest';
import {
  GREAT_NECK_TURNOVER_DATE,
  NY_LONG_ISLAND_DISTRICTS,
  NY_LONG_ISLAND_DISTRICTS_SOURCES,
  SOURCE_IDS,
  parseCutchogueParkDistrictHtml,
  parseGreatNeckParkDistrictHtml,
  parseHempsteadSanitaryDistrict2Html,
  parseManhassetParkDistrictHtml,
  parseMattituckParkDistrictHtml,
  parseOrientEastMarionParkDistrictHtml,
} from './ny-long-island-districts.ts';
import { rowCarriesContact } from './types.ts';

describe('ny-long-island-districts (6 Long Island elected park & sanitary districts)', () => {
  it('declares source metadata covering all 6 Long Island districts and hosts', () => {
    expect(SOURCE_IDS).toEqual(['ny-long-island-districts']);
    expect(NY_LONG_ISLAND_DISTRICTS.state).toBe('NY');
    expect(NY_LONG_ISLAND_DISTRICTS_SOURCES).toHaveLength(6);
    expect(NY_LONG_ISLAND_DISTRICTS.hosts).toEqual([
      'www.mattituckparks.gov',
      'cutchoguenewsuffolkparksny.gov',
      'www.orienteastmarionparks.gov',
      'www.gnparksny.gov',
      'manhassetparkdistrictny.gov',
      'sani2.com',
    ]);
  });

  it('parses Mattituck and Orient-East Marion park districts in Suffolk County', () => {
    const mattituckHtml = `
      <html><body><main>
        <h1>Board of Commissioners</h1>
        <ul>
          <li>Avery Hollow - Chairman (2024–2027)</li>
          <li>Jordan Brook (2025–2028)</li>
          <li>Casey Vale (2026–2029)</li>
        </ul>
      </main></body></html>
    `;
    const mattituck = parseMattituckParkDistrictHtml(mattituckHtml, { readOn: '2026-12-30' });
    expect(mattituck.rows).toHaveLength(3);
    for (const row of mattituck.rows) {
      expect(row.unit).toEqual({
        state: 'NY',
        name: 'Mattituck Park District',
        kind: 'special_district',
        county: 'Suffolk County',
      });
      expect(rowCarriesContact(row)).toBe(false);
    }

    const orientHtml = `
      <html><body><main>
        <h2>Board of Commissioners</h2>
        <p>Commissioner: Morgan Pine</p>
        <p>Commissioner: Taylor Reed</p>
        <p>Commissioner: Quinn Cedar</p>
      </main></body></html>
    `;
    const orient = parseOrientEastMarionParkDistrictHtml(orientHtml, { readOn: '2026-12-30' });
    expect(orient.rows).toHaveLength(3);
    expect(orient.rows.every((r) => r.unit.county === 'Suffolk County')).toBe(true);
  });

  it('holds Cutchogue-New Suffolk Park District members whose term ended in 2025 (2022–2025)', () => {
    const html = `
      <html><body><main>
        <h1>Board of Commissioners</h1>
        <p>Avery Hollow — Term: 2022–2025</p>
        <p>Jordan Brook — Term: 2024–2027</p>
        <p>Casey Vale — Term: 2025–2028</p>
      </main></body></html>
    `;
    const parsed = parseCutchogueParkDistrictHtml(html, { readOn: '2026-12-30' });
    expect(parsed.heldCount).toBe(1);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual(['Casey Vale', 'Jordan Brook']);
    expect(parsed.rows.map((r) => r.holder?.full)).not.toContain('Avery Hollow');
    expect(parsed.unread.some((u) => u.includes('2022-2025'))).toBe(true);
  });

  it('holds stale pre-2027-01-01 Great Neck Park District names once readOn >= 2027-01-01 and flags for post-Jan-1 re-read', () => {
    const staleHtml = `
      <html><body><main>
        <p>Last Updated: November 15, 2026</p>
        <h2>Board of Commissioners</h2>
        <p>Avery Hollow, Chair</p>
        <p>Jordan Brook, Treasurer</p>
        <p>Casey Vale, Secretary</p>
      </main></body></html>
    `;

    // Before 2027-01-01: sitting commissioners are kept.
    const preTurnover = parseGreatNeckParkDistrictHtml(staleHtml, { readOn: '2026-12-30' });
    expect(preTurnover.needsPostTurnoverReread).toBe(false);
    expect(preTurnover.rows).toHaveLength(3);
    expect(preTurnover.rows[0]?.asOf).toBe('2026-11-15');

    // On/after 2027-01-01 with pre-2027-01-01 page asOf: stale names are held and flagged.
    const postTurnoverStale = parseGreatNeckParkDistrictHtml(staleHtml, {
      readOn: GREAT_NECK_TURNOVER_DATE,
    });
    expect(postTurnoverStale.needsPostTurnoverReread).toBe(true);
    expect(postTurnoverStale.heldCount).toBe(3);
    expect(postTurnoverStale.rows).toHaveLength(0);
    expect(postTurnoverStale.unread.some((u) => u.includes('2027-01-01'))).toBe(true);

    // On/after 2027-01-01 with refreshed post-Jan-1 page asOf: new board is accepted.
    const freshHtml = staleHtml.replace('November 15, 2026', 'January 2, 2027');
    const postTurnoverFresh = parseGreatNeckParkDistrictHtml(freshHtml, {
      readOn: '2027-01-03',
    });
    expect(postTurnoverFresh.needsPostTurnoverReread).toBe(false);
    expect(postTurnoverFresh.rows).toHaveLength(3);
    expect(postTurnoverFresh.rows[0]?.asOf).toBe('2027-01-02');
  });

  it('extracts Manhasset Park District person names cleanly when posts/titles stand apart and never emits bare titles as holders', () => {
    const html = `
      <html><body><main>
        <h2>Board of Commissioners</h2>
        <div class="card">
          <h3>Chairman</h3>
          <p>Avery Hollow</p>
        </div>
        <div class="card">
          <h3>Treasurer</h3>
          <p>Jordan Brook</p>
        </div>
        <div class="card">
          <h3>Secretary</h3>
          <p>Casey Vale</p>
        </div>
        <div class="card">
          <h3>Commissioner</h3>
          <p>Park District Commissioner</p>
        </div>
      </main></body></html>
    `;

    const parsed = parseManhassetParkDistrictHtml(html, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows.map((r) => ({ name: r.holder?.full, role: r.role }))).toEqual([
      { name: 'Avery Hollow', role: 'Chairman' },
      { name: 'Casey Vale', role: 'Secretary' },
      { name: 'Jordan Brook', role: 'Treasurer' },
    ]);
    for (const row of parsed.rows) {
      expect(row.holder?.full).not.toMatch(/^(?:chairman|treasurer|secretary|commissioner)$/iu);
      expect(row.unit.county).toBe('Nassau County');
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('leaves Hempstead Sanitary District 2 bodySize null because total board size is not printed', () => {
    const html = `
      <html><body><main>
        <h1>Board of Commissioners</h1>
        <p>Morgan Pine, Chairman</p>
        <p>Taylor Reed, Secretary</p>
        <p>Quinn Cedar, Treasurer</p>
      </main></body></html>
    `;

    const parsed = parseHempsteadSanitaryDistrict2Html(html, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(3);
    for (const row of parsed.rows) {
      expect(row.unit).toEqual({
        state: 'NY',
        name: 'Hempstead Sanitary District 2',
        kind: 'special_district',
        county: 'Nassau County',
      });
      expect(row.bodySize).toBeNull();
      expect(rowCarriesContact(row)).toBe(false);
    }
  });
});
