import { describe, expect, it } from 'vitest';
import { desks } from '../i18n/en/desks.ts';
import { CONTACT_DESKS, contactDeskName, isMainContactDesk } from './contact-desks.ts';

describe('the desks of official contact points', () => {
  it('each have a word of their own in the catalog, and the catalog has no other', () => {
    const names = CONTACT_DESKS.map(contactDeskName);
    expect([...names, 'other'].sort()).toEqual(Object.keys(desks.name).sort());
    const words = Object.values(desks.name);
    expect(new Set(words).size).toBe(words.length);
  });

  it('are plain codes, as the table keeps them', () => {
    expect(CONTACT_DESKS.filter((desk) => !/^[a-z]+(_[a-z]+)*$/.test(desk))).toEqual([]);
  });

  it('answer with a plain name for a code of a later version', () => {
    expect(contactDeskName('desk_of_a_later_version')).toBe('other');
    expect(contactDeskName('constructor')).toBe('other');
  });

  it('say which are the main line of their owner', () => {
    expect(CONTACT_DESKS.filter(isMainContactDesk)).toEqual([
      'main_office',
      'mailing_address',
      'street_address',
    ]);
    expect(isMainContactDesk('desk_of_a_later_version')).toBe(false);
  });
});
