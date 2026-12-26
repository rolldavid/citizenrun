import { createI18n } from '@citizenrun/shared';
import type { ContactPointView, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { officeContactOf } from '@/features/office/view-models/office-contact';
import * as fixtures from '@/features/office/view-models/office.fixtures';
import type { OfficeReadyData, OfficeViewModel } from '@/features/office/view-models/office.types';

import { presentContact } from './present-office-contact';
import type { ContactBlock, ContactRow } from './present-office-contact';

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-12-24T17:00:00.000Z') };

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data;
}

const TOWN = dataOf(fixtures.officeContactPoints).office;
const POINT: ContactPointView = {
  ownerKind: 'unit',
  kind: 'phone',
  value: '(336) 555-2368',
  desk: 'main_office',
  alsoElections: false,
  sourceUrl: 'https://www.wrentown.example/contact',
  checkedOn: '2026-12-20',
};

function blockOf(
  points: readonly Partial<ContactPointView>[],
  over: Partial<OfficeReadyData['office']> = {},
): ContactBlock {
  const office = { ...TOWN, ...over, contactPoints: points.map((p) => ({ ...POINT, ...p })) };
  const block = presentContact({ office, contact: officeContactOf(office, ctx.now) }, t, ctx);
  if (block === null) throw new Error('expected a block');
  return block;
}

function rowOf(
  point: Partial<ContactPointView>,
  over: Partial<OfficeReadyData['office']> = {},
): ContactRow {
  const [row] = blockOf([point], over).rows;
  if (row === undefined) throw new Error('expected a row');
  return row;
}

describe('the contact block of an office in words', () => {
  it('is none without a contact, and holds no row where nothing is known', () => {
    expect(presentContact(dataOf(fixtures.officeReady), t, ctx)).toBeNull();
    expect(blockOf([])).toEqual({ rows: [], first: [], source: null });
  });

  it('puts a way to call first, then to write, to look up, to visit, the hours, the meetings', () => {
    const { rows, first } = blockOf(
      dataOf(fixtures.officeContactPoints).office.contactPoints ?? [],
    );
    expect(rows.map(({ id }) => id)).toEqual([
      'phone-1',
      'phone-2',
      'office-mailbox-1',
      'contact-page-1',
      'postal-address-1',
      'hours-1',
      'meeting-link-1',
      'social-account-1',
    ]);
    // One of each kind stands open before a second of any.
    expect(first.map(({ id }) => id)).toEqual([
      'phone-1',
      'office-mailbox-1',
      'contact-page-1',
      'postal-address-1',
    ]);
  });

  it('shows five at once, and fills the open rows where the kinds are few', () => {
    const phones = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ value: `(336) 555-200${String(index)}` }));
    expect(blockOf(phones(5)).first).toHaveLength(5);
    expect(blockOf(phones(6)).first.map(({ id }) => id)).toEqual([
      'phone-1',
      'phone-2',
      'phone-3',
      'phone-4',
    ]);
  });

  it('says whose each one is, and never calls a desk of the government the whole of it', () => {
    const whose = (point: Partial<ContactPointView>, over = {}): string => rowOf(point, over).whose;
    for (const desk of ['main_office', 'mailing_address', 'street_address']) {
      expect(whose({ desk })).toBe('The whole town government');
    }
    for (const desk of ['water', 'clerk', 'a_desk_of_a_later_version']) {
      expect(whose({ desk })).toBe('Part of the town government');
    }
    expect(whose({ ownerKind: 'office' })).toBe('This office');
    // A clerk's line listed for an office is not the office's own.
    expect(whose({ ownerKind: 'office', desk: 'clerk' })).toBe('Listed for this office');
    const seated = { seats: 5, seatsKnown: true };
    expect(whose({ ownerKind: 'body' }, seated)).toBe('Shared by everyone who holds this office');
    expect(whose({ ownerKind: 'body', desk: 'clerk' }, seated)).toBe(
      'Shared by everyone who holds this office',
    );
    const single = { seats: 1, seatsKnown: true };
    expect(whose({ ownerKind: 'body' }, single)).toBe('This office');
    expect(whose({ ownerKind: 'body', desk: 'clerk' }, single)).toBe('Listed for this office');
    // One seat that only stands in for a number nobody knows is no single seat.
    expect(whose({ ownerKind: 'body' }, { seats: 1, seatsKnown: false })).toBe(
      'Shared by everyone who holds this office',
    );
  });

  it('names a government of every kind, by its own name where no plain word fits', () => {
    const of = (
      kind: (typeof TOWN)['jurisdiction']['kind'],
      name: string,
      state = 'NC',
    ): string[] =>
      ['main_office', 'water'].map(
        (desk) =>
          rowOf({ desk }, { jurisdiction: { ...TOWN.jurisdiction, kind, name, state } }).whose,
      );
    expect(of('state', 'North Carolina')).toEqual([
      'The whole state government',
      'Part of the state government',
    ]);
    expect(of('state', 'District of Columbia', 'DC')).toEqual([
      'District of Columbia as a whole',
      'Part of District of Columbia',
    ]);
    expect(of('county', 'Wren County')).toEqual([
      'The whole county government',
      'Part of the county government',
    ]);
    expect(of('county', 'Wren Parish')).toEqual([
      'The whole parish government',
      'Part of the parish government',
    ]);
    expect(of('city', 'Wren city')).toEqual([
      'The whole city government',
      'Part of the city government',
    ]);
    expect(of('city', 'Wren town')).toEqual([
      'The whole town government',
      'Part of the town government',
    ]);
    expect(of('city', 'Wren village')).toEqual([
      'The whole village government',
      'Part of the village government',
    ]);
    expect(of('city', 'Wren borough')).toEqual([
      'The whole borough government',
      'Part of the borough government',
    ]);
    expect(of('township', 'Wren township')).toEqual([
      'The whole township government',
      'Part of the township government',
    ]);
    expect(of('school_district', 'Wren School District')).toEqual([
      'The whole school district',
      'Part of the school district',
    ]);
    expect(of('special_district', 'Wren Water District')).toEqual([
      'The whole district',
      'Part of the district',
    ]);
    expect(of('coop', 'Wren Electric')).toEqual([
      'The whole cooperative',
      'Part of the cooperative',
    ]);
    expect(of('party', 'Wren Party')).toEqual(['The whole party', 'Part of the party']);
    expect(of('city', 'Wren')).toEqual(['Wren as a whole', 'Part of Wren']);
  });

  it('starts with the word of the desk, and says what the row holds where its value does not', () => {
    const title = (point: Partial<ContactPointView>): string => rowOf(point).title;
    expect(title({})).toBe('Main office');
    expect(title({ desk: 'dispatch_non_emergency' })).toBe('Dispatch, not for emergencies');
    expect(title({ desk: 'a_desk_of_a_later_version' })).toBe('Office');
    // The number is the elections office's too: the row names both.
    expect(title({ desk: 'clerk', alsoElections: true })).toBe(
      "Clerk's office and elections office",
    );
    expect(title({ kind: 'hours', value: 'Monday 8:00 AM - 5:00 PM', alsoElections: true })).toBe(
      'Main office and elections office, hours',
    );
    expect(title({ kind: 'office_mailbox', value: 'clerk@wrentown.example', desk: 'clerk' })).toBe(
      "Clerk's office",
    );
    expect(
      title({
        kind: 'postal_address',
        value: 'PO Box 12, Wren, NC 27000',
        desk: 'mailing_address',
      }),
    ).toBe('Mailing address');
    expect(title({ kind: 'hours', value: 'Monday 8:00 AM - 5:00 PM' })).toBe('Main office, hours');
    const value = 'https://www.wrentown.example/page';
    expect(title({ kind: 'contact_page', value })).toBe('Main office, contact page');
    expect(title({ kind: 'meeting_link', value })).toBe('Main office, meetings');
    expect(title({ kind: 'social_account', value })).toBe('Main office, social account');
  });

  it('names its buttons with the desk and the value', () => {
    expect(rowOf({ desk: 'clerk' }).action).toMatchObject({
      label: 'Call',
      name: "Call Clerk's office, 336 555 2368",
      open: { target: { kind: 'phone' } },
    });
    expect(rowOf({ desk: 'utility_outage' }).action?.name).toBe('Call Outage line, 336 555 2368');
    expect(
      rowOf({ kind: 'office_mailbox', value: 'clerk@wrentown.example', desk: 'clerk' }).action,
    ).toMatchObject({
      label: 'Email',
      name: "Email Clerk's office, clerk@wrentown.example",
      open: { target: { kind: 'office_mailbox' } },
    });
    expect(
      rowOf({ kind: 'social_account', value: 'https://www.facebook.com/fixturewrentown' }),
    ).toMatchObject({
      lines: ['facebook.com'],
      action: {
        label: 'Open',
        name: 'Open Main office, social account, facebook.com, opens in your browser',
        open: { href: 'https://www.facebook.com/fixturewrentown' },
      },
    });
    expect(rowOf({ kind: 'postal_address', value: 'PO Box 12, Wren, NC 27000' }).action).toBeNull();
    expect(
      rowOf({ kind: 'hours', value: 'Monday 8:00 AM - 5:00 PM; Friday 8:00 AM - 12:00 PM' }),
    ).toMatchObject({
      lines: ['Monday 8:00 AM – 5:00 PM', 'Friday 8:00 AM – 12:00 PM'],
      action: null,
    });
  });

  it('says in words that a value read over a year ago may have changed', () => {
    expect(rowOf({ checkedOn: '2025-12-24' }).note).toBeNull();
    expect(rowOf({ checkedOn: '2025-12-23' }).note).toBe('May be out of date.');
  });

  it('names the source once where it is the same for all, and on each row where it is not', () => {
    const same = blockOf([{}, { value: '(336) 555-7001' }]);
    expect(same.source).toEqual({
      text: 'All from wrentown.example. Checked Dec 20.',
      url: POINT.sourceUrl,
    });
    expect(same.rows.map(({ source }) => source)).toEqual([null, null]);
    for (const other of [
      { value: '(336) 555-7001', checkedOn: '2026-12-01' },
      { value: '(336) 555-7001', sourceUrl: 'https://www.wrentown.example/clerk' },
    ]) {
      const mixed = blockOf([{}, other]);
      expect(mixed.source).toBeNull();
      expect(mixed.rows.every(({ source }) => source !== null)).toBe(true);
    }
    expect(rowOf({}).source).toEqual({
      text: 'wrentown.example. Checked Dec 20.',
      url: POINT.sourceUrl,
    });
    expect(rowOf({ checkedOn: '2025-12-31' }).source?.text).toBe(
      'wrentown.example. Checked Dec 31, 2025.',
    );
  });

  it("holds the government's contact page once", () => {
    const contactUrl = 'https://www.wrentown.example/contact';
    const alone = blockOf([], { contactUrl });
    expect(alone.rows).toMatchObject([
      {
        id: 'contact-page-1',
        title: 'Contact the town',
        lines: ['wrentown.example'],
        whose: 'The whole town government',
        action: { name: 'Open Contact the town, wrentown.example, opens in your browser' },
        source: null,
      },
    ]);
    const page = { kind: 'contact_page' as const };
    expect(
      blockOf([{ ...page, value: 'https://wrentown.example/contact/' }], { contactUrl }).rows,
    ).toHaveLength(1);
    expect(
      blockOf([{ ...page, value: 'https://www.wrentown.example/reach-us' }], { contactUrl }).rows,
    ).toHaveLength(2);
    expect(blockOf([], { contactUrl: 'http://www.wrentown.example/' }).rows).toEqual([]);
  });

  it('gives every row an id of its own', () => {
    const { rows } = blockOf(dataOf(fixtures.officeContactMany).office.contactPoints ?? [], {
      contactUrl: 'https://www.wrentown.example/contact',
    });
    expect(new Set(rows.map(({ id }) => id)).size).toBe(rows.length);
    expect(new Set(rows.map(({ key }) => key)).size).toBe(rows.length);
  });
});
