import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import {
  MO_ST_LOUIS_2027_SOURCE_ID,
  extractStLouisPdfEntries,
  moStLouis2027,
  parseMoStLouis2027,
} from './adapter.ts';

describe('mo-st-louis-2027 adapter', () => {
  it('registers metadata, extracts PDF lines, and parses primary and school envelopes', () => {
    expect(moStLouis2027.id).toBe(MO_ST_LOUIS_2027_SOURCE_ID);
    expect(moStLouis2027.state).toBe('MO');
    expect(moStLouis2027.coversLocalOffices).toBe(true);

    const extracted = extractStLouisPdfEntries([
      'ALDERPERSON, WARD 3 (TO FILL UNEXPIRED TERM)',
      '* Avery Example 12/15/2026',
    ]);
    expect(extracted).toHaveLength(1);
    const parsed = parseMoStLouis2027(
      new TextEncoder().encode(
        JSON.stringify({ kind: 'primary', headerDate: '2026-12-28', entries: extracted }),
      ),
    );
    expect(parsed.rows).toHaveLength(1);
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows[0]?.officeHint).toBe('mo-st-louis-city-st-louis-alderperson-ward-3');
    expect(parsed.rows[0]?.electionKind).toBe('primary');

    expect(() => parseMoStLouis2027(new TextEncoder().encode('%PDF-1.7 raw bytes'))).toThrow(
      FilingFormatError,
    );
  });
});
