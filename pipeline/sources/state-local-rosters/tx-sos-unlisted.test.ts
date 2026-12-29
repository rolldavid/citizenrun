import { describe, expect, it } from 'vitest';
import { TX_SOS_MIN_TOTAL_ROWS, deriveTxSosUnlistedChairs } from './tx-sos-unlisted.ts';
import type { TxSosChairRecord } from './tx-sos-unlisted.ts';

describe('Texas SOS unlisted precinct chair derivation', () => {
  it('refuses to derive unlisted answers from short or partial exports below the row floor', () => {
    const result = deriveTxSosUnlistedChairs({
      stateRows: [
        {
          countyFips: '48121',
          party: 'republican',
          precinctLabel: '1000',
          chairName: 'Alex Sample',
        },
      ],
      mapPrecinctsByCounty: new Map([['48121', ['1000', '1001']]]),
      asOf: '2026-12-27',
    });
    expect(result).toEqual({
      kind: 'short_export',
      totalRows: 1,
      minRows: TX_SOS_MIN_TOTAL_ROWS,
    });
  });

  it('leaves zero-row counties and the absent party in one-party counties unknown, holds map mismatches and name clashes, and never writes vacant', () => {
    const stateRows: TxSosChairRecord[] = [
      // Denton (48121): BOTH parties present, all labels match map
      { countyFips: '48121', party: 'republican', precinctLabel: '1000', chairName: 'Alex Sample' },
      { countyFips: '48121', party: 'democratic', precinctLabel: '1000', chairName: 'Jordan Demo' },
      // Single-party county (48021 Bastrop): ONLY Republican listed -> Democratic stays unknown!
      {
        countyFips: '48021',
        party: 'republican',
        precinctLabel: '1001',
        chairName: 'Taylor Chair',
      },
      // Map mismatch county (48423 Smith): listed label 9999 not on map -> entire (48423, republican) held!
      {
        countyFips: '48423',
        party: 'republican',
        precinctLabel: '9999',
        chairName: 'Riley Missing',
      },
      // Multi-name seat clash on 48121:republican:1002
      { countyFips: '48121', party: 'republican', precinctLabel: '1002', chairName: 'Casey First' },
      {
        countyFips: '48121',
        party: 'republican',
        precinctLabel: '1002',
        chairName: 'Morgan Second',
      },
      // Blank party row ignored cleanly
      { countyFips: '48121', party: null, precinctLabel: '1003', chairName: 'No Party' },
    ];

    const mapPrecinctsByCounty = new Map<string, readonly string[]>([
      ['48121', ['1000', '1001', '1002', '1A']],
      ['48021', ['1001', '1002']],
      ['48423', ['0001', '0002']],
      // Zero-row county (48003): both parties must stay unknown
      ['48003', ['0001', '0002']],
    ]);

    const analysis = deriveTxSosUnlistedChairs({
      stateRows,
      mapPrecinctsByCounty,
      asOf: '2026-12-27',
      minTotalRows: 5,
    });
    expect(analysis.kind).toBe('ok');
    if (analysis.kind !== 'ok') return;

    // Unknown county-parties: both parties in 48003, democratic in 48021 (single-party county), democratic in 48423.
    expect(analysis.unknownCountyParties).toEqual([
      '48003:democratic',
      '48003:republican',
      '48021:democratic',
      '48423:democratic',
    ]);
    // Held due to map mismatch: 48423:republican.
    expect(analysis.heldMapMismatchCountyParties).toEqual(['48423:republican']);
    // Conflicting names recorded for 48121:republican:1002.
    expect(analysis.conflictingSeats).toEqual(['48121:republican:1002']);

    // Exact unlisted seats:
    // - 48021:republican -> 1002
    // - 48121:democratic -> 1001, 1002, 1A
    // - 48121:republican -> 1001, 1A
    expect(analysis.unlisted.map((u) => `${u.countyFips}:${u.party}:${u.precinctLabel}`)).toEqual([
      '48021:republican:1002',
      '48121:democratic:1001',
      '48121:democratic:1002',
      '48121:democratic:1A',
      '48121:republican:1001',
      '48121:republican:1A',
    ]);

    // Never writes "vacant" anywhere in any answer!
    for (const answer of analysis.unlisted) {
      expect(answer.statement).toBe('The state list names no chair as of 2026-12-27');
      expect(answer.statement).not.toMatch(/vacant/iu);
    }
  });
});
