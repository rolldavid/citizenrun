import { nameKey } from '@citizenrun/shared';
import {
  justiceClass,
  justicePeriod,
  justiceRow,
  justiceUnits,
  VT_JP,
  VT_JP_DATE,
} from '../../sources/state-local-rosters/vt-justices.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { DirectoryHolder } from './state.ts';
import type { VtRosterInput } from './vt-towns.ts';

// Treat the register as supplemental, including where the register lists fewer
// people than the legal capacity. Absence never proves a vacancy. Discard a
// whole municipality if we cannot reconstruct all its printed entries.
export function vtJusticeHoldings(input: VtRosterInput): RosterHolding[] {
  const { read, today } = input;
  const at = read.payload.attempted_at?.[VT_JP] ?? read.read_at;
  const day = at.slice(0, 10);
  if (
    read.state !== 'VT' ||
    read.source !== 'directories' ||
    read.payload.outcomes[VT_JP] !== 'ok' ||
    !justicePeriod(day) ||
    !justicePeriod(today) ||
    read.read_at.slice(0, 10) > today ||
    day > today ||
    !(Date.parse(at) <= Date.parse(read.read_at)) ||
    !(Date.parse(today) - Date.parse(day) <= 7 * 86400000)
  )
    return [];
  const groups = new Map<string, DirectoryHolder[]>();
  for (const row of read.payload.rows) {
    if (row.directory !== VT_JP) continue;
    const group = groups.get(row.unit_name) ?? [];
    group.push(row);
    groups.set(row.unit_name, group);
  }
  const out: RosterHolding[] = [];
  for (const spec of justiceUnits) {
    const rows = groups.get(spec.label);
    if (rows?.length !== spec.cells) continue;
    const units = input.units.filter(
      (u) => u.state === 'VT' && u.kind === spec.kind && u.name === spec.name,
    );
    const unit = units[0];
    if (
      !unit?.census_active ||
      units.length !== 1 ||
      input.units.filter((u) => u.source_key === unit.source_key).length !== 1 ||
      justiceClass(unit.population)?.seats !== spec.seats
    )
      continue;
    const refs = input.refs.filter(
      (r) =>
        r.jurisdiction_key === unit.source_key &&
        r.office_type_id === 'trial-judge' &&
        r.template_key?.startsWith('justices-of-the-peace-'),
    );
    const ref = refs[0];
    if (
      !ref ||
      refs.length !== 1 ||
      ref.template_key !== spec.template ||
      ref.origin !== 's04-expand' ||
      ref.district_key !== spec.district ||
      ref.county_geoid !== spec.countyCode ||
      ref.jurisdiction_kind !== spec.kind ||
      ref.seats !== spec.seats ||
      ref.body_size !== spec.seats ||
      ref.template_seats !== spec.seats ||
      ref.population !== unit.population ||
      ref.term_years !== 2 ||
      ref.track_set !== 'vt_court_jp' ||
      ref.schedule !== 'vt_court_jp' ||
      ref.party !== null ||
      !ref.partisan ||
      ref.stagger_group !== null ||
      input.blocked.has(ref.slug)
    )
      continue;
    const o = input.records.get(ref.slug);
    if (
      !o ||
      o.placeholder ||
      o.slug !== ref.slug ||
      o.source_key !== ref.slug ||
      o.title !== 'Justice of the peace, ' + spec.name ||
      o.office_type_id !== 'trial-judge' ||
      o.jurisdiction_key !== unit.source_key ||
      o.district_key !== spec.district ||
      o.seats !== spec.seats ||
      o.body_size !== spec.seats ||
      o.term_years !== 2 ||
      !o.partisan
    )
      continue;
    const group: RosterHolding[] = [];
    const names = new Set<string>();
    for (const row of rows) {
      const proof = justiceRow(spec, row.name ?? '', day);
      const p = proof?.holder;
      const key = nameKey(row.first, row.last);
      if (
        !key ||
        names.has(key) ||
        !p ||
        row.quote !== proof.quote ||
        row.source_url !== proof.sourceUrl ||
        row.as_of !== VT_JP_DATE ||
        row.read_on !== day ||
        row.unit_kind !== spec.kind ||
        row.office_title !== proof.officeTitle ||
        row.first !== p.first ||
        row.last !== p.last ||
        row.middle !== p.middle ||
        row.suffix !== p.suffix ||
        row.term_start ||
        row.term_end ||
        row.term_years ||
        row.saved_at ||
        row.role ||
        row.roster_party ||
        row.council_term ||
        row.seat ||
        row.body_name ||
        row.body_size ||
        row.unit_site ||
        row.body_page ||
        row.meeting_schedule
      )
        break;
      names.add(key);
      group.push({
        kind: 'directory',
        officeKey: ref.slug,
        name: p.full,
        first: p.first,
        last: p.last,
        middle: p.middle,
        suffix: p.suffix,
        seatLabel: null,
        since: null,
        termEnd: null,
        website: null,
        sinceProof: null,
        termEndProof: null,
        proof: {
          source_url: proof.sourceUrl,
          quote: proof.quote,
          confidence: 'medium',
          checked_at: at,
        },
      });
    }
    if (group.length === spec.cells) out.push(...group);
  }
  return out;
}
