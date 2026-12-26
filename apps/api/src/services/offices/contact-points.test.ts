import { CONTACT_KINDS, CONTACT_OWNER_KINDS, CONTACT_POINTS_MAX } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { contactPointViews } from './contact-points.ts';
import type { ContactPointRow } from './contact-points.ts';

const PHONE: ContactPointRow = {
  ownerKind: 'unit',
  kind: 'phone',
  value: '(336) 555-2368',
  desk: 'main_office',
  sourceUrl: 'https://unit.example.test/',
  checkedOn: '2026-12-20',
};

/** The views of rows whose value the elections office does not share. */
const plain = (rows: readonly ContactPointRow[]) =>
  rows.map((row) => ({ ...row, alsoElections: false }));

describe('the contact points of an office', () => {
  it('show a value once, under its nearest owner', () => {
    const own: ContactPointRow = { ...PHONE, ownerKind: 'office', desk: 'council_office' };
    const mailbox: ContactPointRow = {
      ...PHONE,
      kind: 'office_mailbox',
      value: 'Clerk@unit.example.test',
    };
    expect(
      contactPointViews([own, PHONE, mailbox, { ...mailbox, value: 'clerk@unit.example.test' }]),
    ).toEqual(plain([own, mailbox]));
  });

  it('leave out a link or a source that is not a safe https address', () => {
    const page: ContactPointRow = {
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
    ).toEqual(plain([page]));
  });

  it('leave out one whose address holds personal data, and never name the elections office by it', () => {
    const held = { ...PHONE, sourceUrl: 'https://unit.example.test/?by=dale%40alder.example' };
    expect(contactPointViews([PHONE, { ...held, desk: 'elections' }])).toEqual(plain([PHONE]));
    // Held back at the nearest desk, it stands under the next one that has it.
    const elections = { ...PHONE, desk: 'elections' };
    expect(contactPointViews([held, elections])).toEqual(plain([elections]));
  });

  /** Phones of the desks, one each, with a number of their own. */
  const phones = (desks: readonly string[], from = 3000): ContactPointRow[] =>
    desks.map((desk, at) => ({ ...PHONE, desk, value: `(336) 555-${String(from + at)}` }));
  /** Five rows of every kind of every owner: more than an answer carries. */
  const everything = (desk: string): ContactPointRow[] =>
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
    expect(contactPointViews(rows)).toEqual(plain(rows.slice(0, CONTACT_POINTS_MAX)));
  });

  it('keep the elections desk of a kind that has more desks than are shown', () => {
    const first = ['main_office', 'treasurer', 'clerk', 'assessor'];
    const rows = phones([...first, 'finance', 'elections']);
    expect(contactPointViews(rows).map((row) => row.desk)).toEqual([...first, 'elections']);
    const early = phones(['main_office', 'clerk', 'elections', 'finance', 'roads', 'water']);
    expect(contactPointViews(early)).toEqual(plain(early.slice(0, 5)));
  });

  it('name the elections office with the desk whose number it shares, once', () => {
    const shared = (desk: string) => {
      const rows = phones([desk, 'treasurer', 'assessor', 'finance', 'roads', 'water']);
      const elections = { ...PHONE, desk: 'elections', value: '(336) 555-3000' };
      return contactPointViews([...rows, elections]);
    };
    for (const desk of ['main_office', 'clerk']) {
      const views = shared(desk);
      expect(
        views.map((view) => [view.desk, view.alsoElections]),
        desk,
      ).toEqual([
        [desk, true],
        ['treasurer', false],
        ['assessor', false],
        ['finance', false],
        ['roads', false],
      ]);
    }
    // The entry that names both is kept like the elections desk's own.
    const late = phones(['main_office', 'treasurer', 'assessor', 'finance', 'roads', 'clerk']);
    const elections = { ...PHONE, desk: 'elections', value: '(336) 555-3005' };
    expect(contactPointViews([...late, elections]).at(-1)).toMatchObject({
      desk: 'clerk',
      alsoElections: true,
    });
    // Another desk with the same number adds no name.
    const [first] = contactPointViews([PHONE, { ...PHONE, desk: 'finance' }]);
    expect(first).toMatchObject({ desk: 'main_office', alsoElections: false });
  });

  it('keep it when the whole list is cut', () => {
    const last: ContactPointRow = { ...PHONE, ownerKind: 'office', desk: 'elections' };
    const rows = [...everything('main_office').slice(0, 40), last];
    const views = contactPointViews(rows);
    expect(views).toHaveLength(CONTACT_POINTS_MAX);
    expect(views.at(-1)?.desk).toBe('elections');
    expect(views.slice(0, -1)).toEqual(plain(rows.slice(0, CONTACT_POINTS_MAX - 1)));
  });
});
