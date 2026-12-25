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
const BIND = { share: noop, shareMenu: MENU, publicPage: null, onRefresh: noop };
const DANA = personDetail();

function ready(person: PersonDetail) {
  return { status: 'ready' as const, data: person, refreshing: false, stale: false };
}

describe('buildPersonRecord', () => {
  it('is ready with the person row and the section', () => {
    const vm = buildPersonRecord({ person: ready(DANA), section: recordDirected, bind: BIND });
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
    expect(buildPersonRecord({ person: ready(off), section: recordDirected, bind: BIND })).toEqual({
      status: 'notFound',
    });
  });

  it('is notFound for a roster-only person', () => {
    const roster = personDetail({ rosterOnly: true });
    expect(recordShownFor(roster)).toBe(false);
    expect(
      buildPersonRecord({ person: ready(roster), section: recordDirected, bind: BIND }),
    ).toEqual({ status: 'notFound' });
  });

  it('is notFound for a retired person', () => {
    const retired = personDetail({ retiredAt: '2026-01-02T00:00:00.000Z' });
    expect(recordShownFor(retired)).toBe(false);
    expect(
      buildPersonRecord({ person: ready(retired), section: recordDirected, bind: BIND }),
    ).toEqual({ status: 'notFound' });
  });

  it('is notFound for a 404, of the person or of the section', () => {
    expect(answeredNotFound(new ApiError('not_found'))).toBe(true);
    expect(answeredNotFound(new ApiError('internal'))).toBe(false);
    expect(answeredNotFound(new TypeError('network'))).toBe(false);
    expect(
      buildPersonRecord({ person: { status: 'notFound' }, section: null, bind: BIND }),
    ).toEqual({ status: 'notFound' });
    expect(buildPersonRecord({ person: ready(DANA), section: null, bind: BIND })).toEqual({
      status: 'notFound',
    });
  });

  it('passes the person query state on', () => {
    expect(buildPersonRecord({ person: { status: 'loading' }, section: null, bind: BIND })).toEqual(
      { status: 'loading' },
    );
    const stale = buildPersonRecord({
      person: { ...ready(DANA), stale: true, refreshing: true },
      section: recordDirected,
      bind: BIND,
    });
    expect(stale).toMatchObject({ status: 'ready', stale: true, refreshing: true });
  });
});

describe('the person row', () => {
  const candidacy = (title: string): PersonDetail['candidacies'][number] => ({
    id: '01890000-0000-7000-8000-0000000000e1',
    person: DANA,
    office: { ...SENATE_SEAT.office, title },
    electionId: '01890000-0000-7000-8000-0000000000e2',
    electionDate: '2026-11-03',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: DANA.partyLabel,
    status: 'withdrawn',
    statusHistory: [],
    filedOn: null,
    sourceUrl: null,
    campaignLinks: [],
  });

  it("the line is the newest candidacy's office title, else the current seat's, else null", () => {
    expect(
      personLine(
        personDetail({ candidacies: [candidacy('Fixture Governor'), candidacy('Other')] }),
      ),
    ).toBe('Fixture Governor');
    expect(personLine(DANA)).toBe(SENATE_SEAT.office.title);
    expect(personLine(personDetail({ seats: [{ ...SENATE_SEAT, current: false }] }))).toBeNull();
  });

  it('the mark stands only beside the office of a seat whose term ended (D-1111)', () => {
    const ended = { ...SENATE_SEAT, termEndedOn: '2027-01-04' };
    expect(personRecordPerson(personDetail({ seats: [SENATE_SEAT] })).termEnded).toBe(false);
    expect(personRecordPerson(personDetail({ seats: [ended] })).termEnded).toBe(true);
    // The line is a candidacy's office, or there is no line: nothing to mark.
    expect(
      personRecordPerson(
        personDetail({ seats: [ended], candidacies: [candidacy('Fixture Mayor')] }),
      ).termEnded,
    ).toBe(false);
    expect(
      personRecordPerson(personDetail({ seats: [{ ...ended, current: false }] })).termEnded,
    ).toBe(false);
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
    expect(personRecordPerson(personDetail({ photo })).photo).toBe(photo);
    expect(personRecordPerson(DANA).photo).toBeNull();
  });
});
