import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  idBillPageUrl,
  idLegislationListUrl,
  parseIdBillLinks,
  parseRollCalls,
} from './id-votes.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000006101';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000006102';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000006201';
const REP_B = 'ocd-person/00000000-0000-4000-8000-000000006202';
const REP_C = 'ocd-person/00000000-0000-4000-8000-000000006203';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000006204';
const SEN_B = 'ocd-person/00000000-0000-4000-8000-000000006205';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-11', end: null }]],
      [REP_B, [{ orgId: HOUSE_ORG, start: '2027-01-11', end: null }]],
      [REP_C, [{ orgId: HOUSE_ORG, start: '2027-01-11', end: null }]],
      [SEN_A, [{ orgId: SENATE_ORG, start: '2027-01-11', end: null }]],
      [SEN_B, [{ orgId: SENATE_ORG, start: '2027-01-11', end: null }]],
    ]),
    roster: [
      {
        personId: REP_A,
        orgId: HOUSE_ORG,
        name: 'Alex Crane',
        familyName: 'Crane',
        district: '12',
      },
      {
        personId: REP_B,
        orgId: HOUSE_ORG,
        name: 'Morgan Crane',
        familyName: 'Crane',
        district: '13',
      },
      {
        personId: REP_C,
        orgId: HOUSE_ORG,
        name: 'Taylor Hollis',
        familyName: 'Hollis',
        district: '20',
      },
      {
        personId: SEN_A,
        orgId: SENATE_ORG,
        name: 'Jordan Mercer',
        familyName: 'Mercer',
        district: '4',
      },
      {
        personId: SEN_B,
        orgId: SENATE_ORG,
        name: 'Casey Prescott',
        familyName: 'Prescott',
        district: '9',
      },
    ],
  });
  return {
    chambers: { 'id-house': HOUSE_ORG, 'id-senate': SENATE_ORG },
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-11', end: '2027-04-02' }],
    bills: new Map([['sess-2027|H 500', 'ocd-bill/00000000-0000-4000-8000-000000006301']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

const BILL_HTML = `<!DOCTYPE html><html><body><table>
<tr>
  <td>&nbsp;</td>
  <td>02/09</td>
  <td>Read&#160;Third&#160;Time&#160;in&#160;Full &#8211; <span>PASSED&#160;-&#160;2-0-1</span><br />
  <span>AYES</span>&#160;&#8211;&#160;Crane(12), Crane(13)<br />
  <span>NAYS</span>&#160;&#8211;&#160;None<br />
  <span>Absent</span>&#160;&#8211;&#160;Hollis</td>
  <td>&nbsp;</td>
</tr>
<tr>
  <td>&nbsp;</td>
  <td>02/10</td>
  <td>Received from the House passed; filed for first reading</td>
  <td>&nbsp;</td>
</tr>
<tr>
  <td>&nbsp;</td>
  <td>03/10</td>
  <td>Read third time in full &#8211; <span>PASSED - 1-1-0</span><br />
  <span>AYES</span> &#8211; Mercer<br />
  <span>NAYS</span> &#8211; Prescott<br />
  <span>Absent and excused</span> &#8211; None</td>
  <td>&nbsp;</td>
</tr>
</table></body></html>`;

describe('id-votes native roll-call parser', () => {
  it('extracts bill links and parses House and Senate floor votes across chamber transitions with district hints', () => {
    const links = parseIdBillLinks(
      `<a href="/sessioninfo/2027/legislation/H0500">H0500</a>
       <a href="/sessioninfo/2027/legislation/S1250">S1250</a>
       <a href="https://unofficial.example.org/sessioninfo/2027/legislation/H0001">Other</a>`,
      idLegislationListUrl(2027),
    );
    expect(links.map((l) => l.billCode)).toEqual(['H0500', 'S1250']);

    const result = parseRollCalls(
      [{ url: idBillPageUrl(2027, 'H0500'), body: BILL_HTML }],
      makeContext('2027-02-01'),
    );
    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'id-house',
      voteDate: '2027-02-09',
      billIdentifier: 'H 500',
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'id-senate',
      voteDate: '2027-03-10',
      billIdentifier: 'H 500',
    });
    expect(result.rows.opencivicdata_personvote).toHaveLength(5);
  });

  it('holds back tally mismatches, skips unofficial hosts, and rejects invalid URLs', () => {
    const mismatch = BILL_HTML.replace('PASSED&#160;-&#160;2-0-1', 'PASSED&#160;-&#160;4-0-1');
    const held = parseRollCalls(
      [{ url: idBillPageUrl(2027, 'H0500'), body: mismatch }],
      makeContext('2027-02-01'),
    );
    expect(held.reports).toHaveLength(1);
    expect(held.reports[0]?.reason).toBe('tally_mismatch');

    const skipped = parseRollCalls(
      [
        {
          url: 'https://unofficial.example.org/sessioninfo/2027/legislation/H0500/',
          body: BILL_HTML,
        },
      ],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);

    expect(() =>
      parseRollCalls([{ url: idLegislationListUrl(2027), body: '<html/>' }], makeContext()),
    ).toThrow(OwnSiteFormatError);
  });
});
