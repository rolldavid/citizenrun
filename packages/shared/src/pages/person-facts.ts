import type { TFunction } from '../i18n/format/t-function.ts';
import type { OfficeRef, PersonDetail } from '../schemas/index.ts';
import { licenseInCredit } from '../text/license-in-credit.ts';
import { currentRace } from '../web/person-standing.ts';
import { personDepthOf } from './depth.ts';
import type { SeatOfficeFacts } from './depth.ts';
import { factLinesOf, personRoleLines } from './over-time.ts';
import type { PersonFacts } from './person-top.ts';

/** The office whose district a person's page maps: the one run for now, else the one held, else the last run for. */
export function mapOfficeOf(person: PersonDetail, now: Date): OfficeRef | null {
  return (
    currentRace(person, now)?.office ??
    person.seats.find((seat) => seat.current)?.office ??
    person.candidacies[0]?.office ??
    null
  );
}

/** Whether the page has a Record block at all: the section sent, and a page still listed. */
export function personHasRecord(person: PersonDetail): boolean {
  return person.record !== null && person.retiredAt === null && !person.rosterOnly;
}

/** Whether the page has a Funding block at all: the switch on, and a profile still listed. */
export function personHasFunding(person: PersonDetail): boolean {
  return person.funding !== null && person.retiredAt === null;
}

/**
 * What the words of a person's page are made of, from the person and the office of their seat: the app
 * and the server's first view of the page read the same.
 */
export function personFactsOf(
  person: PersonDetail,
  seatOffice: SeatOfficeFacts | null,
  soliciting: boolean,
): PersonFacts {
  const section = soliciting ? null : {};
  return {
    person,
    depth: personDepthOf(person, seatOffice),
    seats: person.seats.map((seat) => ({ seat })),
    roles: personRoleLines(person),
    facts: factLinesOf(person.facts),
    soliciting,
    record: personHasRecord(person) ? { href: `/c/${person.slug}/record`, section } : null,
    funding: personHasFunding(person) ? { href: `/c/${person.slug}/funding`, section } : null,
  };
}

/** The credit under a photo: its author and licence, as far as each is known (D-333). */
export function photoCreditOf(person: PersonDetail, t: TFunction): string | null {
  if (person.photoCredit === null) {
    return null;
  }
  const credit = person.photoCredit;
  const license = licenseInCredit(credit, person.photoLicense);
  if (license.kind === 'none') {
    return t('profile:photo.creditNoLicense', { credit });
  }
  return t('profile:photo.credit', {
    credit,
    license: license.kind === 'id' ? license.id : t('profile:photo.publicDomain'),
  });
}
