import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  IA_VOTES_HOST,
  IA_VOTES_PARSER_ID,
  iaFloorVotesTableUrl,
  parseIaFloorVoteLinks,
  parseRollCalls,
} from './ia-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const TABLE_HTML = `<html><body>
  <div class="section bill sortable" data-chamber="H" data-billname="HF 100">
    <div class="srow">01/18/2027</div>
    <a href="?action=result&amp;calendarItemID=9001&amp;useFile=true&amp;chamberID=H">PDF</a>
  </div>
  <div class="section bill sortable" data-chamber="S" data-billname="SF 50">
    <div class="srow">01/05/2027</div>
    <a href="?action=result&amp;calendarItemID=9002&amp;useFile=true&amp;chamberID=S">PDF</a>
  </div>
</body></html>`;

const HOUSE_PDF = [
  'IOWA HOUSE OF REPRESENTATIVES',
  '1st Session 92nd General Assembly',
  'SEQUENCE NO. 12\tHF 100\tDATE: January 18, 2027',
  'RIVERS of Polk\tTIME: 2:03 PM',
  'As Amended',
  'PASSED',
  'AYES - 2',
  '(D)\tRivers\t(R)\tMercer',
  'NAYS - 1',
  '(D)\tHale',
  'ABSENT OR NOT VOTING - 1',
  '(R)\tQuinn',
  'RULE 76 - 0',
  '(D)',
  'PRESIDING - Mercer',
].join('\n');

const SENATE_PDF = [
  'I O W A\tS E N A T E',
  '92nd GENERAL ASSEMBLY',
  '2027 1st Session',
  'SEQUENCE NO. 8\tHF 100\tDATE:\t01/20/2027',
  'Ways and Means\tTIME:\t6:43 PM',
  'Synthetic Program',
  'RECORD ROLL CALL',
  'YEAS - 2',
  'Stone\tVance',
  'NAYS - 0',
  'PRESENT - 0',
  'ABSENT OR NOT VOTING - 0',
  'EXCUSED - 1',
  'Brooks',
  'VACANT - 0',
].join('\n');

const H_URL = `https://${IA_VOTES_HOST}/legislation/findLegislation/floorVotes?action=result&calendarItemID=9001&useFile=true&chamberID=H`;
const S_URL = `https://${IA_VOTES_HOST}/legislation/findLegislation/floorVotes?action=result&calendarItemID=9002&useFile=true&chamberID=S`;

function iaCtx() {
  const roster = syntheticRoster('ia', {
    'ia-house': [
      { id: 'h1', name: 'Morgan Rivers', familyName: 'Rivers', party: 'Democratic', district: '1' },
      { id: 'h2', name: 'Casey Mercer', familyName: 'Mercer', party: 'Republican', district: '2' },
      { id: 'h3', name: 'Taylor Hale', familyName: 'Hale', party: 'Democratic', district: '3' },
      { id: 'h4', name: 'Avery Quinn', familyName: 'Quinn', party: 'Republican', district: '4' },
    ],
    'ia-senate': [
      { id: 's1', name: 'Riley Stone', familyName: 'Stone', district: '1' },
      { id: 's2', name: 'Devon Vance', familyName: 'Vance', district: '2' },
      { id: 's3', name: 'Parker Brooks', familyName: 'Brooks', district: '3' },
    ],
  });
  return nativeContext({
    roster,
    sessions: [
      { id: 'sess-27-28', identifier: '2027-2028', start: '2027-01-11', end: '2028-05-02' },
    ],
    bills: new Map([['sess-27-28|HF 100', 'ocd-bill/ia-hf-100']]),
  });
}

describe('ia-votes native parser', () => {
  it('extracts floor vote PDF links and filters by from date', () => {
    const links = parseIaFloorVoteLinks(TABLE_HTML, iaFloorVotesTableUrl('H'), '2027-01-10');
    expect(links).toEqual([
      { url: H_URL, chamber: 'H', date: '2027-01-18', billIdentifier: 'HF 100' },
    ]);
  });

  it('parses House and Senate vote PDFs and verifies stated tallies', () => {
    const res = parseRollCalls(
      [
        { url: H_URL, body: HOUSE_PDF },
        { url: S_URL, body: SENATE_PDF },
      ],
      iaCtx(),
    );
    expect(IA_VOTES_PARSER_ID).toBe('ia-votes');
    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_personvote).toHaveLength(7);
  });

  it('reports tally mismatches and skips unofficial hosts', () => {
    const bad = HOUSE_PDF.replace('AYES - 2', 'AYES - 5');
    const res = parseRollCalls(
      [
        { url: 'https://mirror.example.com/floorVotes?calendarItemID=9001', body: HOUSE_PDF },
        { url: H_URL, body: bad },
      ],
      iaCtx(),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });

  it('throws OwnSiteFormatError on malformed PDF text', () => {
    expect(() => parseRollCalls([{ url: H_URL, body: 'Unrelated PDF' }], iaCtx())).toThrow(
      OwnSiteFormatError,
    );
  });
});
