import type { PersonDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { buildPerson, fundingInline, personHasFunding } from './person.build';
import * as personFixtures from './person.fixtures';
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
  it('showsSolicitingControl is true exactly when help is set', () => {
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

  it('the person fixtures agree', () => {
    // The page's own states, which the screen registry lists under c-slug. The states of its Record
    // and Funding blocks load the screens with them, so the dom suite checks them
    // (conventions/no-donate.test.tsx, 'entry rows when soliciting').
    const ready = Object.entries(personFixtures).flatMap(([name, vm]) =>
      vm.status === 'ready' ? [{ name, data: vm.data }] : [],
    );
    expect(ready).not.toEqual([]);
    for (const { name, data } of ready) {
      // The page's own links, and the help the person's record sends.
      expect(data.soliciting, name).toBe(
        showsSolicitingControl({ links: data.links, help: data.person.help }),
      );
    }
  });

  it('soliciting empties both sections', () => {
    const both: PersonDetail = {
      ...CAROL,
      record: { coverage: 'covered', countedVotes: 40, topicsWithCounts: 1 },
    };
    const built = build(both, SET);
    expect(built.soliciting).toBe(true);
    expect(built.record).toEqual({ href: '/c/carol-wynn/record', section: null });
    expect(built.funding).toEqual({ href: '/c/carol-wynn/funding', section: null });
    // Without "I'll help" both sections are read inline.
    const inline = build(both, null);
    expect(inline.record?.section).not.toBeNull();
    expect(inline.funding?.section).toEqual(SECTION);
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
