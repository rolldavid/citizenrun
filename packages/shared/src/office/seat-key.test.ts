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

  it.each([
    ['Ward 5', 'Ward V'],
    ['Ward 1', '1st Ward'],
    ['Ward 1', 'First Ward'],
    ['Ward 1', 'the first ward'],
    ['District 3', 'Third District'],
    ['District 3', 'District 3 (North)'],
    ['District 3', '3rd Dist.'],
    ['Place 10', 'Place X'],
    ['Position 1', 'Position I'],
    ['Precinct 12', 'XII Precinct'],
    ['Ward 5', 'V Ward'],
    ['Seat 12', 'Twelfth Seat'],
    ['Position 1', 'At-Large Position 1 (at large)'],
  ])('reads %s and %s as one seat', (a, b) => {
    expect(compareSeats(a, b)).toBe('same');
    expect(compareSeats(b, a)).toBe('same');
  });

  it('takes a lone letter for a letter where the office letters its seats', () => {
    expect(compareSeats('Seat I', 'Seat 1')).toBe('same');
    expect(compareSeats('Seat I', 'Seat 1', ['Seat H'])).toBe('other');
    expect(compareSeats('Seat I', 'Seat H')).toBe('other');
    expect(seatKey('Seat V', ['Seat J', 'Seat V'])).toBe('v');
    expect(seatKey('Seat V', ['Seat IV', 'Seat V'])).toBe('5');
    expect(seatKey('Ward V', ['Seat J', 'Ward V'])).toBe('5');
    expect(seatKey('Seat V')).toBe('v');
    // A post is not numbered so: a letter or a numeral, and nobody can tell.
    expect(compareSeats('Post V', 'Post 5')).toBe('unknown');
    expect(compareSeats('Post V', 'Post 4')).toBe('other');
  });

  it('drops an addition in brackets only where the rest says the seat', () => {
    expect(seatKey('Ward 1 (Seat B)')).toBeNull();
    expect(seatKey('North (District 3)')).toBeNull();
    expect(seatKey('Council (North)')).toBeNull();
    expect(compareSeats('Ward 1 (Seat A)', 'Ward 1 (Seat B)')).toBe('unknown');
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
