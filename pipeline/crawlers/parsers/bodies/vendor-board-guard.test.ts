import { describe, expect, it } from 'vitest';
import {
  filterUnmarkedBoardCandidates,
  isEntireBoardExpired,
  isNonTermEndDatePhrase,
  parseMuniBitMembers,
} from './vendor-board-guard.ts';

describe('vendor-board-guard', () => {
  it('detects officer-year ranges and commencing-year phrases so they are not treated as term ends', () => {
    expect(isNonTermEndDatePhrase('Board President 2026-2027')).toBe(true);
    expect(isNonTermEndDatePhrase('Chair (2026-2027)')).toBe(true);
    expect(isNonTermEndDatePhrase('Term commencing 2024')).toBe(true);
    expect(isNonTermEndDatePhrase('Term expires November 2028')).toBe(false);
  });

  it('drops unmarked names unless candidate count matches the known board size', () => {
    const candidates = [
      { name: 'Alice Carter', title: 'President', seat: null, termEnd: '2028' },
      { name: 'Bob Evans', title: null, seat: 'District 2', termEnd: null },
      { name: 'Metal Detector', title: null, seat: null, termEnd: null },
    ];

    // Unknown board size -> drop unmarked
    expect(filterUnmarkedBoardCandidates(candidates, null)).toEqual({
      kept: [candidates[0], candidates[1]],
      droppedUnmarked: 1,
    });

    // Exact match to known board size -> keep all
    expect(filterUnmarkedBoardCandidates(candidates, 3)).toEqual({
      kept: candidates,
      droppedUnmarked: 0,
    });
  });

  it('holds pages where all printed member terms have already ended', () => {
    expect(
      isEntireBoardExpired(
        [{ termEnd: '2025-11' }, { termEnd: '2024-12' }, { termEnd: '2026-06' }],
        '2026-12-24',
      ),
    ).toBe(true);

    expect(
      isEntireBoardExpired([{ termEnd: '2025-11' }, { termEnd: '2028-11' }], '2026-12-24'),
    ).toBe(false);
  });

  it('parses MuniBit mwjsMemberData while dropping phone, email, and street address PII', () => {
    const jsPayload = `
      var mwjsMemberData = [
        {
          "name": "David Morales",
          "itemText": "Council Member - Ward 2",
          "photo": "/images/morales.jpg",
          "email": "dmorales@pleasantvalleymo.org",
          "phone": "(816) 555-0199",
          "address": "123 Oak St, Pleasant Valley, MO 64068"
        },
        {
          "name": "Sarah Jenkins",
          "itemText": "Mayor",
          "photo": "https://www.pleasantvalleymo.org/images/jenkins.jpg",
          "email": "mayor@pleasantvalleymo.org"
        }
      ];
    `;

    const parsed = parseMuniBitMembers(jsPayload, 'https://www.pleasantvalleymo.org');
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      itemText: 'Council Member - Ward 2',
      ward: 'Ward 2',
      photoUrl: 'https://www.pleasantvalleymo.org/images/morales.jpg',
    });
    expect(parsed[0]?.name.full).toBe('David Morales');
    expect(JSON.stringify(parsed)).not.toContain('555-0199');
    expect(JSON.stringify(parsed)).not.toContain('dmorales@');
    expect(JSON.stringify(parsed)).not.toContain('123 Oak St');
  });
});
