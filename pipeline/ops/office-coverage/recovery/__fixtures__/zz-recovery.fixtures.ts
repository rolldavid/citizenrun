// Fixture builders for the recovery tests: invented units (census:99xxxx), invented pages on
// example.test, no real place, office or person.
import type { LocalCycleChecksFile, LocalCycleRow } from '../../../../stages/expand/local-cycles.ts';
import { localCycleKey } from '../../../../stages/expand/local-cycles.ts';
import type { OfficeRefRow } from '../../../../stages/shared/office-ref.ts';
import { quoteSha256 } from '../../../../templates/checked.ts';
import type { CapturedSeat, Capture, Edition } from '../capture.ts';

export const AS_OF = '2026-12-14';
export const NOW = new Date('2026-12-14T15:00:00.000Z');
export const UNIT = 'census:990001';
export const OTHER_UNIT = 'census:990002';

export function pageUrl(n: number): string {
  return `https://example.test/zz/elections?id=${String(n)}`;
}

export function seat(n: number, term: CapturedSeat['term'] = 'full'): CapturedSeat {
  return {
    label: `District ${String(n)}`,
    term,
    quote: `COUNTY | Supervisor, District ${String(n)}${term === 'short' ? ', Short Term' : ''} |`,
  };
}

export function edition(
  date: string,
  seats: readonly CapturedSeat[],
  extra: Partial<Edition> = {},
): Edition {
  return {
    election_date: date,
    kind: 'regular',
    complete: true,
    source_url: pageUrl(Number(date.slice(0, 4))),
    read_on: AS_OF,
    seats: [...seats],
    ...extra,
  };
}

export function capture(editions: readonly Edition[], extra: Partial<Capture> = {}): Capture {
  return {
    schema_version: 1,
    state: 'CA',
    unit_key: UNIT,
    unit_name: 'Fixture County',
    office_type_id: 'county-commission',
    publisher: 'example.test',
    term_years: {
      value: 4,
      source_url: 'https://example.test/zz/code/25000',
      quote: 'Thereafter the term of office of each member shall be four years.',
      citation: 'Fixture Code § 1',
    },
    boundary_changes: [],
    editions: [...editions],
    ...extra,
  };
}

export function supervisorRef(district: number, unit: string = UNIT): OfficeRefRow {
  const tail = unit.slice('census:'.length);
  return {
    slug: `zz-fixture-${tail}-supervisor-district-${String(district)}`,
    identity: `${unit}|board-of-supervisors|parent_fallback:${unit}:district-${String(district)}`,
    origin: 's04-expand',
    template_key: 'board-of-supervisors',
    office_type_id: 'county-commission',
    jurisdiction_key: unit,
    jurisdiction_kind: 'county',
    district_key: `parent_fallback:${unit}:district-${String(district)}`,
    county_geoid: '99001',
    party: null,
    party_selection: null,
    partisan: false,
    schedule: 'ca_supervisor',
    track_set: 'ca_local_nonpartisan',
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: 5,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
  };
}

export function cycleRow(
  district: number,
  first: number,
  extra: Partial<LocalCycleRow> = {},
): LocalCycleRow {
  return {
    state: 'CA',
    unit_key: UNIT,
    office_type_id: 'county-commission',
    seat_label: `District ${String(district)}`,
    first,
    every: 4,
    source_url: pageUrl(first),
    quote: `COUNTY | Supervisor, District ${String(district)} |`,
    read_on: AS_OF,
    ...extra,
  };
}

/** A grounding file in which every row of `rows` is grounded. */
export function groundedChecks(rows: readonly LocalCycleRow[]): LocalCycleChecksFile {
  return {
    schema_version: 1,
    state: 'CA',
    written_at: NOW.toISOString(),
    rows: Object.fromEntries(
      rows.map((row) => [
        localCycleKey(row),
        {
          source_url: row.source_url,
          quote_sha256: quoteSha256(row.quote),
          grounded: true,
          reason: 'grounded' as const,
          checked_at: NOW.toISOString(),
          text_sha256: null,
        },
      ]),
    ),
  };
}
