import { describe, expect, it } from 'vitest';
import {
  loadVerifiedBoardSizes,
  verifiedBoardSizesForState,
} from '../../stages/expand/board-sizes.ts';
import {
  CT_STAMFORD_DISTRICTS_URL,
  CT_STAMFORD_TOTAL_SEATS,
  crossCheckStamfordAlphabeticalIndex,
  isStamfordMapVintageCurrent,
  isStamfordProjectedRegularYearSuppressed,
  parseStamfordDistrictTableHtml,
  reconcileStamfordRollCall,
  reverseSurnameFirst,
  stamfordRegularElectionYears,
} from './ct-stamford.ts';

function districtLetterTag(d: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRST';
  return letters[d - 1] ?? 'Z';
}

function buildStamfordDistrictHtml(districts = 20): string {
  const rows: string[] = [];
  for (let d = 1; d <= districts; d += 1) {
    const tag = districtLetterTag(d);
    rows.push(
      `<tr><td>District ${String(d)}</td><td><ul><li>Alex Alpha${tag}</li><li>Jordan Beta${tag}</li></ul></td><td>D / R</td></tr>`,
    );
  }
  return `<html><body><table><thead><tr><th>District</th><th>Members</th><th>Party</th></tr></thead><tbody>${rows.join('')}</tbody></table></body></html>`;
}

describe('Stamford Board of Representatives reader and calendar guards', () => {
  it('parses all 20 paired districts (40 unpaid peer seats) without assigning durable seat order or inferring party', () => {
    const parsed = parseStamfordDistrictTableHtml(buildStamfordDistrictHtml(20), {
      sourceUrl: CT_STAMFORD_DISTRICTS_URL,
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) throw new Error('expected parsed rows');

    expect(parsed.rows).toHaveLength(CT_STAMFORD_TOTAL_SEATS);
    expect(parsed.districtCounts.size).toBe(20);
    for (let d = 1; d <= 20; d += 1) {
      expect(parsed.districtCounts.get(d)).toBe(2);
    }

    // Both peers in District 1 share the exact district scope ("District 1"), never Seat A / Seat B.
    const d1 = parsed.rows.filter((r) => r.seat === 'District 1');
    expect(d1).toHaveLength(2);
    // Never propagate aggregate party column to individual members.
    expect(parsed.rows.every((r) => r.party === null)).toBe(true);
    expect(parsed.rows.every((r) => r.termYears === 4 && r.bodySize === 40)).toBe(true);
    // Suppresses erroneous 2027 projection: 2025 + 4 = 2029.
    expect(parsed.rows[0]?.electionYears).toEqual([2029, 2033]);
  });

  it('suppresses 2027 regular projections, enforces 4-year 2025->2029 cycle, and checks map vintage', () => {
    expect(stamfordRegularElectionYears(2026, 2)).toEqual([2029, 2033]);
    expect(isStamfordProjectedRegularYearSuppressed(2027)).toBe(true);
    expect(isStamfordProjectedRegularYearSuppressed(2029)).toBe(false);
    expect(isStamfordMapVintageCurrent(2012, 2022)).toBe(false);
    expect(isStamfordMapVintageCurrent(2022, 2022)).toBe(true);
  });

  it('cross-checks alphabetical surname-first index and reconciles 36 present + 4 excused roll calls', () => {
    const parsed = parseStamfordDistrictTableHtml(buildStamfordDistrictHtml(20), {
      sourceUrl: CT_STAMFORD_DISTRICTS_URL,
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) throw new Error('expected parsed rows');

    expect(reverseSurnameFirst('Rivera, Alex M.')).toBe('Alex M. Rivera');

    // 37 exact matches + 3 alias/nickname variants flagged for explicit review (no silent auto-merge).
    const alpha = parsed.rows.map((row, idx) => {
      const dist = Number((row.seat ?? '').replace('District ', ''));
      const last = row.holder?.last ?? '';
      const first = idx < 3 ? 'Al' : (row.holder?.first ?? '');
      return { surnameFirst: `${last}, ${first}`, district: dist };
    });
    const checked = crossCheckStamfordAlphabeticalIndex(parsed.rows, alpha);
    expect(checked.exactMatches).toBe(37);
    expect(checked.aliasReviewNeeded).toHaveLength(3);

    // Roll call: 36 present + 4 excused = 40 accounted; absence removes 0 members and surnames bind 0 identities.
    const surnames = parsed.rows.map((r) => r.holder?.last ?? '');
    const roll = reconcileStamfordRollCall(parsed.rows, {
      presentSurnames: surnames.slice(0, 36),
      excusedSurnames: surnames.slice(36, 40),
    });
    expect(roll).toEqual({
      totalAccounted: 40,
      presentCount: 36,
      excusedCount: 4,
      membersRemovedForAbsence: 0,
      surnameOnlyIdentitiesBound: 0,
      unmatchedRollCallSurnames: [],
    });
  });

  it('loads the Stamford 40-seat 4-year rule from data/board-size-rules/ct-stamford-board-of-reps.yaml', async () => {
    const sizes = verifiedBoardSizesForState(await loadVerifiedBoardSizes(), 'CT');
    const stamford = sizes.sizes.get('census:225767|city-council');
    expect(stamford?.seats).toBe(40);
    expect(stamford?.arrangement).toBe('district');
    expect(stamford?.termYears).toBe(4);
    expect(stamford?.groups).toEqual([{ group: 'A', seats: 40, every: 4, first: 2025 }]);
  });
});
