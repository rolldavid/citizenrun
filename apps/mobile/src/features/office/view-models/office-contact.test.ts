import { describe, expect, it } from 'vitest';
import type { ContactPointView } from '@citizenrun/shared';

import { contactTargetUrl } from '@/lib/contact-target';

import { officeContactOf } from './office-contact';
import {
  officeContactLinkOnly,
  officeContactNotKnown,
  officeContactPhoneOnly,
  officeContactPoints,
  officeReady,
} from './office.fixtures';
import type { OfficeContact, OfficeViewModel } from './office.types';

function contactOf(vm: OfficeViewModel): OfficeContact | null {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data.contact;
}

const PHONE: ContactPointView = {
  ownerKind: 'unit',
  kind: 'phone',
  value: '(336) 555-2368',
  desk: 'main_office',
  alsoElections: false,
  sourceUrl: 'https://www.wrentown.example/contact',
  checkedOn: '2026-12-20',
};

const NOW = new Date('2027-01-15T17:00:00.000Z');

const only = (point: Partial<ContactPointView>) =>
  officeContactOf({ contactPoints: [{ ...PHONE, ...point }] }, NOW)?.groups[0]?.entries[0];

describe('the contact block of an office', () => {
  it('is none where the answer has none: an older server, a judge', () => {
    expect(officeContactOf({}, NOW)).toBeNull();
    expect(officeContactOf({ contactPoints: null }, NOW)).toBeNull();
    expect(contactOf(officeReady)).toBeNull();
  });

  it('names the elections office too where the answer says so, and reads an older answer', () => {
    expect(only({ alsoElections: true })?.alsoElections).toBe(true);
    const older = Object.fromEntries(
      Object.entries(PHONE).filter(([key]) => key !== 'alsoElections'),
    ) as ContactPointView;
    const contact = officeContactOf({ contactPoints: [older] }, NOW);
    expect(contact?.groups[0]?.entries[0]?.alsoElections).toBe(false);
  });

  it('is there and empty where nothing is known', () => {
    expect(contactOf(officeContactNotKnown)).toEqual({ groups: [] });
  });

  it('groups what is known by kind, the nearest owner first', () => {
    const contact = contactOf(officeContactPoints);
    expect(contact?.groups.map((group) => [group.kind, group.entries.length])).toEqual([
      ['phone', 2],
      ['postal_address', 1],
      ['office_mailbox', 1],
      ['hours', 1],
      ['social_account', 1],
      ['meeting_link', 1],
      ['contact_page', 1],
    ]);
    expect(contact?.groups[0]?.entries.map((entry) => entry.owner)).toEqual(['body', 'unit']);
    const keys = contact?.groups.flatMap((group) => group.entries.map((entry) => entry.key));
    expect(new Set(keys).size).toBe(keys?.length);
  });

  it('holds one number, or one page, alone', () => {
    expect(contactOf(officeContactPhoneOnly)).toEqual({
      groups: [
        {
          kind: 'phone',
          entries: [
            {
              key: 'unit:phone:(336) 555-2368',
              owner: 'unit',
              desk: 'mainOffice',
              alsoElections: false,
              mainLine: true,
              lines: ['(336) 555-2368'],
              target: { kind: 'phone' },
              href: null,
              host: null,
              sourceUrl: 'https://www.wrentown.example/contact',
              sourceHost: 'wrentown.example',
              checkedOn: '2026-11-10',
              confirmed: true,
            },
          ],
        },
      ],
    });
    expect(contactOf(officeContactLinkOnly)?.groups).toMatchObject([
      {
        kind: 'contact_page',
        entries: [
          {
            lines: [],
            target: null,
            href: 'https://www.wrentown.example/contact',
            host: 'wrentown.example',
          },
        ],
      },
    ]);
  });

  it('dials, writes to and opens what it can, and only reads the rest', () => {
    const opened = (point: Partial<ContactPointView>): string | null => {
      const target = only(point)?.target ?? null;
      return target === null ? null : contactTargetUrl(target);
    };
    expect(opened({})).toBe('tel:+13365552368');
    expect(opened({ kind: 'office_mailbox', value: 'clerk@wrentown.example' })).toBe(
      'mailto:clerk@wrentown.example',
    );
    expect(only({ kind: 'postal_address', value: 'PO Box 12, Wren, NC 27000' })).toMatchObject({
      lines: ['PO Box 12, Wren, NC 27000'],
      target: null,
      href: null,
    });
    expect(only({ kind: 'hours', value: 'Mon-Thu 8-5; Fri 8-12' })).toMatchObject({
      lines: ['Mon-Thu 8 – 5', 'Fri 8 – 12'],
      target: null,
      href: null,
    });
  });

  it('names a desk by its code, and one this version does not know by a plain word', () => {
    expect(only({ desk: 'elections' })?.desk).toBe('elections');
    expect(only({ desk: 'parks_recreation' })?.desk).toBe('parksRecreation');
    expect(only({ desk: 'desk_of_a_later_version' })?.desk).toBe('other');
  });

  it('tells the main line of a government from a part of it', () => {
    expect(only({ desk: 'mailing_address' })?.mainLine).toBe(true);
    expect(only({ desk: 'water' })?.mainLine).toBe(false);
    expect(only({ desk: 'desk_of_a_later_version' })?.mainLine).toBe(false);
  });

  it('counts a contact as confirmed for a year from the day its source was read', () => {
    expect(only({ checkedOn: '2026-01-15' })?.confirmed).toBe(true);
    expect(only({ checkedOn: '2026-01-14' })?.confirmed).toBe(false);
    const phones = contactOf(officeContactPoints)?.groups[0]?.entries;
    expect(phones?.map((entry) => entry.confirmed)).toEqual([true, false]);
  });

  it('leaves out what has no safe source or nothing to open', () => {
    expect(only({ sourceUrl: 'http://www.wrentown.example/' })).toBeUndefined();
    expect(only({ kind: 'contact_page', value: 'http://www.wrentown.example/' })).toBeUndefined();
    expect(only({ kind: 'hours', value: ' ; ' })).toBeUndefined();
  });
});
