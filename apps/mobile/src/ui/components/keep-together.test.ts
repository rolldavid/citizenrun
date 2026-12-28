import { describe, expect, it } from 'vitest';

import { keepDates, keepTogether } from './keep-together';

/** The words with the places marked where the line may not break. */
function marked(line: string): string {
  return keepTogether(line).replaceAll('\u00a0', '~');
}

describe('keepTogether', () => {
  it('keeps the code of a state on the line of its place', () => {
    expect(marked('Fixture City, ZZ')).toBe('Fixture City,~ZZ');
    expect(marked('Fixture City, ZZ · unpaid')).toBe('Fixture City,~ZZ ·~unpaid');
  });

  it('keeps a short last word on the line of the word before it', () => {
    expect(marked('Fixture City, ZZ · pays $12,000 a year')).toBe(
      'Fixture City,~ZZ · pays $12,000 a~year',
    );
    // A long word may stand by itself.
    expect(marked('the holder reached the limitation')).toBe('the holder reached the limitation');
  });

  it('changes no word', () => {
    const line = 'closes Fri, Nov 20 at 5:00 pm Eastern';
    expect(keepTogether(line).replaceAll('\u00a0', ' ')).toBe(line);
    expect(keepTogether('')).toBe('');
  });
});

describe('keepDates', () => {
  const drawn = (line: string): string => keepDates(line).replaceAll('\u00a0', '~');

  it('keeps the day of a short date on the line of its month', () => {
    expect(drawn('Last confirmed Dec 9.')).toBe('Last confirmed Dec~9.');
    expect(drawn('Checked Oct 12, 2026 to Nov 9')).toBe('Checked Oct~12, 2026 to Nov~9');
    expect(drawn('closes Fri, Nov 20 at 5:00 pm')).toBe('closes Fri, Nov~20 at 5:00 pm');
  });

  it('leaves every other line as it is', () => {
    for (const line of ['', 'May 2026', 'District 9', 'Won by 530 votes in 2024']) {
      expect(drawn(line)).toBe(line);
    }
  });
});
