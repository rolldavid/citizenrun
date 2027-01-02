import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  MN_SENATE_HOST,
  MN_SENATE_JOURNALS_URL,
  MN_VOTES_PARSER_ID,
  mnHouseDetailsUrl,
  parseMnHouseSessions,
  parseMnHouseVoteSummary,
  parseMnSenateJournals,
  parseRollCalls,
} from './mn-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const HOUSE_INDEX_HTML = `<html><body>
  <a href="/Votes/Summary/306">2027 - 2028 Regular Session</a>
  <a href="/Votes/Summary/302">2025 - 2026 Regular Session</a>
</body></html>`;

const HOUSE_DETAILS_HTML = `<html><body>
  <table>
    <thead><tr><th>Bill #</th><th>Description</th><th>Amendment</th><th>Yeas</th><th>Nays</th><th>J pg.</th><th>Date</th></tr></thead>
    <tbody><tr><td>HF0010</td><td>H.F. NO. 10 Passage</td><td></td><td>2</td><td>1</td><td>120</td><td>01/20/2027</td></tr></tbody>
  </table>
  <table><tbody><tr><td>Rivers</td><td></td><td>Mercer</td><td></td></tr></tbody></table>
  <table><tbody><tr><td>Hale</td><td></td></tr></tbody></table>
</body></html>`;

const SENATE_JOURNAL_LIST = `<html><body>
  <a href="/journals//2027-2028/20270121005.pdf">Day 5</a>
  <a href="/journals//2025-2026/20260517078.pdf">Old</a>
</body></html>`;

const SENATE_JOURNAL_PDF = [
  '5TH DAY]\tTHURSDAY, JANUARY 21, 2027\t45',
  'H.F. No. 10: A bill for synthetic testing.',
  'The roll was called, and there were yeas 2 and nays 1, as follows:',
  'Those who voted in the affirmative were:',
  'Stone\tVance',
  'Those who voted in the negative were:',
  'Brooks',
  'So the bill passed and its title was agreed to.',
].join('\n');

const SENATE_PDF_URL = `https://${MN_SENATE_HOST}/journals/2027-2028/20270121005.pdf`;

function mnCtx() {
  const roster = syntheticRoster('mn', {
    'mn-house': [
      { id: 'h1', name: 'Morgan Rivers', familyName: 'Rivers', district: '1A' },
      { id: 'h2', name: 'Casey Mercer', familyName: 'Mercer', district: '2A' },
      { id: 'h3', name: 'Taylor Hale', familyName: 'Hale', district: '3A' },
    ],
    'mn-senate': [
      { id: 's1', name: 'Riley Stone', familyName: 'Stone', district: '1' },
      { id: 's2', name: 'Devon Vance', familyName: 'Vance', district: '2' },
      { id: 's3', name: 'Parker Brooks', familyName: 'Brooks', district: '3' },
    ],
  });
  return nativeContext({
    roster,
    sessions: [
      { id: 'sess-27-28', identifier: '2027-2028', start: '2027-01-12', end: '2028-05-01' },
    ],
    bills: new Map([['sess-27-28|HF 10', 'ocd-bill/mn-hf-10']]),
  });
}

describe('mn-votes native parser', () => {
  it('parses House session links, summary JSON, and Senate journal links', () => {
    expect(parseMnHouseSessions(HOUSE_INDEX_HTML)).toEqual([
      { sessionKey: 306, label: '2027 - 2028 Regular Session' },
      { sessionKey: 302, label: '2025 - 2026 Regular Session' },
    ]);
    expect(parseMnHouseVoteSummary(JSON.stringify([{ Number: 'HF0010' }]))).toEqual(['HF0010']);
    expect(() => parseMnHouseVoteSummary('{bad')).toThrow(OwnSiteFormatError);

    expect(
      parseMnSenateJournals(SENATE_JOURNAL_LIST, MN_SENATE_JOURNALS_URL, '2027-01-01'),
    ).toEqual([{ url: SENATE_PDF_URL, date: '2027-01-21', sessionFolder: '2027-2028' }]);
  });

  it('parses both House HTML votes and Senate journal PDF votes with tally verification', () => {
    const res = parseRollCalls(
      [
        { url: mnHouseDetailsUrl(306, 'HF0010'), body: HOUSE_DETAILS_HTML },
        { url: SENATE_PDF_URL, body: SENATE_JOURNAL_PDF },
      ],
      mnCtx(),
    );
    expect(MN_VOTES_PARSER_ID).toBe('mn-votes');
    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_personvote).toHaveLength(6);
  });

  it('flags tally mismatches and skips unofficial hosts', () => {
    const badSenate = SENATE_JOURNAL_PDF.replace('yeas 2', 'yeas 4');
    const res = parseRollCalls(
      [
        { url: 'https://mirror.example.com/Votes/Details', body: HOUSE_DETAILS_HTML },
        { url: SENATE_PDF_URL, body: badSenate },
      ],
      mnCtx(),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });
});
