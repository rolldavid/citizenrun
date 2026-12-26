import { ApiError } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { noop } from '@/lib/view-models/__fixtures__/common';

import type { ShareMenuViewModel } from '../data/share';

import {
  answeredNotFound,
  buildPersonRecord,
  personLine,
  personRecordPerson,
  recordShownFor,
} from './person-record.build';
import { SENATE_SEAT, personDetail } from './record-fixture-builders';
import { recordDirected } from './record-section.fixtures';

vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const MENU: ShareMenuViewModel = {
  open: false,
  items: [],
  notice: null,
  onSelect: noop,
  onClose: noop,
};
const NOW = new Date('2026-08-01T12:00:00.000Z');
const BIND = { share: noop, shareMenu: MENU, publicPage: null, onRefresh: noop };
const DANA = personDetail();

function ready(person: PersonDetail) {
  return { status: 'ready' as const, data: person, refreshing: false, stale: false };
}

describe('buildPersonRecord', () => {
  it('is ready with the person row and the section', () => {
    const vm = buildPersonRecord({
      person: ready(DANA),
      section: recordDirected,
      now: NOW,
      bind: BIND,
    });
    expect(vm.status).toBe('ready');
    if (vm.status !== 'ready') return;
    expect(vm.data.section).toBe(recordDirected);
    expect(vm.data.person).toEqual({
      id: DANA.id,
      name: 'Dana Fixture',
      slug: 'dana-fixture',
      photo: null,
      line: SENATE_SEAT.office.title,
      termEnded: false,
      href: '/c/dana-fixture',
    });
  });

  it('is notFound for a null record', () => {
    const off = personDetail({ record: null });
    expect(recordShownFor(off)).toBe(false);
    expect(
      buildPersonRecord({ person: ready(off), section: recordDirected, now: NOW, bind: BIND }),
    ).toEqual({
      status: 'notFound',
    });
  });

  it('is notFound for a roster-only person', () => {
    const roster = personDetail({ rosterOnly: true });
    expect(recordShownFor(roster)).toBe(false);
    expect(
      buildPersonRecord({ person: ready(roster), section: recordDirected, now: NOW, bind: BIND }),
    ).toEqual({ status: 'notFound' });
  });

  it('is notFound for a retired person', () => {
    const retired = personDetail({ retiredAt: '2026-01-02T00:00:00.000Z' });
    expect(recordShownFor(retired)).toBe(false);
    expect(
      buildPersonRecord({ person: ready(retired), section: recordDirected, now: NOW, bind: BIND }),
    ).toEqual({ status: 'notFound' });
  });

  it('is notFound for a 404, of the person or of the section', () => {
    expect(answeredNotFound(new ApiError('not_found'))).toBe(true);
    expect(answeredNotFound(new ApiError('internal'))).toBe(false);
    expect(answeredNotFound(new TypeError('network'))).toBe(false);
    expect(
      buildPersonRecord({ person: { status: 'notFound' }, section: null, now: NOW, bind: BIND }),
    ).toEqual({ status: 'notFound' });
    expect(buildPersonRecord({ person: ready(DANA), section: null, now: NOW, bind: BIND })).toEqual(
      {
        status: 'notFound',
      },
    );
  });

  it('passes the person query state on', () => {
    expect(
      buildPersonRecord({ person: { status: 'loading' }, section: null, now: NOW, bind: BIND }),
    ).toEqual({ status: 'loading' });
    const stale = buildPersonRecord({
      person: { ...ready(DANA), stale: true, refreshing: true },
      section: recordDirected,
      now: NOW,
      bind: BIND,
    });
    expect(stale).toMatchObject({ status: 'ready', stale: true, refreshing: true });
  });
});

describe('the person row', () => {
  const AFTER = new Date('2027-02-01T12:00:00.000Z');
  const candidacy = (
    title: string,
    over: Partial<PersonDetail['candidacies'][number]> = {},
  ): PersonDetail['candidacies'][number] => ({
    id: '01890000-0000-7000-8000-0000000000e1',
    person: DANA,
    office: { ...SENATE_SEAT.office, title },
    electionId: '01890000-0000-7000-8000-0000000000e2',
    electionDate: '2026-11-03',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: DANA.partyLabel,
    status: 'filed',
    statusHistory: [],
    filedOn: null,
    sourceUrl: null,
    campaignLinks: [],
    resultOnFile: false,
    ...over,
  });

  it('the line is the office the person page names: the race now, else the seat, else the last race', () => {
    const later = candidacy('Fixture Governor', {
      status: 'committee_registered',
      electionDate: '2030-11-05',
    });
    const races = [later, candidacy('Fixture Mayor')];
    expect(personLine(personDetail({ candidacies: races }), NOW)).toBe('Fixture Mayor');
    expect(personLine(personDetail({ candidacies: races }), AFTER)).toBe(SENATE_SEAT.office.title);
    expect(personLine(personDetail({ seats: [], candidacies: races }), AFTER)).toBe(
      'Fixture Governor',
    );
    expect(personLine(DANA, NOW)).toBe(SENATE_SEAT.office.title);
    const past = personDetail({ seats: [{ ...SENATE_SEAT, current: false }] });
    expect(personLine(past, NOW)).toBeNull();
  });

  it('the mark stands only beside the office of a seat whose term ended (D-1111)', () => {
    const ended = { ...SENATE_SEAT, termEndedOn: '2027-01-04' };
    const marked = (person: Partial<PersonDetail>, now = NOW) =>
      personRecordPerson(personDetail(person), now).termEnded;
    expect(marked({ seats: [SENATE_SEAT] })).toBe(false);
    expect(marked({ seats: [ended] })).toBe(true);
    // The line is a race's office, or there is no line: nothing to mark.
    const running = { seats: [ended], candidacies: [candidacy('Fixture Mayor')] };
    expect(marked(running)).toBe(false);
    // After that race the line is the seat's again.
    expect(marked(running, AFTER)).toBe(true);
    expect(marked({ seats: [{ ...ended, current: false }] })).toBe(false);
  });

  it('the photo passes through', () => {
    const photo = {
      kind: 'image' as const,
      key: 'fixture/photo',
      url: 'https://media.example/fixture.jpg',
      width: 160,
      height: 160,
      blurhash: null,
      thumb: null,
      poster: null,
      durationMs: null,
    };
    expect(personRecordPerson(personDetail({ photo }), NOW).photo).toBe(photo);
    expect(personRecordPerson(DANA, NOW).photo).toBeNull();
  });
});
