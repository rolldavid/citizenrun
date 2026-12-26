import { describe, expect, it } from 'vitest';
import { PRESENCE_STATUS, UnmappedStatusError, mapStatus } from '../../status-map.ts';
import {
  TX_SOS_DECLARATION_STATUS,
  TX_SOS_PARTY_ALIASES,
  TX_SOS_PRESENCE_STATUS,
  TX_SOS_STATUS,
  isTxDeceased,
  txSosParty,
  txSosStatus,
} from './status-map.ts';

describe('the Texas status and party maps', () => {
  it('presence on the state list is filed', () => {
    expect(TX_SOS_PRESENCE_STATUS).toBe('filed');
    expect(TX_SOS_PRESENCE_STATUS).toBe(PRESENCE_STATUS.TX);
  });

  it('holds only the codes the application lists, and an unknown code fails', () => {
    expect([...TX_SOS_STATUS.keys()].sort()).toEqual(
      ['cc', 'd', 'di', 'f', 'ip', 'lp', 'lr', 'r', 'sp', 'w'].sort(),
    );
    expect([...TX_SOS_DECLARATION_STATUS.keys()].sort()).toEqual(['a', 'd', 'di', 'p', 'r', 'wde']);
    expect(() => mapStatus(TX_SOS_STATUS, 'FIXTURE STATUS')).toThrow(UnmappedStatusError);
  });

  it('an outcome code is filed: won and lost come only from certified results', () => {
    expect(txSosStatus('LP', 'A', 'primary')).toBe('filed');
    expect(txSosStatus('LR', 'A', 'primary_runoff')).toBe('filed');
  });

  it('a nomination or runoff code advances on the primary and is on the ballot of the election it names', () => {
    expect(txSosStatus('CG', 'A', 'primary')).toBe('advanced');
    expect(txSosStatus('CG', 'A', 'general')).toBe('on_ballot');
    expect(txSosStatus('IR', 'A', 'primary')).toBe('advanced');
    expect(txSosStatus('IR', 'A', 'primary_runoff')).toBe('on_ballot');
  });

  it('a withdrawal or rejection in the declaration wins over the filing status', () => {
    expect(txSosStatus('IP', 'WDE', 'primary')).toBe('withdrawn');
    expect(txSosStatus('IP', 'R', 'primary')).toBe('disqualified');
    expect(txSosStatus('CG', 'P', 'general')).toBe('on_ballot');
  });

  it('someone who has died runs no more, by either code', () => {
    expect(txSosStatus('D', null, 'general')).toBe('withdrawn');
    expect(txSosStatus('CG', 'D', 'general')).toBe('withdrawn');
    expect([isTxDeceased(null, ' d '), isTxDeceased('W', 'WDE')]).toEqual([true, false]);
  });

  it('a party cell reads through its alias, then filingParty', () => {
    expect([...TX_SOS_PARTY_ALIASES.keys()]).toEqual(['D', 'G', 'I', 'L', 'R', 'W']);
    expect(txSosParty('Republican')).toBe('republican');
    expect(txSosParty('DEM')).toBe('democratic');
    expect(txSosParty('I')).toBe(txSosParty('INDEPENDENT'));
    expect(txSosParty('')).toBeNull();
    expect(txSosParty(null)).toBeNull();
  });
});
