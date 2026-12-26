import { personStanding } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';

import { readApiFailure } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';

import type { FundingSectionModel } from './funding-section.types';
import type {
  PersonFundingPerson,
  PersonFundingReadyData,
  PersonFundingViewModel,
} from './person-funding.types';

/** True when a request was answered 404: no such page. */
export function answeredNotFound(error: unknown): boolean {
  const failure = readApiFailure(error);
  return failure.kind === 'api' && failure.status === 404;
}

/** Whether the person's Funding shows at all: a page of their own and the switch on. */
export function fundingShownFor(person: PersonDetail): boolean {
  return !person.rosterOnly && person.funding !== null;
}

/** An office title as data: of the office the person page names them by (D-1146), else null. */
export function personLineOf(person: PersonDetail, now: Date): string | null {
  return personStanding(person, now).office?.title ?? null;
}

export function personFundingPerson(person: PersonDetail, now: Date): PersonFundingPerson {
  return {
    id: person.id,
    name: person.name,
    slug: person.slug,
    photo: person.photo,
    line: personLineOf(person, now),
    termEnded: personStanding(person, now).status === 'term_ended',
    href: `/c/${person.slug}`,
  };
}

/**
 * SCR-c-slug-funding from E-PPL-01's state (404 already read as notFound) and the section. A person
 * with no page, Funding switched off, or a section that answered 404 is this screen's notFound.
 */
export function buildPersonFunding(input: {
  person: ViewState<PersonDetail> | { status: 'notFound' };
  section: FundingSectionModel;
  now: Date;
  bind: Omit<PersonFundingReadyData, 'person' | 'section'>;
}): PersonFundingViewModel {
  const { person, section } = input;
  if (person.status !== 'ready') {
    return person;
  }
  if (!fundingShownFor(person.data) || section === null) {
    return { status: 'notFound' };
  }
  return {
    status: 'ready',
    data: { person: personFundingPerson(person.data, input.now), section, ...input.bind },
    refreshing: person.refreshing,
    stale: person.stale,
  };
}
