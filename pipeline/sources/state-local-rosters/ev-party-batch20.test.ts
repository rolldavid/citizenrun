import { describe, expect, it } from 'vitest';
import {
  EV_PARTY_BATCH20_SOURCES,
  SOURCE_IDS,
  evPartyBatch20Period,
  parseClayMoEvJson,
  parseIdahoCountyEvJson,
  parseRocklandNyEvJson,
  parseWestchesterNyEvJson,
  parseWilliamsonIlEvJson,
} from './ev-party-batch20.ts';

function evJson(input: {
  readonly electionDate: string;
  readonly isOfficialResults: boolean;
  readonly ballotItems: readonly unknown[];
}): string {
  return JSON.stringify({
    election: {
      electionDate: input.electionDate,
      isOfficialResults: input.isOfficialResults,
    },
    ballotItems: input.ballotItems,
  });
}

describe('ev-party-batch20', () => {
  it('registers all five distinct sources cleanly', () => {
    expect(EV_PARTY_BATCH20_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    const urls = new Set(EV_PARTY_BATCH20_SOURCES.map((s) => s.url));
    expect(urls.size).toBe(SOURCE_IDS.length);
  });

  it('enforces term periods per state', () => {
    expect(evPartyBatch20Period('ID', '2026-12-23')).toBe(true);
    expect(evPartyBatch20Period('IL', '2026-12-23')).toBe(true);
    expect(evPartyBatch20Period('NY', '2026-12-23')).toBe(true);
    expect(evPartyBatch20Period('MO', '2026-12-23')).toBe(true);
    expect(evPartyBatch20Period('ID', '2028-07-01')).toBe(false);
    expect(evPartyBatch20Period('ZZ', '2026-12-23')).toBe(false);
  });

  it('parses certified Idaho county precinct committeemen and rejects unofficial exports', () => {
    const official = evJson({
      electionDate: '2026-05-19',
      isOfficialResults: true,
      ballotItems: [
        {
          name: [{ languageId: 'en', text: '1401 Precinct Committeeman - Democratic' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          partyName: 'Democratic',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Avery Morales' }],
                voteCount: 94,
                isWriteIn: false,
              },
              { name: [{ languageId: 'en', text: 'Write-in' }], voteCount: 4, isWriteIn: true },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: '1401 Precinct Committeeman - Republican' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          partyName: 'Republican',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Jordan Keller' }],
                voteCount: 210,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Morgan Brooks' }],
                voteCount: 155,
                isWriteIn: false,
              },
            ],
          },
        },
      ],
    });
    const parsed = parseIdahoCountyEvJson(
      official,
      'Ada',
      'https://results.voteidaho.gov/results/public/ada-county-id/elections/may2026',
      '2026-12-23',
    );
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]?.holder?.full).toBe('Avery Morales');
    expect(parsed?.rows[0]?.party).toBe('democratic');
    expect(parsed?.rows[0]?.seat).toBe('Precinct 1401');
    expect(parsed?.rows[1]?.holder?.full).toBe('Jordan Keller');
    expect(parsed?.rows[1]?.party).toBe('republican');

    const unofficial = evJson({
      electionDate: '2026-05-19',
      isOfficialResults: false,
      ballotItems: [],
    });
    expect(
      parseIdahoCountyEvJson(unofficial, 'Ada', 'https://results.voteidaho.gov/x', '2026-12-23'),
    ).toBeNull();
  });

  it('parses certified Williamson County IL precinct committeepersons', () => {
    const raw = evJson({
      electionDate: '2026-03-17',
      isOfficialResults: true,
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'PCT. COMMITTEEPERSON BLAIRSVILLE 1' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          partyName: null,
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'TAYLOR N BENNETT' }],
                voteCount: 120,
                party: { abbreviation: 'REP' },
                isWriteIn: false,
              },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'PCT. COMMITTEEPERSON CARTERVILLE 2' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          partyName: null,
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'NO CANDIDATE' }],
                voteCount: 0,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
              },
            ],
          },
        },
      ],
    });
    const res = parseWilliamsonIlEvJson(
      raw,
      'https://app.enhancedvoting.com/results/public/api/elections/williamson-county-il/2026PrimaryElection/data',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0]?.holder?.full).toBe('Taylor N Bennett');
      expect(res.rows[0]?.party).toBe('republican');
      expect(res.rows[0]?.seat).toBe('Blairsville 1');
      expect(res.counts.droppedContact).toBe(0);
    }
  });

  it('parses multi-seat Rockland and Westchester NY county committee contests', () => {
    const rockland = evJson({
      electionDate: '2026-06-23',
      isOfficialResults: true,
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'DEM Member of County Committee O-1 Orangetown 1' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 2' }],
          partyName: 'Democratic',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Casey Rivera' }],
                voteCount: 210,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Devon Patel' }],
                voteCount: 195,
                isWriteIn: false,
              },
              { name: [{ languageId: 'en', text: 'Riley Cho' }], voteCount: 112, isWriteIn: false },
              { name: [{ languageId: 'en', text: 'Write-in' }], voteCount: 2, isWriteIn: true },
            ],
          },
        },
      ],
    });
    const r1 = parseRocklandNyEvJson(rockland, 'https://app.enhancedvoting.com/r', '2026-12-23');
    expect(r1.kind).toBe('ok');
    if (r1.kind === 'ok') {
      expect(r1.rows.map((r) => r.holder?.full)).toEqual(['Casey Rivera', 'Devon Patel']);
    }

    const westchester = evJson({
      electionDate: '2026-06-23',
      isOfficialResults: true,
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'Member of County Committee 250401 (DEM)' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 2' }],
          partyName: 'Democratic',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Quinn Foster' }],
                voteCount: 54,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Sage Dawson' }],
                voteCount: 43,
                isWriteIn: false,
              },
              { name: [{ languageId: 'en', text: 'Irregular' }], voteCount: 2, isWriteIn: true },
            ],
          },
        },
      ],
    });
    const r2 = parseWestchesterNyEvJson(
      westchester,
      'https://app.enhancedvoting.com/w',
      '2026-12-23',
    );
    expect(r2.kind).toBe('ok');
    if (r2.kind === 'ok') {
      expect(r2.rows).toHaveLength(2);
      expect(r2.rows[0]?.seat).toBe('ED 250401');
    }
  });

  it('parses certified Clay County MO central committee contests', () => {
    const raw = evJson({
      electionDate: '2026-08-04',
      isOfficialResults: true,
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'FOR REPUBLICAN CENTRAL COMMITTEEWOMAN DISTRICT 8-3' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          partyName: 'REPUBLICAN',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'JAMIE HARPER' }],
                voteCount: 405,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'ALEXIS QUINN' }],
                voteCount: 356,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Write-in: Not Assigned' }],
                voteCount: 5,
                isWriteIn: true,
              },
            ],
          },
        },
      ],
    });
    const res = parseClayMoEvJson(raw, 'https://app.enhancedvoting.com/m', '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0]?.officeTitle).toBe('Central Committeewoman');
      expect(res.rows[0]?.seat).toBe('District 8-3');
      expect(res.rows[0]?.holder?.full).toBe('Jamie Harper');
    }
  });
});
