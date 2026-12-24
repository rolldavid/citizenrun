import { describe, expect, it } from 'vitest';
import {
  MI_EV_COUNTIES,
  MI_EV_PRECINCT_DELEGATES,
  SOURCE_IDS,
  miEvPeriod,
  parseMiEvCounties,
  parseMiEvCountyPayload,
} from './mi-party-batch3.ts';

function makeContest(
  title: string,
  partyAbbr: 'DEM' | 'REP',
  voteFor: number,
  candidates: readonly (readonly [string, number, boolean?])[],
) {
  return {
    name: [{ languageId: 'en', text: title }],
    voteFor: [{ languageId: 'en', text: `Vote for ${String(voteFor)}` }],
    partyName: [{ languageId: 'en', text: partyAbbr === 'DEM' ? 'Democratic' : 'Republican' }],
    summaryResults: {
      ballotOptions: candidates.map(([name, voteCount, isWriteIn]) => ({
        name: [{ languageId: 'en', text: name }],
        voteCount,
        isWriteIn: Boolean(isWriteIn),
        party: { abbreviation: partyAbbr },
      })),
    },
  };
}

function buildOfficialPayload() {
  return {
    election: { isOfficialResults: true, electionDate: '2026-08-04' },
    ballotItems: [
      makeContest(
        'Delegate to County Convention for Bingham Township, Precinct 1 (DEM)',
        'DEM',
        2,
        [
          ['Alice Example', 320],
          ['Bob Sample', 280],
          ['Losing Candidate', 110],
          ['Write-in', 12, true],
        ],
      ),
      makeContest(
        'Delegate to County Convention for Bingham Township, Precinct 1 (REP)',
        'REP',
        2,
        [
          ['Carol Tester', 410],
          ['David Mock', 200],
          ['Tied Rival', 200],
        ],
      ),
      makeContest('Delegate City of Alpha, Precinct 2 (DEM)', 'DEM', 3, [
        ['Eve Fixture', 150],
        ['Frank Demo', 140],
        ['Grace Alpha', 130],
      ]),
      makeContest('Delegate City of Beta, Precinct 3 (REP)', 'REP', 4, [
        ['Henry Beta', 210],
        ['Irene Gamma', 195],
        ['Jack Delta', 180],
        ['Kate Epsilon', 175],
      ]),
      // Non-delegate office should be ignored
      makeContest('County Commissioner District 1 (DEM)', 'DEM', 1, [['Ignore Person', 999]]),
    ],
  };
}

describe('mi-party-batch3', () => {
  it('declares mi-ev-precinct-delegates and validates 2026-2028 period', () => {
    expect(SOURCE_IDS).toEqual(['mi-ev-precinct-delegates']);
    expect(miEvPeriod('2026-12-23')).toBe(true);
    expect(miEvPeriod('2026-07-01')).toBe(false);
  });

  it('rejects unofficial election payloads', () => {
    const spec = MI_EV_COUNTIES[0];
    if (!spec) throw new Error('missing spec');
    const unofficial = {
      election: { isOfficialResults: false },
      ballotItems: buildOfficialPayload().ballotItems,
    };
    expect(parseMiEvCountyPayload(unofficial, spec, '2026-12-23')).toBeNull();
  });

  it('extracts only certified winning delegates, excludes losers, write-ins, and boundary ties', () => {
    const spec = MI_EV_COUNTIES[0];
    if (!spec) throw new Error('missing spec');
    const res = parseMiEvCounties([{ spec, payload: buildOfficialPayload() }], '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(MI_EV_PRECINCT_DELEGATES.key);
    // 2 DEM (Bingham) + 1 clear REP (Carol; David & Tied Rival tied at 200 excluded) + 3 DEM + 4 REP = 10
    expect(res.rows).toHaveLength(10);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.find((r) => r.holder?.full === 'Losing Candidate')).toBeUndefined();
    expect(res.rows.find((r) => r.holder?.full === 'David Mock')).toBeUndefined();
    expect(res.rows.find((r) => r.holder?.full === 'Tied Rival')).toBeUndefined();
    expect(res.rows.find((r) => r.holder?.full === 'Ignore Person')).toBeUndefined();
    expect(res.rows.find((r) => r.holder?.full === 'Carol Tester')?.party).toBe('republican');
    expect(res.rows.find((r) => r.holder?.full === 'Alice Example')?.seat).toBe(
      'Bingham Township, Precinct 1',
    );
  });
});
