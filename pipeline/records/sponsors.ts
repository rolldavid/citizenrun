// Sponsorship claims (PIPE-sponsors; PC12B-45): the measures a member sponsored as primary sponsor
// whose label is two-pass, audited, clean, binding, with a direction, made from whole text or an
// official abstract, counted by countClaim of the shared record logic. Cosponsors never count. The
// model never sees a sponsor: this module only reads rows. Pure.
import type {
  BMeasureLabel,
  BMeasureVersion,
  BPositionClaim,
  BRecordBody,
  BRollCall,
} from '@citizenrun/shared/kinds';
import { countClaim, type CountedVote } from '@citizenrun/shared/record';
import {
  byteOrder,
  claimRow,
  isCountableRollCall,
  maxDate,
  minDate,
  type ClaimMode,
  type ClaimRows,
} from './claims.ts';

type BodyRow = BRecordBody;
type LabelRow = BMeasureLabel;
type VersionRow = BMeasureVersion;
type RollCallRow = BRollCall;
type ClaimRow = BPositionClaim;

/** True when a label may carry a sponsorship: the conditions of PC12B-45. */
function sponsorable(label: LabelRow, version: VersionRow | undefined, mode: ClaimMode): boolean {
  return (
    label.method === 'two_pass' &&
    label.family_id !== null &&
    (mode === 'preview' ? label.status !== 'withdrawn' : label.status === 'audited') &&
    label.yes_means !== null &&
    label.clean === 'clean' &&
    label.binding === true &&
    version !== undefined &&
    (version.text_basis === 'whole' || version.text_basis === 'abstract')
  );
}

/** One sponsored measure counted for one family. */
type Sponsored = { measureKey: string; label: LabelRow; date: string; bodyPassed: boolean };

/** The later roll call: later date, then the greater key in byte order. */
function later(a: RollCallRow, b: RollCallRow): RollCallRow {
  if (a.vote_date !== b.vote_date) {
    return a.vote_date > b.vote_date ? a : b;
  }
  return byteOrder(a.source_key, b.source_key) > 0 ? a : b;
}

/**
 * The labels a measure counts under, one per family: those on the version of the measure's last
 * countable roll call in the body; with no such roll call, per family the label on the measure's
 * latest version with a qualifying label (by version_date, then version key).
 */
function measureLabels(
  measureKey: string,
  body: BodyRow,
  rows: ClaimRows,
  versionsByKey: ReadonlyMap<string, VersionRow>,
  mode: ClaimMode,
): LabelRow[] {
  let last: RollCallRow | null = null;
  for (const rollCall of rows.rollCalls) {
    if (rollCall.measure_key === measureKey && isCountableRollCall(rollCall, body.source_key)) {
      last = last === null ? rollCall : later(last, rollCall);
    }
  }
  const qualifying = rows.labels.filter(
    (label) =>
      label.measure_key === measureKey &&
      sponsorable(label, versionsByKey.get(label.version_key), mode),
  );
  if (last !== null) {
    return qualifying.filter((label) => label.version_key === last.version_key);
  }
  const byFamily = new Map<string, LabelRow>();
  for (const label of qualifying) {
    const familyId = label.family_id ?? '';
    const kept = byFamily.get(familyId);
    if (kept === undefined || isLaterVersion(label, kept, versionsByKey)) {
      byFamily.set(familyId, label);
    }
  }
  return [...byFamily.values()];
}

function isLaterVersion(
  a: LabelRow,
  b: LabelRow,
  versionsByKey: ReadonlyMap<string, VersionRow>,
): boolean {
  const da = versionsByKey.get(a.version_key)?.version_date ?? '';
  const db = versionsByKey.get(b.version_key)?.version_date ?? '';
  if (da !== db) {
    return da > db;
  }
  return byteOrder(a.version_key, b.version_key) > 0;
}

export function buildSponsorshipClaims(
  body: BodyRow,
  rows: ClaimRows,
  opts: { mode: ClaimMode },
): ClaimRow[] {
  if (body.tier === 'local' || (opts.mode === 'publish' && body.stage !== 'directed')) {
    return [];
  }
  const versionsByKey = new Map(
    rows.versions.map((version) => [version.source_key, version] as const),
  );
  const familiesByKey = new Map(
    rows.families.map((family) => [family.source_key, family] as const),
  );
  const membersByPerson = new Map(
    rows.members
      .filter((member) => member.body_key === body.source_key)
      .map((member) => [member.person_key, member] as const),
  );
  const measureBody = new Map(
    rows.measures.map((measure) => [measure.source_key, measure.body_key] as const),
  );
  const bodyRollCalls = rows.rollCalls.filter((rollCall) => rollCall.body_key === body.source_key);

  // person key -> family id -> sponsored measures
  const sponsored = new Map<string, Map<string, Sponsored[]>>();
  for (const sponsor of rows.sponsors) {
    if (
      sponsor.role !== 'primary' ||
      measureBody.get(sponsor.measure_key) !== body.source_key ||
      !membersByPerson.has(sponsor.person_key)
    ) {
      continue;
    }
    const onMeasure = bodyRollCalls.filter(
      (rollCall) => rollCall.measure_key === sponsor.measure_key,
    );
    const lastDate =
      onMeasure.length === 0 ? null : onMeasure.map((r) => r.vote_date).reduce(maxDate);
    const bodyPassed = onMeasure.some((r) => r.kind === 'passage' && r.passed === true);
    for (const label of measureLabels(sponsor.measure_key, body, rows, versionsByKey, opts.mode)) {
      const date = versionsByKey.get(label.version_key)?.version_date ?? lastDate;
      if (date === null || label.family_id === null) {
        continue; // a measure with no date cannot be placed in a window
      }
      const families = sponsored.get(sponsor.person_key) ?? new Map<string, Sponsored[]>();
      const list = families.get(label.family_id) ?? [];
      list.push({ measureKey: sponsor.measure_key, label, date, bodyPassed });
      families.set(label.family_id, list);
      sponsored.set(sponsor.person_key, families);
    }
  }

  const claims: ClaimRow[] = [];
  for (const [personKey, families] of sponsored) {
    const member = membersByPerson.get(personKey);
    for (const [familyId, items] of families) {
      const family = familiesByKey.get(familyId);
      if (member === undefined || family === undefined) {
        continue;
      }
      items.sort((a, b) =>
        a.date !== b.date ? (a.date < b.date ? -1 : 1) : byteOrder(a.measureKey, b.measureKey),
      );
      const votes: CountedVote[] = [];
      const evidence: ClaimRow['evidence'] = [];
      for (const item of items) {
        const yesMeans = item.label.yes_means;
        if (yesMeans === null) {
          throw new RangeError('a sponsorable label has a direction');
        }
        votes.push({
          rollCallKey: item.measureKey,
          measureKey: item.measureKey,
          date: item.date,
          vote: 'yes',
          yesMeans,
          fastTrack: false,
          bodyPassed: item.bodyPassed,
        });
        evidence.push({
          type: 'measure',
          key: item.measureKey,
          label: item.label.source_key,
          yes_means: yesMeans,
          counted: true,
        });
      }
      const dates = items.map((item) => item.date);
      claims.push(
        claimRow({
          member,
          family,
          kind: 'sponsorship',
          counts: countClaim(votes, 'sponsorship'),
          notVoting: 0,
          window: { from: dates.reduce(minDate), to: dates.reduce(maxDate) },
          evidence,
        }),
      );
    }
  }
  return claims.sort((a, b) => byteOrder(a.source_key, b.source_key));
}
