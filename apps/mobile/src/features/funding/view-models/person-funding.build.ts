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

/** An office title as data: the newest candidacy's, else the first current seat's, else null. */
export function personLineOf(person: PersonDetail): string | null {
  const candidacy = person.candidacies[0];
  if (candidacy !== undefined) {
    return candidacy.office.title;
  }
  return person.seats.find((seat) => seat.current)?.office.title ?? null;
}

export function personFundingPerson(person: PersonDetail): PersonFundingPerson {
  return {
    id: person.id,
    name: person.name,
    slug: person.slug,
    photo: person.photo,
    line: personLineOf(person),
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
    data: { person: personFundingPerson(person.data), section, ...input.bind },
    refreshing: person.refreshing,
    stale: person.stale,
  };
}
