import { nameKey, type BJurisdiction, type BOffice, type Logger } from '@citizenrun/shared';
import { resolveDirectoryCheck } from './roster-retention.ts';
import {
  AK_COUNCILS,
  akCouncilFact,
  akCouncilPeriod,
  akCouncilTerms,
} from '../../sources/state-local-rosters/ak-councils.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

type AkRowOfficeTitle = 'City Council' | 'Borough Assembly' | 'Mayor';

function isAkRowTitle(title: string | null): title is AkRowOfficeTitle {
  return title === 'City Council' || title === 'Borough Assembly' || title === 'Mayor';
}

function proof(row: DirectoryHolder, day: string) {
  if (!isAkRowTitle(row.office_title) || (row.unit_kind !== 'city' && row.unit_kind !== 'county')) {
    return false;
  }
  const entityPrefix = row.unit_kind === 'city' ? 'City of ' + row.unit_name : row.unit_name;
  const fact = akCouncilFact(row.unit_name, row.name ?? '', row.term_end ?? '', day, {
    asOf: row.as_of ?? '',
    unitKind: row.unit_kind,
    officeTitle: row.office_title,
    entityPrefix,
  });
  const p = fact?.holder;
  return Boolean(
    fact &&
    p &&
    row.office_title === fact.officeTitle &&
    row.unit_kind === fact.unit.kind &&
    row.name === p.full &&
    row.first === p.first &&
    row.middle === p.middle &&
    row.last === p.last &&
    row.suffix === p.suffix &&
    // The list writes a city in two ways (City of Mcgrath, McGrath).
    row.quote.toLowerCase() === fact.quote.toLowerCase() &&
    row.source_url === fact.sourceUrl &&
    row.as_of === fact.asOf &&
    row.read_on === day &&
    !row.term_start &&
    !row.term_years &&
    !row.saved_at &&
    !row.roster_party &&
    !row.body_name &&
    !row.body_page &&
    !row.body_size &&
    !row.seat &&
    !row.council_term &&
    !row.unit_site &&
    !row.meeting_schedule &&
    !row.role,
  );
}

// Undivided at-large city council, borough assembly, or single-seat mayor office on a verified AK unit.
function validOffice(
  r: OfficeRefRow,
  o: BOffice | undefined,
  unit: BJurisdiction,
  title: AkRowOfficeTitle,
) {
  if (
    !o ||
    !unit.census_active ||
    !unit.census_id ||
    unit.source_key !== 'census:' + unit.census_id ||
    o.slug !== r.slug ||
    o.source_key !== r.slug ||
    o.placeholder ||
    r.office_type_id !== o.office_type_id ||
    r.origin !== 's04-expand' ||
    r.jurisdiction_key !== unit.source_key ||
    o.jurisdiction_key !== r.jurisdiction_key ||
    r.district_key !== o.district_key ||
    r.party !== null ||
    r.partisan === true ||
    o.partisan !== r.partisan ||
    o.seats !== r.seats ||
    r.seats < 1 ||
    r.stagger_group !== null
  ) {
    return false;
  }

  if (title === 'City Council') {
    return (
      r.jurisdiction_kind === 'city' &&
      r.office_type_id === 'city-council' &&
      /^tiger:place:02\d{5}$/.test(r.district_key) &&
      r.schedule === 'ak_muni_regular' &&
      r.track_set === 'ak_muni_local'
    );
  }
  if (title === 'Borough Assembly') {
    return (
      (r.jurisdiction_kind === 'county' || r.jurisdiction_kind === 'city') &&
      r.office_type_id === 'county-commission' &&
      /^tiger:(?:county:02\d{3}|place:02\d{5})$/.test(r.district_key)
    );
  }
  // Mayor (either municipal `mayor` or borough `county-executive` with Mayor in title).
  return (
    r.seats === 1 &&
    (r.office_type_id === 'mayor' ||
      (r.office_type_id === 'county-executive' && /\bmayor\b/iu.test(o.title))) &&
    /^tiger:(?:county:02\d{3}|place:02\d{5})$/.test(r.district_key)
  );
}

export function akCouncilSeats(input: {
  read: RosterRead<StoredDirectories>;
  now: Date;
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
  log?: Logger;
}): RosterHolding[] {
  const { read, now } = input,
    { payload } = read,
    key = AK_COUNCILS.key,
    today = now.toISOString().slice(0, 10);
  const check = resolveDirectoryCheck(read, key, now.getTime());
  if (
    read.state !== 'AK' ||
    read.source !== 'directories' ||
    check === null ||
    !akCouncilPeriod(check.day) ||
    !akCouncilPeriod(today)
  )
    return [];
  const { at, day } = check;
  const unitKey = (name: string) =>
    name
      .toLowerCase()
      .replace(/[’']/gu, '')
      .replace(/\bst\.?\s+/gu, 'saint ')
      .replace(/\bmt\.?\s+/gu, 'mount ')
      .replace(/[-.]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const akUnits = input.units.filter(
    (u) => u.state === 'AK' && (u.kind === 'city' || u.kind === 'county'),
  );
  const groups = new Map<
    string,
    {
      readonly unitKind: 'city' | 'county';
      readonly lookupName: string;
      readonly officeTitle: AkRowOfficeTitle;
      readonly rows: DirectoryHolder[];
    }
  >();
  const listed = payload.rows.filter((row) => row.directory === key);
  const lookupNameOf = (row: DirectoryHolder) =>
    row.unit_kind === 'city' ? unitKey(row.unit_name + ' city') : unitKey(row.unit_name);
  const placeOf = (row: DirectoryHolder) => `${row.unit_kind ?? ''}|${lookupNameOf(row)}`;
  // A row without a valid proof, or a person on two rows, holds back its own city or borough only.
  const held = new Set<string>();
  const identities = new Map<string, string>();
  for (const row of listed) {
    const place = placeOf(row);
    const id = nameKey(row.first, row.last);
    const other = id ? identities.get(id) : undefined;
    if (!proof(row, day) || !id || other !== undefined) held.add(place);
    if (other !== undefined) held.add(other);
    if (id) identities.set(id, place);
  }
  const heldOffices = new Set<string>();
  let heldRows = 0;
  for (const row of listed) {
    const lookupName = lookupNameOf(row);
    if (held.has(placeOf(row))) {
      heldRows += 1;
      const unit = akUnits.find((u) => u.kind === row.unit_kind && unitKey(u.name) === lookupName);
      if (unit && isAkRowTitle(row.office_title)) {
        heldOffices.add(`${unit.name} ${row.office_title}`);
      }
      continue;
    }
    // A kept read can be older than a term: a row whose own term year has passed is not seated.
    if (!akCouncilTerms([row.term_end ?? ''], today)) continue;
    if (
      !isAkRowTitle(row.office_title) ||
      (row.unit_kind !== 'city' && row.unit_kind !== 'county')
    ) {
      continue;
    }
    const groupKey = `${row.unit_kind}|${lookupName}|${row.office_title}`;
    const existing = groups.get(groupKey);
    if (existing !== undefined) {
      existing.rows.push(row);
    } else {
      groups.set(groupKey, {
        unitKind: row.unit_kind,
        lookupName,
        officeTitle: row.office_title,
        rows: [row],
      });
    }
  }
  if (heldRows > 0) {
    input.log?.warn('local.ak_councils_held', {
      state: 'AK',
      rows: heldRows,
      offices: [...heldOffices],
    });
  }
  const out: RosterHolding[] = [];
  for (const group of groups.values()) {
    const { rows, unitKind, lookupName, officeTitle } = group;
    if (
      !akCouncilTerms(
        rows.map((r) => r.term_end ?? ''),
        day,
      )
    )
      continue;
    const kindUnits = akUnits.filter((u) => u.kind === unitKind);
    const matches = kindUnits.filter((u) => unitKey(u.name) === lookupName);
    const unit = matches[0];
    if (
      !unit ||
      matches.length !== 1 ||
      kindUnits.filter((u) => u.source_key === unit.source_key).length !== 1
    )
      continue;
    const officeTypes: readonly string[] =
      officeTitle === 'City Council'
        ? ['city-council']
        : officeTitle === 'Borough Assembly'
          ? ['county-commission']
          : ['mayor', 'county-executive'];
    const candidates = input.refs.filter(
      (r) => r.jurisdiction_key === unit.source_key && officeTypes.includes(r.office_type_id),
    );
    const r = candidates[0];
    if (
      !r ||
      candidates.length !== 1 ||
      rows.length > r.seats ||
      input.blocked.has(r.slug) ||
      input.refs.filter((x) => x.slug === r.slug).length !== 1 ||
      !validOffice(r, input.records.get(r.slug), unit, officeTitle)
    )
      continue;
    for (const row of rows) {
      if (!row.name) continue;
      out.push({
        kind: 'directory',
        ...(check.carried ? { carried: true as const } : {}),
        officeKey: r.slug,
        name: row.name,
        first: row.first,
        middle: row.middle,
        last: row.last,
        suffix: row.suffix,
        seatLabel: null,
        since: null,
        termEnd: null,
        sinceProof: null,
        termEndProof: null,
        website: null,
        proof: {
          source_url: row.source_url,
          quote: row.quote,
          confidence: 'medium',
          checked_at: at,
        },
      });
    }
  }
  return out;
}
