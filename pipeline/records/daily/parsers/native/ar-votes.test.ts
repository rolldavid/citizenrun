import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import {
  billDetailUrl,
  parseBillHistory,
  parseRollCalls,
  voteKey,
  votePageUrl,
} from './ar-votes.ts';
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

const DETAIL = fixture('ar-votes', 'Detail-HB1001-2025R.html');
const HOUSE = fixture('ar-votes', 'Votes-HB1001-House-29.html');
const SENATE = fixture('ar-votes', 'Votes-HB1001-Senate-38.html');
const HOUSE_URL = votePageUrl('HB1001', 29, 'House', '2025/2025R');
const SENATE_URL = votePageUrl('HB1001', 38, 'Senate', '2025/2025R');
const DOCS: NativeDocument[] = [
  { url: billDetailUrl('HB1001', '2025/2025R'), body: DETAIL },
  { url: HOUSE_URL, body: HOUSE },
  { url: SENATE_URL, body: SENATE },
];

const namesOf = (body: string): string[] => {
  const $ = load(body);
  return $('a[href*="/Legislators/Detail"]')
    .toArray()
    .map((el) => squash($(el).text()));
};

function context(extra: Partial<FixtureContextInput> = {}) {
  return fixtureContext({
    chambers: { 'ar-house': LOWER, 'ar-senate': UPPER },
    session: { id: SESSION, identifier: '2025', start: '2025-01-13', end: '2025-05-05' },
    bills: ['HB 1001'],
    names: [
      ...namesOf(HOUSE).map((name) => ({ orgId: LOWER, name })),
      ...namesOf(SENATE).map((name) => ({ orgId: UPPER, name })),
    ],
    ...extra,
  });
}

describe('ar-votes pages', () => {
  it('name a bill and its votes, and the bill page links each vote with its action', () => {
    expect(HOUSE_URL).toBe(
      'https://www.arkleg.state.ar.us/Bills/Votes?id=HB1001&rcs=29&chamber=House&ddBienniumSession=2025%2F2025R',
    );
    expect(voteKey(HOUSE_URL)).toEqual({
      bill: 'HB1001',
      rcs: '29',
      chamber: 'House',
      session: '2025/2025R',
    });
    expect(
      voteKey('/Bills/Votes?id=HB1001&rcs=38&chamber=Senate&ddBienniumSession=2025%2F2025R'),
    ).toEqual({ bill: 'HB1001', rcs: '38', chamber: 'Senate', session: '2025/2025R' });
    expect(voteKey(billDetailUrl('HB1001', '2025/2025R'))).toBeNull();
    expect(parseBillHistory(DETAIL)).toEqual([
      {
        voteUrl: SENATE_URL,
        chamber: 'Senate',
        action: 'Read the third time and passed.',
      },
      {
        voteUrl: HOUSE_URL,
        chamber: 'House',
        action: 'Read the third time and passed and ordered transmitted to the Senate.',
      },
    ]);
  });
});

describe('ar-votes roll calls', () => {
  it('reads each vote page, every stated tally reconciling with the members listed', () => {
    const result = parseRollCalls(DOCS, context());
    expect(
      result.rollCalls.map((rc) => [rc.bodyKey, rc.voteDate, rc.billIdentifier, rc.motionText]),
    ).toEqual([
      [
        'ar-house',
        '2025-01-22',
        'HB 1001',
        'Read the third time and passed and ordered transmitted to the Senate.',
      ],
      ['ar-senate', '2025-01-23', 'HB 1001', 'Read the third time and passed.'],
    ]);
    expect(result.reports).toEqual([]);
    const [house, senate] = result.rollCalls.map((rc) => rc.voteEventId);
    expect(countsOf(result, house)).toEqual([
      ['yes', '99'],
      ['no', '0'],
      ['not voting', '1'],
      ['abstain', '0'],
      ['excused', '0'],
    ]);
    expect(optionsOf(result, house)).toEqual({ yes: 99, 'not voting': 1 });
    expect(optionsOf(result, senate)).toEqual({ yes: 33, excused: 2 });
    expect(result.counts['members_linked']).toBe(135);
    expect(result.rows.opencivicdata_voteevent[0]).toEqual({
      id: house,
      motion_text: 'Read the third time and passed and ordered transmitted to the Senate.',
      motion_classification: '{}',
      start_date: '2025-01-22',
      result: 'pass',
      organization_id: LOWER,
      legislative_session_id: SESSION,
      bill_id: fixtureBill(1),
    });
    expect(result.rows.opencivicdata_votesource.map((s) => s['url'])).toEqual([
      HOUSE_URL,
      SENATE_URL,
    ]);
  });

  it('reports a tally that differs from the members listed under it', () => {
    const changed = HOUSE.replace('Yeas: 99', 'Yeas: 98');
    const result = parseRollCalls([{ url: HOUSE_URL, body: changed }], context());
    expect(result.reports.map((r) => r.detail)).toEqual(['yes stated 98 listed 99']);
    // Without the bill's page, the heading's words stand for the motion.
    expect(result.rollCalls[0]?.motionText).toBe('House Vote');
    expect(result.counts['motion_from_heading']).toBe(1);
  });

  it('leaves out a day before from, an unknown chamber or session', () => {
    expect(parseRollCalls(DOCS, context({ from: '2025-01-23' })).counts['before_from']).toBe(1);
    expect(
      parseRollCalls(DOCS, context({ chambers: { 'ar-house': LOWER } })).counts['chamber_unknown'],
    ).toBe(1);
    const fiscal = parseRollCalls(
      DOCS,
      context({ session: { id: SESSION, identifier: '2026F', start: '2026-04-08', end: null } }),
    );
    expect(fiscal.counts['session_unknown']).toBe(2);
  });

  it('refuses a page that is not a vote page or whose heading names another chamber', () => {
    expect(() =>
      parseRollCalls(
        [{ url: 'https://www.arkleg.state.ar.us/Bills/Votes', body: HOUSE }],
        context(),
      ),
    ).toThrow(OwnSiteFormatError);
    expect(() =>
      parseRollCalls(
        [{ url: votePageUrl('HB1001', 29, 'Senate', '2025/2025R'), body: HOUSE }],
        context(),
      ),
    ).toThrow(OwnSiteFormatError);
  });
});
