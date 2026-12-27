import { describe, expect, it } from 'vitest';
import {
  MD_FRIENDSHIP_HEIGHTS_SITE,
  MD_FRIENDSHIP_HEIGHTS_URL,
  friendshipHeightsElectionDate,
  parseFriendshipHeightsCouncilHtml,
} from './md-friendship-heights.ts';

const COUNCIL_HTML = `
  <html><body><main>
    <h3>Village Council Members: 2025-2027</h3>
    <figure class="wp-block-table village-council-table">
      <table><tbody>
        <tr>
          <td><p><strong>Avery Brooks</strong><br>Mayor</p><p><a href="/cdn-cgi/l/email-protection#abc"><span class="__cf_email__">[email&#160;protected]</span></a></p></td>
          <td><p><strong>Jordan Ellis<br></strong>Chairman</p><p><a href="mailto:chair@example.invalid">email</a></p></td>
          <td><p><strong>Morgan Reed<br></strong>Vice-Chairman</p></td>
        </tr>
        <tr>
          <td><p><strong>Taylor Shaw</strong><br><span>Secretary</span></p></td>
          <td><p><strong>Casey Park<br></strong><span>Treasurer</span></p></td>
          <td><p><strong>Devon Hale<br></strong>Parliamentarian</p></td>
        </tr>
        <tr>
          <td><p><strong>Quinn Lane<br></strong><span>Historian</span></p></td>
        </tr>
      </tbody></table>
    </figure>
    <p>Village Council election will take place on May 10, 2027.</p>
  </main></body></html>
`;

describe('md-friendship-heights', () => {
  it('computes the second Monday in May election date under Montgomery County Code § 66-4(a)', () => {
    expect(friendshipHeightsElectionDate(2027)).toBe('2027-05-10');
    expect(friendshipHeightsElectionDate(2029)).toBe('2029-05-14');
  });

  it('extracts all seven sitting Village Council members with roles, term end, and zero contact data', () => {
    const result = parseFriendshipHeightsCouncilHtml(COUNCIL_HTML, {
      sourceUrl: MD_FRIENDSHIP_HEIGHTS_URL,
      readOn: '2026-12-27',
    });
    expect(result).not.toBeNull();
    expect(result?.rows).toHaveLength(7);
    expect(result?.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Avery Brooks', 'Mayor'],
      ['Casey Park', 'Treasurer'],
      ['Devon Hale', 'Parliamentarian'],
      ['Jordan Ellis', 'Chairman'],
      ['Morgan Reed', 'Vice-Chairman'],
      ['Quinn Lane', 'Historian'],
      ['Taylor Shaw', 'Secretary'],
    ]);
    for (const row of result?.rows ?? []) {
      expect(row.unit).toEqual({
        state: 'MD',
        name: 'Friendship Heights and The Hills Special Tax District',
        kind: 'special_district',
        county: 'Montgomery County',
      });
      expect(row.officeTitle).toBe('Friendship Heights Village Council');
      expect(row.bodyName).toBe('Village Council');
      expect(row.bodySize).toBe(7);
      expect(row.termYears).toBe(2);
      expect(row.termEnd).toBe('2027-05-10');
      expect(row.unitSite).toBe(MD_FRIENDSHIP_HEIGHTS_SITE);
      expect(row.bodyPage).toBe(MD_FRIENDSHIP_HEIGHTS_URL);
      expect(row.quote).not.toContain('email');
    }
  });

  it('fails closed when the council table has fewer than seven members', () => {
    const truncated = `
      <html><body>
        <figure class="wp-block-table village-council-table">
          <table><tbody><tr><td><p><strong>Avery Brooks</strong><br>Mayor</p></td></tr></tbody></table>
        </figure>
      </body></html>
    `;
    expect(
      parseFriendshipHeightsCouncilHtml(truncated, {
        sourceUrl: MD_FRIENDSHIP_HEIGHTS_URL,
        readOn: '2026-12-27',
      }),
    ).toBeNull();
  });
});
