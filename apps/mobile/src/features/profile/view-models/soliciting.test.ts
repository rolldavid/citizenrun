import type { PersonDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { buildPerson, fundingInline, personHasFunding } from './person.build';
import { personOfficeholder } from './person.fixtures';
import { showsSolicitingControl } from './soliciting';

const noop = (): void => undefined;
const SET = { on: noop };

function fixturePerson(): PersonDetail {
  if (personOfficeholder.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return personOfficeholder.data.person;
}

const CAROL: PersonDetail = { ...fixturePerson(), funding: { cycle: 2026 } };
/** The section the page draws inline: the person's own, which the funding feature reads. */
const SECTION = { personId: CAROL.id };

function build(person: PersonDetail, help: object | null) {
  return buildPerson({
    person,
    seatPartisan: true,
    openExternal: noop,
    onRefresh: noop,
    help,
  });
}

describe('entry rows when soliciting', () => {
  it('is true exactly when help is set', () => {
    for (const donate of [null, SET]) {
      for (const volunteer of [null, SET]) {
        for (const help of [null, SET]) {
          expect(showsSolicitingControl({ links: { donate, volunteer }, help })).toBe(
            help !== null,
          );
        }
      }
    }
  });

  it('with "I\'ll help" the page shows the entry row and reads no section', () => {
    const built = build(CAROL, SET);
    expect(built.soliciting).toBe(true);
    expect(built.funding).toEqual({ href: '/c/carol-wynn/funding', section: null });
    expect(fundingInline(CAROL, SET)).toBe(false);
  });

  it('without it the section is inline, beside Donate and Volunteer too (D-948)', () => {
    const built = build(CAROL, null);
    expect(built.soliciting).toBe(false);
    expect(built.funding).toEqual({ href: '/c/carol-wynn/funding', section: SECTION });
    expect(fundingInline(CAROL, null)).toBe(true);

    const withLinks: PersonDetail = {
      ...CAROL,
      donateUrl: 'https://carolwynn.example/give',
      volunteerUrl: 'https://carolwynn.example/help',
    };
    const beside = build(withLinks, null);
    expect(beside.links.donate).not.toBeNull();
    expect(beside.soliciting).toBe(false);
    expect(beside.funding?.section).toEqual(SECTION);
    expect(fundingInline(withLinks, null)).toBe(true);
  });

  it('no Funding block while the switch is off', () => {
    const off: PersonDetail = { ...CAROL, funding: null };
    expect(build(off, null).funding).toBeNull();
    expect(build(off, SET).funding).toBeNull();
    expect(personHasFunding(off)).toBe(false);
    expect(fundingInline(off, null)).toBe(false);
  });

  it('a retired profile draws no Funding block', () => {
    const retired: PersonDetail = { ...CAROL, retiredAt: '2026-10-01T00:00:00.000Z' };
    expect(build(retired, null).funding).toBeNull();
    expect(fundingInline(retired, null)).toBe(false);
  });

  it('the page reads the section only where it is drawn inline', () => {
    // The hook passes no help yet: every listed person with Funding shows it inline.
    expect(fundingInline(CAROL, null)).toBe(true);
    expect(build(CAROL, null).funding?.section).toEqual(SECTION);
  });
});
