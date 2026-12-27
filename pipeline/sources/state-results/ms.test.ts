import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import {
  MS_2026_RUNOFF_BALLOT_URL,
  MS_2026_SAMPLE_BALLOT_URL,
  SOURCE,
  SOURCE_IDS,
  isMsJudicialContest,
  msJudicialSeatKey,
  parseMsJudicialCsv,
  parseMsRunoffBallotText,
  parseMsUnopposedJudicialBallot,
  requiresMsJudicialRunoff,
} from './ms.ts';
import { ResultsFormatError } from './types.ts';

const SYNTHETIC_RUNOFF_BALLOT_TEXT = `
SAMPLE BALLOT
DECEMBER 1, 2026 RUNOFF ELECTION
NONPARTISAN JUDICIAL ELECTION
Circuit Court Judge, District 4, Subdistrict 4-1
Candidate Alpha
Candidate Beta
Circuit Court Judge, District 7, Subdistrict 7-2
Candidate Gamma
Candidate Delta
Circuit Court Judge, District 14, Place 1
Candidate Epsilon
Candidate Zeta
Circuit Court Judge, District 20, Place 1
Candidate Eta
Candidate Theta
Chancery Court Judge, District 5, Subdistrict 5-2
Candidate Iota
Candidate Kappa
Chancery Court Judge, District 11, Subdistrict 11-1
Candidate Lambda
Candidate Mu
Chancery Court Judge, District 20, Place 1
Candidate Nu
Candidate Xi
`;

const SYNTHETIC_SEPTEMBER_BALLOT_TEXT = `
SAMPLE BALLOT
GENERAL ELECTION
NONPARTISAN JUDICIAL ELECTION
Court of Appeals Judge, District 1, Position 1
Judge Sole Appeals
Court of Appeals Judge, District 2, Position 1
Judge Contested A
Judge Contested B
Circuit Court Judge, District 1, Place 1
Judge Sole Trial
Circuit Court Judge, District 20, Place 1
Candidate Eta
Candidate Theta
Chancery Court Judge, District 20, Place 1
Candidate Nu
Candidate Xi
`;

const SYNTHETIC_JUDICIAL_CSV = [
  'county,office,district,subdistrict,place,candidate,votes,party',
  // Unopposed Court of Appeals judge across two counties
  'Hinds,Court of Appeals Judge,1,,1,Judge Sole Appeals,42000,NP',
  'Madison,Court of Appeals Judge,1,,1,Judge Sole Appeals,28000,NP',
  // Contested Court of Appeals judge winning strict majority (>50%)
  'Bolivar,Court of Appeals Judge,2,,1,Judge Winner Appeals,16000,NP',
  'Bolivar,Court of Appeals Judge,2,,1,Judge Runnerup Appeals,12000,NP',
  // Multi-county Circuit Court race where place label drifts between counties (joined by candidate set)
  'Tippah,Circuit Court Judge,3,,1,Judge District Three,9500,NP',
  'Union,Circuit Court Judge,3,,2,Judge District Three,11200,NP',
  // Contested trial seat that went to runoff (top candidate has 46% <= 50% — must be held empty!)
  'Rankin,Circuit Court Judge,20,,1,Candidate Eta,13800,NP',
  'Rankin,Circuit Court Judge,20,,1,Candidate Theta,10200,NP',
  'Rankin,Circuit Court Judge,20,,1,Candidate Third,6000,NP',
  // Tied 2-way judicial seat (50% / 50% — must be held empty!)
  'Rankin,Chancery Court Judge,20,,1,Candidate Nu,15000,NP',
  'Rankin,Chancery Court Judge,20,,1,Candidate Xi,15000,NP',
].join('\n');

describe('ms-sos-results', () => {
  it('registers as an offline robots source matching sources.yaml', async () => {
    expect(SOURCE_IDS).toEqual(['ms-sos-results']);
    const sources = await loadSources();
    const entry = sources.find((s) => s.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'MS', results_host: true });
    expect(entry?.hosts).toContain('www.sos.ms.gov');
    expect(SOURCE).toMatchObject({
      id: 'ms-sos-results',
      state: 'MS',
      status: 'robots',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
    });
    expect(MS_2026_SAMPLE_BALLOT_URL).toContain('Sample%20Ballot%209-9-26.pdf');
    expect(MS_2026_RUNOFF_BALLOT_URL).toContain('Run%20Off%20Sample%20Ballot%2012-1-2026.pdf');
    await expect(SOURCE.listDates({} as never)).resolves.toBeNull();
    await expect(SOURCE.fetchDate({} as never, '2026-11-03', null)).resolves.toBeNull();
  });

  it('normalizes judicial seat keys across wording, ordinals, subdistricts, and places', () => {
    expect(isMsJudicialContest('Court of Appeals Judge, District 2, Position 1')).toBe(true);
    expect(isMsJudicialContest('County Supervisor, District 1')).toBe(false);
    expect(msJudicialSeatKey('Court of Appeals Judge, District 2, Position 1')).toBe(
      'court-of-appeals|d2|p1',
    );
    expect(msJudicialSeatKey('Judge, Court of Appeals, Second District, Pos. 1')).toBe(
      'court-of-appeals|d2|p1',
    );
    expect(msJudicialSeatKey('Circuit Court Judge, 20th District, Place 1')).toBe('circuit|d20|p1');
    expect(msJudicialSeatKey('Circuit Judge, District 4, Sub-District 4-1')).toBe(
      'circuit|d4|sub4-1',
    );
    expect(msJudicialSeatKey('Chancery Court Judge, District 3, Place Three')).toBe(
      'chancery|d3|p3',
    );
    expect(msJudicialSeatKey('Judge of the County Court of Hinds County, Place 2')).toBe(
      'county-court|hinds|p2',
    );
  });

  it('enforces Miss. Code Ann. 23-15-981 strict majority and holds runoff judicial seats empty', () => {
    expect(
      requiresMsJudicialRunoff({
        contestName: 'Circuit Court Judge, District 20, Place 1',
        electionLabel: 'General Election - November 3, 2026',
        candidates: [
          { name: 'Candidate A', partyText: null, votes: 4800, writeIn: false },
          { name: 'Candidate B', partyText: null, votes: 3200, writeIn: false },
          { name: 'Candidate C', partyText: null, votes: 2000, writeIn: false },
        ],
        writeInTotal: 0,
      }),
    ).toBe(true);

    expect(
      requiresMsJudicialRunoff({
        contestName: 'Chancery Court Judge, District 20, Place 1',
        electionLabel: 'General Election - November 3, 2026',
        candidates: [
          { name: 'Candidate A', partyText: null, votes: 5000, writeIn: false },
          { name: 'Candidate B', partyText: null, votes: 5000, writeIn: false },
        ],
        writeInTotal: 0,
      }),
    ).toBe(true);

    expect(
      requiresMsJudicialRunoff({
        contestName: 'Court of Appeals Judge, District 2, Position 1',
        electionLabel: 'General Election - November 3, 2026',
        candidates: [
          { name: 'Candidate A', partyText: null, votes: 5100, writeIn: false },
          { name: 'Candidate B', partyText: null, votes: 3000, writeIn: false },
          { name: 'Candidate C', partyText: null, votes: 1900, writeIn: false },
        ],
        writeInTotal: 0,
      }),
    ).toBe(false);

    // Runoff election itself resolves the seat cleanly once certified.
    expect(
      requiresMsJudicialRunoff({
        contestName: 'Circuit Court Judge, District 20, Place 1',
        electionLabel: 'Runoff Election - December 1, 2026',
        candidates: [
          { name: 'Candidate A', partyText: null, votes: 5200, writeIn: false },
          { name: 'Candidate B', partyText: null, votes: 4800, writeIn: false },
        ],
        writeInTotal: 0,
      }),
    ).toBe(false);
  });

  it('extracts all seven runoff trial judge seats and leaves every runoff seat empty on sample ballots', () => {
    const runoffKeys = parseMsRunoffBallotText(SYNTHETIC_RUNOFF_BALLOT_TEXT);
    expect(runoffKeys.size).toBe(7);
    expect(runoffKeys.has('circuit|d20|p1')).toBe(true);
    expect(runoffKeys.has('chancery|d20|p1')).toBe(true);

    const parsed = parseMsUnopposedJudicialBallot(SYNTHETIC_SEPTEMBER_BALLOT_TEXT, runoffKeys);
    expect(parsed.unopposed.map((s) => s.seatKey)).toEqual([
      'court-of-appeals|d1|p1',
      'circuit|d1|p1',
    ]);
    expect(parsed.contested.map((s) => s.seatKey)).toEqual(['court-of-appeals|d2|p1']);
    expect(parsed.runoffHeld.map((s) => s.seatKey)).toEqual(['circuit|d20|p1', 'chancery|d20|p1']);
    // No runoff seat may ever appear in unopposed.
    for (const seat of parsed.unopposed) {
      expect(runoffKeys.has(seat.seatKey)).toBe(false);
    }
  });

  it('parses judicial CSV returns, joins drifted county slices by candidate set, and withholds runoff seats', async () => {
    const runoffKeys = parseMsRunoffBallotText(SYNTHETIC_RUNOFF_BALLOT_TEXT);
    const result = parseMsJudicialCsv(SYNTHETIC_JUDICIAL_CSV, {
      electionLabel: 'General Election - November 3, 2026',
      runoffSeatKeys: runoffKeys,
    });
    expect(result.contestCount).toBe(5);
    expect(result.tallies).toHaveLength(3);
    expect(result.runoffHeld).toHaveLength(2);
    expect(result.runoffHeld.map((t) => msJudicialSeatKey(t.contestName)).sort()).toEqual([
      'chancery|d20|p1',
      'circuit|d20|p1',
    ]);
    const appeals1 = result.tallies.find(
      (t) => msJudicialSeatKey(t.contestName) === 'court-of-appeals|d1|p1',
    );
    expect(appeals1?.candidates).toEqual([
      { name: 'Judge Sole Appeals', partyText: null, votes: 70000, writeIn: false },
    ]);
    const circuit3 = result.tallies.find((t) =>
      t.candidates.some((c) => c.name === 'Judge District Three'),
    );
    expect(circuit3?.candidates).toEqual([
      { name: 'Judge District Three', partyText: null, votes: 20700, writeIn: false },
    ]);

    // SOURCE.parse withholds non-majority contests automatically even without an external runoff list.
    const parsed = await SOURCE.parse(
      new TextEncoder().encode(SYNTHETIC_JUDICIAL_CSV),
      '2026-11-03',
    );
    expect(parsed).toHaveLength(3);
    expect(parsed.some((t) => msJudicialSeatKey(t.contestName) === 'circuit|d20|p1')).toBe(false);
    expect(parsed.some((t) => msJudicialSeatKey(t.contestName) === 'chancery|d20|p1')).toBe(false);
  });

  it('rejects malformed or incomplete CSV with ResultsFormatError', async () => {
    await expect(SOURCE.parse(new TextEncoder().encode(''), '2026-11-03')).rejects.toThrow(
      ResultsFormatError,
    );
    await expect(
      SOURCE.parse(new TextEncoder().encode('foo,bar\n1,2\n'), '2026-11-03'),
    ).rejects.toThrow(ResultsFormatError);
  });
});
