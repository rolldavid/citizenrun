import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  EV_PARTY_BATCH21_SOURCES,
  RI_EV_PARTY_COMMITTEES,
  SOURCE_IDS,
  WA_EV_COUNTIES,
  WA_EV_PCOS,
  parseRiEvPartyCommittees,
  parseWaEvCountyPcos,
  riEvPartyPeriod,
  waEvPcosPeriod,
} from './ev-party-batch21.ts';

describe('ev-party-batch21 (WA and RI statewide Enhanced Voting party rosters)', () => {
  it('registers SOURCE_IDS cleanly and enforces period gates', () => {
    expect(EV_PARTY_BATCH21_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(WA_EV_PCOS.state).toBe('WA');
    expect(WA_EV_COUNTIES).toHaveLength(25);
    expect(WA_EV_COUNTIES.some((c) => c.slug === 'king-county-wa')).toBe(true);
    expect(RI_EV_PARTY_COMMITTEES.state).toBe('RI');
    expect(waEvPcosPeriod('2026-12-23')).toBe(true);
    expect(waEvPcosPeriod('2026-08-01')).toBe(false);
    expect(waEvPcosPeriod('2029-01-01')).toBe(false);
    expect(riEvPartyPeriod('2026-12-23')).toBe(true);
    expect(riEvPartyPeriod('2026-09-01')).toBe(false);
    expect(riEvPartyPeriod('2029-01-01')).toBe(false);
  });

  it('parses certified WA county PCO contests, cleans party suffixes, and rejects unofficial data', () => {
    const officialPayload = {
      jurisdiction: { name: [{ languageId: 'en', text: 'Pierce County' }] },
      election: {
        name: [{ languageId: 'en', text: '2026 Primary' }],
        electionDate: '2026-08-04T00:00:00',
        isOfficialResults: true,
      },
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'Precinct Committee Officer - 02-156' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Avery Lin - Rep' }],
                voteCount: 88,
                party: { abbreviation: 'iamrep' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Jordan Vega - Rep' }],
                voteCount: 36,
                party: { abbreviation: 'iamrep' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'Dogwood Precinct Committee Officer - Democratic' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Morgan Patel I affirm I am a Democrat' }],
                voteCount: 112,
                party: { abbreviation: 'iamden' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Casey Brooks I affirm I am a Democrat' }],
                voteCount: 54,
                party: { abbreviation: 'iamden' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'Precinct Committee Officer - 02-199 - Democratic' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Taylor Kim' }],
                voteCount: 25,
                party: { abbreviation: 'iamden' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Riley Morales' }],
                voteCount: 25,
                party: { abbreviation: 'iamden' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'U.S. Representative District 6' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Quinn Bennett' }],
                voteCount: 5000,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
      ],
    };

    const parsed = parseWaEvCountyPcos(
      officialPayload,
      'Pierce County',
      'https://results.votewa.gov/results/public/api/elections/pierce-county-wa/20260804/data',
      '2026-12-23',
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.vacant).toBe(1);
    expect(parsed?.rows[0]?.holder?.full).toBe('Avery Lin');
    expect(parsed?.rows[0]?.party).toBe('republican');
    expect(parsed?.rows[0]?.seat).toBe('02-156');
    expect(parsed?.rows[1]?.holder?.full).toBe('Morgan Patel');
    expect(parsed?.rows[1]?.party).toBe('democratic');
    expect(parsed?.rows[1]?.seat).toBe('Dogwood');

    const unofficial = {
      ...officialPayload,
      election: { ...officialPayload.election, isOfficialResults: false },
    };
    expect(
      parseWaEvCountyPcos(
        unofficial,
        'Pierce County',
        'https://results.votewa.gov/results/public/api/elections/pierce-county-wa/20260804/data',
        '2026-12-23',
      ),
    ).toBeNull();
  });

  it('parses the redacted King County fixture taking the PCO office from voteFor and holding tied races open', async () => {
    const { bytes, meta } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'wa-king-ev-pcos.json'),
    );
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    const parsed = parseWaEvCountyPcos(payload, 'King County', meta.url, '2026-12-27');
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.vacant).toBe(2);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows.map((r) => [r.seat, r.party, r.holder?.full])).toEqual([
      ['AUB 47-2700', 'democratic', 'Jordan Sample'],
      ['ENUMCLAW 31-0396', 'republican', 'Taylor Repwinner'],
    ]);
    expect(parsed.rows[0]?.quote).toContain(
      'AUB 47-2700 (Precinct Committee Officer - Democratic)',
    );
    expect(parsed.rows[1]?.quote).toContain(
      'ENUMCLAW 31-0396 (Precinct Committee Officer - Republican)',
    );
  });

  it('parses certified RI party committees and excludes School Committee contests', () => {
    const payload = {
      jurisdiction: { name: [{ languageId: 'en', text: 'Rhode Island' }] },
      election: {
        name: [{ languageId: 'en', text: '2026 Statewide Primary' }],
        electionDate: '2026-09-09T00:00:00',
        isOfficialResults: true,
      },
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'DEM School Committee City of Pawtucket' }],
          partyName: 'DEMOCRAT',
          voteFor: [{ languageId: 'en', text: 'Vote for 7' }],
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Skyler Chen' }],
                voteCount: 900,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'DEM State Committeeman District 7' }],
          partyName: 'DEMOCRAT',
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Drew Carter*' }],
                voteCount: 1500,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Robin Okafor' }],
                voteCount: 400,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'DEM Ward Committee Cranston Ward 1' }],
          partyName: 'DEMOCRAT',
          voteFor: [{ languageId: 'en', text: 'Vote for 2' }],
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Avery Lin' }],
                voteCount: 1200,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Jordan Vega*' }],
                voteCount: 1100,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Morgan Patel' }],
                voteCount: 600,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
      ],
    };

    const read = parseRiEvPartyCommittees(payload, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => r.holder?.full)).toEqual([
      'Drew Carter',
      'Avery Lin',
      'Jordan Vega',
    ]);
    expect(read.rows[0]?.bodyName).toBe('Rhode Island Democratic State Committee');
    expect(read.rows[1]?.bodyName).toBe('Cranston Democratic Ward Committee');
    expect(read.rows[1]?.seat).toBe('Cranston Ward 1');

    const unofficial = parseRiEvPartyCommittees(
      { ...payload, election: { ...payload.election, isOfficialResults: false } },
      '2026-12-23',
    );
    expect(unofficial.kind).toBe('format');
  });
});
