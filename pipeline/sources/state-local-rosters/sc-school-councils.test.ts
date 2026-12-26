import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SC_SIC_DISTRICTS_URL,
  SC_SIC_SCHOOL_COUNCILS,
  parseScSicDistrictIndex,
  parseScSicMembersPage,
  parseScSicSchoolIndex,
  readScSchoolCouncils,
} from './sc-school-councils.ts';

describe('South Carolina School Improvement Council directory reader', () => {
  it('parses district and school index pages with BEDS codes', () => {
    const districtsHtml = `
      <ul>
        <li><a href="pub_schools.asp?did=12">Charleston County School District</a></li>
        <li><a href="pub_schools.asp?did=-1">Charter &amp; Special Schools</a></li>
      </ul>
    `;
    expect(parseScSicDistrictIndex(districtsHtml)).toEqual([
      {
        districtId: -1,
        name: 'Charter & Special Schools',
        url: 'https://sic.ed.sc.edu/network/pub_schools.asp?did=-1',
      },
      {
        districtId: 12,
        name: 'Charleston County School District',
        url: 'https://sic.ed.sc.edu/network/pub_schools.asp?did=12',
      },
    ]);

    const schoolsHtml = `
      <table>
        <tr>
          <td><a href="pub_members.asp?sid=405&amp;did=12">Ashley River Creative Arts</a></td>
          <td>1001045</td>
          <td>Updated</td>
        </tr>
      </table>
    `;
    expect(parseScSicSchoolIndex(schoolsHtml)).toEqual([
      {
        schoolId: 405,
        districtId: 12,
        schoolName: 'Ashley River Creative Arts',
        bedsCode: '1001045',
        url: 'https://sic.ed.sc.edu/network/pub_members.asp?sid=405&did=12',
      },
    ]);
  });

  it('keeps current-year elected members, marks Chair, skips appointed/ex-officio, and holds tblErrorRow', () => {
    const membersHtml = `
      <h3>Elected Members</h3>
      <table>
        <tr><td>1.</td><td>Grant, Hannah</td><td>Parent (Chair)</td></tr>
        <tr><td>2.</td><td>Brooks, Samuel</td><td>Teacher</td></tr>
        <tr class="tblErrorRow"><td>3.</td><td>Diaz, Elena</td><td>Parent</td></tr>
      </table>
      <h3>Appointed Members</h3>
      <table>
        <tr><td>1.</td><td>Kim, David</td><td>Community Member</td></tr>
      </table>
      <h3>Ex-officio Members</h3>
      <table>
        <tr><td>1.</td><td>Reed, Patricia</td><td>Principal</td></tr>
      </table>
    `;

    const result = parseScSicMembersPage(membersHtml, {
      districtName: 'Charleston County School District',
      schoolName: 'Ashley River Creative Arts',
      bedsCode: '1001045',
      sourceUrl: 'https://sic.ed.sc.edu/network/pub_members.asp?sid=405&did=12',
      readOn: '2026-12-25',
    });

    expect(result.electedCount).toBe(2);
    expect(result.heldNotUpdatedCount).toBe(1);
    expect(result.skippedNonElectedCount).toBe(2);
    expect(result.rows.map((r) => ({ name: r.holder?.full, role: r.role, seat: r.seat }))).toEqual([
      { name: 'Hannah Grant', role: 'Chair', seat: 'Parent' },
      { name: 'Samuel Brooks', role: null, seat: 'Teacher' },
    ]);
    expect(result.rows[0]?.selection).toBe('elected');
  });

  it('live orchestrator crawls districts, schools, and elected members with clean failure retention', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [SC_SIC_DISTRICTS_URL]: {
          body: '<ul><li><a href="pub_schools.asp?did=12">Charleston County School District</a></li></ul>',
          contentType: 'text/html',
        },
        'https://sic.ed.sc.edu/network/pub_schools.asp?did=12': {
          body: '<table><tr><td><a href="pub_members.asp?sid=405&amp;did=12">Ashley River Creative Arts</a></td><td>1001045</td></tr></table>',
          contentType: 'text/html',
        },
        'https://sic.ed.sc.edu/network/pub_members.asp?sid=405&did=12': {
          body: `
            <h3>Elected Members</h3>
            <table>
              <tr><td>1.</td><td>Grant, Hannah</td><td>Parent (Chair)</td></tr>
              <tr class="tblErrorRow"><td>2.</td><td>Diaz, Elena</td><td>Parent</td></tr>
            </table>
            <h3>Appointed Members</h3>
            <table><tr><td>1.</td><td>Kim, David</td><td>Community Member</td></tr></table>
          `,
          contentType: 'text/html',
        },
      }),
      now: new Date('2026-12-25T12:00:00Z'),
    });

    const read = await readScSchoolCouncils(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SC_SIC_SCHOOL_COUNCILS.key);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]?.holder?.full).toBe('Hannah Grant');
    expect(read.rows[0]?.role).toBe('Chair');
    expect(read.counts.documents).toBe(3);

    // Outage on index returns clean failure so stage 9 retains last-good rows.
    const failedCtx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: fakeFetcher(createMemoryBucket(), {}),
      now: new Date('2026-12-25T12:00:00Z'),
    });
    const failed = await readScSchoolCouncils(failedCtx);
    expect(failed.kind).toBe('fetch_error');
  });
});
