import { describe, expect, it } from 'vitest';
import {
  extractMuniBitScriptUrls,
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

  it('parses live MuniBit { categories, people } payloads with personName, cats[].ItemText, and personPhoto', () => {
    const liveJs = `var mwjsMemberData=${JSON.stringify({
      tc: null,
      tg: '',
      categories: [
        { catId: 'cat-board', name: 'Town Board' },
        { catId: 'cat-clerk', name: 'Clerk/Treasurer' },
      ],
      people: [
        {
          personName: 'Mayor Daniel H. Serota',
          personPhone: '(516) 555-0142',
          personEmail: 'mayor@example.gov',
          personBio: 'Home address: 45 Elm Lane',
          addresses: [{ street: '45 Elm Lane' }],
          personPhoto: '/api/blob/viewBlob?rf=t&i=abc',
          cats: [
            { eItemId: 'cat-board', ItemText: 'Mayor: Term July 7, 2025 - July 7, 2027' },
            { eItemId: 'cat-other', ItemText: 'Committee Liaison' },
          ],
        },
        {
          personName: 'Vacant Spot',
          cats: [{ eItemId: 'cat-board', ItemText: 'Councilperson' }],
        },
        {
          personName: 'Ontario County Board of Elections',
          cats: [{ eItemId: 'cat-board', ItemText: '' }],
        },
        {
          personName: 'Carol Commisso',
          cats: [{ eItemId: 'cat-board', ItemText: 'Deputy Mayor-April 2028' }],
        },
        {
          personName: 'Brian Schnek',
          cats: [{ eItemId: 'cat-board', ItemText: 'Mayor: 6.1.12 - Present' }],
        },
      ],
    })};let mwjsAdData="ADDATA";`;

    const parsed = parseMuniBitMembers(liveJs, 'https://www.hamilton-ny.gov');
    expect(parsed.map((m) => m.name.full)).toEqual([
      'Daniel H. Serota',
      'Carol Commisso',
      'Brian Schnek',
    ]);
    // Category heading "Town Board" must never be returned as a person
    expect(parsed.some((m) => m.name.full.includes('Town Board'))).toBe(false);
    expect(parsed[0]).toMatchObject({
      category: 'Town Board',
      itemText: 'Mayor: Term July 7, 2025 - July 7, 2027',
      termStart: '2025-07-07',
      termEnd: '2027-07-07',
      photoUrl: 'https://www.hamilton-ny.gov/api/blob/viewBlob?rf=t&i=abc',
    });
    expect(parsed[1]).toMatchObject({
      category: 'Town Board',
      termStart: null,
      termEnd: '2028-04',
    });
    expect(parsed[2]).toMatchObject({
      category: 'Town Board',
      termStart: '2012-06-01',
      termEnd: null,
    });
    expect(JSON.stringify(parsed)).not.toContain('555-0142');
    expect(JSON.stringify(parsed)).not.toContain('mayor@example.gov');
    expect(JSON.stringify(parsed)).not.toContain('45 Elm Lane');
  });

  it('extracts own-host MuniBit script URLs and deduplicates by eb preferring tn=', () => {
    const html = `
      <script src="https://app.membershipware.com/api/public/mwjsPeople?et=abc&amp;eb=block1"></script>
      <script src="/api/public/mwjsPeople?tn=hamilton-nygov&amp;et=abc&amp;pi=p1&amp;eb=block1"></script>
      <script src="https://app.membershipware.com/api/public/mwjsPeople?et=abc&amp;eb=block2"></script>
    `;
    expect(extractMuniBitScriptUrls(html, 'https://www.hamilton-ny.gov/electedofficials')).toEqual([
      'https://www.hamilton-ny.gov/api/public/mwjsPeople?tn=hamilton-nygov&et=abc&pi=p1&eb=block1',
      'https://www.hamilton-ny.gov/api/public/mwjsPeople?et=abc&eb=block2',
    ]);
  });
});
