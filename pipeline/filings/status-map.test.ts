import { CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadParties } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import {
  PRESENCE_STATUS,
  UnmappedStatusError,
  combineStatuses,
  filingParty,
  mapStatus,
} from './status-map.ts';
import type { StatusMap } from './status-map.ts';

const MAP: StatusMap = new Map([
  ['active', 'filed'],
  ['withdrawn', 'withdrawn'],
]);

describe('mapStatus', () => {
  it('trims and lower-cases the label', () => {
    expect(mapStatus(MAP, '  ACTIVE ')).toBe('filed');
    expect(mapStatus(MAP, 'Withdrawn')).toBe('withdrawn');
  });

  it('throws UnmappedStatusError for a label the map lacks', () => {
    expect(() => mapStatus(MAP, 'Fixture Unknown Label')).toThrow(UnmappedStatusError);
  });
});

describe('combineStatuses', () => {
  it('takes the later stage in the status order', () => {
    expect(combineStatuses(['filed', 'withdrawn'])).toBe('withdrawn');
    expect(combineStatuses(['on_ballot', 'advanced'])).toBe('advanced');
    expect(combineStatuses(['qualified', 'filed'])).toBe('qualified');
    expect(combineStatuses(['committee_registered'])).toBe('committee_registered');
  });

  it('puts disqualified over everything', () => {
    expect(combineStatuses([...CandidacyStatusFromFilingSchema.options])).toBe('disqualified');
    expect(combineStatuses(['withdrawn', 'advanced', 'disqualified'])).toBe('disqualified');
  });

  it('throws for an empty list', () => {
    expect(() => combineStatuses([])).toThrow(RangeError);
  });
});

describe('PRESENCE_STATUS', () => {
  it('holds the five presence statuses', () => {
    expect(PRESENCE_STATUS).toEqual({
      NC: 'filed',
      VA: 'qualified',
      LA: 'qualified',
      TX: 'filed',
      FEC: 'committee_registered',
    });
  });
});

describe('filingParty', () => {
  it('is normaliseParty of the label', async () => {
    const parties = await loadParties();
    for (const label of [
      'Democratic',
      'Prefers Republican Party',
      'Green Party',
      'Fixture Party',
    ]) {
      expect(filingParty(label)).toBe(normaliseParty(label, parties));
    }
    expect(filingParty('Democratic')).toBe('democratic');
  });

  it('is null for an empty or absent label', () => {
    expect(filingParty('')).toBeNull();
    expect(filingParty('   ')).toBeNull();
    expect(filingParty(null)).toBeNull();
  });
});
