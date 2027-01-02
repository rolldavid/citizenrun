import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  extractWiVoteDate,
  parseRollCalls,
  parseWiVoteLinks,
  wiChamberVotesUrl,
} from './wi-votes.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000001001';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000001002';
const ASM_A = 'ocd-person/00000000-0000-4000-8000-000000001101';
const ASM_B = 'ocd-person/00000000-0000-4000-8000-000000001102';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000001103';
const SEN_B = 'ocd-person/00000000-0000-4000-8000-000000001104';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [ASM_A, [{ orgId: HOUSE_ORG, start: '2027-01-04', end: null }]],
      [ASM_B, [{ orgId: HOUSE_ORG, start: '2027-01-04', end: null }]],
      [SEN_A, [{ orgId: SENATE_ORG, start: '2027-01-04', end: null }]],
      [SEN_B, [{ orgId: SENATE_ORG, start: '2027-01-04', end: null }]],
    ]),
    roster: [
      { personId: ASM_A, orgId: HOUSE_ORG, name: 'Casey Mercer', familyName: 'Mercer', party: 'R' },
      { personId: ASM_B, orgId: HOUSE_ORG, name: 'Robin Mercer', familyName: 'Mercer', party: 'D' },
      { personId: SEN_A, orgId: SENATE_ORG, name: 'Jordan Holloway', familyName: 'Holloway' },
      { personId: SEN_B, orgId: SENATE_ORG, name: 'Devon Sterling', familyName: 'Sterling' },
    ],
  });
  return {
    chambers: { 'wi-house': HOUSE_ORG, 'wi-senate': SENATE_ORG },
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-04', end: '2028-05-25' }],
    bills: new Map([
      ['sess-2027|AB 5', 'ocd-bill/00000000-0000-4000-8000-000000001201'],
      ['sess-2027|SR 1', 'ocd-bill/00000000-0000-4000-8000-000000001202'],
    ]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

const ASSEMBLY_HTML = `<!DOCTYPE html><html><head>
<meta name="keywords" content="AB5: 2027 Regular Session Assembly Bill 5 - PASSAGE" />
</head><body><div id="document" class="votes">
<div align="center"><p><b style="font-size: 1.2em">AB 5</b><br>SYNTHETIC ACT<br><b>PASSAGE</b><br></p></div>
<div align="center"><p>AYES - 1 NAYS - 1 NOT VOTING - 0 PAIRED - 0</p></div>
<table><tr><td><table class="assembly-names"><thead><tr><th>A</th><th>N</th><th>NV</th><th>NAME</th><th></th></tr></thead><tbody>
<tr><td>Y</td><td></td><td></td><td class="name">MERCER</td><td>R</td></tr>
<tr><td></td><td>N</td><td></td><td class="name">MERCER</td><td>D</td></tr>
</tbody></table></td></tr></table>
<div align="right"><p>SEQUENCE NO. 1<br>Tuesday, January 12, 2027<br>3:49 PM</p></div>
</div></body></html>`;

const SENATE_HTML = `<!DOCTYPE html><html><body><div id="document" class="votes">
<div align="center"><p><b style="font-size: 1.2em">SR 1</b><br>SENATE ORGANIZATION<br><b>ADOPTION</b><br></p></div>
<table class="senate"><tbody>
<tr><td class="vote-count">AYES - 1</td><td><table class="senate-names"><tbody><tr><td>HOLLOWAY</td></tr></tbody></table></td></tr>
<tr><td class="vote-count">NAYS - 1</td><td><table class="senate-names"><tbody><tr><td>STERLING</td></tr></tbody></table></td></tr>
<tr><td class="vote-count">NOT VOTING - 0</td><td><table class="senate-names"><tbody></tbody></table></td></tr>
</tbody></table>
<div align="right"><p>PRESIDING: SENATOR HOLLOWAY<br>SEQUENCE NO. 1<br>Monday, January 4, 2027<br>2:59 PM</p></div>
</div></body></html>`;

describe('wi-votes native roll-call parser', () => {
  it('extracts index links and parses Assembly (with party disambiguation) and Senate pages', () => {
    const indexHtml = `<ul>
      <li><a href="/2027/related/votes/assembly/av0001">2027 Assembly Vote 1</a></li>
      <li><a href="/2027/related/votes/assembly/av0002">2027 Assembly Vote 2</a></li>
      <li><a href="https://unofficial.example.org/2027/related/votes/assembly/av0003">Other</a></li>
    </ul>`;
    const links = parseWiVoteLinks(indexHtml, wiChamberVotesUrl(2027, 'assembly'));
    expect(links.map((l) => l.voteId)).toEqual(['av0001', 'av0002']);
    expect(extractWiVoteDate(ASSEMBLY_HTML)).toBe('2027-01-12');

    const result = parseRollCalls(
      [
        {
          url: 'https://docs.legis.wisconsin.gov/2027/related/votes/assembly/av0001',
          body: ASSEMBLY_HTML,
        },
        {
          url: 'https://docs.legis.wisconsin.gov/2027/related/votes/senate/sv0001',
          body: SENATE_HTML,
        },
      ],
      makeContext('2027-01-01'),
    );
    expect(result.rollCalls).toHaveLength(2);
    expect(result.reports).toEqual([]);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'wi-house',
      voteDate: '2027-01-12',
      billIdentifier: 'AB 5',
      motionText: 'PASSAGE',
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'wi-senate',
      voteDate: '2027-01-04',
      billIdentifier: 'SR 1',
      motionText: 'ADOPTION',
    });
    // Both Assembly Mercers disambiguated cleanly by their R/D party hints!
    expect(result.rows.opencivicdata_personvote).toHaveLength(4);
    expect(result.rows.opencivicdata_personvote.map((v) => [v['voter_id'], v['option']])).toEqual([
      [ASM_A, 'yes'],
      [ASM_B, 'no'],
      [SEN_A, 'yes'],
      [SEN_B, 'no'],
    ]);
  });

  it('rejects non-official hosts and pages missing vote dates', () => {
    const skipped = parseRollCalls(
      [
        {
          url: 'https://mirror.example.org/2027/related/votes/assembly/av0001',
          body: ASSEMBLY_HTML,
        },
      ],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);
    expect(() =>
      parseRollCalls(
        [
          {
            url: 'https://docs.legis.wisconsin.gov/2027/related/votes/assembly/av0001',
            body: '<div></div>',
          },
        ],
        makeContext(),
      ),
    ).toThrow(OwnSiteFormatError);
  });
});
