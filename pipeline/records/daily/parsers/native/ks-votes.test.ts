import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  KS_VOTES_PARSER_ID,
  ksBienniumCode,
  ksVoteDetailUrl,
  ksVotesFragmentUrl,
  parseKsMemberName,
  parseKsVoteFragment,
  parseRollCalls,
} from './ks-votes.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const HOUSE_FRAGMENT_HTML = `
<div class="site-table-wrap">
  <table class="site-table">
    <tbody>
      <tr data-href="/b2027_28/vote/?apn=b2027_28/year1/house/legislative_days/day012_20270210/vote_records/0042_HB2010.odt">
        <td data-label="Date">
          <a href="/b2027_28/vote/?apn=b2027_28/year1/house/legislative_days/day012_20270210/vote_records/0042_HB2010.odt" class="sr-only">View vote</a>
          Feb 10, 2027
        </td>
        <td data-label="Chamber">House</td>
        <td data-label="Measure"><a href="/b2027_28/bills/HB2010/">HB 2010</a></td>
        <td data-label="Action">Final Action - Passed;</td>
        <td data-label="Tally"><a href="/b2027_28/vote/?apn=b2027_28/year1/house/legislative_days/day012_20270210/vote_records/0042_HB2010.odt">2–1</a></td>
      </tr>
      <tr data-href="/b2027_28/vote/?apn=b2027_28/year1/house/legislative_days/day002_20270112/vote_records/0003_HB2001.odt">
        <td data-label="Date">Jan 12, 2027</td>
        <td data-label="Chamber">House</td>
        <td data-label="Measure"><a href="/b2027_28/bills/HB2001/">HB 2001</a></td>
        <td data-label="Action">Emergency Final Action;</td>
        <td data-label="Tally">3–0</td>
      </tr>
    </tbody>
  </table>
  <nav class="site-table-pages" aria-label="Pagination">
    <span class="active">1</span>
    <a href="?page=2&amp;chamber=House&amp;per_page=20">Next</a>
  </nav>
</div>
`;

const HOUSE_DETAIL_HTML = `
<html><body>
  <div class="list-hero">
    <div class="list-hero-body">
      <span class="list-kicker">House Roll Call</span>
      <h1 class="list-hero-title">Roll Call #0042</h1>
      <p class="list-hero-sub">Conference Committee Report was adopted;</p>
      <div class="vote-hero-meta">
        <span class="vote-hero-meta-item">February 10, 2027</span>
        <span class="vote-hero-meta-item"><a href="/b2027_28/bills/HB2010/">HB 2010</a></span>
      </div>
    </div>
  </div>
  <div class="vote-tally-card">
    <div class="vote-tally-bar" role="img" aria-label="Yea 2, Nay 1, Absent 1, Not Voting 0, Present 0"></div>
  </div>
  <ul class="vote-member-grid" id="vote-list">
    <li class="vote-member vote-member--yea" data-status="yea" data-name="rivers" data-party="R" data-chamber="house">
      <span class="vote-status-pill">Yea</span>
      <span class="vote-member-name"><a href="/b2027_28/legislators/rep_rivers_morgan_1/">Rep. Rivers</a></span>
    </li>
    <li class="vote-member vote-member--yea" data-status="yea" data-name="mercer" data-party="D" data-chamber="house">
      <span class="vote-status-pill">Yea</span>
      <span class="vote-member-name"><a href="/b2027_28/legislators/rep_mercer_casey_1/">Rep. Mercer</a></span>
    </li>
    <li class="vote-member vote-member--nay" data-status="nay" data-name="hale" data-party="R" data-chamber="house">
      <span class="vote-status-pill">Nay</span>
      <span class="vote-member-name"><a href="/b2027_28/legislators/rep_hale_taylor_1/">Rep. Hale</a></span>
    </li>
    <li class="vote-member vote-member--absent" data-status="absent" data-name="quinn" data-party="D" data-chamber="house">
      <span class="vote-status-pill">Absent</span>
      <span class="vote-member-name"><a href="/b2027_28/legislators/rep_quinn_avery_1/">Rep. Quinn</a></span>
    </li>
  </ul>
</body></html>
`;

const SENATE_DETAIL_HTML = `
<html><body>
  <div class="list-hero">
    <div class="list-hero-body">
      <span class="list-kicker">Senate Roll Call</span>
      <h1 class="list-hero-title">Roll Call #105</h1>
      <p class="list-hero-sub">Motion to advance to Emergency Final Action failed;</p>
      <div class="vote-hero-meta">
        <span class="vote-hero-meta-item">February 11, 2027</span>
        <span class="vote-hero-meta-item"><a href="/b2027_28/bills/SB18/">SB 18</a></span>
      </div>
    </div>
  </div>
  <div class="vote-tally-card">
    <div class="vote-tally-bar" role="img" aria-label="Yea 1, Nay 1, Absent 0, Not Voting 0, Present 1"></div>
  </div>
  <ul class="vote-member-grid" id="vote-list">
    <li class="vote-member vote-member--yea" data-status="yea" data-name="blake" data-party="R" data-chamber="senate">
      <span class="vote-status-pill">Yea</span>
      <span class="vote-member-name"><a href="/b2027_28/legislators/sen_blake_jordan_1/">Sen. Blake</a></span>
    </li>
    <li class="vote-member vote-member--nay" data-status="nay" data-name="sutton" data-party="D" data-chamber="senate">
      <span class="vote-status-pill">Nay</span>
      <span class="vote-member-name"><a href="/b2027_28/legislators/sen_sutton_ellis_1/">Sen. Sutton</a></span>
    </li>
    <li class="vote-member vote-member--present" data-status="present" data-name="vance" data-party="R" data-chamber="senate">
      <span class="vote-status-pill">Present</span>
      <span class="vote-member-name"><a href="/b2027_28/legislators/sen_vance_drew_1/">Sen. Vance</a></span>
    </li>
  </ul>
</body></html>
`;

function ksCtx() {
  const roster = syntheticRoster('ks', {
    'ks-house': [
      { id: 'h1', name: 'Morgan Rivers', familyName: 'Rivers', party: 'R' },
      { id: 'h2', name: 'Casey Mercer', familyName: 'Mercer', party: 'D' },
      { id: 'h3', name: 'Taylor Hale', familyName: 'Hale', party: 'R' },
      { id: 'h4', name: 'Avery Quinn', familyName: 'Quinn', party: 'D' },
    ],
    'ks-senate': [
      { id: 's1', name: 'Jordan Blake', familyName: 'Blake', party: 'R' },
      { id: 's2', name: 'Ellis Sutton', familyName: 'Sutton', party: 'D' },
      { id: 's3', name: 'Drew Vance', familyName: 'Vance', party: 'R' },
    ],
  });
  return nativeContext({
    roster,
    sessions: [
      { id: 'sess-ks-27', identifier: '2027-2028', start: '2027-01-11', end: '2028-05-01' },
    ],
    bills: new Map([
      ['sess-ks-27|HB 2010', 'ocd-bill/ks-hb-2010'],
      ['sess-ks-27|SB 18', 'ocd-bill/ks-sb-18'],
    ]),
  });
}

describe('ks-votes native parser', () => {
  it('maps session identifiers to biennium codes and builds fragment URLs', () => {
    expect(KS_VOTES_PARSER_ID).toBe('ks-votes');
    expect(ksBienniumCode('2025-2026')).toBe('b2025_26');
    expect(ksBienniumCode('2027-2028')).toBe('b2027_28');
    expect(ksBienniumCode('b2027_28')).toBe('b2027_28');
    expect(ksBienniumCode('2026')).toBe('b2025_26');
    const url = ksVotesFragmentUrl('b2027_28', 'House', { from: '2027-02-01' });
    expect(url).toBe(
      'https://www.kslegislature.gov/b2027_28/votes/fragment/?chamber=House&per_page=20&sort=date&dir=desc&from=2027-02-01',
    );
    expect(parseKsMemberName('Rep. Rivers', '/b2027_28/legislators/rep_rivers_morgan_1/')).toBe(
      'Morgan Rivers',
    );
    expect(parseKsMemberName('Rep. Mercer-Stone', '/b2027_28/legislators/rep_stone_casey_1/')).toBe(
      'Casey Mercer-Stone',
    );
  });

  it('parses vote fragment rows, filters by from date, and detects Next pagination', () => {
    const page = parseKsVoteFragment(
      HOUSE_FRAGMENT_HTML,
      ksVotesFragmentUrl('b2027_28', 'House'),
      '2027-02-01',
    );
    expect(page.hasNextPage).toBe(true);
    expect(page.links).toHaveLength(1);
    expect(page.links[0]).toMatchObject({
      date: '2027-02-10',
      chamber: 'House',
      measure: 'HB 2010',
    });
  });

  it('parses House and Senate vote detail pages and verifies stated tallies', () => {
    const houseUrl = ksVoteDetailUrl(
      'b2027_28',
      'b2027_28/year1/house/legislative_days/day012_20270210/vote_records/0042_HB2010.odt',
    );
    const senateUrl = ksVoteDetailUrl(
      'b2027_28',
      'b2027_28/year1/senate/legislative_days/day013_20270211/vote_records/vote_105_SB18.odt',
    );
    const res = parseRollCalls(
      [
        { url: houseUrl, body: HOUSE_DETAIL_HTML },
        { url: senateUrl, body: SENATE_DETAIL_HTML },
      ],
      ksCtx(),
    );
    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_voteevent[0]).toMatchObject({
      result: 'pass',
      start_date: '2027-02-10',
      bill_id: 'ocd-bill/ks-hb-2010',
      motion_text: 'Conference Committee Report was adopted',
    });
    expect(res.rows.opencivicdata_voteevent[1]).toMatchObject({
      result: 'fail',
      start_date: '2027-02-11',
      bill_id: 'ocd-bill/ks-sb-18',
    });
    expect(res.rows.opencivicdata_personvote).toHaveLength(7);
    expect(res.counts['members_linked']).toBe(7);
    expect(res.counts['members_unmatched']).toBeUndefined();
  });

  it('flags tally mismatches and skips unofficial hosts', () => {
    const url = ksVoteDetailUrl(
      'b2027_28',
      'b2027_28/year1/house/legislative_days/day012_20270210/vote_records/0042_HB2010.odt',
    );
    const bad = HOUSE_DETAIL_HTML.replace('Yea 2, Nay 1', 'Yea 5, Nay 1');
    const res = parseRollCalls(
      [
        { url: 'https://mirror.example.com/b2027_28/vote/?apn=x', body: HOUSE_DETAIL_HTML },
        { url, body: bad },
      ],
      ksCtx(),
    );
    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });

  it('throws OwnSiteFormatError on non-vote pages or missing vote-list/tally bar', () => {
    const url = ksVoteDetailUrl('b2027_28', 'b2027_28/year1/house/vote_records/0042.odt');
    expect(() =>
      parseRollCalls([{ url, body: '<html><body><p>Empty</p></body></html>' }], ksCtx()),
    ).toThrow(OwnSiteFormatError);
    expect(() =>
      parseRollCalls(
        [{ url: 'https://www.kslegislature.gov/b2027_28/bills/HB2010/', body: HOUSE_DETAIL_HTML }],
        ksCtx(),
      ),
    ).toThrow(OwnSiteFormatError);
  });
});
