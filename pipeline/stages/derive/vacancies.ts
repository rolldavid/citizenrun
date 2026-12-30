// PIPE-derived step 4: `vacant_seats_up_next` where a source states a vacancy: a current Legistar
// office record that names the seat vacant (stage 9b's `vacancies`), or a stage 6 notice or roster.
// A missing holder is never a vacancy (PC-62). A stated vacancy is not derived: no derived mark. Pure.
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  parseName,
} from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BPerson, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import type { Fact } from '../../lib/facts.ts';
import { samePersonByKnownNickname } from '../../sources/state-local-rosters/party-table.ts';
import { isCurrentRecord, recordQuote } from '../local/holders.ts';
import type { VacancyRow } from '../local/holders.ts';
import { isVacancyRecord } from '../local/match.ts';
import type { LegistarClientState } from '../local/state.ts';
import type { KnownSeatVacancyRow } from '../s02-known.ts';
import {
  DERIVE_STAGE,
  SeatStateKindSchema,
  SeatStateRowSchema,
  bump,
  byteOrder,
  isCurrentHolder,
  isSingleSeat,
  proofEvidence,
} from './output.ts';
import type { Counts, DerivedFact, SeatStateRow } from './output.ts';

const FIELD = 'vacant_seats_up_next';
const RECORDS_URL = /^https:\/\/webapi\.legistar\.com\/v1\/([a-z0-9][a-z0-9-]{0,62})\//;

/** A stage 9b vacancy row with the record line that states it (null when the record is not kept). */
export type StatedVacancy = { readonly row: VacancyRow; readonly quote: string | null };

/**
 * The line of the current vacant record a stage 9b row was made from, from its client's stored
 * state (the client is the one its records URL names); null when no kept record matches.
 */
export function vacancyQuote(
  row: VacancyRow,
  states: ReadonlyMap<string, LegistarClientState>,
  today: string,
): string | null {
  if (row.quote !== undefined && row.quote !== null && row.quote.trim() !== '') {
    return row.quote;
  }
  const client = RECORDS_URL.exec(row.source_url)?.[1];
  const state = client === undefined ? undefined : states.get(client);
  if (state === undefined) return null;
  const record = state.records.find(
    (item) =>
      isVacancyRecord(item) &&
      isCurrentRecord(item, today) &&
      item.start === row.start &&
      item.end === row.end,
  );
  return record === undefined ? null : recordQuote(record);
}

/** The Legistar client a stage 9b vacancy row's records URL names, or null. */
export function vacancyClient(row: VacancyRow): string | null {
  return RECORDS_URL.exec(row.source_url)?.[1] ?? null;
}

/** A verified special-election or statutory notice vacancy tied to a single office slug. */
export type SpecialVacancyNotice = {
  readonly office_key: string;
  readonly source_url: string;
  readonly quote: string;
  readonly verified_on: string;
  readonly seats?: number | null;
};

export type VacanciesInput = {
  readonly offices: readonly BOffice[];
  readonly legistar: readonly StatedVacancy[];
  /** Stage 6's `vacant_seats_up_next` facts on offices. */
  readonly stage6: readonly Fact[];
  /** Verified special-election or official public-notice vacancies (for example FL special elections or PA appointed-fill tax collector notices). */
  readonly specialVacancies?: readonly SpecialVacancyNotice[];
};

/**
 * The stated vacant seats up next of each office with `seats_up_next` known (PIPE-derived step
 * 4): every stated vacancy of a single-seat office, and of an at-large office only when every seat
 * is up, capped by `seats_up_next`. One fact per statement source, all with the office's value.
 */
export function vacancies(input: VacanciesInput): { facts: DerivedFact[]; counts: Counts } {
  const counts: Counts = {};
  const offices = new Map(input.offices.map((office) => [office.slug, office]));
  const legistar = new Map<string, StatedVacancy[]>();
  for (const stated of input.legistar) {
    const list = legistar.get(stated.row.office_key) ?? [];
    list.push(stated);
    legistar.set(stated.row.office_key, list);
  }
  const stage6 = new Map<string, Fact[]>();
  for (const fact of input.stage6) {
    if (fact.table !== 'offices' || fact.field !== FIELD || typeof fact.value !== 'number')
      continue;
    const list = stage6.get(fact.key) ?? [];
    list.push(fact);
    stage6.set(fact.key, list);
  }
  const specialVacancies = new Map<string, SpecialVacancyNotice[]>();
  for (const notice of input.specialVacancies ?? []) {
    const list = specialVacancies.get(notice.office_key) ?? [];
    list.push(notice);
    specialVacancies.set(notice.office_key, list);
  }
  const facts: DerivedFact[] = [];
  const slugs = [
    ...new Set([...legistar.keys(), ...stage6.keys(), ...specialVacancies.keys()]),
  ].sort(byteOrder);
  for (const slug of slugs) {
    const office = offices.get(slug);
    const rows = (legistar.get(slug) ?? []).sort(
      (a, b) =>
        byteOrder(a.row.seat_label ?? '', b.row.seat_label ?? '') ||
        byteOrder(a.row.start ?? '', b.row.start ?? ''),
    );
    const notices = stage6.get(slug) ?? [];
    const verifiedNotices = specialVacancies.get(slug) ?? [];
    if (office === undefined || office.seats_up_next === null) {
      bump(counts, 'vacancy_seat_unknown');
      continue;
    }
    let stated: number;
    if (isSingleSeat(office)) {
      stated = 1;
    } else if (office.seats_up_next === office.seats && rows.length > 0) {
      stated = rows.length;
    } else if (office.seats_up_next === office.seats && verifiedNotices.length > 0) {
      stated = verifiedNotices.reduce((sum, n) => sum + (n.seats ?? 1), 0);
    } else {
      bump(counts, 'vacancy_seat_unknown');
      continue;
    }
    const value = Math.min(stated, office.seats_up_next);
    const quoted = rows.find((item) => item.quote !== null);
    if (rows.length > 0 && quoted === undefined) bump(counts, 'vacancy_unquoted');
    const out: DerivedFact[] = [];
    if (quoted !== undefined) {
      const meta: FieldMetaRow = {
        source_url: quoted.row.source_url,
        quote: quoted.quote,
        confidence: 'medium',
        checked_at: quoted.row.checked_at,
      };
      out.push({
        table: 'offices',
        key: slug,
        field: FIELD,
        value,
        evidence: proofEvidence(value, meta),
        origin: DERIVE_STAGE,
        meta,
      });
    }
    // A stage 6 statement passes through with the office's value.
    for (const notice of notices) {
      const evidence = { ...notice.evidence, value };
      const url =
        evidence.source_url !== null && SafeUrlSchema.safeParse(evidence.source_url).success
          ? evidence.source_url
          : null;
      out.push({
        table: 'offices',
        key: slug,
        field: FIELD,
        value,
        evidence,
        origin: DERIVE_STAGE,
        meta: {
          source_url: url,
          quote: evidence.quote,
          confidence: url !== null && evidence.quote !== null ? 'medium' : 'low',
          checked_at: evidence.checked_at,
        },
      });
    }
    // Verified special-election or official public-notice vacancies emit stated vacancy facts.
    for (const verified of verifiedNotices) {
      const url = SafeUrlSchema.safeParse(verified.source_url).success ? verified.source_url : null;
      const checkedAt = `${verified.verified_on}T00:00:00.000Z`;
      const meta: FieldMetaRow = {
        source_url: url,
        quote: verified.quote,
        confidence: url !== null ? 'medium' : 'low',
        checked_at: checkedAt,
      };
      out.push({
        table: 'offices',
        key: slug,
        field: FIELD,
        value,
        evidence: proofEvidence(value, meta),
        origin: DERIVE_STAGE,
        meta,
      });
    }
    if (out.length === 0) continue;
    facts.push(...out);
    bump(counts, 'vacancies');
  }
  return { facts, counts };
}

/** A review question opened when a seat's `vacant_until` date passes with no seated replacement. */
export type SeatVacancyReviewQuestion = {
  readonly office_key: string;
  readonly source: KnownSeatVacancyRow['source'];
  readonly vacant_until: string;
  readonly reason: 'vacant_until_passed';
  readonly source_url: string;
  readonly checked_at: string;
};

export type EvaluatedSeatVacancies = {
  /**
   * Single-seat office slugs kept empty in `deriveHolders` so a prior election winner is never
   * auto-seated over a stated vacancy. Includes both active vacancies (`today < vacant_until`)
   * and expired-but-unfilled vacancies (`today >= vacant_until`, where a review question is opened
   * instead of auto-filling the seat). Never written to `offices.vacant_seats_up_next`.
   */
  readonly vacantOfficeSlugs: ReadonlySet<string>;
  readonly reviewQuestions: readonly SeatVacancyReviewQuestion[];
  readonly counts: Counts;
};

/**
 * Evaluates authoritative seat-level vacancies (such as Open States `settings.yml` and House Clerk
 * `MemberData.xml`) against current sourced holders on `today`.
 *
 * Guarantees:
 * - Never produces `vacant_seats_up_next` facts (which would cause `openSeatOf` to label the next
 *   regular election an open seat even when a November winner has already been elected).
 * - While `today < vacant_until` (or undated), keeps the empty seat in `vacantOfficeSlugs`.
 * - Once `today >= vacant_until` with no current holder seated, opens a review question and STILL
 *   keeps the seat in `vacantOfficeSlugs` rather than auto-filling it.
 * - Once a current sourced holder occupies the seat, clears both the vacancy and review question.
 */
export function evaluateSeatVacancies(input: {
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly seatVacancies: readonly KnownSeatVacancyRow[];
  readonly currentHolders: readonly BOfficeholder[];
}): EvaluatedSeatVacancies {
  const counts: Counts = {};
  const officeBySlug = new Map(input.offices.map((office) => [office.slug, office]));
  const occupiedSlugs = new Set(
    input.currentHolders
      .filter((holder) => isCurrentHolder(holder, input.today))
      .map((holder) => holder.office_key),
  );
  const vacantOfficeSlugs = new Set<string>();
  const reviewQuestions: SeatVacancyReviewQuestion[] = [];
  const seen = new Set<string>();

  const ordered = [...input.seatVacancies].sort(
    (a, b) => byteOrder(a.office_key, b.office_key) || byteOrder(a.source, b.source),
  );
  for (const row of ordered) {
    if (seen.has(row.office_key)) continue;
    const office = officeBySlug.get(row.office_key);
    if (office === undefined) continue;
    if (occupiedSlugs.has(row.office_key)) continue;
    seen.add(row.office_key);

    const expired = row.vacant_until !== null && input.today >= row.vacant_until;
    if (isSingleSeat(office)) {
      vacantOfficeSlugs.add(row.office_key);
    }
    if (expired && row.vacant_until !== null) {
      reviewQuestions.push({
        office_key: row.office_key,
        source: row.source,
        vacant_until: row.vacant_until,
        reason: 'vacant_until_passed',
        source_url: row.source_url,
        checked_at: row.checked_at,
      });
      bump(counts, 'seat_vacancy_review_due');
    } else {
      bump(counts, 'seat_vacant_active');
    }
  }

  return { vacantOfficeSlugs, reviewQuestions, counts };
}

/** Normalizes a board seat label for exact case- and whitespace-insensitive matching. */
export function normalizeSeatLabel(label: string): string {
  return label.trim().replace(/\s+/gu, ' ').toLowerCase();
}

/** Input describing an explicit seat-state event (`empty_since`, `leaves_on`, or `suspended`). */
export const SeatStateInputSchema = z.strictObject({
  office_key: SlugSchema,
  seat_label: z.string().min(1).max(100).nullable().default(null),
  state: SeatStateKindSchema,
  effective_on: IsoDateSchema.nullable().default(null),
  vacant_until: IsoDateSchema.nullable().default(null),
  vacant_seats_count: z.int().min(0).max(1000).nullable().default(null),
  person_key: SourceKeySchema.nullable().default(null),
  person_name: z.string().min(1).max(300).nullable().default(null),
  source: z.string().min(1).max(60),
  basis: z.string().min(1).max(120),
  source_url: SafeUrlSchema.nullable(),
  quote: z.string().min(1).max(2000).nullable().default(null),
  checked_at: IsoInstantSchema,
});
export type SeatStateInput = z.infer<typeof SeatStateInputSchema>;

/** Active empty-seat directive passed from seat-state evaluation to holder derivation. */
export type VacantSeatDirective = {
  readonly office_key: string;
  readonly seat_label: string | null;
  readonly effective_on: string | null;
  readonly vacant_until: string | null;
  readonly checked_on?: string | null;
  readonly person_key: string | null;
  readonly person_name: string | null;
  readonly source: string;
  readonly source_url: string | null;
};

export type EvaluatedSeatStates = {
  /** Single-seat office slugs currently empty (blocks prior-winner auto-fill). */
  readonly vacantOfficeSlugs: ReadonlySet<string>;
  /** Single-seat active empty-seat details by office slug. */
  readonly emptySeatByOffice: ReadonlyMap<string, VacantSeatDirective>;
  /** Multi-seat board labeled vacancies: office slug -> normalized seat label -> directive. */
  readonly vacantSeatsByBoard: ReadonlyMap<string, ReadonlyMap<string, VacantSeatDirective>>;
  /** Evaluated explicit seat state rows (`empty_since`, `leaves_on`, `suspended`). */
  readonly seatStates: readonly SeatStateRow[];
  /** Review questions opened when a `vacant_until` date passes with no seated replacement. */
  readonly reviewQuestions: readonly SeatVacancyReviewQuestion[];
  readonly counts: Counts;
};

function holderMatchesEventPerson(
  holder: BOfficeholder,
  event: Pick<SeatStateInput, 'person_key' | 'person_name'>,
  people: ReadonlyMap<string, BPerson>,
): boolean {
  if (event.person_key !== null && holder.person_key === event.person_key) {
    return true;
  }
  if (event.person_name === null) return false;
  const person = people.get(holder.person_key);
  if (person === undefined) return false;
  const trimmed = person.name.trim().replace(/\s+/gu, ' ').toLowerCase();
  const holderParts =
    person.first_name !== null &&
    person.last_name !== null &&
    trimmed.includes(person.last_name.trim().toLowerCase())
      ? {
          first: person.first_name,
          middle: person.middle_name,
          last: person.last_name,
          suffix: parseName(`X ${person.suffix ?? ''}`, 'auto').suffix,
          nickname: parseName(person.name, 'auto').nickname,
        }
      : parseName(person.name, 'auto');
  return samePersonByKnownNickname(holderParts, parseName(event.person_name, 'auto'));
}

function hasSuccessorForEvent(
  event: Pick<
    SeatStateInput,
    'office_key' | 'seat_label' | 'effective_on' | 'person_key' | 'person_name'
  >,
  office: BOffice,
  currentByOffice: ReadonlyMap<string, readonly BOfficeholder[]>,
  people: ReadonlyMap<string, BPerson>,
): boolean {
  const holders = currentByOffice.get(event.office_key) ?? [];
  if (holders.length === 0) return false;
  const seatNorm = event.seat_label === null ? null : normalizeSeatLabel(event.seat_label);
  const relevant =
    !isSingleSeat(office) && seatNorm !== null
      ? holders.filter(
          (h) => h.seat_label !== null && normalizeSeatLabel(h.seat_label) === seatNorm,
        )
      : isSingleSeat(office)
        ? holders
        : [];
  if (relevant.length === 0) return false;
  return relevant.some((holder) => {
    const isDepartedPerson = holderMatchesEventPerson(holder, event, people);
    if (isDepartedPerson) return false;
    if (event.effective_on === null) return true;
    if (holder.since !== null && holder.since >= event.effective_on) return true;
    // When the event explicitly names the departing person, a different person on a newer read
    // proves a replacement has been seated.
    if (event.person_key !== null || event.person_name !== null) {
      const checkedOn = holder.field_meta['person']?.checked_at.slice(0, 10) ?? null;
      return checkedOn !== null && checkedOn > event.effective_on;
    }
    return false;
  });
}

function addBoardDirective(
  map: Map<string, Map<string, VacantSeatDirective>>,
  directive: VacantSeatDirective,
): void {
  if (directive.seat_label === null) return;
  const norm = normalizeSeatLabel(directive.seat_label);
  const byLabel = map.get(directive.office_key) ?? new Map<string, VacantSeatDirective>();
  if (!byLabel.has(norm)) {
    byLabel.set(norm, directive);
    map.set(directive.office_key, byLabel);
  }
}

/**
 * Evaluates all seat-state sources (`s02-known` vacancies, `s09-local` Legistar vacancies,
 * `s06-extract` vacancy notices, and explicit seat events) into the three explicit seat states
 * (`empty_since`, `leaves_on`, `suspended`) with effective day and official proof.
 *
 * Guarantees:
 * - Never writes `offices.vacant_seats_up_next`.
 * - A seat with a future effective day stays seated (`leaves_on`, `vacant_as_of: null`) until that day.
 * - A `suspended` seat is stored distinctly (`vacant_as_of: null`) and never treated as empty.
 * - Multi-seat boards match vacancies by `seat_label`; unlabeled board vacancies record a count only
 *   and never drop named board members.
 */
export function evaluateSeatStates(input: {
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly knownVacancies?: readonly KnownSeatVacancyRow[];
  readonly legistarVacancies?: readonly StatedVacancy[];
  readonly stage6Vacancies?: readonly Fact[];
  readonly seatEvents?: readonly SeatStateInput[];
  readonly currentHolders: readonly BOfficeholder[];
  readonly people?: ReadonlyMap<string, BPerson>;
}): EvaluatedSeatStates {
  const counts: Counts = {};
  const officeBySlug = new Map(input.offices.map((office) => [office.slug, office]));
  const people = input.people ?? new Map<string, BPerson>();
  const currentByOffice = new Map<string, BOfficeholder[]>();
  for (const holder of input.currentHolders) {
    if (!isCurrentHolder(holder, input.today)) continue;
    const list = currentByOffice.get(holder.office_key) ?? [];
    list.push(holder);
    currentByOffice.set(holder.office_key, list);
  }

  const vacantOfficeSlugs = new Set<string>();
  const emptySeatByOffice = new Map<string, VacantSeatDirective>();
  const vacantSeatsByBoard = new Map<string, Map<string, VacantSeatDirective>>();
  const seatStates: SeatStateRow[] = [];
  const reviewQuestions: SeatVacancyReviewQuestion[] = [];
  const seenKeys = new Set<string>();

  const pushState = (row: SeatStateRow): void => {
    const key = [
      row.office_key,
      row.seat_label === null ? '' : normalizeSeatLabel(row.seat_label),
      row.state,
      row.effective_on ?? '',
      row.person_key ?? row.person_name ?? '',
      row.source,
    ].join('|');
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    seatStates.push(SeatStateRowSchema.parse(row));
  };

  // 1. Authoritative stage 2 seat vacancies (Open States settings.yml and House Clerk MemberData.xml).
  const knownOrdered = [...(input.knownVacancies ?? [])].sort(
    (a, b) => byteOrder(a.office_key, b.office_key) || byteOrder(a.source, b.source),
  );
  const seenKnown = new Set<string>();
  for (const row of knownOrdered) {
    if (seenKnown.has(row.office_key)) continue;
    const office = officeBySlug.get(row.office_key);
    if (office === undefined) continue;
    if ((currentByOffice.get(row.office_key) ?? []).length > 0) continue;
    seenKnown.add(row.office_key);

    const basis =
      row.source === 'openstates-settings' ? 'openstates_settings_vacancy' : 'house_clerk_vacancy';
    if (row.vacated_on !== null && row.vacated_on > input.today) {
      pushState({
        office_key: row.office_key,
        seat_label: null,
        state: 'leaves_on',
        effective_on: row.vacated_on,
        vacant_as_of: null,
        vacant_until: row.vacant_until,
        vacant_seats_count: null,
        person_key: null,
        person_name: null,
        source: row.source,
        basis,
        source_url: row.source_url,
        quote: null,
        checked_at: row.checked_at,
      });
      bump(counts, 'seat_leaves_on');
      continue;
    }

    const expired = row.vacant_until !== null && input.today >= row.vacant_until;
    if (isSingleSeat(office)) {
      vacantOfficeSlugs.add(row.office_key);
      emptySeatByOffice.set(row.office_key, {
        office_key: row.office_key,
        seat_label: null,
        effective_on: row.vacated_on,
        vacant_until: row.vacant_until,
        checked_on: row.checked_at.slice(0, 10),
        person_key: null,
        person_name: null,
        source: row.source,
        source_url: row.source_url,
      });
    }
    pushState({
      office_key: row.office_key,
      seat_label: null,
      state: 'empty_since',
      effective_on: row.vacated_on,
      vacant_as_of: row.vacated_on,
      vacant_until: row.vacant_until,
      vacant_seats_count: isSingleSeat(office) ? 1 : null,
      person_key: null,
      person_name: null,
      source: row.source,
      basis,
      source_url: row.source_url,
      quote: null,
      checked_at: row.checked_at,
    });
    if (expired && row.vacant_until !== null) {
      reviewQuestions.push({
        office_key: row.office_key,
        source: row.source,
        vacant_until: row.vacant_until,
        reason: 'vacant_until_passed',
        source_url: row.source_url,
        checked_at: row.checked_at,
      });
      bump(counts, 'seat_vacancy_review_due');
    } else {
      bump(counts, 'seat_vacant_active');
    }
  }

  // 2. Stage 9b Legistar stated vacancy records: single-seat offices populate vacantOffices,
  // labeled board seats populate vacantSeatsByBoard, unlabeled board seats record a count only.
  const unlabeledLegistarByOffice = new Map<string, StatedVacancy[]>();
  const legistarOrdered = [...(input.legistarVacancies ?? [])].sort(
    (a, b) =>
      byteOrder(a.row.office_key, b.row.office_key) ||
      byteOrder(a.row.seat_label ?? '', b.row.seat_label ?? '') ||
      byteOrder(a.row.start ?? '', b.row.start ?? ''),
  );
  for (const stated of legistarOrdered) {
    const { row, quote } = stated;
    const office = officeBySlug.get(row.office_key);
    if (office === undefined) continue;
    if (row.end !== null && row.end < input.today) continue;

    if (row.start !== null && row.start > input.today) {
      pushState({
        office_key: row.office_key,
        seat_label: row.seat_label,
        state: 'leaves_on',
        effective_on: row.start,
        vacant_as_of: null,
        vacant_until: row.end,
        vacant_seats_count: null,
        person_key: null,
        person_name: null,
        source: 'legistar',
        basis: 'legistar_vacant_record',
        source_url: row.source_url,
        quote,
        checked_at: row.checked_at,
      });
      bump(counts, 'seat_leaves_on');
      continue;
    }

    const activeHolders = currentByOffice.get(row.office_key) ?? [];
    if (isSingleSeat(office)) {
      const occupied = activeHolders.some(
        (h) => h.since === null || row.start === null || h.since >= row.start,
      );
      if (occupied) continue;
      vacantOfficeSlugs.add(row.office_key);
      if (!emptySeatByOffice.has(row.office_key)) {
        emptySeatByOffice.set(row.office_key, {
          office_key: row.office_key,
          seat_label: null,
          effective_on: row.start,
          vacant_until: row.end,
          checked_on: row.checked_at.slice(0, 10),
          person_key: null,
          person_name: null,
          source: 'legistar',
          source_url: row.source_url,
        });
      }
      pushState({
        office_key: row.office_key,
        seat_label: null,
        state: 'empty_since',
        effective_on: row.start,
        vacant_as_of: row.start,
        vacant_until: row.end,
        vacant_seats_count: 1,
        person_key: null,
        person_name: null,
        source: 'legistar',
        basis: 'legistar_vacant_record',
        source_url: row.source_url,
        quote,
        checked_at: row.checked_at,
      });
      continue;
    }

    if (row.seat_label !== null) {
      const targetNorm = normalizeSeatLabel(row.seat_label);
      const seatOccupied = activeHolders.some(
        (h) =>
          h.seat_label !== null &&
          normalizeSeatLabel(h.seat_label) === targetNorm &&
          (h.since === null || row.start === null || h.since >= row.start),
      );
      if (seatOccupied) continue;
      addBoardDirective(vacantSeatsByBoard, {
        office_key: row.office_key,
        seat_label: row.seat_label,
        effective_on: row.start,
        vacant_until: row.end,
        checked_on: row.checked_at.slice(0, 10),
        person_key: null,
        person_name: null,
        source: 'legistar',
        source_url: row.source_url,
      });
      pushState({
        office_key: row.office_key,
        seat_label: row.seat_label,
        state: 'empty_since',
        effective_on: row.start,
        vacant_as_of: row.start,
        vacant_until: row.end,
        vacant_seats_count: 1,
        person_key: null,
        person_name: null,
        source: 'legistar',
        basis: 'legistar_vacant_record',
        source_url: row.source_url,
        quote,
        checked_at: row.checked_at,
      });
    } else {
      const list = unlabeledLegistarByOffice.get(row.office_key) ?? [];
      list.push(stated);
      unlabeledLegistarByOffice.set(row.office_key, list);
    }
  }
  for (const [slug, group] of unlabeledLegistarByOffice) {
    const office = officeBySlug.get(slug);
    const first = group[0];
    if (office === undefined || first === undefined) continue;
    const earliestStart =
      group
        .map((item) => item.row.start)
        .filter((d): d is string => d !== null)
        .sort()[0] ?? null;
    pushState({
      office_key: slug,
      seat_label: null,
      state: 'empty_since',
      effective_on: earliestStart,
      vacant_as_of: earliestStart,
      vacant_until: first.row.end,
      vacant_seats_count: Math.min(group.length, office.seats),
      person_key: null,
      person_name: null,
      source: 'legistar',
      basis: 'legistar_vacant_record',
      source_url: first.row.source_url,
      quote: first.quote,
      checked_at: first.row.checked_at,
    });
  }

  // 3. Stage 6 extracted vacancy facts (vacant_seats_up_next > 0).
  for (const fact of input.stage6Vacancies ?? []) {
    if (
      fact.table !== 'offices' ||
      fact.field !== FIELD ||
      typeof fact.value !== 'number' ||
      fact.value <= 0
    ) {
      continue;
    }
    const office = officeBySlug.get(fact.key);
    if (office === undefined) continue;
    const url =
      fact.evidence.source_url !== null && SafeUrlSchema.safeParse(fact.evidence.source_url).success
        ? fact.evidence.source_url
        : null;
    if (isSingleSeat(office)) {
      if ((currentByOffice.get(fact.key) ?? []).length > 0) continue;
      vacantOfficeSlugs.add(fact.key);
      if (!emptySeatByOffice.has(fact.key)) {
        emptySeatByOffice.set(fact.key, {
          office_key: fact.key,
          seat_label: null,
          effective_on: null,
          vacant_until: null,
          checked_on: fact.evidence.checked_at.slice(0, 10),
          person_key: null,
          person_name: null,
          source: 'stage6-notice',
          source_url: url,
        });
      }
      pushState({
        office_key: fact.key,
        seat_label: null,
        state: 'empty_since',
        effective_on: null,
        vacant_as_of: null,
        vacant_until: null,
        vacant_seats_count: 1,
        person_key: null,
        person_name: null,
        source: 'stage6-notice',
        basis: 'stage6_vacancy_notice',
        source_url: url,
        quote: fact.evidence.quote,
        checked_at: fact.evidence.checked_at,
      });
    } else {
      pushState({
        office_key: fact.key,
        seat_label: null,
        state: 'empty_since',
        effective_on: null,
        vacant_as_of: null,
        vacant_until: null,
        vacant_seats_count: Math.min(Math.trunc(fact.value), office.seats),
        person_key: null,
        person_name: null,
        source: 'stage6-notice',
        basis: 'stage6_vacancy_notice',
        source_url: url,
        quote: fact.evidence.quote,
        checked_at: fact.evidence.checked_at,
      });
    }
  }

  // 4. Explicit seat-state events (`empty_since`, `leaves_on`, `suspended`).
  const eventsOrdered = [...(input.seatEvents ?? [])].sort(
    (a, b) =>
      byteOrder(a.office_key, b.office_key) ||
      byteOrder(a.seat_label ?? '', b.seat_label ?? '') ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.effective_on ?? '', b.effective_on ?? '') ||
      byteOrder(a.source, b.source),
  );
  for (const event of eventsOrdered) {
    const office = officeBySlug.get(event.office_key);
    if (office === undefined) continue;

    if (event.state === 'no_winner') {
      pushState({
        office_key: event.office_key,
        seat_label: event.seat_label,
        state: 'no_winner',
        effective_on: event.effective_on,
        vacant_as_of: null,
        vacant_until: null,
        vacant_seats_count: null,
        person_key: null,
        person_name: null,
        source: event.source,
        basis: event.basis,
        source_url: event.source_url,
        quote: event.quote,
        checked_at: event.checked_at,
      });
      bump(counts, 'seat_no_winner');
      continue;
    }

    if (event.state === 'suspended') {
      if (event.effective_on !== null && input.today < event.effective_on) {
        bump(counts, 'seat_suspension_pending');
        continue;
      }
      pushState({
        office_key: event.office_key,
        seat_label: event.seat_label,
        state: 'suspended',
        effective_on: event.effective_on,
        vacant_as_of: null,
        vacant_until: event.vacant_until,
        vacant_seats_count: null,
        person_key: event.person_key,
        person_name: event.person_name,
        source: event.source,
        basis: event.basis,
        source_url: event.source_url,
        quote: event.quote,
        checked_at: event.checked_at,
      });
      bump(counts, 'seat_suspended');
      continue;
    }

    // Future departure date on either `leaves_on` or `empty_since`: seat is NOT empty yet.
    if (event.effective_on !== null && input.today < event.effective_on) {
      pushState({
        office_key: event.office_key,
        seat_label: event.seat_label,
        state: 'leaves_on',
        effective_on: event.effective_on,
        vacant_as_of: null,
        vacant_until: event.vacant_until,
        vacant_seats_count: null,
        person_key: event.person_key,
        person_name: event.person_name,
        source: event.source,
        basis: event.basis,
        source_url: event.source_url,
        quote: event.quote,
        checked_at: event.checked_at,
      });
      bump(counts, 'seat_leaves_on');
      continue;
    }

    // Active `empty_since` or matured `leaves_on` (`today >= effective_on`).
    if (hasSuccessorForEvent(event, office, currentByOffice, people)) {
      continue;
    }

    const directive: VacantSeatDirective = {
      office_key: event.office_key,
      seat_label: event.seat_label,
      effective_on: event.effective_on,
      vacant_until: event.vacant_until,
      checked_on: event.checked_at.slice(0, 10),
      person_key: event.person_key,
      person_name: event.person_name,
      source: event.source,
      source_url: event.source_url,
    };

    if (isSingleSeat(office)) {
      vacantOfficeSlugs.add(event.office_key);
      // An explicit seat event with an effective day or departing person refines undated vacancies.
      const existing = emptySeatByOffice.get(event.office_key);
      if (
        existing === undefined ||
        (existing.effective_on === null && directive.effective_on !== null) ||
        (existing.person_name === null && directive.person_name !== null)
      ) {
        emptySeatByOffice.set(event.office_key, directive);
      }
    } else if (event.seat_label !== null) {
      addBoardDirective(vacantSeatsByBoard, directive);
    }

    const vacantSeatsCount =
      isSingleSeat(office) || event.seat_label !== null
        ? 1
        : event.vacant_seats_count !== null
          ? Math.min(event.vacant_seats_count, office.seats)
          : null;

    pushState({
      office_key: event.office_key,
      seat_label: event.seat_label,
      state: 'empty_since',
      effective_on: event.effective_on,
      vacant_as_of: event.effective_on,
      vacant_until: event.vacant_until,
      vacant_seats_count: vacantSeatsCount,
      person_key: event.person_key,
      person_name: event.person_name,
      source: event.source,
      basis: event.basis,
      source_url: event.source_url,
      quote: event.quote,
      checked_at: event.checked_at,
    });
    if (event.vacant_until !== null && input.today >= event.vacant_until) {
      bump(counts, 'seat_vacancy_review_due');
    } else {
      bump(counts, 'seat_vacant_active');
    }
  }

  seatStates.sort(
    (a, b) =>
      byteOrder(a.office_key, b.office_key) ||
      byteOrder(a.seat_label ?? '', b.seat_label ?? '') ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.effective_on ?? '', b.effective_on ?? '') ||
      byteOrder(a.source, b.source),
  );

  return {
    vacantOfficeSlugs,
    emptySeatByOffice,
    vacantSeatsByBoard,
    seatStates,
    reviewQuestions,
    counts,
  };
}
