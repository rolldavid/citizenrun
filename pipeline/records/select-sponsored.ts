// PIPE-records-select rules 6 and 7: the measures a current member sponsored that never reached a
// roll call in the window, and the measures an executive acted on. Pure: no clock, network or
// bucket; the ingest passes in what it read. The model never sees a sponsor (INV-72): these rules
// only choose which texts are labelled.
import type { BExecutiveAction } from '@citizenrun/shared';
import type { PeopleFacts } from './own-words-people.ts';

/** A measure as rule 6 reads it: its key and the day it was introduced (null when unknown). */
export type IntroducedMeasure = {
  readonly measureKey: string;
  /** Congress: BILLSTATUS `introducedDate`; states: `opencivicdata_bill.first_action_date`. */
  readonly introducedOn: string | null;
};

/** One sponsorship as PIPE-sponsors writes it. */
export type SponsorLink = {
  readonly measure_key: string;
  readonly person_key: string;
  readonly role: 'primary' | 'co';
};

export type SponsoredSelection = {
  readonly measureKey: string;
  /** The body of the primary sponsor's current seat. */
  readonly bodyKey: string;
  readonly reason: 'sponsorship';
};

/** Which text an executive-action measure is labelled at (rule 7). */
export type VersionHint = 'enrolled' | 'newest';

export type ExecutiveMeasureSelection = {
  readonly measureKey: string;
  readonly reason: 'executive';
  readonly versionHint: VersionHint;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * Rule 6: a measure introduced on or after `windowFrom`, with no roll call in the window, whose
 * primary sponsor is a current member of a body of the scope (`currentMembers`: person key to
 * body key). A measure with no introduction day is not selected (nothing is guessed); a cosponsor
 * alone selects nothing. When several primary sponsors are current members, the body is the
 * first in person-key byte order's. Sorted by measure key.
 */
export function sponsoredOnly(i: {
  readonly measures: readonly IntroducedMeasure[];
  readonly rollCallMeasureKeys: ReadonlySet<string>;
  readonly sponsors: readonly SponsorLink[];
  readonly currentMembers: ReadonlyMap<string, string>;
  readonly windowFrom: string;
}): SponsoredSelection[] {
  const primaries = new Map<string, string[]>();
  for (const sponsor of i.sponsors) {
    if (sponsor.role !== 'primary') continue;
    const list = primaries.get(sponsor.measure_key) ?? [];
    list.push(sponsor.person_key);
    primaries.set(sponsor.measure_key, list);
  }
  const out = new Map<string, SponsoredSelection>();
  for (const measure of i.measures) {
    if (out.has(measure.measureKey)) continue;
    if (measure.introducedOn === null || measure.introducedOn < i.windowFrom) continue;
    if (i.rollCallMeasureKeys.has(measure.measureKey)) continue;
    const sponsor = [...(primaries.get(measure.measureKey) ?? [])]
      .sort(byteOrder)
      .find((person) => i.currentMembers.has(person));
    const bodyKey = sponsor === undefined ? undefined : i.currentMembers.get(sponsor);
    if (bodyKey === undefined) continue;
    out.set(measure.measureKey, { measureKey: measure.measureKey, bodyKey, reason: 'sponsorship' });
  }
  return [...out.values()].sort((a, b) => byteOrder(a.measureKey, b.measureKey));
}

/**
 * Rule 7: every measure key of the scope's executive output (a signed, vetoed or overridden bill;
 * a vetoed local matter), once each. `enrolled` when a row of the measure lists the enrolled
 * text (the presidential rows carry it as `document_url`); `newest` otherwise, which for a state
 * bill is the dump's one text. Sorted by measure key.
 */
export function executiveMeasures(
  output: {
    readonly rows: readonly Pick<BExecutiveAction, 'scope' | 'measure_key' | 'document_url'>[];
  },
  scope: string,
): ExecutiveMeasureSelection[] {
  const hints = new Map<string, VersionHint>();
  for (const row of output.rows) {
    if (row.scope !== scope || row.measure_key === null) continue;
    const enrolled = row.document_url !== null && row.measure_key.startsWith('congress:');
    const before = hints.get(row.measure_key);
    hints.set(row.measure_key, enrolled || before === 'enrolled' ? 'enrolled' : 'newest');
  }
  return [...hints.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([measureKey, versionHint]) => ({ measureKey, reason: 'executive', versionHint }));
}

/** A body as the current-member rule reads it (`bodies.yaml`). */
export type MemberBody = {
  readonly key: string;
  readonly office_type_ids: readonly string[];
  readonly state: string | null;
  readonly jurisdiction: string | null;
};

/**
 * Person key to body key: the current officeholders of each body's office types in the newest
 * published full bundle (`PeopleFacts.currentOffices`), the bodies taken in the order given (a
 * person seated in two bodies keeps the first).
 */
export function currentMembersOf(
  facts: Pick<PeopleFacts, 'currentOffices'>,
  bodies: readonly MemberBody[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const body of bodies) {
    const holders = facts.currentOffices({
      officeTypeIds: body.office_type_ids,
      state: body.state,
      jurisdiction: body.jurisdiction,
    });
    for (const person of [...holders.keys()].sort(byteOrder)) {
      if (!out.has(person)) out.set(person, body.key);
    }
  }
  return out;
}
