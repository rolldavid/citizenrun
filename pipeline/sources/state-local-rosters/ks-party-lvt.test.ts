import { describe, expect, it } from 'vitest';
import {
  KS_DOUGLAS_PRECINCT_COMMITTEE,
  KS_LVT_PARTY_SOURCES,
  ksLvtPartyPeriod,
  parseKsLvtRace,
  parseKsLvtXml,
} from './ks-party-lvt.ts';
import { rowCarriesContact } from './types.ts';

const DAY = '2026-12-27';

function lvtXml(generatedDate: string, tables: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<NewDataSet>
  <Election>
    <GeneratedDate>${generatedDate}</GeneratedDate>
  </Election>
  ${tables}
</NewDataSet>`;
}

function tableRow(fields: {
  raceId: string;
  raceName: string;
  party: string;
  candidate: string;
  votes: number;
  voteFor?: number;
  writeIn?: 'Y' | 'N';
  withdrawn?: 'Y' | 'N';
}): string {
  return `<Table>
    <RaceID>${fields.raceId}</RaceID>
    <RaceName>${fields.raceName}</RaceName>
    <Party>${fields.party}</Party>
    <ContestantName>${fields.candidate}</ContestantName>
    <ContestantWriteIn>${fields.writeIn ?? 'N'}</ContestantWriteIn>
    <TotalVotes>${String(fields.votes)}</TotalVotes>
    <VoteFor>${String(fields.voteFor ?? 1)}</VoteFor>
    <ContestWithdrawn>N</ContestWithdrawn>
    <ContestantWithdrawn>${fields.withdrawn ?? 'N'}</ContestantWithdrawn>
  </Table>`;
}

describe('ks-party-lvt (Live Voter Turnout SmartResults XML readers)', () => {
  it('exposes all four Kansas LVT county sources and bounds the 2026-2028 term window', () => {
    expect(KS_LVT_PARTY_SOURCES.map((s) => s.key)).toEqual([
      'ks-douglas-precinct-committee',
      'ks-leavenworth-precinct-committee',
      'ks-butler-precinct-committee',
      'ks-anderson-precinct-committee',
    ]);
    expect(ksLvtPartyPeriod('2026-08-04')).toBe(false);
    expect(ksLvtPartyPeriod('2026-08-05')).toBe(true);
    expect(ksLvtPartyPeriod('2028-08-31')).toBe(true);
    expect(ksLvtPartyPeriod('2028-09-01')).toBe(false);
  });

  it('normalizes Douglas Commiteeman typos, Leavenworth Ward/Precinct reversals, and Pct prefixes', () => {
    expect(parseKsLvtRace('DEM Pct 1 Commiteeman')).toEqual({
      role: 'Precinct Committeeman',
      seat: 'Precinct 1',
    });
    expect(parseKsLvtRace('REP 1 Precinct 2 Ward Committeewoman')).toEqual({
      role: 'Precinct Committeewoman',
      seat: 'Ward 2 Precinct 1',
    });
    expect(parseKsLvtRace('REP 3 Precinct 1 Ward A2 Committeeman')).toEqual({
      role: 'Precinct Committeeman',
      seat: 'Ward 1 Precinct 3 A2',
    });
    expect(parseKsLvtRace('DEM County Commissioner District 1')).toBeNull();
  });

  it('emits deterministic ballot winners, applies the 5-vote write-in rule, omits ties, and rejects stale XML', () => {
    const spec = {
      key: KS_DOUGLAS_PRECINCT_COMMITTEE.key as 'ks-douglas-precinct-committee',
      county: 'Douglas',
      publisher: 'Douglas County Clerk',
      url: KS_DOUGLAS_PRECINCT_COMMITTEE.url,
      bodyPage: 'https://www.livevoterturnout.com/ENR/douglasksenr/21/en/Index_21.html',
    };

    const xml = lvtXml(
      '2026-08-18T14:22:00',
      [
        // Clear ballot winner strictly beating write-ins.
        tableRow({
          raceId: '101',
          raceName: 'DEM Pct 1 Commiteeman',
          party: 'DEM',
          candidate: 'Avery Fixture',
          votes: 42,
        }),
        tableRow({
          raceId: '101',
          raceName: 'DEM Pct 1 Commiteeman',
          party: 'DEM',
          candidate: 'Write-In',
          votes: 3,
        }),
        // Ballot tie -> omitted.
        tableRow({
          raceId: '102',
          raceName: 'REP Pct 2 Committeewoman',
          party: 'REP',
          candidate: 'Jordan Tie',
          votes: 11,
        }),
        tableRow({
          raceId: '102',
          raceName: 'REP Pct 2 Committeewoman',
          party: 'REP',
          candidate: 'Morgan Tie',
          votes: 11,
        }),
        // Named write-in with 4 votes (< 5 statutory threshold K.S.A. 25-213(d)) -> omitted.
        tableRow({
          raceId: '103',
          raceName: 'REP Pct 3 Committeeman',
          party: 'REP',
          candidate: 'Casey Lowwritein',
          writeIn: 'Y',
          votes: 4,
        }),
        // Named write-in with 6 votes (>= 5 threshold) -> accepted.
        tableRow({
          raceId: '104',
          raceName: 'DEM Pct 4 Committeewoman',
          party: 'DEM',
          candidate: 'Riley Highwritein',
          writeIn: 'Y',
          votes: 6,
        }),
        // Non-precinct race ignored.
        tableRow({
          raceId: '105',
          raceName: 'Governor',
          party: 'DEM',
          candidate: 'Ignored Candidate',
          votes: 500,
        }),
      ].join('\n'),
    );

    const parsed = parseKsLvtXml(spec, xml, spec.url, DAY);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      parsed.rows.map((r) => ({
        unit: r.unit.name,
        party: r.party,
        role: r.role,
        seat: r.seat,
        holder: r.holder?.full,
        termStart: r.termStart,
        termEnd: r.termEnd,
      })),
    ).toEqual([
      {
        unit: 'Douglas County Democratic Party',
        party: 'democratic',
        role: 'Precinct Committeeman',
        seat: 'Precinct 1',
        holder: 'Avery Fixture',
        termStart: '2026-08-05',
        termEnd: '2028-08-02',
      },
      {
        unit: 'Douglas County Democratic Party',
        party: 'democratic',
        role: 'Precinct Committeewoman',
        seat: 'Precinct 4',
        holder: 'Riley Highwritein',
        termStart: '2026-08-05',
        termEnd: '2028-08-02',
      },
    ]);

    // Stale pre-August-2026 XML (2024 primary term ended August 2026) is rejected.
    const staleXml = lvtXml(
      '2024-08-19T10:00:00',
      tableRow({
        raceId: '101',
        raceName: 'DEM Pct 1 Commiteeman',
        party: 'DEM',
        candidate: 'Stale Holder',
        votes: 30,
      }),
    );
    expect(parseKsLvtXml(spec, staleXml, spec.url, DAY).kind).toBe('format');
  });
});
