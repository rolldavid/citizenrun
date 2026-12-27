import { describe, expect, it } from 'vitest';
import { compareSeats, resultSeatLabel, seatIdentity, seatKey } from './seat-key.ts';

describe('the key of a seat', () => {
  it('is one for every way to write it', () => {
    for (const label of ['Ward 2', 'WARD 2', 'Ward Two', 'Ward II', 'ward 02', 'Wd 2']) {
      expect(seatKey(label)).toBe('2');
      expect(compareSeats(label, 'Ward 2')).toBe('same');
    }
    expect(compareSeats('Seat B', 'seat b')).toBe('same');
    expect(compareSeats('Ward 2', 'Ward 3')).toBe('other');
  });

  it('says nothing of a seat without a label, without a key or at large', () => {
    expect(compareSeats(null, 'Ward 2')).toBe('unknown');
    expect(compareSeats('Ward 2', 'The north side')).toBe('unknown');
    expect(compareSeats('At Large', 'at-large')).toBe('unknown');
    expect(compareSeats('The  North side', 'the north side')).toBe('same');
    expect(seatIdentity('The  North side')).toBe('the north side');
  });

  it('reads the seat of a result', () => {
    expect(compareSeats('WARD 2', resultSeatLabel('ward-2'))).toBe('same');
    expect(compareSeats('Ward 2', resultSeatLabel('ward-2-short-term'))).toBe('same');
    expect(compareSeats('Ward 2', resultSeatLabel('ward-3'))).toBe('other');
    expect(resultSeatLabel('short-term')).toBeNull();
    expect(resultSeatLabel(null)).toBeNull();
    expect(resultSeatLabel('at-large')).toBe('at large');
  });
});
