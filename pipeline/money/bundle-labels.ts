// The label changes of a money bundle (B-label_changes): the entity labels of revision 6 that
// differ from the last published bundle, each with the reason that caused it. Every row of the
// previous bundle's change log is carried forward, because every bundle is complete.
import { labelChangeKey } from '@citizenrun/shared/funding';
import type { RecordOverrideExportRow } from '@citizenrun/shared/kinds';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import type { MoneyRows, PreviousBundle } from './bundle-rows.ts';
import type { BDonorEntity, BEntityLink, BLabelChange } from './types.ts';

type SubjectType = 'entity_display_name' | 'entity_platform' | 'entity_link';

export type ChangeCause = {
  readonly reason: 'dispute_upheld' | 'owner_review';
  readonly report_id: string | null;
};

/** What caused a label to change, by `<subject type>|<subject key>`; anything else is `source_correction`. */
export type ChangeCauses = ReadonlyMap<string, ChangeCause>;

const causeKey = (type: SubjectType, key: string) => `${type}|${key}`;

/**
 * The causes this build knows: an applied override that carries a report id is `dispute_upheld`;
 * a data-file entry dated after the previous bundle's `created_at` is `owner_review`, a state
 * donor's reviewed name included (its `decided_on` in the state's donor table).
 */
export function changeCauses(input: {
  previous: PreviousBundle | null;
  overrides: readonly RecordOverrideExportRow[];
  files: FundingFiles;
  stateDonors?: readonly { entityKey: string; decidedOn: string | null }[];
}): ChangeCauses {
  const out = new Map<string, ChangeCause>();
  const since = input.previous?.created_at.slice(0, 10) ?? null;
  const reviewed = (decidedOn: string) => since !== null && decidedOn > since;
  for (const entry of input.files.displayNames) {
    if (reviewed(entry.decided_on)) {
      out.set(causeKey('entity_display_name', entry.entity), {
        reason: 'owner_review',
        report_id: null,
      });
    }
  }
  for (const donor of input.stateDonors ?? []) {
    if (donor.decidedOn !== null && reviewed(donor.decidedOn)) {
      out.set(causeKey('entity_display_name', donor.entityKey), {
        reason: 'owner_review',
        report_id: null,
      });
    }
  }
  for (const entry of input.files.platforms) {
    if (reviewed(entry.decided_on)) {
      out.set(causeKey('entity_platform', entry.entity), {
        reason: 'owner_review',
        report_id: null,
      });
    }
  }
  for (const group of input.files.groups) {
    if (reviewed(group.decided_on)) {
      for (const fact of group.excluded_facts) {
        out.set(causeKey('entity_link', fact), { reason: 'owner_review', report_id: null });
      }
    }
  }
  for (const override of input.overrides) {
    if (override.report_id === null) {
      continue;
    }
    const cause = { reason: 'dispute_upheld', report_id: override.report_id } as const;
    if (override.target_type === 'entity_platform') {
      out.set(causeKey('entity_platform', override.target_key), cause);
    } else if (override.target_type === 'entity_link') {
      out.set(causeKey('entity_link', override.target_key), cause);
    }
  }
  return out;
}

type Label = { entityKey: string; value: Record<string, unknown> | null };

function displayNames(entities: readonly BDonorEntity[]): Map<string, Label> {
  return new Map(
    entities.map((e) => [
      e.source_key,
      {
        entityKey: e.source_key,
        value: e.display_name === null ? null : { display_name: e.display_name },
      },
    ]),
  );
}

function platforms(entities: readonly BDonorEntity[]): Map<string, Label> {
  return new Map(
    entities
      .filter((e) => e.is_platform !== null)
      .map((e) => [
        e.source_key,
        { entityKey: e.source_key, value: { is_platform: e.is_platform } },
      ]),
  );
}

const SHOWN_LINK_TYPES: ReadonlySet<string> = new Set(['own_words', 'connected_org']);

function links(rows: readonly BEntityLink[]): Map<string, Label> {
  return new Map(
    rows
      .filter((l) => SHOWN_LINK_TYPES.has(l.link_type) && l.to_entity_key !== null)
      .map((l) => [
        l.source_key,
        {
          entityKey: l.from_entity_key,
          value: { link_type: l.link_type, to_key: l.to_entity_key, shown: true },
        },
      ]),
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The label changes of the next bundle: the previous bundle's rows unchanged, then one row per
 * entity display name, platform flag and shown entity link (`own_words`, `connected_org`) that
 * differs from the previous bundle. A platform flag that only appears or disappears as `false`
 * (an entity entering or leaving the bundle) is no change. The first publish has nothing to diff.
 */
export function labelChanges(
  previous: PreviousBundle | null,
  next: MoneyRows,
  causes: ChangeCauses,
  today: string,
): BLabelChange[] {
  if (previous === null) {
    return [];
  }
  const carried = [...previous.rows.label_changes];
  const counter = new Map<string, number>();
  for (const row of carried) {
    if (row.changed_on === today) {
      const key = `${row.subject_type}|${row.subject_key}`;
      counter.set(key, (counter.get(key) ?? 0) + 1);
    }
  }
  const out: BLabelChange[] = [...carried];
  const diff = (type: SubjectType, before: Map<string, Label>, after: Map<string, Label>) => {
    const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
    for (const subject of keys) {
      const old = before.get(subject);
      const now = after.get(subject);
      const oldValue = old?.value ?? null;
      const newValue = now?.value ?? null;
      if (same(oldValue, newValue)) {
        continue;
      }
      if (
        type === 'entity_platform' &&
        (oldValue === null || newValue === null) &&
        (oldValue ?? newValue)?.is_platform === false
      ) {
        continue;
      }
      const key = causeKey(type, subject);
      const n = (counter.get(key) ?? 0) + 1;
      counter.set(key, n);
      const cause = causes.get(key);
      out.push({
        source_key: labelChangeKey({ subjectType: type, subjectKey: subject, changedOn: today, n }),
        subject_type: type,
        subject_key: subject,
        measure_key: null,
        entity_key: (now ?? old)?.entityKey ?? null,
        issue_id: null,
        old_value: oldValue,
        new_value: newValue,
        reason: cause?.reason ?? 'source_correction',
        report_id: cause?.report_id ?? null,
        changed_on: today,
      });
    }
  };
  diff(
    'entity_display_name',
    displayNames(previous.rows.donor_entities),
    displayNames(next.donor_entities),
  );
  diff('entity_platform', platforms(previous.rows.donor_entities), platforms(next.donor_entities));
  diff('entity_link', links(previous.rows.entity_links), links(next.entity_links));
  return out;
}
