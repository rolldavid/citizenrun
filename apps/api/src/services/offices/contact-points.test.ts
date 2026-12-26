import { CONTACT_KINDS, CONTACT_OWNER_KINDS, CONTACT_POINTS_MAX } from '@citizenrun/shared';
import type { ContactPointView } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { contactPointViews } from './contact-points.ts';

const PHONE: ContactPointView = {
  ownerKind: 'unit',
  kind: 'phone',
  value: '(336) 555-2368',
  desk: 'main_office',
  sourceUrl: 'https://unit.example.test/',
  checkedOn: '2026-12-20',
};

describe('the contact points of an office', () => {
  it('show a value once, under its nearest owner', () => {
    const own: ContactPointView = { ...PHONE, ownerKind: 'office', desk: 'council_office' };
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

  /** Phones of the desks, one each, with a number of their own. */
  const phones = (desks: readonly string[], from = 3000): ContactPointView[] =>
    desks.map((desk, at) => ({ ...PHONE, desk, value: `(336) 555-${String(from + at)}` }));
  /** Five rows of every kind of every owner: more than an answer carries. */
  const everything = (desk: string): ContactPointView[] =>
    CONTACT_OWNER_KINDS.flatMap((ownerKind) =>
      CONTACT_KINDS.flatMap((kind) =>
        Array.from({ length: 5 }, (_, at) => ({
          ...PHONE,
          ownerKind,
          kind,
          desk,
          value: `https://unit.example.test/${ownerKind}/${kind}/${String(at)}`,
        })),
      ),
    );

  it('are a bounded number, the nearest kept', () => {
    const rows = everything('main_office');
    expect(contactPointViews(rows)).toEqual(rows.slice(0, CONTACT_POINTS_MAX));
  });

  it('keep the elections desk of a kind that has more desks than are shown', () => {
    const first = ['main_office', 'treasurer', 'clerk', 'assessor'];
    const rows = phones([...first, 'finance', 'elections']);
    expect(contactPointViews(rows).map((row) => row.desk)).toEqual([...first, 'elections']);
    const early = phones(['main_office', 'clerk', 'elections', 'finance', 'roads', 'water']);
    expect(contactPointViews(early)).toEqual(early.slice(0, 5));
  });

  it('keep it when the whole list is cut', () => {
    const last: ContactPointView = { ...PHONE, ownerKind: 'office', desk: 'elections' };
    const rows = [...everything('main_office').slice(0, 40), last];
    const views = contactPointViews(rows);
    expect(views).toHaveLength(CONTACT_POINTS_MAX);
    expect(views.at(-1)?.desk).toBe('elections');
    expect(views.slice(0, -1)).toEqual(rows.slice(0, CONTACT_POINTS_MAX - 1));
  });
});
