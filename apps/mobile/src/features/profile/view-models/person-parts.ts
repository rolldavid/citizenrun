import type { PersonRecordCoverage } from '@citizenrun/shared';

import type { PersonReadyData } from './person.types';

/** The folded parts of a person's page, in their order. `record` is a record with no votes in it. */
export type PersonPartId =
  'votes' | 'record' | 'money' | 'filings' | 'offices' | 'background' | 'where';

/** The parts an address of the page opens: `/c/<slug>/record` and `/c/<slug>/funding`. */
export type PersonSection = 'record' | 'funding';

/** The parts that answer each address, the first one the page has. */
export const PERSON_SECTION_PARTS: Readonly<Record<PersonSection, readonly PersonPartId[]>> = {
  record: ['votes', 'record'],
  funding: ['money'],
};

type PartFacts = Pick<PersonReadyData, 'record' | 'funding' | 'person'>;

/** The coverages with votes to read; every other one is a sentence that says why there are none. */
const WITH_VOTES: readonly PersonRecordCoverage[] = ['covered', 'incomplete', 'prior_office_only'];

/** Whether the person's record has votes to read. */
export function hasVotes({ person, record }: PartFacts): boolean {
  return record !== null && person.record !== null && WITH_VOTES.includes(person.record.coverage);
}

/** The coverages of an office that casts no votes to read, whose holder may have acts or documents on file. */
const MAY_HOLD: readonly PersonRecordCoverage[] = ['no_recorded_votes', 'documents_only'];

/** Whether it takes the record itself to know if there is anything to read in it. */
export function mayHoldRecord({ person, record }: PartFacts): boolean {
  return (
    record?.section != null && person.record !== null && MAY_HOLD.includes(person.record.coverage)
  );
}

/** Whether a period of campaign money is on file: the one the page opens on, or an earlier one. */
export function hasMoney({ person: { funding, trackRecord }, funding: shown }: PartFacts): boolean {
  return (
    shown !== null &&
    funding !== null &&
    (funding.cycle !== null || trackRecord.funding.status === 'known')
  );
}

/**
 * Whether an address of the page can open its part there: the section stands on the page. Where the
 * page asks for help for the person, or the section is switched off, it has a screen of its own.
 */
export function opensOnPage(data: PartFacts, section: PersonSection): boolean {
  return (data[section]?.section ?? null) !== null;
}
