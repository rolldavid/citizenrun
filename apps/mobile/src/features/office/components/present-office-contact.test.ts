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
  officialRole: null,
  kind: 'phone',
  value: '(336) 555-2368',
  label: 'main office',
  sourceUrl: 'https://www.wrentown.example/contact',
  checkedOn: '2026-12-20',
  confirmation: 'confirmed',
};

function blockOf(
  points: readonly Partial<ContactPointView>[],
  over: Partial<OfficeReadyData['office']> = {},
): ContactBlock {
  const office = { ...TOWN, ...over, contactPoints: points.map((p) => ({ ...POINT, ...p })) };
  const block = presentContact({ office, contact: officeContactOf(office) }, t, ctx);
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

  it('says whose each one is', () => {
    const whose = (point: Partial<ContactPointView>, over = {}): string => rowOf(point, over).whose;
    expect(whose({})).toBe('The whole town government');
    expect(whose({ officialRole: 'Town clerk' })).toBe("Town clerk's office");
    expect(whose({ officialRole: 'Supervisor of elections' })).toBe(
      "Supervisor of elections' office",
    );
    expect(whose({ officialRole: "clerk's office" })).toBe("Clerk's office");
    expect(whose({ ownerKind: 'office' })).toBe('This office');
    const seated = { seats: 5, seatsKnown: true };
    expect(whose({ ownerKind: 'body' }, seated)).toBe('Shared by everyone who holds this office');
    expect(whose({ ownerKind: 'body' }, { seats: 1, seatsKnown: true })).toBe('This office');
    // One seat that only stands in for a number nobody knows is no single seat.
    expect(whose({ ownerKind: 'body' }, { seats: 1, seatsKnown: false })).toBe(
      'Shared by everyone who holds this office',
    );
  });

  it('names a government of every kind, by its own name where no plain word fits', () => {
    const of = (kind: (typeof TOWN)['jurisdiction']['kind'], name: string, state = 'NC'): string =>
      rowOf({}, { jurisdiction: { ...TOWN.jurisdiction, kind, name, state } }).whose;
    expect(of('state', 'North Carolina')).toBe('The whole state government');
    expect(of('state', 'District of Columbia', 'DC')).toBe('District of Columbia as a whole');
    expect(of('county', 'Wren County')).toBe('The whole county government');
    expect(of('county', 'Wren Parish')).toBe('The whole parish government');
    expect(of('city', 'Wren city')).toBe('The whole city government');
    expect(of('city', 'Wren village')).toBe('The whole village government');
    expect(of('city', 'Wren borough')).toBe('The whole borough government');
    expect(of('township', 'Wren township')).toBe('The whole township government');
    expect(of('school_district', 'Wren School District')).toBe('The whole school district');
    expect(of('special_district', 'Wren Water District')).toBe('The whole district');
    expect(of('coop', 'Wren Electric')).toBe('The whole cooperative');
    expect(of('party', 'Wren Party')).toBe('The whole party');
    expect(of('city', 'Wren')).toBe('Wren as a whole');
  });

  it('names its buttons in whole sentences', () => {
    expect(rowOf({ officialRole: 'Town clerk' }).action).toMatchObject({
      label: 'Call',
      name: "Call the town clerk's office, 336 555 2368",
      open: { target: { kind: 'phone' } },
    });
    expect(rowOf({ label: 'DMV desk' }).action?.name).toBe('Call the DMV desk, 336 555 2368');
    expect(
      rowOf({ kind: 'office_mailbox', value: 'clerk@wrentown.example', label: 'office mailbox' })
        .action,
    ).toMatchObject({
      label: 'Email',
      name: 'Email the office mailbox, clerk@wrentown.example',
      open: { target: { kind: 'office_mailbox' } },
    });
    expect(
      rowOf({
        kind: 'social_account',
        value: 'https://www.facebook.com/fixturewrentown',
        label: 'Facebook',
      }),
    ).toMatchObject({
      title: 'Facebook',
      lines: ['facebook.com'],
      action: {
        label: 'Open',
        name: 'Open Facebook, facebook.com, opens in your browser',
        open: { href: 'https://www.facebook.com/fixturewrentown' },
      },
    });
    expect(rowOf({ kind: 'postal_address', value: 'PO Box 12, Wren, NC 27000' }).action).toBeNull();
    expect(rowOf({ kind: 'hours', value: 'Mon-Thu 8-5; Fri 8-12' })).toMatchObject({
      lines: ['Mon-Thu 8 – 5', 'Fri 8 – 12'],
      action: null,
    });
  });

  it('says in words that a value has one source alone', () => {
    expect(rowOf({}).note).toBeNull();
    expect(rowOf({ confirmation: 'single_source' }).note).toBe('Not confirmed: one source only.');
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
    const page = { kind: 'contact_page' as const, label: 'contact page' };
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
