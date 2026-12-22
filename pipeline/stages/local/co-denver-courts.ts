// Matches stored Denver County Court Judicial Officers rows to the Denver County Court
// judge office (`denver-county-court-judge`), requiring a complete bench count and
// observing the Colorado judicial retention turnover guard.
import { nameKey, type BOffice } from '@citizenrun/shared';
import { coPeriod } from '../../sources/state-local-rosters/co-courts.ts';
import {
  CO_DENVER_COURTS,
  coDenverJudge,
} from '../../sources/state-local-rosters/co-denver-courts.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

type Input = {
  read: RosterRead<StoredDirectories>;
  now: Date;
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
  areas: readonly { id: string; name: string; counties: readonly string[] }[];
};

const DENVER_COUNTY_AREA_ID = 'court-county-08031';
const DENVER_COUNTY_FIPS = '08031';
const DENVER_TEMPLATE_KEY = 'denver-county-court-judge';
const DENVER_TITLE = 'Judge of the County Court of the City and County of Denver';

function isDenverCountyJudgeOffice(ref: OfficeRefRow, input: Input): boolean {
  const office = input.records.get(ref.slug);
  if (
    !office ||
    office.placeholder ||
    office.source_key !== ref.slug ||
    office.slug !== ref.slug ||
    ref.office_type_id !== 'trial-judge' ||
    office.office_type_id !== ref.office_type_id ||
    ref.jurisdiction_kind !== 'state' ||
    ref.jurisdiction_key !== 'state:CO' ||
    office.jurisdiction_key !== ref.jurisdiction_key ||
    office.district_key !== ref.district_key ||
    ref.district_key !== `county_union:CO:${DENVER_COUNTY_AREA_ID}` ||
    ref.template_key !== DENVER_TEMPLATE_KEY ||
    office.title !== DENVER_TITLE ||
    ref.term_years !== 4 ||
    office.term_years !== ref.term_years ||
    ref.stagger_group !== null ||
    ref.party !== null ||
    ref.partisan !== false ||
    office.partisan !== false ||
    ref.track_set !== 'co_court_retention' ||
    ref.schedule !== ref.track_set ||
    ref.origin !== 's04-expand' ||
    ref.seats < 1 ||
    ref.template_seats !== ref.seats ||
    office.seats !== ref.seats ||
    office.body_size !== ref.body_size
  ) {
    return false;
  }
  const matchingAreas = input.areas.filter((a) => a.id === DENVER_COUNTY_AREA_ID);
  const area = matchingAreas[0];
  return (
    matchingAreas.length === 1 &&
    area !== undefined &&
    area.counties.length === 1 &&
    area.counties[0] === DENVER_COUNTY_FIPS
  );
}

function verifyJudgeRow(row: DirectoryHolder, day: string): string | null {
  const rawTitle = row.role === 'Presiding Judge' ? 'Presiding Judge' : 'Judge';
  const fact = coDenverJudge(row.name ?? '', rawTitle, day);
  const holder = fact?.holder;
  if (
    !holder ||
    row.body_name !== fact.bodyName ||
    row.seat !== null ||
    row.unit_kind !== fact.unit.kind ||
    row.unit_name !== fact.unit.name ||
    row.source_url !== fact.sourceUrl ||
    row.office_title !== fact.officeTitle ||
    row.role !== fact.role ||
    row.quote !== fact.quote ||
    row.first !== holder.first ||
    row.middle !== holder.middle ||
    row.last !== holder.last ||
    row.suffix !== holder.suffix ||
    row.read_on !== day ||
    row.as_of ||
    row.saved_at ||
    row.term_start ||
    row.term_end ||
    row.term_years ||
    row.roster_party ||
    row.council_term ||
    row.body_size ||
    row.unit_site ||
    row.body_page ||
    row.meeting_schedule
  ) {
    return null;
  }
  return nameKey(holder.first, holder.last);
}

/** Emits sitting Denver County Court judges when all bench seats match cleanly. */
export function coDenverSeats(input: Input): RosterHolding[] {
  const { read, now } = input;
  const { payload } = read;
  const { key } = CO_DENVER_COURTS;
  const at = payload.attempted_at?.[key] ?? read.read_at;
  const day = at.slice(0, 10);
  const today = now.toISOString().slice(0, 10);

  if (
    read.state !== 'CO' ||
    read.source !== 'directories' ||
    payload.outcomes[key] !== 'ok' ||
    payload.retained_checks?.[key] !== undefined ||
    !coPeriod(day) ||
    (day < '2027-01-12' && today >= '2027-01-12') ||
    !coPeriod(today) ||
    !(Date.parse(at) <= Date.parse(read.read_at)) ||
    Date.parse(read.read_at) > now.getTime() ||
    now.getTime() - Date.parse(at) > 7 * 86_400_000
  ) {
    return [];
  }

  const matchingRefs = input.refs.filter((r) => isDenverCountyJudgeOffice(r, input));
  const target = matchingRefs[0];
  if (matchingRefs.length !== 1 || target === undefined || input.blocked.has(target.slug)) {
    return [];
  }

  const rows = payload.rows.filter((r) => r.directory === key);
  const observed = new Map<string, DirectoryHolder>();
  for (const row of rows) {
    const id = verifyJudgeRow(row, day);
    if (!id || observed.has(id)) return [];
    observed.set(id, row);
  }
  if (observed.size !== target.seats) return [];

  const out: RosterHolding[] = [];
  for (const row of observed.values()) {
    if (!row.name) continue;
    out.push({
      kind: 'directory',
      officeKey: target.slug,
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
  return out;
}
