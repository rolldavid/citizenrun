// A law may govern many offices and paths. The extraction and the full-edition scan
// independently reduce each complete field to the same order-insensitive claim.
// Keep private receipts small. They contain no names, addresses or raw citations.
import { createHash } from 'node:crypto';
import { IsoInstantSchema, SlugSchema } from '@citizenrun/shared';
import type { BElection, BFilingTrack, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { canonicalJson } from '../lib/confidence.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { checkedCalendarSource, type RuleChecks } from './rule-checks.ts';

export const CALENDAR_EVIDENCE_FILE = 'calendar_office_checks';
export const calendarFields = ['upcoming', 'track', 'filingDestination', 'cutoffTime'] as const;
export type CalendarField = (typeof calendarFields)[number];
export const CalendarReceipt = z.strictObject({
  office: SlugSchema,
  field: z.enum(calendarFields),
  digest: z.string().regex(/^[0-9a-f]{64}$/u),
  checked: IsoInstantSchema,
});
type Receipt = z.infer<typeof CalendarReceipt>;
type Scope = { unit: string; type: string; district: string | null; seats: number };
type Ref = Pick<
  OfficeRefRow,
  'slug' | 'office_type_id' | 'jurisdiction_key' | 'district_key' | 'seats'
>;
type Proof = FieldMetaRow | BFilingTrack;
type Items = { digests: string[]; earliest: string };
type Group = Partial<Record<CalendarField, Items | null>>;
export type CalendarClaim = Pick<Receipt, 'digest' | 'checked'>;
export type CalendarClaims = Partial<Record<CalendarField, CalendarClaim>>;
type Input = { state: string; checks: RuleChecks; now: Date };
type Context = { office: string; date: string; context: string | null };

function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function bindRules(digest: string, sha: string) {
  return hash([CALENDAR_EVIDENCE_FILE, sha, digest]);
}

export function calendarClaims(day: string, input?: Input) {
  const groups = new Map<string, Group>();
  function group(office: string) {
    let items = groups.get(office);
    if (!items) {
      items = {};
      groups.set(office, items);
    }
    return items;
  }
  function add(
    items: Group,
    field: CalendarField,
    digest: string | null,
    proofs: (Proof | undefined)[],
  ) {
    if (items[field] === null) return;
    let earliest = items[field]?.earliest;
    for (const proof of proofs) {
      if (
        !digest ||
        !proof?.checked_at ||
        !proof.source_url ||
        !proof.quote ||
        !proof.rule_citation ||
        (input && !checkedCalendarSource(input.state, proof, input.checks, input.now))
      ) {
        items[field] = null;
        return;
      }
      if (!earliest || proof.checked_at < earliest) earliest = proof.checked_at;
    }
    if (!digest || !earliest) return;
    const digests = items[field]?.digests ?? [];
    digests.push(digest);
    items[field] = { digests, earliest };
  }
  function election(e: BElection): Context {
    const proof = e.field_meta.election_date;
    const context =
      !e.deadline_conflict && proof?.rule_citation && e.election_date >= day
        ? hash([
            e.source_key,
            e.office_key,
            e.kind,
            e.party,
            e.election_date,
            e.turnout_class,
            e.elects_outright,
            canonicalJson(proof),
          ])
        : null;
    if (e.election_date >= day) add(group(e.office_key), 'upcoming', context, [proof]);
    return { office: e.office_key, date: e.election_date, context };
  }
  function track(e: Context, t: BFilingTrack) {
    if (e.date < day) return;
    const items = group(e.office);
    const close = t.closes_on;
    const valid = !!close && close <= e.date && !!t.opens_on && t.opens_on <= close;
    const digest =
      valid && e.context && t.basis === 'computed' ? hash([e.context, canonicalJson(t)]) : null;
    // S05 computed tracks use the row itself for the closing citation. An
    // opening with a different citation always has a distinct proof. Never
    // replace an existing low, withdrawn or stale field proof with row text.
    const base: Proof[] = [t];
    if (t.field_meta.opens_on) base.push(t.field_meta.opens_on);
    if (t.field_meta.closes_on) base.push(t.field_meta.closes_on);
    add(items, 'track', digest, base);
    if (close && close < day) return;
    // A route without a destination cannot verify a complete set of destinations.
    // An unstated cutoff does not get credit from a different path's explicit time.
    add(items, 'filingDestination', t.where_to_file?.trim() ? digest : null, [
      ...base,
      t.field_meta.where_to_file,
    ]);
    add(items, 'cutoffTime', t.closes_time ? digest : null, [...base, t.field_meta.closes_time]);
  }
  function take(state: string, office: string, scope: Scope) {
    const items = groups.get(office);
    groups.delete(office);
    if (!items) return;
    const result: CalendarClaims = {};
    for (const field of calendarFields) {
      const value = items[field];
      if (!value || new Set(value.digests).size !== value.digests.length) continue;
      const digest = hash([
        state,
        office,
        scope.unit,
        scope.type,
        scope.district,
        scope.seats,
        field,
        value.digests.sort(),
      ]);
      result[field] = { digest, checked: value.earliest };
    }
    return Object.keys(result).length ? result : undefined;
  }
  return { election, track, take };
}

// S04 and S05 only write if S03 supplied an exact, directly checked document. A
// publication containing extra rows, amended routes, or a changed map won't match.
export function calendarReceipts(
  input: Input & {
    day: string;
    sha256?: string;
    refs: readonly Ref[];
    elections: readonly BElection[];
    tracks?: readonly BFilingTrack[];
  },
): Receipt[] {
  if (!input.sha256 || !input.checks.size) return [];
  const claims = calendarClaims(input.day, input);
  const contexts = new Map<string, Context>();
  for (const e of input.elections) {
    const ctx = claims.election(e);
    if (input.tracks) {
      if (contexts.has(e.source_key)) return [];
      contexts.set(e.source_key, ctx);
    }
  }
  for (const track of input.tracks ?? []) {
    const ctx = contexts.get(track.election_key);
    if (!ctx) return [];
    claims.track(ctx, track);
  }
  const seen = new Set<string>(),
    disputed = new Set<string>();
  for (const r of input.refs) {
    if (seen.has(r.slug)) disputed.add(r.slug);
    seen.add(r.slug);
  }
  const rows: Receipt[] = [];
  for (const ref of input.refs) {
    const office = ref.slug;
    if (disputed.has(office)) continue;
    const fields = claims.take(input.state, office, {
      unit: ref.jurisdiction_key,
      district: ref.district_key,
      type: ref.office_type_id,
      seats: ref.seats,
    });
    if (!fields) continue;
    for (const field of calendarFields) {
      if ((field === 'upcoming') === !!input.tracks) continue;
      const item = fields[field];
      if (item)
        rows.push({
          office,
          field,
          digest: bindRules(item.digest, input.sha256),
          checked: item.checked,
        });
    }
  }
  return rows;
}
