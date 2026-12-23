import { describe, expect, it } from 'vitest';
import {
  ME_DEMOCRATIC_STATE_COMMITTEE,
  SOURCE_IDS,
  mePartyPeriod,
  parseMeDemocraticStateCommittee,
} from './me-party-batch1.ts';

function buildMeFixture(): string {
  const counties = ['Androscoggin', 'Aroostook', 'Cumberland', 'Hancock', 'York'];
  const countyTables = counties
    .map(
      (c, i) => `
      <div>
        <button>${c} County</button>
        <div><table>
          <tr><th>Role</th><th>Name</th></tr>
          <tr><td>Member</td><td>Alice${String.fromCharCode(65 + i)} Example</td></tr>
          <tr><td>Member</td><td>Bob${String.fromCharCode(65 + i)} Sample</td></tr>
          <tr><td>Alternate</td><td>Carol${String.fromCharCode(65 + i)} Tester</td></tr>
          <tr><td>County Chair</td><td>David${String.fromCharCode(65 + i)} Mock</td></tr>
        </table></div>
      </div>`,
    )
    .join('\n');
  const leadership = `
    <div>
      <button>State Party Leadership</button>
      <div><table>
        <tr><th>Role</th><th>Name</th></tr>
        <tr><td>DSC Chair</td><td>Eve Fixture</td></tr>
        <tr><td>DSC Vice Chair</td><td>Frank Demo</td></tr>
      </table></div>
    </div>
    <div>
      <div><table>
        <tr><th>Role</th><th>Name</th></tr>
        <tr><td>DSC Chair</td><td>Eve Fixture</td></tr>
      </table></div>
    </div>`;
  return `<!doctype html><html><head><title>State Committees - Maine Democratic Party</title></head><body>${countyTables}${leadership}</body></html>`;
}

describe('me-party-batch1', () => {
  it('parses sitting Maine Democratic State Committee county delegations and state leadership', () => {
    expect(SOURCE_IDS).toEqual(['me-democratic-state-committee']);
    expect(mePartyPeriod('2026-12-23')).toBe(true);
    const res = parseMeDemocraticStateCommittee(buildMeFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(ME_DEMOCRATIC_STATE_COMMITTEE.key);
    expect(res.rows).toHaveLength(22);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.find((r) => r.officeTitle === 'DSC Chair')?.holder?.full).toBe('Eve Fixture');
    expect(
      res.rows.find(
        (r) => r.seat === 'Androscoggin County' && r.officeTitle === 'County Party Chair',
      )?.holder?.full,
    ).toBe('DavidA Mock');
  });
});
