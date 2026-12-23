import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { SOURCE, SOURCE_IDS } from './mi.ts';
import { ResultsFormatError } from './types.ts';

const DATE = '2024-11-05';
const HEADER =
  'ElectionDate\tOfficeCode(text)\tDistrictCode(Text)\tStatusCode\tCountyCode\tCountyName\tOfficeDescription\tPartyOrder\tPartyDescription\tCandidateID\tCandidateLastName\tCandidateFirstName\tCandidateMiddleName\tCandidateFormerName\tCandidateVotes\tWriteIn(W)/Uncommitted(Z)\tRecount(*)\tNomindated(N)/Elected(E)';
const TITLE = 'FIXTURE DISTRICT JUDGE 6 YEAR TERMS (2) POSITIONS';
const PARTIAL = 'FIXTURE DISTRICT JUDGE - PARTIAL TERM ENDING 1/1/2027 (1) POSITION';

// Synthetic contests only. A zero vote is still a reporting county's candidate row.
const alice = [
  DATE,
  '51',
  '001A0',
  '0',
  '1',
  'Alpha',
  TITLE,
  '1',
  'Example Party',
  '501',
  ' Sample',
  ' Alice ',
  'Z.',
  '',
  '1200',
  '',
  '',
  '',
];
const bob = [
  DATE,
  '51',
  '001A0',
  '0',
  '1',
  'Alpha',
  TITLE,
  '8',
  'NO PARTY AFFILIATION',
  '502',
  'Mock',
  'Bob',
  '',
  '',
  '0',
  'Y',
  '',
  '',
];
const yes = [
  DATE,
  '123456',
  '0',
  '123456',
  '1',
  'Alpha',
  'PROPOSAL 24-9',
  '99',
  '',
  '801',
  'YES',
  '',
  '',
  '',
  '25',
  '',
  '',
  '',
];
const no = [...yes];
no[9] = '802';
no[10] = 'NO';
no[14] = '10';

function changed(row: string[], fields: Record<number, string>): string[] {
  return Object.assign([...row], fields);
}

function file(rows: string[][], total: string): string {
  return [
    'TOTAL VOTER TURNOUT: ' + total,
    HEADER,
    ...rows.map((row) => row.join('\t')),
    'RECORDS: ' + String(rows.length) + '\tRESULTS: OFFICIAL',
    '',
  ].join('\r\n');
}

function parse(text: string, date = DATE) {
  return SOURCE.parse(new TextEncoder().encode(text), date);
}

describe('mi-sos-results', () => {
  it('keeps saved exports provisional and makes no request', async () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({
      id: 'mi-sos-results',
      state: 'MI',
      status: 'robots',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
    expect(SOURCE).not.toHaveProperty('certifiedStored');
    const { ctx, fetcher } = scriptedRun(() => ({
      kind: 'body',
      contentType: 'text/html',
      body: '<html></html>',
    }));
    await expect(SOURCE.listDates(ctx)).resolves.toBeNull();
    await expect(SOURCE.fetchDate(ctx, DATE, null)).resolves.toBeNull();
    expect(fetcher.requests).toEqual([]);
  });

  it('sums county votes, counts proposals only in file checks, and preserves named write-ins', async () => {
    const second = { 4: '2', 5: 'Beta' };
    const rows = [
      alice,
      bob,
      yes,
      no,
      changed(alice, { ...second, 14: '31' }),
      changed(bob, { ...second, 14: '4' }),
    ];
    const expected = [
      {
        contestName: TITLE,
        jurisdictionText: null,
        districtText: '001A0',
        magnitude: 2,
        electionLabel: null,
        partyText: null,
        writeInTotal: 0,
        candidates: [
          { name: 'Alice Z. Sample', partyText: 'Example Party', votes: 1231, writeIn: false },
          { name: 'Bob Mock', partyText: 'NO PARTY AFFILIATION', votes: 4, writeIn: true },
        ],
      },
    ];
    await expect(parse(file(rows, '1,270'))).resolves.toEqual(expected);
    await expect(
      parse('\uFEFF' + file([...rows].reverse(), '1270').replaceAll('\r\n', '\n')),
    ).resolves.toEqual(expected);
    await expect(parse(file(rows, '1235'))).rejects.toThrow(ResultsFormatError);
  });

  it('keeps distinct seats with matching codes and preserves distinct district codes', async () => {
    const partial = changed(alice, { 6: PARTIAL, 14: '15' });
    const other = changed(alice, { 2: '01A0', 14: '26' });
    const tallies = await parse(file([alice, partial, other], '1241'));
    expect(tallies).toHaveLength(3);
    expect(tallies).toContainEqual(
      expect.objectContaining({
        contestName: PARTIAL,
        magnitude: 1,
        jurisdictionText: 'Alpha',
        districtText: '001A0',
      }),
    );
    expect(tallies.map((t) => t.districtText).sort()).toEqual(['001A0', '001A0', '01A0']);
    expect(
      (await parse(file([changed(alice, { 2: '00000' })], '1200')))[0]?.districtText,
    ).toBeNull();
  });

  it('refuses duplicate county rows, ambiguous identities and partial slates even with matching totals', async () => {
    const second = changed(alice, { 4: '2', 5: 'Beta', 14: '20' });
    for (const row of [
      changed(alice, { 14: '20' }),
      changed(second, { 9: '503' }),
      changed(second, { 11: 'Different' }),
      changed(second, { 15: 'Y' }),
      changed(second, { 8: 'Other' }),
      changed(second, { 4: '1' }),
      changed(second, { 5: 'Alpha' }),
    ])
      await expect(parse(file([alice, row], '1220'))).rejects.toThrow(ResultsFormatError);
    await expect(parse(file([alice, bob, second], '1220'))).rejects.toThrow(ResultsFormatError);
    await expect(parse(file([alice, yes, yes], '1250'))).rejects.toThrow(ResultsFormatError);
    await expect(parse(file([alice, yes], '1225'))).rejects.toThrow(ResultsFormatError);
    await expect(parse(file([yes, no], '35'))).rejects.toThrow(ResultsFormatError);
  });

  it('rejects a different election, a bad header, invalid totals and any unofficial or truncated footer', async () => {
    const text = file([alice], '1200');
    await expect(parse(text, '2026-11-03')).rejects.toThrow(ResultsFormatError);
    await expect(parse(text.replace(DATE, '2024-08-06'), '2024-08-06')).rejects.toThrow(
      ResultsFormatError,
    );
    for (const changedText of [
      '',
      'County\tTurnout\n',
      text.replace('CandidateVotes', 'Votes'),
      text.replace('1200', '1201'),
      text.replace('1200', '1,20,0'),
      text.replace('RECORDS: 1', 'RECORDS: 2'),
      text.slice(0, text.indexOf('RECORDS')),
      text.replace('OFFICIAL', 'UNOFFICIAL'),
      text.replace('OFFICIAL', 'OFFICIAL PENDING'),
      text + 'another row',
      file([alice.slice(0, 17)], '1200'),
    ])
      await expect(parse(changedText)).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new Uint8Array([255]), DATE)).rejects.toThrow(ResultsFormatError);
  });

  it('supports historical nonpartisan order 97, write-in order 999, elected flags, former names, and Files In County suffixes', async () => {
    const judge = changed(alice, {
      6: '1st District Judge 6 Year Term (1) Position Files In Alpha County',
      7: '97',
      8: 'NON PARTISAN',
      13: 'Oldname',
      14: '800',
      17: 'E',
    });
    const writeIn = changed(bob, {
      6: '1st District Judge 6 Year Term (1) Position Files In Alpha County',
      7: '999',
      8: 'WRITE-IN',
      14: '15',
      15: '',
    });
    const tallies = await parse(file([judge, writeIn], '815'));
    expect(tallies).toEqual([
      {
        contestName: '1st District Judge 6 Year Term (1) Position Files In Alpha County',
        jurisdictionText: 'Alpha',
        districtText: '001A0',
        magnitude: 1,
        electionLabel: null,
        partyText: null,
        writeInTotal: 0,
        candidates: [
          { name: 'Alice Z. Sample', partyText: null, votes: 800, writeIn: false },
          { name: 'Bob Mock', partyText: null, votes: 15, writeIn: true },
        ],
      },
    ]);
  });

  it('refuses invalid vote fields or unsupported row types', async () => {
    for (const patch of [
      { 14: '-1' },
      { 14: '1.2' },
      { 14: '12e2' },
      { 14: '' },
      { 14: '12000000000000000000' },
      { 15: 'Z' },
      { 9: '' },
      { 10: '' },
      { 6: 'QUESTION 1' },
      { 6: 'BAD (0) POSITIONS' },
      { 6: 'PROPOSAL 24-9' },
      { 7: '99' },
      { 4: '84' },
      { 2: '1\u0000A' },
    ])
      await expect(parse(file([changed(alice, patch)], '1200'))).rejects.toThrow(
        ResultsFormatError,
      );
  });
});
