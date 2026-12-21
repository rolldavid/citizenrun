import { createHash } from 'node:crypto';
import type { BOffice, BOfficeholder, BPerson } from '@citizenrun/shared';
import type { OfficeRefRow } from '../shared/office-ref.ts';

// A daily source can miss one read. The original field check still ages independently.
const MAX_AGE_MS = 30 * 60 * 60 * 1000;

function uniqueBy<T>(rows: Iterable<T>, keyOf: (row: T) => string) {
  const found = new Map<string, T | null>();
  for (const row of rows) {
    const key = keyOf(row);
    found.set(key, found.has(key) ? null : row);
  }
  return found;
}

/** Bind a single current position to its original check, office identity and Census edition.
 * A retry can copy only this exact pair. It cannot raise confidence or renew the evidence. */
export function wikidataReceipts(input: {
  readonly now: Date;
  readonly state: string;
  readonly edition: string;
  readonly refs: readonly OfficeRefRow[];
  readonly offices: readonly BOffice[];
  readonly holders: readonly BOfficeholder[];
  readonly people: readonly BPerson[];
  readonly excluded: ReadonlySet<string>;
}) {
  const refs = uniqueBy(input.refs, (row) => row.slug);
  const offices = uniqueBy(input.offices, (row) => row.slug);
  const people = uniqueBy(input.people, (row) => row.source_key);
  const current = uniqueBy(
    input.holders.filter((row) => row.until === null),
    (row) => row.office_key,
  );
  const eligible = new Map<string, { holder: BOfficeholder; person: BPerson }>();
  const today = input.now.toISOString().slice(0, 10);
  for (const [key, holder] of current) {
    if (!holder || input.excluded.has(key)) continue;
    const qid = /^wikidata:(Q\d+)$/.exec(holder.person_key)?.[1];
    const proof = holder.field_meta['person'];
    if (
      !qid ||
      !proof?.checked_at ||
      proof.source_url !== 'https://www.wikidata.org/wiki/' + qid ||
      !proof.quote ||
      proof.conflict ||
      proof.confidence !== 'medium' ||
      proof.second_source_url
    )
      continue;
    const age = input.now.getTime() - Date.parse(proof.checked_at);
    if (
      !(age >= 0 && age <= MAX_AGE_MS) ||
      (holder.since && holder.since > today) ||
      (holder.term_end && holder.term_end <= today)
    )
      continue;
    const office = offices.get(key);
    const ref = refs.get(key);
    const person = people.get(holder.person_key);
    if (
      !office ||
      !person ||
      !ref ||
      office.placeholder ||
      office.seats !== 1 ||
      ref.seats !== 1 ||
      office.jurisdiction_key !== ref.jurisdiction_key ||
      office.office_type_id !== ref.office_type_id ||
      office.district_key !== ref.district_key ||
      !(
        (ref.jurisdiction_kind === 'city' && ref.office_type_id === 'mayor') ||
        (ref.jurisdiction_kind === 'county' && ref.office_type_id === 'county-executive')
      )
    )
      continue;
    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          input.state,
          input.edition,
          ref.identity,
          ref.jurisdiction_key,
          ref.district_key,
          ref.office_type_id,
          key,
          holder.source_key,
          holder.person_key,
          person.name,
          holder.since,
          holder.term_end,
          proof.source_url,
          proof.quote,
          proof.checked_at,
        ]),
      )
      .digest('hex');
    eligible.set(digest, { holder, person });
  }
  return eligible;
}
