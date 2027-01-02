import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import { PAGE_BREAK } from './pdf-lines.ts';
import {
  KY_VOTES_PARSER_ID,
  kyChamberBillsUrl,
  kySessionSlug,
  kyVoteHistoryUrl,
  parseKyBillSlugs,
  parseRollCalls,
} from './ky-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const BILLS_HTML = `<html><body>
  <a href="hb1.html">1</a>, <a href="hb2.html">2</a>, <a href="record.html">Back</a>
</body></html>`;

const VOTE_HISTORY_TEXT = [
  [
    'Commonwealth of Kentucky',
    'House of Representatives',
    '2027 Regular Session',
    'AN ACT relating to synthetic testing.',
    'HB 1\tRCS# 101',
    '1/14/2027',
    'PASS HB 1\t3:19:00 PM',
    'YEAS:\t2',
    'NAYS:\t1',
    'ABSTAINED:\t0',
    'NOT VOTING:\t1',
    'YEAS : 2',
    'Rivers\tMercer',
    'NAYS : 1',
    'Hale',
    'ABSTAINED : 0',
    'NOT VOTING : 1',
    'Quinn',
  ].join('\n'),
  [
    'COMMONWEALTH OF KENTUCKY SENATE',
    '2027 Regular Session',
    'AN ACT relating to synthetic testing.',
    'HB 1\tRSN# 202',
    '1/18/2027',
    'PASS HB 1\t9:17:44AM',
    'YEAS:\t2',
    'NAYS:\t1',
    'PASSES:\t0',
    'NOT VOTING:\t0',
    'YEAS : 2',
    'Stone\tVance',
    'NAYS : 1',
    'Brooks',
    'PASSES : 0',
    'NOT VOTING : 0',
  ].join('\n'),
].join(`\n${PAGE_BREAK}\n`);

function kyCtx() {
  const roster = syntheticRoster('ky', {
    'ky-house': [
      { id: 'h1', name: 'Morgan Rivers', familyName: 'Rivers', district: '1' },
      { id: 'h2', name: 'Casey Mercer', familyName: 'Mercer', district: '2' },
      { id: 'h3', name: 'Taylor Hale', familyName: 'Hale', district: '3' },
      { id: 'h4', name: 'Avery Quinn', familyName: 'Quinn', district: '4' },
    ],
    'ky-senate': [
      { id: 's1', name: 'Riley Stone', familyName: 'Stone', district: '1' },
      { id: 's2', name: 'Devon Vance', familyName: 'Vance', district: '2' },
      { id: 's3', name: 'Parker Brooks', familyName: 'Brooks', district: '3' },
    ],
  });
  return nativeContext({
    roster,
    sessions: [{ id: 'sess-27rs', identifier: '2027RS', start: '2027-01-05', end: '2027-03-30' }],
    bills: new Map([['sess-27rs|HB 1', 'ocd-bill/ky-hb-1']]),
  });
}

describe('ky-votes native parser', () => {
  it('derives session slugs and parses bill index links', () => {
    expect(kySessionSlug('2027RS')).toBe('27RS');
    expect(kySessionSlug('26RS')).toBe('26RS');
    expect(kyChamberBillsUrl('27RS', 'house')).toBe(
      'https://apps.legislature.ky.gov/record/27RS/house_bills.html',
    );
    expect(parseKyBillSlugs(BILLS_HTML)).toEqual(['hb1', 'hb2']);
  });

  it('parses both House and Senate roll calls from a consolidated vote_history.pdf', () => {
    const res = parseRollCalls(
      [{ url: kyVoteHistoryUrl('27RS', 'hb1'), body: VOTE_HISTORY_TEXT }],
      kyCtx(),
    );
    expect(KY_VOTES_PARSER_ID).toBe('ky-votes');
    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_personvote).toHaveLength(7);
  });

  it('flags tally mismatches and skips unofficial hosts', () => {
    const bad = VOTE_HISTORY_TEXT.replace('YEAS:\t2', 'YEAS:\t3');
    const res = parseRollCalls(
      [
        {
          url: 'https://mirror.example.com/record/27RS/hb1/vote_history.pdf',
          body: VOTE_HISTORY_TEXT,
        },
        { url: kyVoteHistoryUrl('27RS', 'hb1'), body: bad },
      ],
      kyCtx(),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });

  it('throws OwnSiteFormatError on pages missing chamber header', () => {
    expect(() =>
      parseRollCalls([{ url: kyVoteHistoryUrl('27RS', 'hb1'), body: 'Invalid PDF text' }], kyCtx()),
    ).toThrow(OwnSiteFormatError);
  });
});
