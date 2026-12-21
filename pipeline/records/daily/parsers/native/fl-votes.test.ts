import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { readSavedSample } from '../../../../testing/saved-sample.ts';
import { OwnSiteFormatError } from '../common.ts';
import type { NativeDocument } from './common.ts';
import { billPageUrl, parseFloorVoteLinks, parseRollCalls } from './fl-votes.ts';
import {
  FIXTURES,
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
import { PAGE_BREAK, pdfItemLines } from './pdf-lines.ts';

const SENATE_URL = 'https://www.flsenate.gov/Session/Bill/2025/180/Vote/SenateVote_s00180c2028.PDF';
const HOUSE_URL = 'https://www.flsenate.gov/Session/Bill/2025/180/Vote/HouseVote_s00180e1411.PDF';

let DOCS: NativeDocument[] = [];

beforeAll(async () => {
  DOCS = [];
  for (const [name, url] of [
    ['SenateVote_s00180c2028.PDF', SENATE_URL],
    ['HouseVote_s00180e1411.PDF', HOUSE_URL],
  ] as const) {
    const saved = await readSavedSample(join(FIXTURES, 'fl-votes', name));
    expect(saved.meta.url).toBe(url);
    DOCS.push({ url, body: await pdfItemLines(saved.bytes) });
  }
});

/** The member names of a record's lines: each `<name>-<district>` item, the title dropped. */
function namesOf(body: string): string[] {
  return body
    .split('\n')
    .flatMap((line) => line.split('\t'))
    .map((item) => /^(.+)-(\d{1,3})$/u.exec(item)?.[1])
    .filter((name): name is string => name !== undefined && !name.startsWith('Presiding'))
    .map((name) => name.replace(/^(President|Speaker)\s+/u, ''));
}

function context(extra: Partial<FixtureContextInput> = {}) {
  return fixtureContext({
    chambers: { 'fl-house': LOWER, 'fl-senate': UPPER },
    session: { id: SESSION, identifier: '2025', start: '2025-03-04', end: '2025-06-16' },
    bills: ['SB 180'],
    names: [
      ...namesOf(DOCS[0]?.body ?? '').map((name) => ({ orgId: UPPER, name })),
      ...namesOf(DOCS[1]?.body ?? '').map((name) => ({ orgId: LOWER, name })),
    ],
    ...extra,
  });
}

describe('fl-votes pages', () => {
  it('list the floor vote records a bill page links', () => {
    expect(billPageUrl(2025, 180)).toBe('https://www.flsenate.gov/Session/Bill/2025/180');
    expect(parseFloorVoteLinks(fixture('fl-votes', 'Bill-2025-180.html'))).toEqual([
      { url: SENATE_URL, chamber: 'Senate' },
      {
        url: 'https://www.flsenate.gov/Session/Bill/2025/180/Vote/HouseVote_s00180e1312.PDF',
        chamber: 'House',
      },
      {
        url: 'https://www.flsenate.gov/Session/Bill/2025/180/Vote/SenateVote_s00180e1008.PDF',
        chamber: 'Senate',
      },
      { url: HOUSE_URL, chamber: 'House' },
    ]);
  });

  it('read a record as item lines, one item per cell', () => {
    const lines = (DOCS[0]?.body ?? '').split('\n');
    expect(lines.slice(0, 7)).toEqual([
      'Sequence:\t28\tThe Florida Senate\tDate:\t04/09/2025',
      'Session Day:\t37\t2025 Regular Session\tTime:\t02:46 PM',
      'Calendar Page: 9',
      'CS/CS/SB 180',
      'Third Reading',
      'Yeas - 37\tNays - 0\tNot Voting - 1',
      'Presiding - Brodeur',
    ]);
    expect(lines).toContain('Y\tArrington-25\tEX\tGarcia-36\tY\tRodriguez-40');
    expect(lines).not.toContain(PAGE_BREAK);
  });
});

describe('fl-votes roll calls', () => {
  it('reads each record, its stated tally reconciling with the members codes', () => {
    const result = parseRollCalls(DOCS, context());
    expect(
      result.rollCalls.map((rc) => [rc.bodyKey, rc.voteDate, rc.billIdentifier, rc.motionText]),
    ).toEqual([
      ['fl-senate', '2025-04-09', 'SB 180', 'Third Reading'],
      ['fl-house', '2025-05-02', 'SB 180', 'Passage'],
    ]);
    expect(result.reports).toEqual([]);
    const [senate, house] = result.rollCalls.map((rc) => rc.voteEventId);
    expect(countsOf(result, senate)).toEqual([
      ['yes', '37'],
      ['no', '0'],
      ['not voting', '1'],
    ]);
    expect(optionsOf(result, senate)).toEqual({ yes: 37, excused: 1 });
    expect(countsOf(result, house)).toEqual([
      ['yes', '106'],
      ['no', '0'],
      ['not voting', '13'],
    ]);
    expect(optionsOf(result, house)).toEqual({ yes: 106, 'not voting': 13 });
    expect(result.counts['members_linked']).toBe(38 + 119);
    expect(result.rows.opencivicdata_voteevent[0]).toEqual({
      id: senate,
      motion_text: 'Third Reading',
      motion_classification: '{}',
      start_date: '2025-04-09',
      result: 'pass',
      organization_id: UPPER,
      legislative_session_id: SESSION,
      bill_id: fixtureBill(1),
    });
    expect(result.rows.opencivicdata_votesource.map((s) => s['url'])).toEqual([
      SENATE_URL,
      HOUSE_URL,
    ]);
  });

  it('reports a record whose tally differs from its members codes', () => {
    const changed = (DOCS[0]?.body ?? '').replace('Y\tArrington-25', 'N\tArrington-25');
    const result = parseRollCalls([{ url: SENATE_URL, body: changed }], context());
    expect(result.reports.map((r) => r.detail)).toEqual([
      'yes stated 37 listed 36; no stated 0 listed 1',
    ]);
  });

  it('leaves out a day before from, an unknown chamber or session', () => {
    expect(parseRollCalls(DOCS, context({ from: '2025-04-10' })).counts['before_from']).toBe(1);
    expect(
      parseRollCalls(DOCS, context({ chambers: { 'fl-house': LOWER } })).counts['chamber_unknown'],
    ).toBe(1);
    const special = parseRollCalls(
      DOCS,
      context({ session: { id: SESSION, identifier: '2025C', start: '2025-11-01', end: null } }),
    );
    expect(special.counts['session_unknown']).toBe(2);
  });

  it('refuses a record without its header or with a member entry it cannot read', () => {
    expect(() => parseRollCalls([{ url: SENATE_URL, body: 'Third Reading\n' }], context())).toThrow(
      OwnSiteFormatError,
    );
    const broken = (DOCS[0]?.body ?? '').replace('Rodriguez-40', 'Rodriguez');
    expect(() => parseRollCalls([{ url: SENATE_URL, body: broken }], context())).toThrow(
      OwnSiteFormatError,
    );
  });
});
