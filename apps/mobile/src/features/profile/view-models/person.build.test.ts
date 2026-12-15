import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import type { PersonDetail } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { RecordSectionModel } from '@/features/record';

import { buildPerson, recordSectionInput } from './person.build';
import { personOfficeholder } from './person.fixtures';

function fixturePerson(): PersonDetail {
  if (personOfficeholder.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return personOfficeholder.data.person;
}

const CAROL = fixturePerson();
const noop = (): void => undefined;

function build(over: Partial<PersonDetail>, seatPartisan: boolean | null) {
  return buildPerson({
    person: { ...CAROL, ...over },
    seatPartisan,
    openExternal: noop,
    onRefresh: noop,
  });
}

describe('buildPerson', () => {
  it('party only in a partisan office', () => {
    expect(build({ party: 'democratic' }, true).showParty).toBe(true);
    expect(build({ party: 'democratic' }, false).showParty).toBe(false);
    // The office's answer has not arrived, or never will.
    expect(build({ party: 'democratic' }, null).showParty).toBe(false);
    expect(build({ party: null }, true).showParty).toBe(false);
  });

  it('links', () => {
    const openExternal = vi.fn();
    const built = buildPerson({
      person: { ...CAROL, website: 'https://carolwynn.example', donateUrl: null },
      seatPartisan: true,
      openExternal,
      onRefresh: noop,
    });
    expect(built.links.donate).toBeNull();
    expect(built.links.volunteer).toBeNull();
    expect(openExternal).not.toHaveBeenCalled();
    built.links.website?.();
    expect(openExternal.mock.calls).toEqual([['https://carolwynn.example']]);

    expect(build({ website: null }, true).links.website).toBeNull();
  });

  it('the campaign links open their own pages when they are sent', () => {
    const openExternal = vi.fn();
    const built = buildPerson({
      person: {
        ...CAROL,
        donateUrl: 'https://carolwynn.example/give',
        volunteerUrl: 'https://carolwynn.example/help',
      },
      seatPartisan: true,
      openExternal,
      onRefresh: noop,
    });
    built.links.donate?.();
    built.links.volunteer?.();
    expect(openExternal.mock.calls).toEqual([
      ['https://carolwynn.example/give'],
      ['https://carolwynn.example/help'],
    ]);
  });

  it('seats link to their office pages in the order sent', () => {
    const built = build({}, true);
    expect(built.seats.map((each) => each.seat)).toEqual(CAROL.seats);
    expect(built.seats.map((each) => each.officeHref)).toEqual([
      '/office/county-treasurer-wren',
      '/office/deputy-treasurer-wren',
    ]);
    // A past seat sent first stays first: the order is the response's, never this page's.
    const [current, past] = CAROL.seats;
    if (current === undefined || past === undefined) {
      throw new Error('the fixture has two seats');
    }
    expect(build({ seats: [past, current] }, true).seats.map((each) => each.officeHref)).toEqual([
      '/office/deputy-treasurer-wren',
      '/office/county-treasurer-wren',
    ]);
  });

  it('no follow yet', () => {
    expect(build({}, true).onToggleFollow).toBeNull();
    expect(
      build({ viewer: { ...CAROL.viewer, following: true } }, false).onToggleFollow,
    ).toBeNull();
  });

  it('refresh is the one given', () => {
    const onRefresh = vi.fn();
    const built = buildPerson({
      person: CAROL,
      seatPartisan: null,
      openExternal: noop,
      onRefresh,
    });
    built.onRefresh();
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  describe('the Record block', () => {
    const SHOWN: PersonDetail['record'] = {
      coverage: 'covered',
      countedVotes: 40,
      topicsWithCounts: 1,
    };
    const SECTION: RecordSectionModel = { status: 'loading' };

    function withRecord(over: Partial<PersonDetail>, help: object | null = null) {
      return buildPerson({
        person: { ...CAROL, record: SHOWN, ...over },
        seatPartisan: true,
        openExternal: noop,
        onRefresh: noop,
        help,
        recordSection: SECTION,
      });
    }

    it('record is null when the person has none', () => {
      expect(withRecord({ record: null }).record).toBeNull();
      expect(recordSectionInput({ ...CAROL, record: null }, null).shown).toBe(false);
    });

    it('a retired person has no record block', () => {
      expect(withRecord({ retiredAt: '2026-01-02T00:00:00.000Z' }).record).toBeNull();
      expect(
        recordSectionInput({ ...CAROL, record: SHOWN, retiredAt: '2026-01-02T00:00:00.000Z' }, null)
          .shown,
      ).toBe(false);
    });

    it('a roster-only person has none', () => {
      expect(withRecord({ rosterOnly: true }).record).toBeNull();
      expect(recordSectionInput({ ...CAROL, record: SHOWN, rosterOnly: true }, null).shown).toBe(
        false,
      );
    });

    it('soliciting gives the entry row', () => {
      const help = { available: true, offered: false };
      const built = withRecord({}, help);
      expect(built.soliciting).toBe(true);
      expect(built.record).toEqual({ href: '/c/carol-wynn/record', section: null });
      // The section is not asked for while the entry row stands.
      expect(recordSectionInput({ ...CAROL, record: SHOWN }, help).shown).toBe(false);
    });

    it('not soliciting gives the section', () => {
      const built = withRecord({});
      expect(built.soliciting).toBe(false);
      expect(built.record).toEqual({ href: '/c/carol-wynn/record', section: { model: SECTION } });
      const owner = { ...CAROL, record: SHOWN, viewer: { ...CAROL.viewer, isOwner: true } };
      expect(recordSectionInput(owner, null)).toEqual({
        personId: CAROL.id,
        slug: 'carol-wynn',
        personName: 'Carol Wynn',
        shown: true,
        focus: null,
        isOwner: true,
      });
      expect(recordSectionInput({ ...CAROL, record: SHOWN }, null).isOwner).toBe(false);
    });

    it("with no section given, the page reads the person's own", () => {
      const owner = { ...CAROL, record: SHOWN, viewer: { ...CAROL.viewer, isOwner: true } };
      const built = buildPerson({
        person: owner,
        seatPartisan: true,
        openExternal: noop,
        onRefresh: noop,
      });
      expect(built.record).toEqual({
        href: '/c/carol-wynn/record',
        section: {
          person: {
            personId: CAROL.id,
            slug: 'carol-wynn',
            personName: 'Carol Wynn',
            isOwner: true,
          },
        },
      });
    });

    it('nothing is asked for before the person is known', () => {
      expect(recordSectionInput(undefined, null)).toEqual({
        personId: null,
        slug: '',
        personName: '',
        shown: false,
        focus: null,
        isOwner: false,
      });
    });
  });
});

describe('seat district', () => {
  it('uses the first current office and keeps the main page independent from the district', () => {
    const office = fixtureOfficeSummary({
      outline: { svg: 'M0 0 L1000 0 L1000 1000 Z', bbox: [0, 0, 20000, 20000] },
    });
    const open = vi.fn();
    const input = { person: CAROL, seatPartisan: null, openExternal: noop, onRefresh: noop };
    const seatMap = { office, meta: null, open };
    expect(buildPerson(input).where).toBeNull();
    expect(buildPerson({ ...input, person: { ...CAROL, seats: [] }, seatMap }).where).toBeNull();
    expect(buildPerson({ ...input, seatMap: { ...seatMap, office: null } }).where).toEqual({
      status: 'loading',
    });
    const where = buildPerson({ ...input, seatMap }).where;
    if (where?.status !== 'ready') throw new Error('Expected seat district');
    expect(where.map.district).toEqual(office.district);
    where.map.onOpen?.();
    expect(open).toHaveBeenCalledWith(office.slug);
  });
});
