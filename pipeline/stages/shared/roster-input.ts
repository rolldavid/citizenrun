// A roster joins to a specific list of offices. Changing a fee, pay value, probe time or
// candidate must not trigger another visit to a clerk. Seat boundaries and capacity do.
import { createHash } from 'node:crypto';
import type { BOffice } from '@citizenrun/shared';
import type { OfficeRefRow } from './office-ref.ts';
import type { StageMeta } from '../../lib/runner.ts';

export type RosterStage = 's02-known' | 's04-expand';
type Ref = Pick<
  OfficeRefRow,
  | 'slug'
  | 'identity'
  | 'origin'
  | 'template_key'
  | 'office_type_id'
  | 'jurisdiction_key'
  | 'jurisdiction_kind'
  | 'district_key'
  | 'county_geoid'
  | 'party'
  | 'party_selection'
  | 'partisan'
  | 'seats'
  | 'body_size'
  | 'term_years'
  | 'stagger_group'
  | 'ramp'
  | 'elected_in_part'
>;
type Office = Pick<
  BOffice,
  | 'slug'
  | 'title'
  | 'placeholder'
  | 'jurisdiction_key'
  | 'district_key'
  | 'office_type_id'
  | 'seats'
  | 'body_size'
  | 'term_years'
  | 'party_selection'
  | 'partisan'
>;
function name(stage: RosterStage) {
  return stage === 's04-expand' ? 'roster_expanded_keys' : 'roster_known_keys';
}

export function rosterInput(stage: RosterStage, refs: readonly Ref[], offices: readonly Office[]) {
  const hash = createHash('sha256').update(stage);
  // Preserve multiplicity and sort the two sets separately. A duplicate, missing ref or
  // office without a ref is significant even if its slug is already present.
  const refRows = refs.map((r) =>
    JSON.stringify([
      r.slug,
      r.identity,
      r.origin,
      r.template_key,
      r.office_type_id,
      r.jurisdiction_key,
      r.jurisdiction_kind,
      r.district_key,
      r.county_geoid,
      r.party,
      r.party_selection,
      r.partisan,
      r.seats,
      r.body_size,
      r.term_years,
      r.stagger_group,
      r.ramp ?? null,
      r.elected_in_part ?? false,
    ]),
  );
  const officeRows = offices.map((o) =>
    JSON.stringify([
      o.slug,
      o.title,
      o.placeholder,
      o.jurisdiction_key,
      o.district_key,
      o.office_type_id,
      o.seats,
      o.body_size,
      o.term_years,
      o.party_selection,
      o.partisan,
    ]),
  );
  for (const row of refRows.sort()) hash.update('\nref:').update(row);
  for (const row of officeRows.sort()) hash.update('\noffice:').update(row);
  return {
    name: name(stage),
    passed: true,
    detail: 'v1:' + String(refs.length) + ':' + String(offices.length) + ':' + hash.digest('hex'),
  };
}

type Input = Pick<StageMeta, 'checks'> | null;
function fingerprint(source: Input, stage: RosterStage) {
  const found = source?.checks.filter((c) => c.name === name(stage));
  const first = found?.[0];
  if (
    !found ||
    found.length !== 1 ||
    !first?.passed ||
    !/^v1:\d+:\d+:[0-9a-f]{64}$/u.test(first.detail)
  )
    return null;
  return first.detail;
}

export function inventoryMatch(stage: RosterStage, written: Input, read: Input) {
  const supply = fingerprint(written, stage);
  const used = fingerprint(read, stage);
  if (supply === null || used === null) return 'unknown';
  return supply === used ? 'same' : 'changed';
}
