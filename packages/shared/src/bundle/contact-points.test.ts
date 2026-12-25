import { describe, expect, it } from 'vitest';
import {
  BContactPointSchema,
  contactBodyKey,
  contactPointKey,
  contactPointProblem,
  contactPointSet,
  contactTakedownKey,
} from './contact-points.ts';
import type { BContactPoint, ContactPointProblem, ContactUnit } from './contact-points.ts';
import { SHARED_HOSTS } from './contact-links.ts';
import { RULES, TOWN, UNIT_KEY as UNIT, point, unitOf } from './contact-rows.fixtures.ts';
import { unitCore } from './contact-words.ts';

const parses = (row: unknown): boolean => BContactPointSchema.safeParse(row).success;

describe('B-contact_points', () => {
  it('takes each kind for a unit, a body and an office', () => {
    const rows = [
      point(),
      point({ kind: 'postal_address', value: 'PO Box 12, Fixture, NC 27000' }),
      point({ kind: 'office_mailbox', value: 'clerk@town.example.test' }),
      point({ kind: 'hours', value: 'Monday - Friday 8:00 a.m. - 5:00 p.m.' }),
      point({ kind: 'social_account', value: 'https://www.facebook.com/fixturetown' }),
      point({ kind: 'meeting_link', value: 'https://town.example.test/agendas' }),
      point({ kind: 'contact_page', value: 'https://town.example.test/contact' }),
      point({ owner_kind: 'body', owner_key: contactBodyKey(UNIT, 'council-member') }),
      point({ owner_kind: 'office', owner_key: 'fixture-town-mayor', official_role: 'Mayor' }),
    ];
    for (const row of rows) {
      expect(BContactPointSchema.parse(row)).toEqual(row);
      expect(contactPointProblem(row, TOWN, RULES), row.kind).toBeNull();
    }
  });

  it('needs neither a role nor a recipient', () => {
    const { official_role, recipient_title, ...rest } = point();
    expect([official_role, recipient_title]).toEqual([null, null]);
    expect(BContactPointSchema.parse(rest)).toEqual(point());
  });

  it('never takes a person, a held row, or a row without its proof', () => {
    expect(parses({ ...point(), owner_kind: 'person' })).toBe(false);
    expect(parses({ ...point(), confirmation: 'held' })).toBe(false);
    for (const field of ['source_id', 'source_url', 'quote', 'checked_at', 'label', 'value']) {
      expect(parses({ ...point(), [field]: null }), field).toBe(false);
      expect(parses({ ...point(), [field]: '' }), field).toBe(false);
    }
    expect(parses({ ...point(), source_url: 'http://town.example.test/' })).toBe(false);
    expect(parses({ ...point(), checked_at: '2026-02-30' })).toBe(false);
    expect(parses({ ...point(), checked_at: '2026-12-20T00:00:00.000Z' })).toBe(false);
    expect(parses({ ...point(), person_name: 'x' })).toBe(false);
    expect(parses(point({ owner_kind: 'body', owner_key: UNIT }))).toBe(false);
    expect(parses(point({ owner_key: `${UNIT}|council-member` }))).toBe(false);
    expect(parses(point({ source_url: 'HTTPS://town.example.test/' }))).toBe(false);
    expect(parses(point({ source_url: 'https://town.example.test/?to=a%40b.example' }))).toBe(
      false,
    );
    expect(parses(point({ label: 'half \ud800 pair' }))).toBe(false);
  });

  it('is keyed by owner, kind and value: not by the label or by how the value is written', () => {
    const key = contactPointKey(point());
    expect(key).toMatch(/^unit\|census:123456\|phone\|[0-9a-f]{32}$/);
    expect(contactPointKey(point({ label: 'water office' }))).toBe(key);
    expect(contactPointKey(point({ value: '336.555.2368' }))).toBe(key);
    expect(contactPointKey(point({ value: '(336) 555-2369' }))).not.toBe(key);
    expect(contactPointKey(point({ owner_key: 'census:654321' }))).not.toBe(key);
    const address = (value: string): string =>
      contactPointKey(point({ kind: 'postal_address', value }));
    expect(address('12 Main St., Fixture')).toBe(address('12 MAIN ST FIXTURE'));
    const page = (value: string): string => contactPointKey(point({ kind: 'contact_page', value }));
    expect(page('https://Town.example.test/a/')).toBe(page('https://town.example.test/a'));
    expect(page('https://town.example.test/A')).not.toBe(page('https://town.example.test/a'));
    expect(parses({ ...point(), source_key: 'unit|census:123456|phone|0' })).toBe(false);
  });
});

describe('why a contact point is refused', () => {
  const cases: [string, Partial<BContactPoint>, ContactPointProblem][] = [
    ['a number that is none', { value: '911' }, 'phone_not_valid'],
    ['a number that bills the caller', { value: '(900) 555-2368' }, 'phone_not_valid'],
    ['a cell phone by its label', { label: 'cell phone' }, 'home_line'],
    ['a home phone by its quote', { quote: 'Home phone 336-555-2368' }, 'home_line'],
    ['a person', { label: 'Roe, Jane' }, 'words_not_official'],
    ['an address in the label', { label: '12 Main Street' }, 'contact_in_text'],
    ['a number in the role', { official_role: 'Clerk 336-555-7000' }, 'contact_in_text'],
    ['a campaign', { label: 'campaign office' }, 'campaign'],
    ['no mailbox', { kind: 'office_mailbox', value: 'clerk at town' }, 'mailbox_not_valid'],
    [
      'another host',
      { kind: 'office_mailbox', value: 'clerk@law.example.test' },
      'host_not_official',
    ],
    ['another word', { kind: 'office_mailbox', value: 'roe@fixture.gov' }, 'words_not_official'],
    [
      'no safe link',
      { kind: 'contact_page', value: 'http://town.example.test/' },
      'link_not_valid',
    ],
    [
      'a link elsewhere',
      { kind: 'contact_page', value: 'https://a.example.test/' },
      'host_not_official',
    ],
    ['a number in the hours', { kind: 'hours', value: 'Call 336-555-7000' }, 'hours_not_plain'],
    [
      'a name in an address',
      { kind: 'postal_address', value: 'Roe, PO Box 12, Fixture' },
      'address_not_plain',
    ],
    ['a rural box', { kind: 'postal_address', value: 'RR 2 Box 14, Fixture' }, 'home_street'],
    ['a day to come', { checked_at: '2027-01-16' }, 'day_not_past'],
  ];
  it.each(cases)('%s', (_name, change, problem) => {
    expect(contactPointProblem(point(change), TOWN, RULES)).toBe(problem);
  });

  it('is free mail at a provider, whatever the website on file is', () => {
    const [host] = [...SHARED_HOSTS];
    const unit = unitOf({ website: `https://${String(host)}/fixture` });
    const row = point({ kind: 'office_mailbox', value: `clerk@${String(host)}` });
    expect(contactPointProblem(row, unit, RULES)).toBe('free_mailbox');
  });

  it('reads a row back from the table without its quote and its recipient', () => {
    const back = (change: Partial<BContactPoint>, unit: ContactUnit = TOWN) =>
      contactPointProblem({ ...point(change), quote: null, recipient_title: null }, unit, RULES);
    expect(back({ label: 'Robert Byrd Annex' })).toBeNull();
    expect(back({ label: 'office of Jane Roe' })).toBe('words_not_official');
    const street = { kind: 'postal_address', value: '12 Main St, Fixture, NC 27000' } as const;
    expect(back(street, unitOf({ website: null }))).toBeNull();
    expect(back({ ...street, label: 'home address' })).toBe('home_line');
  });
});

describe('the own part of a unit’s name', () => {
  it.each([
    ['Town of Fixture', 'fixture'],
    ['Fixture Oak County', 'fixture oak'],
    ['Fixture Fire Protection District No 3', 'fixture'],
    ['City of Council Bluffs', 'council bluffs'],
    ['Fixture Independent School District', 'fixture'],
    ['Water District 3', ''],
  ])('%s', (name, core) => {
    expect(unitCore(name).join(' ')).toBe(core);
  });
});

describe('the key of a takedown', () => {
  it('is the same for one value whoever in the unit it is given to', () => {
    const key = contactTakedownKey(UNIT, point());
    expect(key).toMatch(/^census:123456\|phone\|[0-9a-f]{32}$/);
    const body = point({ owner_kind: 'body', owner_key: contactBodyKey(UNIT, 'council-member') });
    const office = point({ owner_kind: 'office', owner_key: 'fixture-town-mayor' });
    expect([body, office].map((row) => contactTakedownKey(UNIT, row))).toEqual([key, key]);
    expect(contactTakedownKey(UNIT, point({ value: '(336) 555-7000' }))).not.toBe(key);
    expect(contactTakedownKey('census:654321', point())).not.toBe(key);
  });
});

describe('the contact points of a file together', () => {
  const small = unitOf({ key: 'census:654321', name: 'Fixture Oak Township', website: null });
  const street = (change: Partial<BContactPoint> = {}): BContactPoint =>
    point({ kind: 'postal_address', value: '12 Main St, Fixture, NC 27000', ...change });

  function problems(
    rows: readonly [BContactPoint, ContactUnit][],
  ): Record<number, ContactPointProblem> {
    const set = contactPointSet<number>(RULES);
    rows.forEach(([row, unit], at) => {
      set.add(at, row, unit);
    });
    return Object.fromEntries(set.problems().map(({ ref, problem }) => [ref, problem]));
  }

  it('refuses a street two units use, and not one a unit and its own office use', () => {
    const office = street({ owner_kind: 'office', owner_key: 'fixture-town-mayor' });
    expect(
      problems([
        [street(), TOWN],
        [office, TOWN],
      ]),
    ).toEqual({});
    const other = street({
      owner_key: small.key,
      recipient_title: 'Town manager',
      value: '12 MAIN STREET, Suite 4, Fixture NC',
    });
    const box = { value: 'PO Box 12, Fixture' };
    const elsewhere = { value: '12 Main St, Raleigh, NC 27601', owner_key: small.key };
    expect(
      problems([
        [street(), TOWN],
        [other, small],
        [street(box), TOWN],
        [street({ ...box, owner_key: small.key }), small],
        [street({ ...elsewhere, recipient_title: 'Town manager' }), small],
      ]),
    ).toEqual({ 0: 'shared_street', 1: 'shared_street' });
  });

  it('counts a refused row’s street, and keeps the row’s own reason', () => {
    expect(
      problems([
        [street({ label: 'Jane Roe' }), TOWN],
        [street({ owner_key: small.key, recipient_title: 'Town manager' }), small],
      ]),
    ).toEqual({ 0: 'words_not_official', 1: 'shared_street' });
  });

  it('refuses a street of a unit without a website unless it goes to an office', () => {
    const of = (recipient_title: string | null): [BContactPoint, ContactUnit][] => [
      [street({ owner_key: small.key, recipient_title }), small],
    ];
    expect(problems(of(null))).toEqual({ 0: 'home_street' });
    expect(problems(of('TOWNSHIP CLERK'))).toEqual({ 0: 'home_street' });
    expect(problems(of('Township manager'))).toEqual({});
    expect(problems([[street({ recipient_title: 'Mayor' }), TOWN]])).toEqual({});
  });

  it('refuses the second row of one key', () => {
    expect(
      problems([
        [point(), TOWN],
        [point({ value: '336 555 2368', label: 'cell phone' }), TOWN],
        [point({ label: 'water office' }), TOWN],
      ]),
    ).toEqual({ 1: 'home_line', 2: 'repeated' });
  });
});
