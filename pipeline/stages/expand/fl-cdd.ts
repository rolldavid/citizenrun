// Florida §190.006(3)(a)2.b-c. A district can still have landowner seats
// after its first general election. The reviewed notices must jointly cover
// every numbered position, with the county handbook confirming the later set.
// These are office proofs, not results, turnout, service or term-start evidence.
import type { FieldMetaRow } from '@citizenrun/shared';
import { officeIdentity } from '../../lib/slug.ts';
import { flCddEvidence, flCddSources as sources, type CddEvidence } from '../../sources/fl-cdd.ts';
import type { ExpandInput } from './expand-state.ts';
import type { DraftOffice, UnitOffices } from './offices.ts';
import type { ExpandUnit } from './units.ts';

// Leave the public projection unchanged until a separate dependency and
// slug preflight clears the exact placeholder identities being replaced.
const approved: ReadonlySet<string> = new Set();

type Scope = Pick<ExpandInput, 'state' | 'stateFips' | 'today' | 'units' | 'knownRefs'>;
const suffix = ' Community Development District';
const filenameKey = (s: string) =>
  s.toLowerCase().replaceAll('%20', ' ').replace(/[()]/g, '').replace(/ +/g, ' ');

export function cddEligible(row: CddEvidence) {
  const [pid, stem, file, prior, current, county, p24, p26, pBook] = row;
  return (
    /^\d{6}$/.test(pid) &&
    /^[A-Za-z0-9 ()'-]+$/.test(stem) &&
    /^[a-z0-9%'-]+\.htm$/.test(file) &&
    filenameKey(file) === filenameKey(stem + suffix + '.htm') &&
    /^[1-5]{2,3}$/.test(prior) &&
    /^[1-5]{2,3}$/.test(current) &&
    current === county &&
    (prior + current).split('').sort().join('') === '12345' &&
    [p24, p26, pBook].every((p) => Number.isInteger(p) && p > 0 && p <= 4) &&
    pBook <= 3
  );
}

function seatDraft(base: DraftOffice, row: CddEvidence, seat: string): DraftOffice {
  const [, stem, , prior, current, , p24, p26, pBook] = row;
  const older = prior.includes(seat);
  const notice = older ? sources.prior : sources.current;
  const seats = older ? prior : current;
  const text =
    seats.length === 2
      ? seats.split('').join(' and ')
      : seats.slice(0, 2).split('').join(', ') + ', and ' + seats.slice(-1);
  const name = stem + suffix;
  const proof: FieldMetaRow = {
    confidence: 'medium',
    checked_at: notice.checkedAt,
    source_url: notice.url + '#page=' + String(older ? p24 : p26),
    quote: name + ': Seats ' + text,
    rule_citation:
      'Miami-Dade County, Notice of General Election, ' +
      (older ? 'November 5, 2024' : 'November 3, 2026') +
      ' · Florida Statutes §190.006(3)(a)2.b-c',
  };
  const law: FieldMetaRow = {
    confidence: 'medium',
    checked_at: sources.statuteCheckedAt,
    source_url: sources.statute,
    quote: 'The board shall consist of five members',
    rule_citation: 'Florida Statutes §190.006(1)',
  };
  const nonpartisan: FieldMetaRow = {
    confidence: 'medium',
    checked_at: sources.handbook.checkedAt,
    source_url: sources.handbook.url + '#page=1',
    quote: 'TYPE OF ELECTION: Nonpartisan [F.S. 190.006(3)(b)]',
    rule_citation:
      'Miami-Dade County, 2026 Community Development District Board Member, May 18, 2026, district table p. ' +
      String(pBook),
  };
  const identity = officeIdentity(
    base.ref.jurisdiction_key,
    'fl-cdd-supervisor-seat-' + seat,
    base.ref.district_key,
  );
  return {
    ...base,
    identity,
    office: {
      ...base.office,
      placeholder: false,
      title: name + ' Supervisor, Seat ' + seat,
      body_size: 5,
      partisan: false,
      field_meta: { title: proof, seats: proof, body_size: law, partisan: nonpartisan },
    },
    // Leave elections, fees, individual terms and qualification dates unset.
    ref: { ...base.ref, identity, body_size: 5, partisan: false },
  };
}

export function flCddPlan(input: Scope, cleared: ReadonlySet<string> = approved) {
  const reviewed = new Map<ExpandUnit, CddEvidence>();
  if (
    input.state === 'FL' &&
    input.stateFips === '12' &&
    cleared.size &&
    /^\d{4}-\d{2}-\d{2}$/.test(input.today) &&
    input.today >= '2026-12-21' &&
    input.today < '2028-01-01'
  ) {
    const candidates = input.units.filter(
      (u) => u.kind === 'special_district' && u.countyGeoid === sources.county,
    );
    for (const evidence of flCddEvidence) {
      const [pid, stem] = evidence;
      const key = 'census:' + pid,
        district = 'county_approx:' + key;
      if (!cleared.has(officeIdentity(key, 'placeholder', district)) || !cddEligible(evidence))
        continue;
      const name = (stem + suffix).toLowerCase();
      if (
        flCddEvidence.filter(
          ([id, label]) => id === pid || label.toLowerCase() === stem.toLowerCase(),
        ).length !== 1
      )
        continue;
      const matches = candidates.filter((u) => u.key === key || u.name.toLowerCase() === name);
      const unit = matches[0];
      if (
        !unit ||
        matches.length !== 1 ||
        unit.key !== key ||
        unit.name.toLowerCase() !== name ||
        unit.censusActive !== true ||
        unit.ownDistrictKey !== district ||
        input.units.filter((u) => u.key === key).length !== 1 ||
        input.knownRefs.some((r) => r.jurisdiction_key === key)
      )
        continue;
      reviewed.set(unit, evidence);
    }
  }
  return (unit: ExpandUnit, original: UnitOffices): UnitOffices => {
    const evidence = reviewed.get(unit),
      base = original.drafts[0];
    if (
      !evidence ||
      original.outcome !== 'placeholder' ||
      original.drafts.length !== 1 ||
      !base ||
      base.identity !== officeIdentity(unit.key, 'placeholder', unit.ownDistrictKey) ||
      base.ref.identity !== base.identity ||
      base.ref.template_key !== null ||
      base.ref.origin !== 's04-expand' ||
      base.ref.county_geoid !== sources.county ||
      base.ref.jurisdiction_key !== unit.key ||
      base.ref.district_key !== unit.ownDistrictKey ||
      base.ref.office_type_id !== 'special-district-other' ||
      base.ref.jurisdiction_kind !== 'special_district' ||
      base.ref.seats !== 1 ||
      base.ref.body_size !== null ||
      base.ref.partisan !== null ||
      base.ref.schedule !== null ||
      !base.office.placeholder ||
      base.office.office_type_id !== 'special-district-other' ||
      base.office.jurisdiction_key !== unit.key ||
      base.office.title !== unit.name ||
      base.office.district_key !== unit.ownDistrictKey ||
      base.office.seats !== 1 ||
      base.powers.length ||
      Object.keys(base.office.field_meta).length
    )
      return original;
    return {
      ...original,
      outcome: 'offices',
      drafts: ['1', '2', '3', '4', '5'].map((n) => seatDraft(base, evidence, n)),
    };
  };
}
