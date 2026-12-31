// A filing or a return names a precinct within one county and party. A voted-on
// district name is not a GEOID suffix. Do not infer that its map is unchanged.
import { TX_26P, texasKey, texasPrecinct, texasTitle } from '../sources/tx-precincts.ts';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { normaliseOfficeText as fold } from './filing-key.ts';
import type { ContestElection, ContestOffice, ParseContext } from './types.ts';

const officeType = 'party-precinct-committee';
const parties = {
  ID: ['constitution', 'democratic', 'libertarian', 'republican'],
  TX: ['democratic', 'republican'],
};

function label(text: string, state: string) {
  // Retain punctuation, word order and every nonnumeric character. A collision
  // (e.g. both 02 and 2) must be resolved by the publisher, never by order.
  const token = fold(text);
  // Texas publishes fixed-width VTD codes. Index every competing spelling
  // together, then require the complete NAME20 and code together below.
  if (state === 'TX' && /^0*[1-9][a-z0-9]*[a-z]$/u.test(token)) return token.replace(/^0+/u, '');
  return token.replace(/^0+(?=\d+$)/u, '');
}

type Contest = {
  state: 'ID' | 'TX';
  county: string;
  party: string;
  precinct: string | null;
  date: string;
  kind: ElectionKind;
};

// Contexts are immutable snapshots. Duplicate keys remain unusable even
// when one row looks complete. Do not rescan a state's calendar per filing.
function unique<T>(rows: readonly T[], key: (row: T) => string) {
  const index = new Map<string, T | null>();
  for (const row of rows) {
    const k = key(row);
    index.set(k, index.has(k) ? null : row);
  }
  return index;
}
function indexOf(parse: ParseContext) {
  const byUnit = new Map<string, ContestOffice[]>();
  for (const office of parse.offices) {
    if (office.officeTypeId !== officeType) continue;
    const group = byUnit.get(office.jurisdictionKey) ?? [];
    group.push(office);
    byUnit.set(office.jurisdictionKey, group);
  }
  const vtd = parse.districts.filter((d) => d.key.startsWith('tiger:vtd:'));
  return {
    counties: unique(
      parse.jurisdictions.filter((u) => u.kind === 'county'),
      (u) => fold(u.name),
    ),
    areas: unique(
      parse.districts.filter((d) => d.key.startsWith('tiger:county:')),
      (d) => d.jurisdictionKey,
    ),
    units: unique(parse.jurisdictions, (u) => u.key),
    districts: unique(parse.districts, (d) => d.key),
    texasLabels: unique(
      parse.districts.filter((d) => d.key.startsWith(TX_26P.prefix)),
      (d) => d.key.slice(0, TX_26P.prefix.length + 5) + '|' + d.name,
    ),
    labelled: unique(
      vtd,
      (d) =>
        d.key.slice(0, 15) +
        '|' +
        label(/^Precinct (.+) \(2020 map\)$/u.exec(d.name)?.[1] ?? '', parse.state),
    ),
    byUnit,
    slugs: unique(parse.offices, (o) => o.slug),
    calendar: unique(parse.elections, (e) => e.officeSlug + '|' + e.date),
    elections: unique(parse.elections, (e) => e.key),
  };
}
const indexes = new WeakMap<ParseContext, ReturnType<typeof indexOf>>();

// Undefined means the prior county-only form is still active. A null result
// must never fall through to a county fallback, even in a one-precinct county.
export function precinctContest(
  parse: ParseContext,
  input: Contest,
): ContestElection | null | undefined {
  const { state, county, party, precinct, date, kind } = input;
  if (parse.state !== state || !parties[state].includes(party)) return null;
  let index = indexes.get(parse);
  if (!index) {
    index = indexOf(parse);
    indexes.set(parse, index);
  }
  const u = index.counties.get(fold(county));
  if (!u || index.units.get(u.key) !== u) return null;
  const area = index.areas.get(u.key),
    fips = area?.key.slice('tiger:county:'.length);
  if (
    !area ||
    !fips ||
    !(state === 'ID' ? /^16\d{3}$/u : /^48\d{3}$/u).test(fips) ||
    area.name !== u.name ||
    index.districts.get(area.key) !== area
  )
    return null;
  const unit = 'party:' + state + ':' + fips + ':' + party;
  const offices = index.byUnit.get(unit) ?? [];
  const legacy = 'county_approx:' + unit;
  if (offices.length === 1 && offices[0]?.districtKey === legacy) return undefined;
  const texas = state === 'TX' && offices.some((o) => o.districtKey.startsWith(TX_26P.prefix));
  const prefix = 'tiger:vtd:' + fips;
  if (
    !precinct ||
    !label(precinct, state) ||
    label(precinct, state) === '0' ||
    !offices.length ||
    offices.some((o) =>
      texas
        ? texasPrecinct(o.districtKey)?.county !== fips
        : !o.districtKey.startsWith(prefix) ||
          !/^[0-9A-Za-z./-]{6}$/u.test(o.districtKey.slice(prefix.length)),
    ) ||
    (kind !== 'primary' && !(state === 'TX' && kind === 'primary_runoff'))
  )
    return null;
  const authority = index.units.get(unit);
  const name = u.name + ' ' + party.charAt(0).toUpperCase() + party.slice(1) + ' Party';
  if (authority?.kind !== 'party' || authority.name !== name) return null;
  let district;
  let texasCode: string | null = null;
  if (texas) {
    if (date !== (kind === 'primary' ? '2026-03-03' : '2026-05-26')) return null;
    const upper = precinct.toUpperCase();
    const hyph = /^0*([1-9]\d?)-([0-9A-Z])$/u.exec(upper);
    if (hyph?.[1] && hyph[2]) {
      texasCode = hyph[1].padStart(2, '0') + '-' + hyph[2];
    } else if (/^\d{1,4}$/u.test(upper)) {
      texasCode = upper.padStart(4, '0');
    } else if (
      /^0*[1-9A-Z][0-9A-Z]{0,3}$/u.test(upper) &&
      /[A-Z]/u.test(upper) &&
      /[0-9]/u.test(upper.replace(/^0+/u, ''))
    ) {
      const stripped = upper.replace(/^0+/u, '');
      texasCode = stripped.length <= 4 ? stripped.padStart(4, '0') : null;
    }
    const key = texasCode ? texasKey(fips, texasCode) : null;
    if (!key || !texasCode) return null;
    district = index.districts.get(key);
    if (
      district?.name !== texasTitle(texasCode) ||
      index.texasLabels.get(TX_26P.prefix + fips + '|' + district.name) !== district
    )
      return null;
  } else district = index.labelled.get(prefix + '|' + label(precinct, state));
  if (
    !district ||
    district.jurisdictionKey !== 'state:' + state ||
    index.districts.get(district.key) !== district
  )
    return null;
  if (!texas && state === 'TX' && /[a-z]/iu.test(precinct)) {
    if (/^0/u.test(precinct)) return null;
    const code = precinct.toUpperCase().padStart(6, '0');
    if (district.key !== prefix + code || district.name !== 'Precinct ' + code + ' (2020 map)')
      return null;
  }
  const matches = offices.filter((o) => o.districtKey === district.key);
  const office = matches[0];
  const title =
    name +
    (state === 'ID' ? ' Precinct Committeeman, ' : ' Precinct Chair, ') +
    (texas && texasCode ? 'Precinct ' + texasCode : district.name.replace(/ \(2020 map\)$/u, ''));
  if (
    matches.length !== 1 ||
    !office?.slug ||
    office.title !== title ||
    office.placeholder ||
    office.seats !== 1 ||
    index.slugs.get(office.slug) !== office
  )
    return null;
  const election = index.calendar.get(office.slug + '|' + date);
  return election?.key &&
    election.kind === kind &&
    election.party === party &&
    index.elections.get(election.key) === election
    ? election
    : null;
}

export function filingPrecinct(
  row: AllowedFilingRow,
  parse: ParseContext,
  state: 'ID' | 'TX',
  kind: ElectionKind,
) {
  if (!row.party || !row.jurisdiction_text) return null;
  const county = fold(row.jurisdiction_text).replace(/ county$/u, '');
  const text = fold(row.office_text);
  let precinct: string | null = null;
  if (state === 'ID') {
    const m = /^precinct committeemen, ([a-z][a-z .'-]*?) - ([^,()]+)(?: \(([a-z]+)\))?$/u.exec(
      text,
    );
    if (
      m?.[1] === county &&
      m[2] &&
      (!m[3] || m[3] === row.party) &&
      row.district_text &&
      fold(row.district_text) === county + ' - ' + m[2]
    )
      precinct = m[2];
  } else {
    const m =
      /^([a-z][a-z .'-]*?) - precinct chair for pchr_([a-z0-9][a-z0-9 .-]{0,5})_(dem|rep)$/u.exec(
        text,
      );
    if (
      text.includes('pchr_') &&
      (!m || m[1] !== county || m[3] !== row.party.slice(0, 3) || row.district_text !== null)
    )
      return null;
    if (
      m?.[2] &&
      /^(?:\d{1,6}|[0-9a-z]{1,4}|[0-9]{1,2}-[0-9a-z])$/u.test(m[2]) &&
      !/^0+$/u.test(m[2])
    )
      precinct = m[2];
  }
  const result = precinctContest(parse, {
    state,
    county: county + ' county',
    party: row.party,
    precinct,
    date: row.election_date,
    kind,
  });
  return result === undefined ? undefined : (result?.officeSlug ?? null);
}

// ---------------------------------------------------------------------------
// Dated party-register supplements & between-election appointment tracking
// ---------------------------------------------------------------------------

/** Independent evidence states for party precinct committee roles (never civic offices). */
export type PartyRoleEvidenceState =
  | 'declared_winner'
  | 'party_acclamation'
  | 'named_member'
  | 'appointed'
  | 'explicit_open'
  | 'blank_unknown';

export type PartyRegisterSupplementRecord = {
  readonly state: string;
  readonly county: string;
  readonly party: string;
  readonly role: string;
  readonly precinct: string;
  readonly cycle: string;
  readonly personName: string | null;
  readonly evidenceState: PartyRoleEvidenceState;
  /** Printed document edition date (never URL query-string timestamp). */
  readonly editionDate: string | null;
  /** Cell-specific term expiry (e.g. Campbell WY Precinct 02-01 appointee ending 2027-01-04). */
  readonly termEnd: string | null;
  readonly sourceUrl: string;
  /** True when a single cell/pair has a contested or undifferentiated exception held for clerk review. */
  readonly heldForConflict?: boolean;
};

export type PartyRegisterReconcileDecision = {
  readonly slotKey: string;
  readonly state: string;
  readonly county: string;
  readonly party: string;
  readonly role: string;
  readonly precinct: string;
  readonly cycle: string;
  readonly status:
    | 'current_named'
    | 'between_election_appointment'
    | 'appointment_expiry_review'
    | 'explicit_open'
    | 'blank_unknown'
    | 'conflict_held'
    | 'retained_prior_missing_in_later';
  readonly activeRecord: PartyRegisterSupplementRecord | null;
  /** True when a May zero-candidate slot was later filled on the November register (never inferred as a write-in win). */
  readonly filledBetweenElections: boolean;
  /** Civic office party affiliation is NEVER inferred from any party-register entry. */
  readonly infersCivicAffiliation: false;
};

function partySlotKey(r: {
  readonly state: string;
  readonly county: string;
  readonly party: string;
  readonly role: string;
  readonly precinct: string;
  readonly cycle: string;
}): string {
  return [
    r.state.trim().toUpperCase(),
    fold(r.county).replace(/\s+county$/u, ''),
    fold(r.party),
    fold(r.role),
    fold(r.precinct),
    r.cycle.trim(),
  ].join('|');
}

const EXPAND_VACANT_RE = /^vacant\s*\(\s*(\d+)\s*\)$/iu;
const EXPLICIT_OPEN_RE = /^(?:vacant|open(?:\s+seat|\s+position)?|unfilled)$/iu;
const EXECUTIVE_OR_EX_OFFICIO_RE =
  /\b(?:executive\s+(?:board|committee)|ex[- ]officio|state\s+(?:central\s+)?committee(?:man|woman|member)?|county\s+(?:chair|vice\s+chair|secretary|treasurer)|officer\s+panel|at[- ]large\s+appointee)\b/iu;

/**
 * Normalizes and deduplicates raw party-register supplement entries:
 * - discards executive, ex-officio, officer-panel, and state-committee sections;
 * - expands `Vacant (N)` into N explicit open slots while keeping blank cells `blank_unknown`;
 * - deduplicates repeated precinct vacancy rows (e.g. Campbell WY Precinct 06-01 repeated in
 *   rows 26 and 38) so a repeated row never doubles seat or vacancy counts;
 * - preserves cell-specific appointment expiry dates (e.g. `2027-01-04` for an `A`-coded row)
 *   independently of elected `2029-01-01` terms.
 */
export function normalizePartyRegisterSupplement(
  rawRecords: readonly PartyRegisterSupplementRecord[],
): readonly PartyRegisterSupplementRecord[] {
  const out: PartyRegisterSupplementRecord[] = [];
  const seenExact = new Set<string>();

  for (const rec of rawRecords) {
    if (EXECUTIVE_OR_EX_OFFICIO_RE.test(rec.role)) continue;
    const rawName = rec.personName?.trim() ?? '';

    const vacantExpand = EXPAND_VACANT_RE.exec(rawName);
    if (vacantExpand?.[1] !== undefined) {
      const count = Math.min(Number(vacantExpand[1]), 10);
      for (let i = 1; i <= count; i += 1) {
        const slotRole = count > 1 ? `${rec.role} #${String(i)}` : rec.role;
        const key = `${partySlotKey({ ...rec, role: slotRole })}|explicit_open`;
        if (seenExact.has(key)) continue;
        seenExact.add(key);
        out.push({
          ...rec,
          role: slotRole,
          personName: null,
          evidenceState: 'explicit_open',
        });
      }
      continue;
    }

    if (rec.evidenceState === 'explicit_open' || EXPLICIT_OPEN_RE.test(rawName)) {
      const key = `${partySlotKey(rec)}|explicit_open`;
      if (seenExact.has(key)) continue;
      seenExact.add(key);
      out.push({ ...rec, personName: null, evidenceState: 'explicit_open' });
      continue;
    }

    if (rec.evidenceState === 'blank_unknown' || rawName === '') {
      const key = `${partySlotKey(rec)}|blank_unknown`;
      if (seenExact.has(key)) continue;
      seenExact.add(key);
      out.push({ ...rec, personName: null, evidenceState: 'blank_unknown' });
      continue;
    }

    const key = `${partySlotKey(rec)}|${fold(rawName)}|${rec.evidenceState}`;
    if (seenExact.has(key)) continue;
    seenExact.add(key);
    out.push({ ...rec, personName: rawName });
  }

  return out;
}

/**
 * Reconciles an earlier party-register or primary edition against a later dated supplement
 * (e.g. Lycoming County PA May primary -> November 2026 county register, or Campbell County WY
 * January 4, 2027 appointee expiry check):
 * - keeps every slot keyed by `(state, county, party, role, precinct, cycle)`;
 * - bridges a May open/zero-candidate slot filled by a later November member without inferring a
 *   write-in election win (`filledBetweenElections: true`);
 * - flags an appointed slot whose `termEnd < asOfDate` as `appointment_expiry_review` rather than
 *   silently extending a stale page;
 * - retains a prior named holder (`retained_prior_missing_in_later`) when a name disappears from
 *   a later list without an affirmative vacancy/removal event;
 * - holds conflicting or undifferentiated pairs (`conflict_held`);
 * - guarantees `infersCivicAffiliation: false` on every decision.
 */
export function reconcilePartyRegisterEditions(input: {
  readonly earlier: readonly PartyRegisterSupplementRecord[];
  readonly later: readonly PartyRegisterSupplementRecord[];
  readonly asOfDate: string;
}): readonly PartyRegisterReconcileDecision[] {
  const earlierNorm = normalizePartyRegisterSupplement(input.earlier);
  const laterNorm = normalizePartyRegisterSupplement(input.later);

  const bySlot = new Map<
    string,
    {
      earlier: PartyRegisterSupplementRecord[];
      later: PartyRegisterSupplementRecord[];
    }
  >();

  for (const rec of earlierNorm) {
    const key = partySlotKey(rec);
    const bucket = bySlot.get(key) ?? { earlier: [], later: [] };
    bucket.earlier.push(rec);
    bySlot.set(key, bucket);
  }
  for (const rec of laterNorm) {
    const key = partySlotKey(rec);
    const bucket = bySlot.get(key) ?? { earlier: [], later: [] };
    bucket.later.push(rec);
    bySlot.set(key, bucket);
  }

  const decisions: PartyRegisterReconcileDecision[] = [];
  for (const [slotKey, pair] of bySlot) {
    const sample = pair.later[0] ?? pair.earlier[0];
    if (sample === undefined) continue;
    const base = {
      slotKey,
      state: sample.state,
      county: sample.county,
      party: sample.party,
      role: sample.role,
      precinct: sample.precinct,
      cycle: sample.cycle,
      infersCivicAffiliation: false as const,
    };

    if (pair.later.length > 1 || pair.later.some((r) => r.heldForConflict === true)) {
      decisions.push({
        ...base,
        status: 'conflict_held',
        activeRecord: null,
        filledBetweenElections: false,
      });
      continue;
    }

    const latest = pair.later[0];
    const prior = pair.earlier[0];

    if (latest === undefined && prior !== undefined) {
      decisions.push({
        ...base,
        status:
          prior.personName !== null
            ? 'retained_prior_missing_in_later'
            : prior.evidenceState === 'explicit_open'
              ? 'explicit_open'
              : 'blank_unknown',
        activeRecord: prior,
        filledBetweenElections: false,
      });
      continue;
    }

    if (latest === undefined) continue;

    if (latest.evidenceState === 'explicit_open') {
      decisions.push({
        ...base,
        status: 'explicit_open',
        activeRecord: latest,
        filledBetweenElections: false,
      });
      continue;
    }
    if (latest.evidenceState === 'blank_unknown') {
      decisions.push({
        ...base,
        status: 'blank_unknown',
        activeRecord: latest,
        filledBetweenElections: false,
      });
      continue;
    }

    const priorWasOpenOrBlank =
      prior !== undefined &&
      (prior.evidenceState === 'explicit_open' || prior.evidenceState === 'blank_unknown');

    if (latest.evidenceState === 'appointed') {
      const expired = latest.termEnd !== null && latest.termEnd < input.asOfDate;
      decisions.push({
        ...base,
        status: expired ? 'appointment_expiry_review' : 'between_election_appointment',
        activeRecord: latest,
        filledBetweenElections: priorWasOpenOrBlank || true,
      });
      continue;
    }

    decisions.push({
      ...base,
      status: 'current_named',
      activeRecord: latest,
      filledBetweenElections: priorWasOpenOrBlank,
    });
  }

  return decisions.sort((a, b) => (a.slotKey < b.slotKey ? -1 : a.slotKey > b.slotKey ? 1 : 0));
}

/**
 * Splits a two-column PDF party register page (e.g. Lycoming County PA Republican/Democratic
 * committee lists with headings at x~40/316 and role names at x~135/412) into left and right
 * columns independently so neither column is dropped or merged across the gutter.
 */
export function splitTwoColumnPartyPdfItems<T extends { readonly x: number; readonly y: number }>(
  items: readonly T[],
  gutterX: number,
): { readonly left: T[]; readonly right: T[] } {
  const left: T[] = [];
  const right: T[] = [];
  for (const item of items) {
    if (item.x < gutterX) {
      left.push(item);
    } else {
      right.push(item);
    }
  }
  const byReadingOrder = (a: T, b: T) => (b.y !== a.y ? b.y - a.y : a.x - b.x);
  left.sort(byReadingOrder);
  right.sort(byReadingOrder);
  return { left, right };
}
