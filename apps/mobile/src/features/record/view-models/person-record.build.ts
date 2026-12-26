import { personStanding } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';

import { readApiFailure } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';

import type {
  PersonRecordPerson,
  PersonRecordReadyData,
  PersonRecordViewModel,
} from './person-record.types';
import type { RecordSectionModel } from './record-section.types';

/** True when a request was answered 404: no such page. */
export function answeredNotFound(error: unknown): boolean {
  const failure = readApiFailure(error);
  return failure.kind === 'api' && failure.status === 404;
}

/** Whether the person's Record shows at all: a page of their own, not retired, and the section sent. */
export function recordShownFor(person: PersonDetail): boolean {
  return !person.rosterOnly && person.retiredAt === null && person.record !== null;
}

/** An office title as data: of the office the person page names them by (D-1146), else null. */
export function personLine(person: PersonDetail, now: Date): string | null {
  return personStanding(person, now).office?.title ?? null;
}

export function personRecordPerson(person: PersonDetail, now: Date): PersonRecordPerson {
  return {
    id: person.id,
    name: person.name,
    slug: person.slug,
    photo: person.photo,
    line: personLine(person, now),
    termEnded: personStanding(person, now).status === 'term_ended',
    href: `/c/${person.slug}`,
  };
}

/**
 * SCR-c-slug-record from E-PPL-01's state (404 already read as notFound) and the section. A person
 * with no page, a retired person, Record switched off, or a section that answered 404 is this
 * screen's notFound.
 */
export function buildPersonRecord(input: {
  person: ViewState<PersonDetail> | { status: 'notFound' };
  section: RecordSectionModel;
  now: Date;
  bind: Omit<PersonRecordReadyData, 'person' | 'section'>;
}): PersonRecordViewModel {
  const { person, section } = input;
  if (person.status !== 'ready') {
    return person;
  }
  if (!recordShownFor(person.data) || section === null) {
    return { status: 'notFound' };
  }
  return {
    status: 'ready',
    data: { person: personRecordPerson(person.data, input.now), section, ...input.bind },
    refreshing: person.refreshing,
    stale: person.stale,
  };
}
