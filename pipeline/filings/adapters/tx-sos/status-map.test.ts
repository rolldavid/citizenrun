import { describe, expect, it } from 'vitest';
import { PRESENCE_STATUS, UnmappedStatusError, mapStatus } from '../../status-map.ts';
import {
  TX_SOS_PARTY_ALIASES,
  TX_SOS_PRESENCE_STATUS,
  TX_SOS_STATUS,
  txSosParty,
} from './status-map.ts';

describe('the Texas status and party maps', () => {
  it('presence on the state list is filed', () => {
    expect(TX_SOS_PRESENCE_STATUS).toBe('filed');
    expect(TX_SOS_PRESENCE_STATUS).toBe(PRESENCE_STATUS.TX);
  });

  it('an unknown status label fails', () => {
    // No label has been read from a list yet, so every label is unknown and none is defaulted.
    expect(TX_SOS_STATUS.size).toBe(0);
    expect(() => mapStatus(TX_SOS_STATUS, 'FIXTURE STATUS')).toThrow(UnmappedStatusError);
  });

  it('a party cell reads through filingParty when it has no alias', () => {
    expect(TX_SOS_PARTY_ALIASES.size).toBe(0);
    expect(txSosParty('Republican')).toBe('republican');
    expect(txSosParty('DEM')).toBe('democratic');
    expect(txSosParty('')).toBeNull();
    expect(txSosParty(null)).toBeNull();
  });
});
