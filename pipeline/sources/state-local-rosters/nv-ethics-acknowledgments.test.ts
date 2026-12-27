import { describe, expect, it } from 'vitest';
import {
  NV_ETHICS_DEFAULT_URL,
  classifyNvEthicsEntity,
  extractNvEthicsFilings,
  isNvEthicsBoardTitle,
  nvEthicsJanQuietAlarm,
  nvEthicsSearchUrl,
  parseNvEthicsFilings,
} from './nv-ethics-acknowledgments.ts';
import type { NvEthicsFiling } from './nv-ethics-acknowledgments.ts';

describe('nv-ethics-acknowledgments', () => {
  it('builds search URLs sorted by publishedDate descending with page size at most 50', () => {
    const base = new URL(nvEthicsSearchUrl(0));
    expect(base.searchParams.get('sort')).toBe('publishedDate');
    expect(base.searchParams.get('sortDir')).toBe('desc');
    expect(base.searchParams.get('size')).toBe('50');
    expect(base.searchParams.get('entityName')).toBe('Filing');
    expect(base.searchParams.get('q')).toBeNull();

    const filtered = new URL(nvEthicsSearchUrl(2, 'television'));
    expect(filtered.searchParams.get('page')).toBe('2');
    expect(filtered.searchParams.get('q')).toBe('television');
    expect(filtered.searchParams.get('sort')).toBe('publishedDate');
  });

  it('distinguishes elected board titles from staff and appointed officers', () => {
    expect(isNvEthicsBoardTitle('Trustee')).toBe(true);
    expect(isNvEthicsBoardTitle('Board of Trustees Chair')).toBe(true);
    expect(isNvEthicsBoardTitle('Board Member')).toBe(true);
    expect(isNvEthicsBoardTitle('Director')).toBe(true);
    expect(isNvEthicsBoardTitle('General Manager')).toBe(false);
    expect(isNvEthicsBoardTitle('Executive Director')).toBe(false);
    expect(isNvEthicsBoardTitle('Fire Chief')).toBe(false);
    expect(isNvEthicsBoardTitle('District Engineer')).toBe(false);
    expect(isNvEthicsBoardTitle('Appointed Trustee')).toBe(false);
  });

  it('classifies elected NRS 318 districts, holds ambiguous strings, ignores appointed boards, and alarms on other bodies', () => {
    expect(classifyNvEthicsEntity('Oliver Park GID')).toEqual({
      action: 'seat',
      canonicalName: 'Oliver Park General Improvement District',
    });
    expect(classifyNvEthicsEntity('Elko Television District')).toEqual({
      action: 'seat',
      canonicalName: 'Elko Television District',
    });
    expect(classifyNvEthicsEntity('Carson Valley Swim Center')).toEqual({
      action: 'seat',
      canonicalName: 'East Fork Swimming Pool District',
    });
    expect(classifyNvEthicsEntity('Elk Point Sanitation District')).toEqual({
      action: 'seat',
      canonicalName: 'Elk Point Sanitation District',
    });
    expect(classifyNvEthicsEntity('Zephyr Cove GID')).toEqual({
      action: 'seat',
      canonicalName: 'Zephyr Cove General Improvement District',
    });

    // Ambiguous free-text entries held instead of guessed.
    expect(classifyNvEthicsEntity('IVID')).toEqual({ action: 'ambiguous' });
    expect(classifyNvEthicsEntity('Zephyr GID')).toEqual({ action: 'ambiguous' });
    expect(classifyNvEthicsEntity('Hospital Board')).toEqual({ action: 'ambiguous' });

    // Appointed bodies ignored.
    expect(classifyNvEthicsEntity('Washoe County Library District')).toEqual({ action: 'ignore' });
    expect(classifyNvEthicsEntity('Carson Water Subconservancy District')).toEqual({
      action: 'ignore',
    });
    expect(classifyNvEthicsEntity('Walker River Irrigation District')).toEqual({
      action: 'ignore',
    });

    // Other local boards flagged as change alarms.
    expect(classifyNvEthicsEntity('City of Reno')).toEqual({ action: 'alarm' });
    expect(classifyNvEthicsEntity('Central Lyon County Fire Protection District')).toEqual({
      action: 'alarm',
    });
    expect(classifyNvEthicsEntity('Humboldt General Hospital District')).toEqual({
      action: 'alarm',
    });
    expect(classifyNvEthicsEntity('Kingston Town Board')).toEqual({ action: 'alarm' });
  });

  it('seats current-term improvement/TV/swimming/sanitation trustees, holds post-Nov-2026 filings until Jan 4, and flags changes', () => {
    const rawPayload = {
      totalPages: 1,
      content: [
        // Current-term GID trustee filed Jan 2025 -> seated immediately.
        {
          officerName: 'Elena Ortiz',
          officeTitleText: 'Trustee',
          publicEntityText: 'Oliver Park GID',
          filedDate: '2025-01-14T10:00:00Z',
          publishedDate: '2025-01-15T12:00:00Z',
          extraPrivateField: 'ignored',
        },
        // Post-election TV district trustee filed Dec 2026 -> held before Jan 4, seated from Jan 4.
        {
          officerName: 'Marcus Vance',
          officeTitleText: 'Board Chair',
          publicEntityText: 'Elko Television District',
          filedDate: '2026-12-14',
          publishedDate: '2026-12-15',
        },
        // Swimming pool district trustee filed Jan 2025 -> seated immediately.
        {
          officerName: 'Nadia Chen',
          officeTitleText: 'Trustee',
          publicEntityText: 'Fernley Swimming Pool',
          filedDate: '2025-01-13',
          publishedDate: '2025-01-13',
        },
        // Sanitation district trustee filed Dec 2026 -> held before Jan 4, seated from Jan 4.
        {
          officerName: 'Devon Morales',
          officeTitleText: 'Secretary/Treasurer',
          publicEntityText: 'Minden-Gardnerville Sanitation',
          filedDate: '2026-12-07',
          publishedDate: '2026-12-08',
        },
        // Staff member on a GID -> ignored.
        {
          officerName: 'Sam Staffer',
          officeTitleText: 'General Manager',
          publicEntityText: 'Incline Village GID',
          filedDate: '2026-01-10',
          publishedDate: '2026-01-10',
        },
        // Ambiguous free text -> held in changeSignals, never seated.
        {
          officerName: 'Alex Ambiguous',
          officeTitleText: 'Trustee',
          publicEntityText: 'Zephyr GID',
          filedDate: '2026-12-02',
          publishedDate: '2026-12-03',
        },
        // City council filing -> change alarm signal, never seated on special districts.
        {
          officerName: 'Riley Sparks',
          officeTitleText: 'Board Member',
          publicEntityText: 'City of Sparks',
          filedDate: '2026-12-10',
          publishedDate: '2026-12-11',
        },
        // Old 2023 term filing -> ignored.
        {
          officerName: 'Old Trustee',
          officeTitleText: 'Trustee',
          publicEntityText: 'Sierra Estates GID',
          filedDate: '2023-01-10',
          publishedDate: '2023-01-10',
        },
      ],
    };

    const extracted = extractNvEthicsFilings(rawPayload);
    expect(extracted).not.toBeNull();
    expect(extracted?.filings).toHaveLength(8);
    expect(JSON.stringify(extracted)).not.toContain('extraPrivateField');

    const beforeJan4 = parseNvEthicsFilings(extracted?.filings ?? ([] as NvEthicsFiling[]), {
      sourceUrl: NV_ETHICS_DEFAULT_URL,
      readOn: '2026-12-28',
    });
    expect(beforeJan4).not.toBeNull();
    expect(beforeJan4?.newestPublishedDate).toBe('2026-12-15');
    expect(beforeJan4?.rows.map((r) => [r.unit.name, r.holder?.full, r.role])).toEqual([
      ['Fernley Swimming Pool District', 'Nadia Chen', null],
      ['Oliver Park General Improvement District', 'Elena Ortiz', null],
    ]);
    expect(beforeJan4?.changeSignals.map((s) => [s.publicEntityText, s.reason])).toEqual([
      ['Elko Television District', 'held_until_term_start'],
      ['Minden-Gardnerville Sanitation District', 'held_until_term_start'],
      ['Zephyr GID', 'ambiguous_entity'],
      ['City of Sparks', 'change_alarm'],
    ]);

    // On January 4, 2027 (NRS 318.095), post-election district trustees take their seats.
    const onJan4 = parseNvEthicsFilings(extracted?.filings ?? ([] as NvEthicsFiling[]), {
      sourceUrl: NV_ETHICS_DEFAULT_URL,
      readOn: '2027-01-04',
    });
    expect(onJan4?.rows.map((r) => [r.unit.name, r.holder?.full, r.role])).toEqual([
      ['Elko Television District', 'Marcus Vance', 'Chair'],
      ['Fernley Swimming Pool District', 'Nadia Chen', null],
      ['Minden-Gardnerville Sanitation District', 'Devon Morales', 'Secretary/Treasurer'],
      ['Oliver Park General Improvement District', 'Elena Ortiz', null],
    ]);
  });

  it('triggers the January 5-20 quiet-window alarm when no new acknowledgment is published', () => {
    expect(nvEthicsJanQuietAlarm('2026-12-23', '2027-01-04')).toBe(false);
    expect(nvEthicsJanQuietAlarm('2026-12-23', '2027-01-10')).toBe(true);
    expect(nvEthicsJanQuietAlarm('2027-01-06', '2027-01-10')).toBe(false);
    expect(nvEthicsJanQuietAlarm(null, '2027-01-15')).toBe(true);
    expect(nvEthicsJanQuietAlarm('2026-12-23', '2027-01-21')).toBe(false);
  });
});
