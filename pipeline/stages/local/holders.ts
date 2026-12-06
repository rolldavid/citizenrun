// PIPE-local-bodies steps 4 to 6: the holders of one jurisdiction's offices from its Legistar
// client's office records (R1, an official roster) and from Wikidata `P39` (R2, a medium second
// source), the vacancy statements those records make, and the disagreements between the two.
// Pure: no request, no clock.
import {
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  nameKey,
  parseName,
  personSlug,
  text,
} from '@citizenrun/shared';
import type { BOfficeholder, BPerson, BPersonAlias, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import type { ConflictRow } from '../../lib/conflicts.ts';
import type { LocalPositionHolder } from '../../sources/wikidata-local.ts';
import { isNonMemberRecord, isVacancyRecord, matchRecord } from './match.ts';
import type { LocalOffice } from './match.ts';
import type { LocalPhotoRequest } from './photos.ts';
import type { StoredRecord } from './state.ts';

/** A record ended within this many days gives a past holder (a resignation or a finished term). */
export const PAST_HOLDER_DAYS = 400;
const MS_PER_DAY = 86_400_000;

/** One `vacancies.ndjson.gz` row: a seat a current office record states is vacant (the vacancy rules read it). */
export const VacancyRowSchema = z.strictObject({
  office_key: SlugSchema,
  seat_label: text(100).nullable(),
  start: IsoDateSchema.nullable(),
  end: IsoDateSchema.nullable(),
  source_url: SafeUrlSchema,
  checked_at: IsoInstantSchema,
});
export type VacancyRow = z.infer<typeof VacancyRowSchema>;

/** A person's names as `Persons` gives them (first, last and full name only). */
export type LocalPersonNames = {
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly fullName: string;
};

/** A Wikidata holder already placed on the office of its unit (step 6). */
export type LocalWikidataHolder = {
  readonly officeKey: string;
  readonly holder: LocalPositionHolder;
};

/** A holder whose two sources name different people, for the review list. */
export type LocalConflictReview = {
  readonly office_key: string;
  readonly officeholder_key: string;
  readonly legistar_person_key: string;
  readonly legistar_name: string;
  readonly wikidata_qid: string;
  readonly wikidata_label: string;
  readonly wikidata_url: string;
  readonly source_url: string;
};

export type LocalHoldersInput = {
  /** The Legistar client; null for a jurisdiction Wikidata alone names a holder for. */
  readonly client: string | null;
  /** The main body's office records. */
  readonly records: readonly StoredRecord[];
  /** Names by Legistar person id. */
  readonly persons: ReadonlyMap<string, LocalPersonNames>;
  /** The jurisdiction's offices. */
  readonly offices: readonly LocalOffice[];
  readonly wikidata: readonly LocalWikidataHolder[];
  readonly today: string;
  /** When the records were read: the Legistar proof's `checked_at`. */
  readonly checkedAt: string;
  /** When the Wikidata answer was read; `checkedAt` when absent. */
  readonly wikidataCheckedAt?: string;
  readonly requestUrls: { readonly officeRecords: string | null };
};

export type LocalHoldersOutput = {
  readonly people: readonly BPerson[];
  readonly aliases: readonly BPersonAlias[];
  readonly officeholders: readonly BOfficeholder[];
  readonly vacancies: readonly VacancyRow[];
  readonly conflicts: readonly ConflictRow[];
  readonly review: readonly LocalConflictReview[];
  readonly photos: readonly LocalPhotoRequest[];
  readonly counts: Record<string, number>;
  /** The member types of the records read, for the run's log. */
  readonly memberTypes: readonly string[];
};

export const LOCAL_HOLDER_COUNTS = [
  'holders_legistar',
  'holders_wikidata',
  'holders_both',
  'holder_conflict',
  'past_holders',
  'seat_unknown',
  'no_office',
  'vacancy_statements',
  'non_member',
] as const;

/** The item page of a Wikidata entity. */
export function wikidataItemUrl(qid: string): string {
  return `https://www.wikidata.org/wiki/${qid}`;
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

/** Current: started on or before today and not ended before today. */
export function isCurrentRecord(
  record: Pick<StoredRecord, 'start' | 'end'>,
  today: string,
): boolean {
  return (
    record.start !== null && record.start <= today && (record.end === null || record.end >= today)
  );
}

/** Ended before today, within the last 400 days. */
export function isRecentlyEnded(record: Pick<StoredRecord, 'end'>, today: string): boolean {
  return (
    record.end !== null &&
    record.end < today &&
    dayNumber(today) - dayNumber(record.end) <= PAST_HOLDER_DAYS
  );
}

/** The record's line as the reply writes it: `<full name>, <title>, <start> to <end>`. */
export function recordQuote(record: StoredRecord): string {
  return `${record.personName}, ${record.title ?? ''}, ${record.start ?? ''} to ${record.end ?? ''}`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function sortByKey<T extends { source_key: string }>(rows: Iterable<T>): T[] {
  return [...rows].sort((a, b) => byteOrder(a.source_key, b.source_key));
}

function proof(sourceUrl: string, quote: string, checkedAt: string): FieldMetaRow {
  return { source_url: sourceUrl, quote, confidence: 'medium', checked_at: checkedAt };
}

function newPerson(
  key: string,
  name: string,
  first: string | null,
  last: string | null,
  dataset: string,
): BPerson {
  const parts = parseName(name, 'first_last');
  const fromParts = first === null && last === null;
  return BPersonSchema.parse({
    source_key: key,
    slug: personSlug(name, key),
    name,
    first_name: first ?? parts.first,
    middle_name: fromParts ? parts.middle : null,
    last_name: last ?? parts.last,
    suffix: fromParts ? parts.suffix : null,
    party: null,
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key, datasets: [dataset] },
  });
}

type Holding = {
  row: BOfficeholder;
  record: StoredRecord;
};

/**
 * The holders, vacancy statements and conflicts of one jurisdiction (PIPE-local-bodies steps 4 to 6). Records are
 * the main body's: a current matched record gives a holder (`since` its start, `term_end` its end),
 * a record ended within 400 days a past holder (`until` its end), a vacant record a vacancy
 * statement. A Wikidata holder of a mayor or county executive office is the holder when no current
 * record holds that office; when one does, the same name key gives one high holder with both
 * sources, a different one keeps the Legistar holder at medium with the Wikidata name in
 * `field_meta.person.conflict`.
 */
export function localHolders(input: LocalHoldersInput): LocalHoldersOutput {
  const counts: Record<string, number> = Object.fromEntries(
    LOCAL_HOLDER_COUNTS.map((name) => [name, 0]),
  );
  const bump = (name: string): void => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  const people = new Map<string, BPerson>();
  const holders = new Map<string, Holding>();
  const vacancies = new Map<string, VacancyRow>();
  const memberTypes = new Set<string>();
  const recordsUrl = input.requestUrls.officeRecords;

  if (input.client !== null && recordsUrl !== null) {
    const client = input.client;
    for (const record of input.records) {
      if (record.memberType !== null) {
        memberTypes.add(record.memberType);
      }
      const current = isCurrentRecord(record, input.today);
      const ended = !current && isRecentlyEnded(record, input.today);
      if (!current && !ended) {
        continue;
      }
      if (isVacancyRecord(record)) {
        if (!current) {
          continue;
        }
        const matched = matchRecord(record, input.offices);
        if ('unmatched' in matched) {
          bump(matched.unmatched);
          continue;
        }
        const key = `${matched.slug}|${record.start ?? ''}|${record.recordId}`;
        vacancies.set(
          key,
          VacancyRowSchema.parse({
            office_key: matched.slug,
            seat_label: matched.seatLabel,
            start: record.start,
            end: record.end,
            source_url: recordsUrl,
            checked_at: input.checkedAt,
          }),
        );
        continue;
      }
      if (isNonMemberRecord(record)) {
        bump('non_member');
        continue;
      }
      const matched = matchRecord(record, input.offices);
      if ('unmatched' in matched) {
        if (current) {
          bump(matched.unmatched);
        }
        continue;
      }
      const personKey = `legistar:${client}:${record.personId}`;
      if (!people.has(personKey)) {
        const names = input.persons.get(record.personId);
        people.set(
          personKey,
          names === undefined
            ? newPerson(personKey, record.personName, null, null, 'legistar')
            : newPerson(personKey, names.fullName, names.firstName, names.lastName, 'legistar'),
        );
      }
      const since = record.start;
      const key = `${matched.slug}|${personKey}|${since ?? ''}`;
      const quote = recordQuote(record);
      const meta: Record<string, FieldMetaRow> = {
        person: proof(recordsUrl, quote, input.checkedAt),
      };
      if (since !== null) {
        meta['since'] = proof(recordsUrl, quote, input.checkedAt);
      }
      const termEnd = current ? record.end : null;
      if (termEnd !== null) {
        meta['term_end'] = proof(recordsUrl, quote, input.checkedAt);
      }
      const row = BOfficeholderSchema.parse({
        source_key: key,
        office_key: matched.slug,
        person_key: personKey,
        seat_label: matched.seatLabel,
        since,
        until: current ? null : record.end,
        term_end: termEnd,
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        field_meta: meta,
      });
      const known = holders.get(key);
      // Two records of one person and start on one office (a chair's and a member's): the later end.
      if (
        known === undefined ||
        (record.end ?? '9999-12-31') > (known.record.end ?? '9999-12-31')
      ) {
        holders.set(key, { row, record });
      }
    }
  }
  for (const { row } of holders.values()) {
    bump(row.until === null ? 'holders_legistar' : 'past_holders');
  }

  const conflicts: ConflictRow[] = [];
  const review: LocalConflictReview[] = [];
  const photos = new Map<string, LocalPhotoRequest>();
  const wikidataAt = input.wikidataCheckedAt ?? input.checkedAt;
  for (const { officeKey, holder } of input.wikidata) {
    const itemUrl = wikidataItemUrl(holder.personQid);
    const current = [...holders.values()].filter(
      ({ row }) => row.office_key === officeKey && row.until === null,
    );
    const parts = parseName(holder.label, 'first_last');
    const wikidataName = nameKey(parts.first, parts.last);
    if (current.length === 0) {
      const personKey = `wikidata:${holder.personQid}`;
      if (!people.has(personKey)) {
        people.set(personKey, newPerson(personKey, holder.label, null, null, 'wikidata'));
      }
      const quote = `${holder.personQid} ${holder.label}: position held ${holder.positionQid}`;
      const meta: Record<string, FieldMetaRow> = { person: proof(itemUrl, quote, wikidataAt) };
      if (holder.start !== null) {
        meta['since'] = proof(
          itemUrl,
          `${holder.personQid}: position held ${holder.positionQid}, start time ${holder.start}`,
          wikidataAt,
        );
      }
      const key = `${officeKey}|${personKey}|${holder.start ?? ''}`;
      if (!holders.has(key)) {
        holders.set(key, {
          row: BOfficeholderSchema.parse({
            source_key: key,
            office_key: officeKey,
            person_key: personKey,
            seat_label: null,
            since: holder.start,
            until: null,
            term_end: null,
            seat_up_next: null,
            term_limited: null,
            not_running: null,
            cash_on_hand_cents: null,
            cash_as_of: null,
            cash_source_url: null,
            field_meta: meta,
          }),
          record: {
            recordId: '0',
            personId: '0',
            personName: holder.label,
            title: null,
            memberType: null,
            start: holder.start,
            end: null,
          },
        });
        bump('holders_wikidata');
        if (holder.photoFile !== null) {
          photos.set(personKey, {
            personKey,
            personQid: holder.personQid,
            photoFile: holder.photoFile,
          });
        }
      }
      continue;
    }
    const agreeing = current.filter(({ row }) => {
      const person = people.get(row.person_key);
      return (
        person !== undefined &&
        wikidataName !== null &&
        nameKey(person.first_name ?? null, person.last_name ?? null) === wikidataName
      );
    });
    if (agreeing.length > 0) {
      for (const holding of agreeing) {
        const own = holding.row.field_meta['person'];
        if (own === undefined) {
          continue;
        }
        holding.row = {
          ...holding.row,
          field_meta: {
            ...holding.row.field_meta,
            person: { ...own, confidence: 'high', second_source_url: itemUrl },
          },
        };
        bump('holders_both');
        if (holder.photoFile !== null) {
          photos.set(holding.row.person_key, {
            personKey: holding.row.person_key,
            personQid: holder.personQid,
            photoFile: holder.photoFile,
          });
        }
      }
      continue;
    }
    for (const holding of current) {
      const own = holding.row.field_meta['person'];
      if (own === undefined) {
        continue;
      }
      holding.row = {
        ...holding.row,
        field_meta: {
          ...holding.row.field_meta,
          person: {
            ...own,
            conflict: [
              { value: holder.label, source_url: itemUrl, quote: null, checked_at: wikidataAt },
            ],
          },
        },
      };
      bump('holder_conflict');
      conflicts.push({
        table: 'officeholders',
        row_key: holding.row.source_key,
        field: 'person',
        chosen: {
          value: holding.row.person_key,
          source_url: own.source_url,
          checked_at: own.checked_at,
        },
        others: [
          {
            value: `wikidata:${holder.personQid}`,
            source_url: itemUrl,
            quote: null,
            checked_at: wikidataAt,
          },
        ],
      });
      review.push({
        office_key: officeKey,
        officeholder_key: holding.row.source_key,
        legistar_person_key: holding.row.person_key,
        legistar_name: people.get(holding.row.person_key)?.name ?? holding.record.personName,
        wikidata_qid: holder.personQid,
        wikidata_label: holder.label,
        wikidata_url: itemUrl,
        source_url: own.source_url ?? itemUrl,
      });
    }
  }

  const officeholders = sortByKey(
    [...holders.values()].map(({ row }) => BOfficeholderSchema.parse(row)),
  );
  const used = new Set(officeholders.map((row) => row.person_key));
  const kept = sortByKey([...people.values()].filter((person) => used.has(person.source_key)));
  const aliases = new Map<string, BPersonAlias>();
  for (const person of kept) {
    const first = person.first_name ?? null;
    const last = person.last_name ?? null;
    for (const value of [
      person.name,
      first !== null && last !== null ? `${first} ${last}` : null,
    ]) {
      const alias = value?.replace(/\s+/g, ' ').trim();
      if (alias === undefined || alias === '') {
        continue;
      }
      const sourceKey = `${person.source_key}|${alias}`;
      if (!aliases.has(sourceKey)) {
        aliases.set(
          sourceKey,
          BPersonAliasSchema.parse({ source_key: sourceKey, person_key: person.source_key, alias }),
        );
      }
    }
  }
  counts['vacancy_statements'] = vacancies.size;
  return {
    people: kept,
    aliases: sortByKey(aliases.values()),
    officeholders,
    vacancies: [...vacancies.entries()].sort(([a], [b]) => byteOrder(a, b)).map(([, row]) => row),
    conflicts: [...conflicts].sort((a, b) => byteOrder(a.row_key, b.row_key)),
    review,
    photos: [...photos.values()].sort((a, b) => byteOrder(a.personKey, b.personKey)),
    counts,
    memberTypes: [...memberTypes].sort(byteOrder),
  };
}
