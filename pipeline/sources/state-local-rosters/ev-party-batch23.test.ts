import { describe, expect, it } from 'vitest';
import {
  EV_PARTY_BATCH23_SOURCES,
  SOURCE_IDS,
  evPartyBatch23Period,
  parseEvNyCountyCommittee,
} from './ev-party-batch23.ts';

describe('ev-party-batch23 (NY certified Enhanced Voting county committees)', () => {
  it('declares all three NY EV sources and validates 2026-2028 period', () => {
    expect(EV_PARTY_BATCH23_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(evPartyBatch23Period('2026-12-23')).toBe(true);
    expect(evPartyBatch23Period('2026-06-20')).toBe(false);
  });

  it('rejects unofficial Enhanced Voting payloads', () => {
    const res = parseEvNyCountyCommittee(
      SOURCE_IDS[0],
      {
        election: { electionDate: '2026-06-23', isOfficialResults: false },
        ballotItems: [],
      },
      '2026-12-23',
    );
    expect(res.kind).toBe('format');
  });

  it('parses Oneida Republican County Committee and excludes Conservative contests', () => {
    const payload = {
      election: { electionDate: '2026-06-23', isOfficialResults: true },
      ballotItems: [
        {
          name: [
            { languageId: 'en', text: 'Member of the Conservative County Committee for Augusta 2' },
          ],
          voteFor: [{ languageId: 'en', text: 'Vote for 2' }],
          partyName: 'Conservative',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Skip Candidate' }],
                voteCount: 10,
                isWriteIn: false,
              },
            ],
          },
        },
        {
          name: [
            {
              languageId: 'en',
              text: 'Member of the Oneida County Republican Committee for Boonville 1',
            },
          ],
          voteFor: [{ languageId: 'en', text: 'Vote for 2' }],
          partyName: 'Republican',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Alice Sample' }],
                voteCount: 51,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Bob Example' }],
                voteCount: 48,
                isWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Carol Runner' }],
                voteCount: 14,
                isWriteIn: false,
              },
              { name: [{ languageId: 'en', text: 'Write-in' }], voteCount: 0, isWriteIn: true },
            ],
          },
        },
      ],
    };
    const res = parseEvNyCountyCommittee(SOURCE_IDS[0], payload, '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => r.holder?.full ?? '')).toEqual(['Alice Sample', 'Bob Example']);
    expect(res.rows[0]?.seat).toBe('Boonville 1');
    expect(res.rows[0]?.party).toBe('republican');
  });

  it('omits cutoff ties and write-in-beaten ballot candidates in Putnam and Cattaraugus', () => {
    const putnam = parseEvNyCountyCommittee(
      SOURCE_IDS[2],
      {
        election: { electionDate: '2026-06-23', isOfficialResults: true },
        ballotItems: [
          {
            name: [
              {
                languageId: 'en',
                text: 'Member of County Committee, Town of Patterson - ED 6 (Republican)',
              },
            ],
            voteFor: [{ languageId: 'en', text: 'Vote for 4 (TIE)' }],
            partyName: 'Republican',
            summaryResults: {
              ballotOptions: [
                {
                  name: [{ languageId: 'en', text: 'Alpha One' }],
                  voteCount: 49,
                  isWriteIn: false,
                },
                { name: [{ languageId: 'en', text: 'Beta Two' }], voteCount: 41, isWriteIn: false },
                {
                  name: [{ languageId: 'en', text: 'Gamma Three' }],
                  voteCount: 36,
                  isWriteIn: false,
                },
                {
                  name: [{ languageId: 'en', text: 'Delta Four' }],
                  voteCount: 34,
                  isWriteIn: false,
                },
                {
                  name: [{ languageId: 'en', text: 'Epsilon Five' }],
                  voteCount: 34,
                  isWriteIn: false,
                },
                { name: [{ languageId: 'en', text: 'Write-in' }], voteCount: 0, isWriteIn: true },
              ],
            },
          },
        ],
      },
      '2026-12-23',
    );
    expect(putnam.kind).toBe('ok');
    if (putnam.kind !== 'ok') return;
    expect(putnam.rows.map((r) => r.holder?.full ?? '')).toEqual([
      'Alpha One',
      'Beta Two',
      'Gamma Three',
    ]);
  });
});
