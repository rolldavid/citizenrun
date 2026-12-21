import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { OwnSiteFormatError } from '../common.ts';
import { squash } from './common.ts';
import {
  LOWER,
  SESSION,
  countsOf,
  fixture,
  fixtureBill,
  fixtureContext,
  optionsOf,
} from './native.fixtures.ts';
import type { FixtureContextInput } from './native.fixtures.ts';
import { houseJournalUrl, journalSession, parseRollCalls } from './tx-journal.ts';

const BODY = fixture('tx-journal', '89RDAY45FINAL.HTM');
const URL = houseJournalUrl(89, 'r', 45);
const DOCS = [{ url: URL, body: BODY }];

/** Every name the fixture's lists give, as written (the chair's `(C)` dropped). */
function listedNames(): string[] {
  const $ = load(BODY);
  return $('div.textpara')
    .toArray()
    .map((el) => squash($(el).text()))
    .filter((text) => /^(Yeas|Nays|Present, not voting|Absent) — /u.test(text))
    .flatMap((text) =>
      text
        .replace(/^[^—]+— /u, '')
        .replace(/\.$/u, '')
        .split(';')
        .map((name) => squash(name.replace(/\(C\)$/u, ''))),
    );
}

function context(extra: Partial<FixtureContextInput> = {}) {
  return fixtureContext({
    chambers: { 'tx-house': LOWER },
    session: { id: SESSION, identifier: '89', start: '2025-01-14', end: '2025-06-02' },
    bills: ['SB 503', 'HB 120'],
    names: listedNames().map((name) => ({ orgId: LOWER, name })),
    ...extra,
  });
}

describe('tx-journal URLs', () => {
  it('name a day of a session and read back its session', () => {
    expect(URL).toBe('https://journals.house.texas.gov/hjrnl/89r/html/89RDAY45FINAL.HTM');
    expect(journalSession(URL)).toEqual({ legislature: '89', session: 'r' });
    expect(journalSession(houseJournalUrl(89, '2', 3))).toEqual({
      legislature: '89',
      session: '2',
    });
    expect(journalSession('https://journals.house.texas.gov/')).toBeNull();
  });
});

describe('tx-journal record votes', () => {
  it('reads each record vote, its stated tally reconciling with the names listed', () => {
    const result = parseRollCalls(DOCS, context());
    expect(result.rollCalls.map((rc) => [rc.voteDate, rc.billIdentifier, rc.motionText])).toEqual([
      ['2025-04-16', 'SB 503', 'SB 503 was passed (Record 211)'],
      ['2025-04-16', null, 'The motion prevailed (Record 212)'],
      ['2025-04-16', 'HB 120', 'HB 120 was passed (Record 213)'],
    ]);
    // The quorum call (Record 210) is not a vote; the statements of vote change nothing.
    expect(result.counts['roll_calls']).toBe(3);
    expect(result.reports).toEqual([]);
    const [sb503, motion, hb120] = result.rollCalls.map((rc) => rc.voteEventId);
    expect(countsOf(result, sb503)).toEqual([
      ['yes', '117'],
      ['no', '13'],
      ['abstain', '1'],
      ['absent', '19'],
      ['excused', '0'],
    ]);
    expect(optionsOf(result, sb503)).toEqual({ yes: 117, no: 13, abstain: 1, absent: 19 });
    expect(optionsOf(result, motion)).toEqual({ yes: 124, no: 18, abstain: 1, absent: 7 });
    expect(optionsOf(result, hb120)).toEqual({ yes: 144, no: 1, abstain: 1, absent: 4 });
    expect(result.rows.opencivicdata_voteevent[2]).toEqual({
      id: hb120,
      motion_text: 'HB 120 was passed (Record 213)',
      motion_classification: '{}',
      start_date: '2025-04-16',
      result: 'pass',
      organization_id: LOWER,
      legislative_session_id: SESSION,
      bill_id: fixtureBill(2),
    });
    expect(result.rows.opencivicdata_votesource.map((s) => s['url'])).toEqual([URL, URL, URL]);
  });

  it('reports a record whose stated tally differs from its lists', () => {
    const changed = BODY.replace('117 Yeas, 13 Nays', '118 Yeas, 13 Nays');
    const result = parseRollCalls([{ url: URL, body: changed }], context());
    expect(result.reports.map((r) => r.detail)).toEqual(['yes stated 118 listed 117']);
  });

  it('leaves out a day before from, an unknown chamber or session, and unlinked names', () => {
    expect(parseRollCalls(DOCS, context({ from: '2025-04-17' })).counts['before_from']).toBe(3);
    expect(parseRollCalls(DOCS, context({ chambers: {} })).counts['chamber_unknown']).toBe(3);
    const special = parseRollCalls(
      DOCS,
      context({ session: { id: SESSION, identifier: '891', start: '2025-07-21', end: null } }),
    );
    expect(special.counts['session_unknown']).toBe(3);
    const skip = parseRollCalls(DOCS, context({ skip: ['Harrison'] }));
    expect(skip.counts['members_unmatched']).toBe(3);
  });

  it('refuses a document that is not a House Journal', () => {
    expect(() =>
      parseRollCalls([{ url: 'https://journals.house.texas.gov/', body: BODY }], context()),
    ).toThrow(OwnSiteFormatError);
    expect(() => parseRollCalls([{ url: URL, body: '<html></html>' }], context())).toThrow(
      OwnSiteFormatError,
    );
  });
});
