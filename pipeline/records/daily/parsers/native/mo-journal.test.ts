import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../../../testing/saved-sample.ts';
import { OwnSiteFormatError } from '../common.ts';
import { houseJournalUrl, journalOf, parseRollCalls } from './mo-journal.ts';
import {
  FIXTURES,
  LOWER,
  SESSION,
  countsOf,
  fixture,
  fixtureContext,
  fixtureBill,
  optionsOf,
} from './native.fixtures.ts';
import type { FixtureContextInput } from './native.fixtures.ts';

const BODY = fixture('mo-journal', 'jrn020-bills261.lines.txt');
const URL = houseJournalUrl('bills261', 20);
const DOCS = [{ url: URL, body: BODY }];

/** Every name the fixture's lists give: the item lines after a count label, up to VACANCIES. */
function listedNames(): string[] {
  const names: string[] = [];
  let inList = false;
  for (const line of BODY.split('\n')) {
    if (/^(AYES|NOES|PRESENT|ABSENT WITH LEAVE): \d+$/u.test(line)) {
      inList = true;
      continue;
    }
    if (/^VACANCIES: /u.test(line)) inList = false;
    if (!inList || line === '' || line === '\f' || /^\d+(\tJournal of the House)?$/u.test(line)) {
      continue;
    }
    if (/ Day–/u.test(line)) continue;
    names.push(...line.split('\t'));
  }
  return names;
}

function context(extra: Partial<FixtureContextInput> = {}) {
  return fixtureContext({
    chambers: { 'mo-house': LOWER },
    session: { id: SESSION, identifier: '2026', start: '2026-01-07', end: '2026-05-15' },
    bills: ['HB 2033'],
    names: listedNames().map((name) => ({ orgId: LOWER, name })),
    ...extra,
  });
}

describe('mo-journal URLs and fixture', () => {
  it('name a day of a session', async () => {
    expect(URL).toBe('https://documents.house.mo.gov/billtracking/bills261/jrnpdf/jrn020.pdf');
    expect(journalOf(URL)).toEqual({ folder: 'bills261', journal: 'jrn020' });
    expect(journalOf('https://documents.house.mo.gov/billtracking/')).toBeNull();
    const saved = await readSavedSample(join(FIXTURES, 'mo-journal', 'jrn020-bills261.lines.txt'));
    expect(saved.meta.url).toBe(URL);
  });
});

describe('mo-journal recorded votes', () => {
  it('reads each recorded vote, every stated count reconciling with the members listed', () => {
    const result = parseRollCalls(DOCS, context());
    expect(result.rollCalls.map((rc) => [rc.voteDate, rc.billIdentifier, rc.motionText])).toEqual([
      ['2026-02-12', null, 'The Journal of the nineteenth day was approved as printed'],
      [
        '2026-02-12',
        null,
        'Representative Riley moved the previous question. Which motion was adopted',
      ],
      [
        '2026-02-12',
        'HB 2033',
        'On motion of Representative Schmidt, HCS HBs 2033, 1608, 1672 & 1854 was read the third time and passed',
      ],
      [
        '2026-02-12',
        null,
        'Representative Riley moved the previous question. Which motion was adopted',
      ],
    ]);
    // Every list holds exactly the members its count states, across page breaks.
    expect(result.reports).toEqual([]);
    const ids = result.rollCalls.map((rc) => rc.voteEventId);
    expect(countsOf(result, ids[0])).toEqual([
      ['yes', '119'],
      ['no', '0'],
      ['abstain', '3'],
      ['excused', '36'],
    ]);
    expect(optionsOf(result, ids[0])).toEqual({ yes: 119, abstain: 3, excused: 36 });
    expect(optionsOf(result, ids[2])).toEqual({ yes: 102, no: 40, abstain: 2, excused: 14 });
    expect(result.rows.opencivicdata_voteevent[2]).toEqual({
      id: ids[2],
      motion_text:
        'On motion of Representative Schmidt, HCS HBs 2033, 1608, 1672 & 1854 was read the third time and passed',
      motion_classification: '{}',
      start_date: '2026-02-12',
      result: 'pass',
      organization_id: LOWER,
      legislative_session_id: SESSION,
      bill_id: fixtureBill(1),
    });
    expect(new Set(ids).size).toBe(4);
    expect(result.rows.opencivicdata_votesource.map((s) => s['url'])).toEqual([URL, URL, URL, URL]);
  });

  it('reports a count that differs from the members listed under it', () => {
    const changed = BODY.replace('AYES: 119', 'AYES: 120');
    const result = parseRollCalls([{ url: URL, body: changed }], context());
    expect(result.reports.map((r) => r.detail)).toEqual(['yes stated 120 listed 119']);
  });

  it('leaves out a day before from, an unknown chamber or session, and unlinked names', () => {
    expect(parseRollCalls(DOCS, context({ from: '2026-02-13' })).counts['before_from']).toBe(4);
    expect(parseRollCalls(DOCS, context({ chambers: {} })).counts['chamber_unknown']).toBe(4);
    const other = parseRollCalls(
      DOCS,
      context({
        session: { id: SESSION, identifier: '2025', start: '2025-01-08', end: '2025-05-16' },
      }),
    );
    expect(other.counts['session_unknown']).toBe(4);
    // "Mr. Speaker" voted aye on all four; linked through the fixture, unlinked when skipped.
    expect(
      parseRollCalls(DOCS, context({ skip: ['Mr. Speaker'] })).counts['members_unmatched'],
    ).toBe(4);
  });

  it('refuses a document that is not a House Journal or whose lists do not end', () => {
    expect(() =>
      parseRollCalls([{ url: 'https://documents.house.mo.gov/', body: BODY }], context()),
    ).toThrow(OwnSiteFormatError);
    expect(() =>
      parseRollCalls([{ url: URL, body: 'JOURNAL OF THE SENATE\n' }], context()),
    ).toThrow(OwnSiteFormatError);
    const cut = BODY.slice(0, BODY.lastIndexOf('VACANCIES'));
    expect(() => parseRollCalls([{ url: URL, body: cut }], context())).toThrow(OwnSiteFormatError);
  });
});
