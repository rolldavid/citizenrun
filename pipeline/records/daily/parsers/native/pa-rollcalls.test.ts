import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import { squash } from './common.ts';
import type { NativeDocument } from './common.ts';
import {
  LOWER,
  SESSION,
  UPPER,
  countsOf,
  fixture,
  fixtureBill,
  fixtureContext,
  optionsOf,
} from './native.fixtures.ts';
import type { FixtureContextInput } from './native.fixtures.ts';
import {
  parseRollCalls,
  parseVotesFeed,
  summaryKey,
  summaryUrl,
  votesFeedUrl,
} from './pa-rollcalls.ts';

const HOUSE_PAGE = fixture('pa-rollcalls', 'house-2025-0-1625.html');
const SENATE_PAGE = fixture('pa-rollcalls', 'senate-2025-0-618.html');
const FEED = fixture('pa-rollcalls', 'house-votes.xml');

const HOUSE_URL = summaryUrl('house', 2025, 0, 1625);
const SENATE_URL = summaryUrl('senate', 2025, 0, 618);
const DOCS: NativeDocument[] = [
  { url: votesFeedUrl('house'), body: FEED },
  { url: HOUSE_URL, body: HOUSE_PAGE },
  { url: SENATE_URL, body: SENATE_PAGE },
];

/** The member names a page links, without the title. */
function pageNames(body: string): string[] {
  const $ = load(body);
  return $('.col-main .rc-member strong a')
    .toArray()
    .map((el) => squash($(el).text()).replace(/^(Rep|Sen)\.\s+/u, ''));
}

function context(extra: Partial<FixtureContextInput> = {}) {
  return fixtureContext({
    chambers: { 'pa-house': LOWER, 'pa-senate': UPPER },
    session: { id: SESSION, identifier: '2025-2026', start: '2025-01-07', end: '2026-11-30' },
    bills: ['HR 654', 'SB 481'],
    names: [
      ...pageNames(HOUSE_PAGE).map((name) => ({ orgId: LOWER, name })),
      ...pageNames(SENATE_PAGE).map((name) => ({ orgId: UPPER, name })),
    ],
    ...extra,
  });
}

describe('pa-rollcalls feed and URLs', () => {
  it('lists each roll call with its summary link, title and tally', () => {
    expect(votesFeedUrl('house')).toBe('https://www.palegis.us/house/rss/session/votes');
    expect(parseVotesFeed(FEED)).toEqual([
      {
        url: summaryUrl('house', 2025, 0, 1624),
        title: 'MASTER ROLL CALL',
        yeas: 202,
        nays: 0,
      },
      { url: HOUSE_URL, title: 'HR 654 PN 4051', yeas: 200, nays: 2 },
      {
        url: summaryUrl('house', 2025, 0, 1626),
        title: 'UNCONTESTED CALENDAR SUP A',
        yeas: 202,
        nays: 0,
      },
    ]);
    expect(summaryKey(SENATE_URL)).toEqual({ chamber: 'senate', year: 2025, index: 0, rcNum: 618 });
    expect(summaryKey('https://www.palegis.us/house/roll-calls?sessYr=2025')).toBeNull();
    expect(() => parseVotesFeed('<html></html>')).toThrow(OwnSiteFormatError);
  });
});

describe('pa-rollcalls roll calls', () => {
  it('reads each summary page, its stated totals reconciling with the badges', () => {
    const result = parseRollCalls(DOCS, context());
    expect(
      result.rollCalls.map((rc) => [rc.bodyKey, rc.voteDate, rc.billIdentifier, rc.motionText]),
    ).toEqual([
      // The House page names no action; the feed's title stands for it.
      ['pa-house', '2026-11-10', 'HR 654', 'HR 654 PN 4051'],
      ['pa-senate', '2026-11-17', 'SB 481', 'Concur in House Amendments'],
    ]);
    expect(result.reports).toEqual([]);
    const [house, senate] = result.rollCalls.map((rc) => rc.voteEventId);
    expect(countsOf(result, house)).toEqual([
      ['yes', '200'],
      ['no', '2'],
      ['excused', '1'],
      ['not voting', '0'],
    ]);
    expect(optionsOf(result, house)).toEqual({ yes: 200, no: 2, excused: 1 });
    expect(countsOf(result, senate)).toEqual([
      ['yes', '48'],
      ['no', '0'],
      ['not voting', '2'],
    ]);
    expect(optionsOf(result, senate)).toEqual({ yes: 48, 'not voting': 2 });
    expect(result.counts['members_linked']).toBe(253);
    expect(result.rows.opencivicdata_voteevent[1]).toEqual({
      id: senate,
      motion_text: 'Concur in House Amendments',
      motion_classification: '{}',
      start_date: '2026-11-17',
      result: 'pass',
      organization_id: UPPER,
      legislative_session_id: SESSION,
      bill_id: fixtureBill(2),
    });
    expect(result.rows.opencivicdata_votesource.map((s) => s['url'])).toEqual([
      HOUSE_URL,
      SENATE_URL,
    ]);
  });

  it('reports a page whose stated totals differ from its badges', () => {
    const changed = HOUSE_PAGE.replace('"Y":200.0,"N":2.0', '"Y":199.0,"N":3.0');
    const result = parseRollCalls([{ url: HOUSE_URL, body: changed }], context());
    expect(result.reports.map((r) => r.detail)).toEqual([
      'yes stated 199 listed 200; no stated 3 listed 2',
    ]);
    // Without the feed, the page's bill and print number stand for the motion.
    expect(result.rollCalls[0]?.motionText).toBe('House Resolution 654 PN 4051');
  });

  it('leaves out a day before from, an unknown chamber or session', () => {
    expect(parseRollCalls(DOCS, context({ from: '2026-11-11' })).counts['before_from']).toBe(1);
    expect(
      parseRollCalls(DOCS, context({ chambers: { 'pa-senate': UPPER } })).counts['chamber_unknown'],
    ).toBe(1);
    const other = parseRollCalls(
      DOCS,
      context({
        session: { id: SESSION, identifier: '2023-2024', start: '2023-01-03', end: '2024-11-30' },
      }),
    );
    expect(other.counts['session_unknown']).toBe(2);
  });

  it('refuses a page without its date or totals, and a URL that is not a summary', () => {
    expect(() =>
      parseRollCalls([{ url: HOUSE_URL, body: '<div class="col-main"></div>' }], context()),
    ).toThrow(OwnSiteFormatError);
    expect(() =>
      parseRollCalls(
        [{ url: HOUSE_URL, body: HOUSE_PAGE.replace(/const rcVoteTotals.*$/mu, '') }],
        context(),
      ),
    ).toThrow(OwnSiteFormatError);
    expect(() =>
      parseRollCalls(
        [{ url: 'https://www.palegis.us/house/roll-calls', body: HOUSE_PAGE }],
        context(),
      ),
    ).toThrow(OwnSiteFormatError);
  });
});
