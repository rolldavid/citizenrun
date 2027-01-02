// A municipality can appear in OpenStates and the local collection under different identities.
// One seat has one holder: two rows that prove one person become one person and one row.
import { middleConflict, nameKey, parseName } from '@citizenrun/shared';
import type {
  BOffice,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  FieldMetaRow,
  NameParts,
} from '@citizenrun/shared';
import { namedAmong, sameSuffix } from '../stages/derive/moved-seats.ts';

/** Days by which two sources may differ on one first or last day. */
const DAYS_APART = 7;
/** Days by which two sources may differ on the day a mayor left. */
const LEFT_DAYS_APART = 31;
/** Days before a term end within which Open States's end day is considered near. */
const NEAR_END_DAYS = 31;
/** Days before a term end within which an undated Wikidata pair is held apart instead of joined. */
const TRANSITION_HOLD_DAYS = 60;
/** Max tenure age (days) for joining a Wikidata start date when Open States gives no start date. */
const MAX_UNCORROBORATED_TENURE_DAYS = 20 * 365;
const MS_PER_DAY = 24 * 3600 * 1000;

/** Why two rows of one one-seat office are not joined; `other_name` and the rest are two people or unknown. */
export type NotJoined =
  'other_name' | 'suffix' | 'middle' | 'party' | 'days_apart' | 'proof' | 'ended' | 'other_facts';

function exact(text: string) {
  return text.trim().replace(/\s+/gu, ' ').toLowerCase();
}

function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00.000Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

function supports(proof: FieldMetaRow | undefined, today: string) {
  return (
    !!proof?.source_url &&
    !!proof.quote &&
    proof.checked_at.slice(0, 10) <= today &&
    !proof.derived &&
    !proof.conflict?.length
  );
}

/** A first or last day is proven by its source, or by the certified vote/cycle rule whose input a list names. */
function supportsTermDate(proof: FieldMetaRow | undefined, today: string) {
  if (proof?.derived?.rule !== 'result_winner' && proof?.derived?.rule !== 'result_cycle') {
    return supports(proof, today);
  }
  const { derived, ...result } = proof;
  return derived.inputs.length === 1 && supports(result, today);
}

function isDerivedResultPerson(h: BOfficeholder): boolean {
  const proof = h.field_meta['person'];
  return (
    h.person_key.startsWith('result:' + h.office_key + ':') &&
    proof?.derived?.rule === 'result_winner' &&
    proof.derived.inputs.length === 1
  );
}

function supportsLocalPerson(h: BOfficeholder, today: string): boolean {
  const proof = h.field_meta['person'];
  if (!isDerivedResultPerson(h) || proof === undefined) return supports(proof, today);
  const rest: FieldMetaRow = { ...proof };
  delete rest.derived;
  return supports(rest, today);
}

function near(a: string | null, b: string | null, days: number) {
  return a === null || b === null || Math.abs(Date.parse(a) - Date.parse(b)) <= days * MS_PER_DAY;
}

/** The person's name, with the middle name and the suffix of the row when the name has none. */
function partsOf(person: BPerson): NameParts {
  const name = parseName(person.name, 'first_last');
  const suffix = person.suffix ? parseName(`A B ${person.suffix}`, 'first_last').suffix : null;
  return {
    ...name,
    middle: name.middle ?? person.middle_name ?? null,
    suffix: name.suffix ?? suffix,
  };
}

/** Two middle names in full that differ, such as Andrew and Alan: one first letter proves nothing. */
function twoMiddleNames(a: string | null, b: string | null): boolean {
  const x = nameKey(a, null) ?? '',
    y = nameKey(b, null) ?? '';
  return x.length > 1 && y.length > 1 && x !== y && !x.includes(' ') && !y.includes(' ');
}

/**
 * A bare first initial ("J.") against a full first name ("Jane") is ambiguous unless the initial
 * side carries a matching middle name ("J. Michael" vs "Michael").
 */
function firstInitialOnly(a: NameParts, b: NameParts): boolean {
  const fa = (nameKey(a.first, null) ?? '').split(' ')[0] ?? '';
  const fb = (nameKey(b.first, null) ?? '').split(' ')[0] ?? '';
  if (fa.length === 1 && fb.length > 1) {
    const ma = (nameKey(a.middle, null) ?? '').split(' ')[0] ?? '';
    return ma.length <= 1 || ma !== fb;
  }
  if (fb.length === 1 && fa.length > 1) {
    const mb = (nameKey(b.middle, null) ?? '').split(' ')[0] ?? '';
    return mb.length <= 1 || mb !== fa;
  }
  return false;
}

/**
 * Why two people on one one-seat office are two, or null when they are one: the same name, a
 * middle initial or middle name of one source only, or a known short form of the first name. A
 * suffix on one side only can be a father and a son; two differing full middle names or a bare
 * first initial against a full first name stay two.
 */
export function differentPeople(a: BPerson, b: BPerson): NotJoined | null {
  const one = partsOf(a),
    two = partsOf(b);
  if (!one.first || !two.first) return 'other_name';
  if (!sameSuffix(one, two)) return 'suffix';
  if (
    middleConflict(one.middle, two.middle) ||
    middleConflict(a.middle_name ?? null, b.middle_name ?? null) ||
    twoMiddleNames(one.middle, two.middle) ||
    twoMiddleNames(a.middle_name ?? null, b.middle_name ?? null)
  )
    return 'middle';
  if (firstInitialOnly(one, two)) return 'other_name';
  if (exact(a.name) !== exact(b.name) && !namedAmong(one, [one], [two])) return 'other_name';
  if (a.party && b.party && a.party !== b.party) return 'party';
  return null;
}

function isCanonicalMayor(h: BOfficeholder) {
  return h.person_key.startsWith('openstates:') || h.person_key.startsWith('bioguide:');
}

function isLocal(h: BOfficeholder) {
  return (
    h.person_key.startsWith('wikidata:') ||
    h.person_key.startsWith('legistar:') ||
    h.person_key.startsWith('roster:' + h.office_key + ':') ||
    (h.person_key.startsWith('result:' + h.office_key + ':') && !h.field_meta['person']?.derived)
  );
}

function isLocalPairMember(h: BOfficeholder) {
  return isLocal(h) || isDerivedResultPerson(h);
}

function isDerivedFlag(h: BOfficeholder, field: 'not_running' | 'term_limited'): boolean {
  const proof = h.field_meta[field];
  return h[field] !== null && proof?.derived !== undefined && !proof.conflict?.length;
}

function hasExtraFacts(h: BOfficeholder, referenced: ReadonlySet<string>): boolean {
  if (
    referenced.has(h.source_key) ||
    h.cash_on_hand_cents !== null ||
    h.cash_as_of !== null ||
    h.cash_source_url !== null ||
    h.seat_up_next !== null ||
    (h.not_running !== null && !isDerivedFlag(h, 'not_running')) ||
    (h.term_limited !== null && !isDerivedFlag(h, 'term_limited'))
  ) {
    return true;
  }
  return Object.keys(h.field_meta).some(
    (key) =>
      key !== 'person' &&
      key !== 'since' &&
      key !== 'term_end' &&
      key !== 'term_ended_on' &&
      !(key === 'not_running' && isDerivedFlag(h, 'not_running')) &&
      !(key === 'term_limited' && isDerivedFlag(h, 'term_limited')),
  );
}

/** The one row of a mayor whom Open States (`term`) and a local source (`local`) both name now. */
function combine(
  term: BOfficeholder,
  local: BOfficeholder,
  referenced: ReadonlySet<string>,
  today: string,
): BOfficeholder | NotJoined {
  if (
    !near(term.since, local.since, DAYS_APART) ||
    !near(term.term_end, local.term_end, DAYS_APART)
  )
    return 'days_apart';
  if (
    term.since === null &&
    local.since !== null &&
    !near(today, local.since, MAX_UNCORROBORATED_TENURE_DAYS)
  )
    return 'days_apart';
  if (
    local.person_key.startsWith('wikidata:') &&
    local.since === null &&
    (term.since !== null ||
      term.term_end === null ||
      term.term_end <= addDays(today, TRANSITION_HOLD_DAYS))
  )
    return 'days_apart';
  if (
    !term.term_end ||
    term.term_end < today ||
    term.field_meta['person'] ||
    !supportsTermDate(term.field_meta['term_end'], today) ||
    !supports(local.field_meta['person'], today) ||
    (local.since === null && local.field_meta['since']) ||
    (local.term_end === null && local.field_meta['term_end']) ||
    [term, local].some(
      (h) =>
        h.seat_label !== null ||
        (h.since !== null &&
          (h.since > today || !supportsTermDate(h.field_meta['since'], today))) ||
        Object.values(h.field_meta).some((m) => m.conflict?.length),
    )
  )
    return 'proof';
  // Leave links carrying other facts separate. No cash, ballot or derived
  // evidence may be lost or reassigned to a different person key; derived
  // `not_running` / `term_limited` flags from stage 10 that agree with `term`
  // (or fill null on `term`) carry over intact.
  const canMergeNotRunning =
    local.not_running === null ||
    (isDerivedFlag(local, 'not_running') &&
      (term.not_running === null || term.not_running === local.not_running));
  const canMergeTermLimited =
    local.term_limited === null ||
    (isDerivedFlag(local, 'term_limited') &&
      (term.term_limited === null || term.term_limited === local.term_limited));
  if (
    referenced.has(local.source_key) ||
    local.cash_on_hand_cents !== null ||
    local.cash_as_of !== null ||
    local.cash_source_url !== null ||
    local.seat_up_next !== null ||
    !canMergeNotRunning ||
    !canMergeTermLimited
  )
    return 'other_facts';
  const meta = { ...term.field_meta };
  for (const [key, proof] of Object.entries(local.field_meta)) {
    if (key === 'not_running' || key === 'term_limited') {
      if (!isDerivedFlag(local, key)) return 'other_facts';
      if (!meta[key]) meta[key] = proof;
      continue;
    }
    if (key !== 'person' && key !== 'since' && key !== 'term_end') return 'other_facts';
    if (!(key === 'since' || key === 'term_end' ? supportsTermDate : supports)(proof, today))
      return 'proof';
    // Each source has its own proof of one day; the first row keeps its day with its own proof.
    if (!meta[key]) meta[key] = proof;
  }
  return {
    ...term,
    since: term.since ?? local.since,
    not_running: term.not_running ?? local.not_running,
    term_limited: term.term_limited ?? local.term_limited,
    field_meta: meta,
  };
}

/** Merges two local rows (e.g. `wikidata:`/`legistar:` and `roster:`) naming the same mayor. */
function combineLocalPair(
  kept: BOfficeholder,
  gone: BOfficeholder,
  referenced: ReadonlySet<string>,
  today: string,
): BOfficeholder | NotJoined {
  if (!near(kept.since, gone.since, DAYS_APART) || !near(kept.term_end, gone.term_end, DAYS_APART))
    return 'days_apart';
  if (
    (kept.since === null &&
      gone.since !== null &&
      !near(today, gone.since, MAX_UNCORROBORATED_TENURE_DAYS)) ||
    (gone.since === null &&
      kept.since !== null &&
      !near(today, kept.since, MAX_UNCORROBORATED_TENURE_DAYS))
  )
    return 'days_apart';
  if (
    (kept.person_key.startsWith('wikidata:') &&
      kept.since === null &&
      (gone.since !== null ||
        (gone.term_end !== null && gone.term_end <= addDays(today, TRANSITION_HOLD_DAYS)))) ||
    (gone.person_key.startsWith('wikidata:') &&
      gone.since === null &&
      (kept.since !== null ||
        (kept.term_end !== null && kept.term_end <= addDays(today, TRANSITION_HOLD_DAYS))))
  )
    return 'days_apart';
  const keptEnded = kept.term_ended_on ?? null;
  const goneEnded = gone.term_ended_on ?? null;
  if (keptEnded !== null && goneEnded !== null && !near(keptEnded, goneEnded, DAYS_APART))
    return 'days_apart';
  if (
    !supportsLocalPerson(kept, today) ||
    !supportsLocalPerson(gone, today) ||
    (gone.since === null && gone.field_meta['since']) ||
    (gone.term_end === null && gone.field_meta['term_end']) ||
    (goneEnded === null && gone.field_meta['term_ended_on']) ||
    [kept, gone].some(
      (h) =>
        h.seat_label !== null ||
        (h.since !== null &&
          (h.since > today || !supportsTermDate(h.field_meta['since'], today))) ||
        (h.term_end !== null && !supportsTermDate(h.field_meta['term_end'], today)) ||
        ((h.term_ended_on ?? null) !== null &&
          h.field_meta['term_ended_on'] !== undefined &&
          !supportsTermDate(h.field_meta['term_ended_on'], today)) ||
        Object.values(h.field_meta).some((m) => m.conflict?.length),
    )
  )
    return 'proof';
  const canMergeNotRunning =
    gone.not_running === null ||
    (isDerivedFlag(gone, 'not_running') &&
      (kept.not_running === null || kept.not_running === gone.not_running));
  const canMergeTermLimited =
    gone.term_limited === null ||
    (isDerivedFlag(gone, 'term_limited') &&
      (kept.term_limited === null || kept.term_limited === gone.term_limited));
  if (
    referenced.has(gone.source_key) ||
    gone.cash_on_hand_cents !== null ||
    gone.cash_as_of !== null ||
    gone.cash_source_url !== null ||
    gone.seat_up_next !== null ||
    !canMergeNotRunning ||
    !canMergeTermLimited
  )
    return 'other_facts';
  const mergedTermEndedOn =
    keptEnded !== null && goneEnded !== null
      ? keptEnded
      : keptEnded !== null
        ? gone.term_end !== null && gone.term_end > keptEnded
          ? null
          : keptEnded
        : goneEnded !== null
          ? kept.term_end !== null && kept.term_end > goneEnded
            ? null
            : goneEnded
          : null;
  const meta = { ...kept.field_meta };
  if (mergedTermEndedOn === null) delete meta['term_ended_on'];
  for (const [key, proof] of Object.entries(gone.field_meta)) {
    if (key === 'not_running' || key === 'term_limited') {
      if (!isDerivedFlag(gone, key)) return 'other_facts';
      if (!meta[key]) meta[key] = proof;
      continue;
    }
    if (key !== 'person' && key !== 'since' && key !== 'term_end' && key !== 'term_ended_on')
      return 'other_facts';
    if (key === 'person' ? !supportsLocalPerson(gone, today) : !supportsTermDate(proof, today))
      return 'proof';
    if (key === 'term_ended_on') {
      if (mergedTermEndedOn !== null && !meta[key]) meta[key] = proof;
      continue;
    }
    if (!meta[key]) meta[key] = proof;
  }
  return {
    ...kept,
    since: kept.since ?? gone.since,
    term_end: kept.term_end ?? gone.term_end,
    ...(mergedTermEndedOn === null
      ? kept.term_ended_on !== undefined
        ? { term_ended_on: null }
        : {}
      : { term_ended_on: mergedTermEndedOn }),
    not_running: kept.not_running ?? gone.not_running,
    term_limited: kept.term_limited ?? gone.term_limited,
    field_meta: meta,
  };
}

/**
 * Resolves a single-seat mayor office where Open States and a local source name two different
 * people: returns the row to withhold (without deleting its person or past rows), or null when
 * both rows should stay for reporting.
 */
function pickRowToWithhold(
  term: BOfficeholder,
  local: BOfficeholder,
  referenced: ReadonlySet<string>,
  today: string,
): BOfficeholder | null {
  if (term.seat_label !== null || local.seat_label !== null) return null;
  const localValid =
    supports(local.field_meta['person'], today) && (local.since === null || local.since <= today);
  const termEnded = term.term_ended_on ?? null;
  if (termEnded !== null) {
    return localValid && !hasExtraFacts(term, referenced) ? term : null;
  }
  if (
    term.since !== null &&
    local.since !== null &&
    term.since !== local.since &&
    term.since <= today &&
    local.since <= today &&
    supportsTermDate(term.field_meta['since'], today) &&
    supportsTermDate(local.field_meta['since'], today)
  ) {
    const older = term.since > local.since ? local : term;
    return !hasExtraFacts(older, referenced) ? older : null;
  }
  if (term.term_end !== null && term.term_end < today) {
    return localValid && !hasExtraFacts(term, referenced) ? term : null;
  }
  if (
    term.term_end !== null &&
    term.term_end > addDays(today, NEAR_END_DAYS) &&
    supportsTermDate(term.field_meta['term_end'], today) &&
    !hasExtraFacts(local, referenced)
  ) {
    return local;
  }
  return null;
}

/** `kept` with what only `gone` has: the photo, the website and the party with its proof. */
function onePerson(kept: BPerson, gone: BPerson): BPerson {
  const party =
    kept.party === null && gone.party !== null
      ? { party: gone.party, field_meta: gone.field_meta ?? {} }
      : {};
  return {
    ...kept,
    photo: kept.photo ?? gone.photo,
    website: kept.website ?? gone.website,
    ...party,
    roster_only: kept.roster_only && gone.roster_only,
    origin: {
      ...kept.origin,
      datasets: [...new Set([...kept.origin.datasets, ...gone.origin.datasets])].slice(0, 10),
    },
  };
}

export function mayorAssignments(input: {
  offices: readonly BOffice[];
  officeholders: readonly BOfficeholder[];
  people: readonly BPerson[];
  aliases?: readonly BPersonAlias[];
  referenced: ReadonlySet<string>;
  today: string;
  /**
   * Active `office_key|person_key` pairs from the previous accepted edition. When merging two
   * local mayor keys (`wikidata:`, `legistar:`, `roster:`, `result:`) on a 1-seat office, if
   * exactly one key was already active on that office, keep it as `primary` so permanent person
   * IDs remain stable across editions.
   */
  previousMayorKeys?: ReadonlySet<string>;
}) {
  const groups = new Map<string, BOfficeholder[]>();
  for (const o of input.offices)
    if (o.office_type_id === 'mayor' && !o.placeholder && o.seats === 1)
      groups.set(o.source_key, []);
  const ofPerson = new Map<string, BOfficeholder[]>();
  for (const h of input.officeholders) {
    groups.get(h.office_key)?.push(h);
    ofPerson.set(h.person_key, [...(ofPerson.get(h.person_key) ?? []), h]);
  }
  const people = new Map(input.people.map((p) => [p.source_key, p]));
  const replacements = new Map<BOfficeholder, BOfficeholder>();
  const omitted = new Set<BOfficeholder>();
  /** The person key that is gone, and the one that stands for it. */
  const joined = new Map<string, string>();
  /** Offices with two current rows that stay two, by reason. */
  const kept: { office: string; reason: NotJoined }[] = [];
  /** Offices with two different mayors where one current row was held back (person preserved). */
  const withheld: { office: string; row: string }[] = [];
  const move = (gone: string, to: string, but: BOfficeholder) => {
    joined.set(gone, to);
    const existingKeys = new Set(
      (ofPerson.get(to) ?? []).filter((row) => !omitted.has(row)).map((row) => row.source_key),
    );
    for (const h of ofPerson.get(gone) ?? []) {
      if (h === but) continue;
      const nextKey = `${h.office_key}|${to}|${h.source_key.split('|').at(-1) ?? ''}`;
      if (existingKeys.has(nextKey)) {
        omitted.add(h);
      } else {
        existingKeys.add(nextKey);
        replacements.set(h, {
          ...h,
          person_key: to,
          source_key: nextKey,
        });
      }
    }
  };
  for (const [office, group] of groups) {
    const current = group.filter((h) => h.until === null);
    const term = current.find(isCanonicalMayor);
    const canonical = term && people.get(term.person_key);
    if (!term || !canonical || joined.has(term.person_key)) {
      if (!term && current.length === 2) {
        const [a, b] = current;
        if (
          a !== undefined &&
          b !== undefined &&
          a.person_key !== b.person_key &&
          isLocalPairMember(a) &&
          isLocalPairMember(b) &&
          !joined.has(a.person_key) &&
          !joined.has(b.person_key)
        ) {
          const aPrev = input.previousMayorKeys?.has(`${office}|${a.person_key}`) ?? false;
          const bPrev = input.previousMayorKeys?.has(`${office}|${b.person_key}`) ?? false;
          const rank = (h: BOfficeholder): number =>
            h.person_key.startsWith('wikidata:')
              ? 3
              : h.person_key.startsWith('legistar:')
                ? 2
                : h.person_key.startsWith('roster:')
                  ? 1
                  : 0;
          const [primary, secondary] =
            aPrev !== bPrev ? (aPrev ? [a, b] : [b, a]) : rank(a) >= rank(b) ? [a, b] : [b, a];
          const primaryPerson = people.get(primary.person_key);
          const secondaryPerson = people.get(secondary.person_key);
          if (primaryPerson !== undefined && secondaryPerson !== undefined) {
            const diff = differentPeople(primaryPerson, secondaryPerson);
            if (diff !== null) {
              kept.push({ office, reason: diff });
            } else {
              const combined = combineLocalPair(primary, secondary, input.referenced, input.today);
              if (typeof combined === 'string') {
                kept.push({ office, reason: combined });
              } else if (
                (ofPerson.get(secondary.person_key) ?? []).some((h) =>
                  input.referenced.has(h.source_key),
                )
              ) {
                kept.push({ office, reason: 'other_facts' });
              } else {
                move(secondary.person_key, primary.person_key, secondary);
                replacements.set(primary, combined);
                omitted.add(secondary);
              }
            }
          }
        }
      }
      continue;
    }
    const others = (ended: boolean) =>
      (ended ? group.filter((h) => h.until !== null) : current).filter(
        (h) => h !== term && isLocal(h) && !joined.has(h.person_key),
      );
    const ended = term.term_ended_on ?? null;
    if (ended !== null) {
      // The term has ended in Open States. A local source names the day the same person left, or
      // names the same person today with a matching start day: its row stands.
      const same = [...others(true), ...others(false)].filter((h) => {
        const person = people.get(h.person_key);
        return (
          person !== undefined &&
          differentPeople(canonical, person) === null &&
          (h.until === null
            ? term.since !== null &&
              h.since !== null &&
              near(term.since, h.since, LEFT_DAYS_APART) &&
              supports(h.field_meta['person'], input.today)
            : h.since !== null &&
              near(term.since, h.since, LEFT_DAYS_APART) &&
              near(ended, h.until, LEFT_DAYS_APART)) &&
          !(ofPerson.get(h.person_key) ?? []).some((row) => input.referenced.has(row.source_key)) &&
          !input.referenced.has(term.source_key)
        );
      });
      const [only] = same;
      if (only && same.length === 1) {
        omitted.add(term);
        move(only.person_key, term.person_key, term);
      } else if (current.length === 2) {
        const [local] = others(false);
        const second = local && people.get(local.person_key);
        if (local && second && differentPeople(canonical, second) === 'other_name') {
          const drop = pickRowToWithhold(term, local, input.referenced, input.today);
          if (drop !== null) {
            omitted.add(drop);
            withheld.push({ office, row: drop.source_key });
          } else {
            kept.push({ office, reason: 'ended' });
          }
        } else {
          kept.push({ office, reason: 'ended' });
        }
      } else if (current.length > 1) {
        kept.push({ office, reason: 'ended' });
      }
      continue;
    }
    const localOthers = others(false);
    const [local] = localOthers;
    if (current.length < 2) continue;
    if (
      current.length > 2 &&
      localOthers.length === current.length - 1 &&
      new Set(current.map((h) => h.person_key)).size === current.length
    ) {
      let mergedRow: BOfficeholder = term;
      let allMergeable = true;
      for (const candidate of localOthers) {
        const candidatePerson = people.get(candidate.person_key);
        if (
          candidatePerson === undefined ||
          differentPeople(canonical, candidatePerson) !== null ||
          (ofPerson.get(candidate.person_key) ?? []).some((h) => input.referenced.has(h.source_key))
        ) {
          allMergeable = false;
          break;
        }
        const nextRow = combine(term, candidate, input.referenced, input.today);
        if (typeof nextRow === 'string') {
          allMergeable = false;
          break;
        }
        if (
          !near(mergedRow.since, nextRow.since, DAYS_APART) ||
          !near(mergedRow.term_end, nextRow.term_end, DAYS_APART) ||
          (mergedRow.not_running !== null &&
            nextRow.not_running !== null &&
            mergedRow.not_running !== nextRow.not_running) ||
          (mergedRow.term_limited !== null &&
            nextRow.term_limited !== null &&
            mergedRow.term_limited !== nextRow.term_limited)
        ) {
          allMergeable = false;
          break;
        }
        const nextMeta = { ...mergedRow.field_meta };
        for (const [k, v] of Object.entries(nextRow.field_meta)) {
          if (!nextMeta[k]) nextMeta[k] = v;
        }
        mergedRow = {
          ...mergedRow,
          since: mergedRow.since ?? nextRow.since,
          not_running: mergedRow.not_running ?? nextRow.not_running,
          term_limited: mergedRow.term_limited ?? nextRow.term_limited,
          field_meta: nextMeta,
        };
      }
      if (allMergeable) {
        for (const candidate of localOthers) {
          move(candidate.person_key, term.person_key, candidate);
          omitted.add(candidate);
        }
        replacements.set(term, mergedRow);
        continue;
      }
    }
    const second = local && people.get(local.person_key);
    if (current.length !== 2 || !local || !second) {
      kept.push({ office, reason: 'other_name' });
      continue;
    }
    const diff = differentPeople(canonical, second);
    if (diff !== null) {
      if (diff === 'other_name') {
        const drop = pickRowToWithhold(term, local, input.referenced, input.today);
        if (drop !== null) {
          omitted.add(drop);
          withheld.push({ office, row: drop.source_key });
          continue;
        }
      }
      kept.push({ office, reason: diff });
      continue;
    }
    const row = combine(term, local, input.referenced, input.today);
    if (typeof row === 'string') {
      kept.push({ office, reason: row });
      continue;
    }
    if ((ofPerson.get(local.person_key) ?? []).some((h) => input.referenced.has(h.source_key))) {
      kept.push({ office, reason: 'other_facts' });
      continue;
    }
    move(local.person_key, term.person_key, local);
    replacements.set(term, row);
    omitted.add(local);
  }
  const rows = input.officeholders
    .filter((h) => !omitted.has(h))
    .map((h) => replacements.get(h) ?? h);
  const merged = new Map<string, BPerson>();
  const aliases: BPersonAlias[] = [];
  const named = new Set<string>();
  const alias = (key: string, text: string) => {
    const source_key = `${key}|${text}`;
    if (named.has(source_key) || exact(text) === exact(people.get(key)?.name ?? '')) return;
    named.add(source_key);
    aliases.push({ source_key, person_key: key, alias: text });
  };
  for (const [from, to] of joined) {
    const gone = people.get(from),
      canonical = merged.get(to) ?? people.get(to);
    if (gone && canonical) merged.set(to, onePerson(canonical, gone));
  }
  for (const a of input.aliases ?? []) {
    if (joined.has(a.person_key)) continue;
    named.add(a.source_key);
    aliases.push(a);
  }
  for (const a of input.aliases ?? []) {
    const to = joined.get(a.person_key);
    if (to !== undefined) alias(to, a.alias);
  }
  for (const [from, to] of joined) {
    const gone = people.get(from);
    if (gone) alias(to, gone.name);
  }
  return {
    rows,
    omitted,
    replaced: replacements,
    people: input.people
      .filter((p) => !joined.has(p.source_key))
      .map((p) => merged.get(p.source_key) ?? p),
    aliases,
    joined,
    kept,
    withheld,
  };
}
