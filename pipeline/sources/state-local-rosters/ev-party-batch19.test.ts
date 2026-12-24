import { describe, expect, it } from 'vitest';
import {
  EV_PARTY_BATCH19_CONFIGS,
  EV_PARTY_BATCH19_SOURCES,
  SOURCE_IDS,
  evPartyBatch19Config,
  evPartyBatch19Period,
  parseEvPartyBatch19Json,
} from './ev-party-batch19.ts';

const TODAY = '2026-12-23';

function mustConfig(key: string) {
  const cfg = evPartyBatch19Config(key);
  if (!cfg) throw new Error(`missing config: ${key}`);
  return cfg;
}

function evPayload(input: {
  readonly electionDate: string;
  readonly isOfficialResults: boolean;
  readonly asOf?: string;
  readonly ballotItems: readonly unknown[];
}): string {
  return JSON.stringify({
    election: {
      electionDate: input.electionDate,
      isOfficialResults: input.isOfficialResults,
      asOf: input.asOf ?? input.electionDate,
    },
    ballotItems: input.ballotItems,
  });
}

describe('ev-party-batch19', () => {
  it('declares seven distinct sources matching SOURCE_IDS', () => {
    expect(EV_PARTY_BATCH19_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(EV_PARTY_BATCH19_CONFIGS.map((c) => c.key)).toEqual([...SOURCE_IDS]);
  });

  it('rejects unofficial results and out-of-period dates', () => {
    const kent = mustConfig('mi-kent-precinct-delegates');
    const unofficial = evPayload({
      electionDate: '2026-08-04',
      isOfficialResults: false,
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'Ada Township, Precinct 1 Delegate (DEM)' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 2' }],
          partyName: 'Democrat',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Alice Example' }],
                voteCount: 40,
                isWriteIn: false,
              },
            ],
          },
        },
      ],
    });
    expect(parseEvPartyBatch19Json(kent, unofficial, TODAY).kind).toBe('format');
    expect(evPartyBatch19Period('mi-kent-precinct-delegates', '2026-08-04')).toBe(false);
    expect(evPartyBatch19Period('mi-kent-precinct-delegates', '2028-09-01')).toBe(false);
    expect(evPartyBatch19Period('mi-kent-precinct-delegates', TODAY)).toBe(true);
  });

  it('parses Michigan delegate contests with top-N, write-in, and tie handling', () => {
    const kent = mustConfig('mi-kent-precinct-delegates');
    const raw = evPayload({
      electionDate: '2026-08-04',
      isOfficialResults: true,
      asOf: '2026-08-14T15:00:00Z',
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'Ada Township, Precinct 1 Delegate (DEM)' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 2' }],
          partyName: 'Democrat',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Alice Example' }],
                voteCount: 120,
                isWriteIn: false,
              },
              { name: [{ languageId: 'en', text: 'Bob Sample' }], voteCount: 95, isWriteIn: false },
              {
                name: [{ languageId: 'en', text: 'Carol Tester' }],
                voteCount: 95,
                isWriteIn: false,
              },
              { name: [{ languageId: 'en', text: 'Write-in' }], voteCount: 12, isWriteIn: true },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'Ada Township, Precinct 2 Delegate (REP)' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 2' }],
          partyName: 'Republican',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'David Placeholder' }],
                voteCount: 80,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Elena Synthetic' }],
                voteCount: 15,
                isWriteIn: false,
              },
              { name: [{ languageId: 'en', text: 'Write-in' }], voteCount: 25, isWriteIn: false },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'Governor (DEM)' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          partyName: 'Democrat',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Frank Nonparty' }],
                voteCount: 999,
                isWriteIn: false,
              },
            ],
          },
        },
      ],
    });

    const read = parseEvPartyBatch19Json(kent, raw, TODAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    // Pct 1: Alice wins (120); Bob & Carol tied at cutoff 2 -> omitted.
    // Pct 2: David wins (80 > 25 write-in); Elena loses to write-in (15 <= 25).
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['Democratic', 'Ada Township, Precinct 1', 'Alice Example'],
      ['Republican', 'Ada Township, Precinct 2', 'David Placeholder'],
    ]);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.asOf).toBe('2026-08-14');
  });

  it('parses Cuyahoga OH County Central Committee and excludes State Central Committee', () => {
    const cuyahoga = mustConfig('oh-cuyahoga-democratic-central-committee');
    const raw = evPayload({
      electionDate: '2026-05-05',
      isOfficialResults: true,
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'State Central Com District 18 Dem Man (DEM)' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          partyName: null,
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'State Person' }],
                voteCount: 500,
                isWriteIn: false,
              },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'Dem County Central Com Bay Village-01-A (DEM)' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          partyName: null,
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Grace Sample' }],
                voteCount: 112,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Henry Example' }],
                voteCount: 84,
                isWriteIn: false,
              },
            ],
          },
        },
      ],
    });
    const read = parseEvPartyBatch19Json(cuyahoga, raw, TODAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.seat, r.holder?.full, r.party])).toEqual([
      ['Bay Village-01-A', 'Grace Sample', 'Democratic'],
    ]);
  });

  it('derives Vote-for-2 from write-in slots for Lancaster PA and inverts Cochise AZ names', () => {
    const lancaster = mustConfig('pa-lancaster-democratic-committee');
    const paRaw = evPayload({
      electionDate: '2026-05-19',
      isOfficialResults: true,
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'DEMOCRATIC COMMITTEEPERSON LANCASTER CITY 3-1' }],
          voteFor: [],
          partyName: 'Democratic Party',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Irene Sample' }],
                voteCount: 140,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Jack Example' }],
                voteCount: 115,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Karen Losing' }],
                voteCount: 60,
                isWriteIn: false,
              },
              { name: [{ languageId: 'en', text: 'Write-In' }], voteCount: 0, isWriteIn: true },
              { name: [{ languageId: 'en', text: 'Write-In' }], voteCount: 0, isWriteIn: true },
            ],
          },
        },
      ],
    });
    const paRead = parseEvPartyBatch19Json(lancaster, paRaw, TODAY);
    expect(paRead.kind).toBe('ok');
    if (paRead.kind === 'ok') {
      expect(paRead.rows.map((r) => r.holder?.full)).toEqual(['Irene Sample', 'Jack Example']);
    }

    const cochise = mustConfig('az-cochise-republican-precinct-committeemen');
    const azRaw = evPayload({
      electionDate: '2026-07-21',
      isOfficialResults: true,
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'REP Precinct Committeemen Pct 24' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 2' }],
          partyName: 'Republican',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Sample, Laura' }],
                voteCount: 200,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Example, Mark, Jr.' }],
                voteCount: 150,
                isWriteIn: false,
              },
            ],
          },
        },
      ],
    });
    const azRead = parseEvPartyBatch19Json(cochise, azRaw, TODAY);
    expect(azRead.kind).toBe('ok');
    if (azRead.kind === 'ok') {
      expect(azRead.rows.map((r) => r.holder?.full)).toEqual(['Laura Sample', 'Mark Example, Jr.']);
    }
  });
});
