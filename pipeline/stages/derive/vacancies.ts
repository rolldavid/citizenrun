// PIPE-derived step 4: `vacant_seats_up_next` where a source states a vacancy: a current Legistar
// office record that names the seat vacant (stage 9b's `vacancies`), or a stage 6 notice or roster.
// A missing holder is never a vacancy (PC-62). A stated vacancy is not derived: no derived mark. Pure.
import { SafeUrlSchema } from '@citizenrun/shared';
import type { BOffice, FieldMetaRow } from '@citizenrun/shared';
import type { Fact } from '../../lib/facts.ts';
import { isCurrentRecord, recordQuote } from '../local/holders.ts';
import type { VacancyRow } from '../local/holders.ts';
import { isVacancyRecord } from '../local/match.ts';
import type { LegistarClientState } from '../local/state.ts';
import { DERIVE_STAGE, bump, byteOrder, isSingleSeat, proofEvidence } from './output.ts';
import type { Counts, DerivedFact } from './output.ts';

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

export type VacanciesInput = {
  readonly offices: readonly BOffice[];
  readonly legistar: readonly StatedVacancy[];
  /** Stage 6's `vacant_seats_up_next` facts on offices. */
  readonly stage6: readonly Fact[];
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
  const facts: DerivedFact[] = [];
  const slugs = [...new Set([...legistar.keys(), ...stage6.keys()])].sort(byteOrder);
  for (const slug of slugs) {
    const office = offices.get(slug);
    const rows = (legistar.get(slug) ?? []).sort(
      (a, b) =>
        byteOrder(a.row.seat_label ?? '', b.row.seat_label ?? '') ||
        byteOrder(a.row.start ?? '', b.row.start ?? ''),
    );
    const notices = stage6.get(slug) ?? [];
    if (office === undefined || office.seats_up_next === null) {
      bump(counts, 'vacancy_seat_unknown');
      continue;
    }
    let stated: number;
    if (isSingleSeat(office)) {
      stated = 1;
    } else if (office.seats_up_next === office.seats && rows.length > 0) {
      stated = rows.length;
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
    if (out.length === 0) continue;
    facts.push(...out);
    bump(counts, 'vacancies');
  }
  return { facts, counts };
}
