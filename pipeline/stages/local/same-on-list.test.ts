import { describe, expect, it } from 'vitest';
import { listedNameParts, namedBefore } from './same-on-list.ts';

const isKnown = (now: string, before: string, others: readonly string[] = []): boolean => {
  const name = listedNameParts(now);
  return namedBefore(name, [name, ...others.map(listedNameParts)], [listedNameParts(before)]);
};

describe('a name on a list that is read again', () => {
  it.each([
    ['Old Oak', 'Old Q. Oak'],
    ['Bob Oak', 'Robert Oak'],
    ['Old Oak', 'Mayor Old Oak'],
    ['Old Oak', 'Hon. Old Oak'],
    ['Vice Mayor Old Oak', 'Council Member Old Oak'],
    ['Jonh Oak', 'John Oak'],
    ['Ann Hernandes', 'Ann Hernandez'],
    ['Bob Hernandes', 'Robert Hernandez'],
    ['Ann Marie Oak', 'Ann Marie Reed'],
    ['Ann M. Oak', 'Ann M. Reed'],
    ['Ann Oak', 'Ann Oak-Reed'],
    ['Ann Oak-Reed', 'Ann Oak'],
  ])('%s is %s', (before, now) => {
    expect(isKnown(now, before)).toBe(true);
  });

  it.each([
    ['Ann Oak', 'Ann Reed'],
    ['John Oak', 'Joan Oak'],
    ['Old Oak Jr.', 'Old Oak Sr.'],
    ['John Wu', 'John Li'],
    ['Ann B. Hernandes', 'Ann C. Hernandez'],
  ])('%s is not %s', (before, now) => {
    expect(isKnown(now, before)).toBe(false);
  });

  it('is somebody else when the list names the person before too', () => {
    expect(isKnown('Ann Hernandez', 'Ann Hernandes', ['Ann Hernandes'])).toBe(false);
  });

  it('keeps a title that is the surname', () => {
    expect(listedNameParts('Judge Reinhold')).toMatchObject({ last: 'Reinhold' });
    expect(listedNameParts('Mayor Judge')).toMatchObject({ last: 'Judge' });
  });
});
