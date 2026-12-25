import { CONTACT_POINTS_MAX } from '@citizenrun/shared';
import type { ContactPointView } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { contactPointViews } from './contact-points.ts';

const PHONE: ContactPointView = {
  ownerKind: 'unit',
  officialRole: null,
  kind: 'phone',
  value: '(336) 555-2368',
  label: 'main office',
  sourceUrl: 'https://unit.example.test/',
  checkedOn: '2026-12-20',
  confirmation: 'confirmed',
};

describe('the contact points of an office', () => {
  it('show a value once, under its nearest owner', () => {
    const own: ContactPointView = { ...PHONE, ownerKind: 'office', label: 'council office' };
    const mailbox: ContactPointView = {
      ...PHONE,
      kind: 'office_mailbox',
      value: 'Clerk@unit.example.test',
    };
    expect(
      contactPointViews([own, PHONE, mailbox, { ...mailbox, value: 'clerk@unit.example.test' }]),
    ).toEqual([own, mailbox]);
  });

  it('leave out a link or a source that is not a safe https address', () => {
    const page: ContactPointView = {
      ...PHONE,
      kind: 'contact_page',
      value: 'https://unit.example.test/contact',
    };
    expect(
      contactPointViews([
        page,
        { ...page, value: 'http://unit.example.test/contact' },
        { ...page, value: 'https://clerk@unit.example.test/contact' },
        { ...PHONE, sourceUrl: 'ftp://unit.example.test/' },
      ]),
    ).toEqual([page]);
  });

  it('are a bounded number, the nearest kept', () => {
    const rows = Array.from({ length: CONTACT_POINTS_MAX + 5 }, (_, at) => ({
      ...PHONE,
      value: `(336) 555-${String(3000 + at)}`,
    }));
    expect(contactPointViews(rows)).toEqual(rows.slice(0, CONTACT_POINTS_MAX));
  });
});
