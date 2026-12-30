import { nameKey, type BJurisdiction, type BOffice, type Logger } from '@citizenrun/shared';
import { resolveDirectoryCheck } from './roster-retention.ts';
import {
  AK_COUNCILS,
  AK_COUNCIL_LAYER_URLS,
  akCouncilFact,
  akCouncilPeriod,
  akCouncilTerms,
  akExpectedEntityPrefix,
} from '../../sources/state-local-rosters/ak-councils.ts';
import type { ListedHolderRow, RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

type AkRowOfficeTitle = 'City Council' | 'Borough Assembly' | 'Mayor';

const VALID_MUNI_SCHEDULES: ReadonlySet<string> = new Set([
  'ak_muni_regular',
  'ak_muni_charter',
  'ak_muni_ketchikan',
  'ak_muni_north_pole',
]);

function isAkRowTitle(title: string | null): title is AkRowOfficeTitle {
  return title === 'City Council' || title === 'Borough Assembly' || title === 'Mayor';
}

function proof(row: DirectoryHolder, day: string) {
  if (
    !isAkRowTitle(row.office_title) ||
    (row.unit_kind !== 'city' && row.unit_kind !== 'county') ||
    !AK_COUNCIL_LAYER_URLS.has(row.source_url)
  ) {
    return false;
  }
  const entityPrefix = akExpectedEntityPrefix(row.unit_name, row.unit_kind);
  const fact = akCouncilFact(row.unit_name, row.name ?? '', row.term_end ?? '', day, {
    asOf: row.as_of ?? '',
    unitKind: row.unit_kind,
    officeTitle: row.office_title,
    entityPrefix,
    sourceUrl: row.source_url,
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
    // The list writes a place in two cases (City of Mcgrath, Clark'S Point, municipality of Skagway).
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

function validBaseOffice(
  r: OfficeRefRow,
  o: BOffice | undefined,
  unit: BJurisdiction,
  allowStaggerGroup: boolean,
): o is BOffice {
  return Boolean(
    o &&
    unit.census_active &&
    unit.census_id &&
    unit.source_key === 'census:' + unit.census_id &&
    o.slug === r.slug &&
    o.source_key === r.slug &&
    !o.placeholder &&
    r.office_type_id === o.office_type_id &&
    r.origin === 's04-expand' &&
    r.jurisdiction_key === unit.source_key &&
    o.jurisdiction_key === r.jurisdiction_key &&
    r.district_key === o.district_key &&
    r.party === null &&
    r.partisan !== true &&
    o.partisan === r.partisan &&
    o.seats === r.seats &&
    r.seats >= 1 &&
    (allowStaggerGroup || r.stagger_group === null),
  );
}

// Undivided at-large city council, borough assembly, or single-seat mayor office on a verified AK unit.
function validOffice(
  r: OfficeRefRow,
  o: BOffice | undefined,
  unit: BJurisdiction,
  title: AkRowOfficeTitle,
) {
  if (!validBaseOffice(r, o, unit, title === 'Mayor')) return false;

  if (title === 'City Council') {
    return (
      r.jurisdiction_kind === 'city' &&
      r.office_type_id === 'city-council' &&
      /^tiger:place:02\d{5}$/.test(r.district_key) &&
      r.schedule !== null &&
      VALID_MUNI_SCHEDULES.has(r.schedule) &&
      r.track_set === 'ak_muni_local'
    );
  }
  if (title === 'Borough Assembly') {
    if (r.office_type_id === 'county-commission') {
      return (
        (r.jurisdiction_kind === 'county' || r.jurisdiction_kind === 'city') &&
        /^tiger:(?:county:02\d{3}|place:02\d{5})$/.test(r.district_key)
      );
    }
    // Unified municipalities (Sitka, Wrangell) model their assemblies on `city-council`.
    return (
      r.jurisdiction_kind === 'city' &&
      r.office_type_id === 'city-council' &&
      /^tiger:place:02\d{5}$/.test(r.district_key) &&
      r.schedule !== null &&
      VALID_MUNI_SCHEDULES.has(r.schedule) &&
      r.track_set === 'ak_muni_local'
    );
  }
  // Mayor (either municipal `mayor` or borough/unified `county-executive` with Mayor in title).
  return (
    r.seats === 1 &&
    (r.office_type_id === 'mayor' ||
      (r.office_type_id === 'county-executive' && /\bmayor\b/iu.test(o.title))) &&
    /^tiger:(?:county:02\d{3}|place:02\d{5})$/.test(r.district_key)
  );
}

// Multi-district borough/unified assembly office (e.g. Anchorage Assembly Districts 1-6) whose
// members cannot be assigned a district from the DCRA layer because the layer prints none.
function validDistrictAssemblyOffice(r: OfficeRefRow, o: BOffice | undefined, unit: BJurisdiction) {
  return (
    validBaseOffice(r, o, unit, false) &&
    (r.jurisdiction_kind === 'county' || r.jurisdiction_kind === 'city') &&
    r.office_type_id === 'county-commission'
  );
}

function makeHolding(
  row: DirectoryHolder,
  officeKey: string,
  at: string,
  carried: boolean,
  role?: 'Mayor',
): RosterHolding {
  const holdingProof = {
    source_url: row.source_url,
    quote: row.quote,
    confidence: 'medium' as const,
    checked_at: at,
  };
  const termEnd = row.term_end ?? null;
  return {
    kind: 'directory',
    ...(carried ? { carried: true as const } : {}),
    officeKey,
    name: row.name ?? '',
    first: row.first,
    middle: row.middle,
    last: row.last,
    suffix: row.suffix,
    seatLabel: null,
    since: null,
    termEnd,
    sinceProof: null,
    termEndProof: termEnd === null ? null : holdingProof,
    website: null,
    ...(role ? { role } : {}),
    proof: holdingProof,
  };
}

export function akCouncilSeats(input: {
  read: RosterRead<StoredDirectories>;
  now: Date;
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
  listed?: ListedHolderRow[];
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
  const listed = payload.rows.filter((row) => row.directory === key);
  const lookupNameOf = (row: DirectoryHolder) => {
    if (row.unit_kind === 'city') {
      if (/\b(?:municipality|city\s+and\s+borough|city)$/iu.test(row.unit_name)) {
        return unitKey(row.unit_name);
      }
      return unitKey(row.unit_name + ' city');
    }
    return unitKey(row.unit_name);
  };
  const placeOf = (row: DirectoryHolder) => `${row.unit_kind ?? ''}|${lookupNameOf(row)}`;

  // A row without a valid proof, a person listed in two different places, or a person listed twice
  // in the same office holds back only the affected place(s). The same person holding a Mayor row
  // and a Council/Assembly row in the same municipality is valid (e.g. second-class cities under
  // AS 29.20.230(b)) and never triggers a hold.
  const held = new Set<string>();
  const identities = new Map<string, { readonly place: string; readonly titles: Set<string> }>();
  for (const row of listed) {
    const place = placeOf(row);
    const id = nameKey(row.first, row.last);
    const title = isAkRowTitle(row.office_title) ? row.office_title : null;
    if (!proof(row, day) || !id || title === null) held.add(place);
    if (id) {
      const other = identities.get(id);
      if (other !== undefined) {
        if (other.place !== place) {
          held.add(place);
          held.add(other.place);
        } else if (title === null || other.titles.has(title)) {
          held.add(place);
        } else {
          other.titles.add(title);
        }
      } else {
        identities.set(id, { place, titles: new Set(title === null ? [] : [title]) });
      }
    }
  }

  type PlaceRows = {
    readonly unitKind: 'city' | 'county';
    readonly lookupName: string;
    readonly councilRows: DirectoryHolder[];
    readonly assemblyRows: DirectoryHolder[];
    readonly mayorRows: DirectoryHolder[];
  };
  const places = new Map<string, PlaceRows>();
  const heldOffices = new Set<string>();
  let heldRows = 0;

  for (const row of listed) {
    const lookupName = lookupNameOf(row);
    const place = placeOf(row);
    if (held.has(place)) {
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
    let entry = places.get(place);
    if (entry === undefined) {
      entry = {
        unitKind: row.unit_kind,
        lookupName,
        councilRows: [],
        assemblyRows: [],
        mayorRows: [],
      };
      places.set(place, entry);
    }
    if (row.office_title === 'City Council') entry.councilRows.push(row);
    else if (row.office_title === 'Borough Assembly') entry.assemblyRows.push(row);
    else entry.mayorRows.push(row);
  }

  if (heldRows > 0) {
    input.log?.warn('local.ak_councils_held', {
      state: 'AK',
      rows: heldRows,
      offices: [...heldOffices],
    });
  }

  const out: RosterHolding[] = [];
  for (const place of places.values()) {
    const { unitKind, lookupName, councilRows, assemblyRows, mayorRows } = place;
    const kindUnits = akUnits.filter((u) => u.kind === unitKind);
    const matches = kindUnits.filter((u) => unitKey(u.name) === lookupName);
    const unit = matches[0];
    if (
      !unit ||
      matches.length !== 1 ||
      kindUnits.filter((u) => u.source_key === unit.source_key).length !== 1
    )
      continue;

    // Determine whether this unit has an elected mayor office or is a second-class city whose
    // mayor is a member of the city council (AS 29.20.230(b)).
    const mayorTermsOk =
      mayorRows.length > 0 &&
      akCouncilTerms(
        mayorRows.map((r) => r.term_end ?? ''),
        day,
      );
    const mayorCandidates = mayorTermsOk
      ? input.refs.filter(
          (r) =>
            r.jurisdiction_key === unit.source_key &&
            (r.office_type_id === 'mayor' || r.office_type_id === 'county-executive'),
        )
      : [];
    const secondClassMayor: DirectoryHolder | null =
      mayorTermsOk && mayorCandidates.length === 0 && unitKind === 'city' && mayorRows.length === 1
        ? (mayorRows[0] ?? null)
        : null;

    // 1. City Council rows (plus second-class city mayor under AS 29.20.230(b)).
    if (councilRows.length > 0 || secondClassMayor !== null) {
      const councilTermsOk =
        councilRows.length === 0 ||
        akCouncilTerms(
          councilRows.map((r) => r.term_end ?? ''),
          day,
        );
      if (councilTermsOk) {
        const councilCandidates = input.refs.filter(
          (r) => r.jurisdiction_key === unit.source_key && r.office_type_id === 'city-council',
        );
        const r = councilCandidates[0];
        if (
          r &&
          councilCandidates.length === 1 &&
          councilRows.length <= r.seats &&
          !input.blocked.has(r.slug) &&
          input.refs.filter((x) => x.slug === r.slug).length === 1 &&
          validOffice(r, input.records.get(r.slug), unit, 'City Council')
        ) {
          const members: { readonly row: DirectoryHolder; isMayor: boolean }[] = councilRows
            .filter((row) => Boolean(row.name))
            .map((row) => ({ row, isMayor: false }));
          if (secondClassMayor?.name) {
            const mayorId = nameKey(secondClassMayor.first, secondClassMayor.last);
            const existing =
              mayorId === null
                ? undefined
                : members.find((m) => nameKey(m.row.first, m.row.last) === mayorId);
            if (existing !== undefined) {
              existing.isMayor = true;
            } else if (members.length < r.seats) {
              members.push({ row: secondClassMayor, isMayor: true });
            }
          }
          for (const member of members) {
            out.push(
              makeHolding(
                member.row,
                r.slug,
                at,
                check.carried,
                member.isMayor ? 'Mayor' : undefined,
              ),
            );
          }
        }
      }
    }

    // 2. Borough / unified municipality Assembly rows.
    if (
      assemblyRows.length > 0 &&
      akCouncilTerms(
        assemblyRows.map((r) => r.term_end ?? ''),
        day,
      )
    ) {
      const assemblyTypes: readonly string[] =
        unitKind === 'city' ? ['county-commission', 'city-council'] : ['county-commission'];
      const assemblyCandidates = input.refs.filter(
        (r) => r.jurisdiction_key === unit.source_key && assemblyTypes.includes(r.office_type_id),
      );
      if (assemblyCandidates.length === 1) {
        const r = assemblyCandidates[0];
        if (
          r &&
          assemblyRows.length <= r.seats &&
          !input.blocked.has(r.slug) &&
          input.refs.filter((x) => x.slug === r.slug).length === 1 &&
          validOffice(r, input.records.get(r.slug), unit, 'Borough Assembly')
        ) {
          for (const row of assemblyRows) {
            if (!row.name) continue;
            out.push(makeHolding(row, r.slug, at, check.carried));
          }
        }
      } else if (assemblyCandidates.length > 1 && input.listed !== undefined) {
        // Multi-district assembly (e.g. Anchorage Assembly Districts 1-6): the DCRA layer carries
        // no district column, so record sitting names without guessing a district.
        const allValid = assemblyCandidates.every(
          (r) =>
            !input.blocked.has(r.slug) &&
            input.refs.filter((x) => x.slug === r.slug).length === 1 &&
            validDistrictAssemblyOffice(r, input.records.get(r.slug), unit),
        );
        const totalSeats = assemblyCandidates.reduce((sum, r) => sum + r.seats, 0);
        if (allValid && assemblyRows.length <= totalSeats) {
          for (const row of assemblyRows) {
            if (!row.name) continue;
            input.listed.push({
              source: 'directory',
              unit_key: unit.source_key,
              office_key: null,
              name: row.name,
              seat_label: null,
              reason: 'seat_unknown',
              source_url: row.source_url,
            });
          }
        }
      }
    }

    // 3. Elected Mayor rows (separate municipal `mayor` or borough/unified `county-executive`).
    if (mayorTermsOk && mayorCandidates.length === 1) {
      const r = mayorCandidates[0];
      if (
        r &&
        mayorRows.length <= r.seats &&
        !input.blocked.has(r.slug) &&
        input.refs.filter((x) => x.slug === r.slug).length === 1 &&
        validOffice(r, input.records.get(r.slug), unit, 'Mayor')
      ) {
        for (const row of mayorRows) {
          if (!row.name) continue;
          out.push(makeHolding(row, r.slug, at, check.carried));
        }
      }
    }
  }
  return out;
}
