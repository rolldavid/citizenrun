import { nonpartisanTrackServesLine } from '@citizenrun/shared';
import type { DeadlineChange, DeadlinePlace } from '@citizenrun/shared';

// The comparison of PIPE-loader-change-events rule 1: what a declaration's run
// plan shows, live against staged. Pure: no database, no clock.

export type TrackKind = 'party_primary' | 'independent' | 'nonpartisan' | 'write_in' | 'incumbent';
export type TrackValues = {
  opens_on: string | null;
  closes_on: string | null;
  closes_time: string | null;
  petition_opens: string | null;
  petition_due: string | null;
  fee_cents: number | null;
  signatures: number | null;
  where_to_file: string | null;
};
export type OfficeRequirements = {
  filing_fee_cents: number | null;
  signatures_required: number | null;
  where_to_file: string | null;
  eligibility: unknown;
};
export type FormState = { status: 'fillable' | 'link_only'; sha256: string };
/** One side (live or staged) of what a declaration's run plan shows. */
export type DeclarationSide = {
  electionDate: string | null; // the compared election's election_date; null when absent
  tracks: ReadonlyMap<TrackKind, TrackValues>; // only the selected track kinds that exist on this side
  office: OfficeRequirements;
  forms: ReadonlyMap<string, FormState>; // the forms that apply to the declaration, by forms.id
};

/** The office columns a live `overrides` entry keeps from the load, so they are never compared. */
export type OverridableColumn =
  'filing_fee_cents' | 'signatures_required' | 'where_to_file' | 'eligibility';

/** Every track of the next fileable election, in the order of the change list. */
const EVERY_TRACK: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'write_in',
  'nonpartisan',
  'incumbent',
];

/** The track fields in the order of rule 1; the text field carries no values. */
const TRACK_FIELDS = [
  'opens_on',
  'closes_on',
  'closes_time',
  'petition_opens',
  'petition_due',
  'fee_cents',
  'signatures',
  'where_to_file',
] as const satisfies readonly (keyof TrackValues & DeadlineChange['field'])[];

/** The office columns in the order of rule 1, with the field name each change carries. */
const OFFICE_FIELDS: readonly {
  column: OverridableColumn;
  field: DeadlineChange['field'];
}[] = [
  { column: 'filing_fee_cents', field: 'fee_cents' },
  { column: 'signatures_required', field: 'signatures' },
  { column: 'where_to_file', field: 'where_to_file' },
  { column: 'eligibility', field: 'eligibility' },
];

/** DeadlineChangeSchema's maximum. */
const MAX_CHANGES = 20;

/**
 * L-ballot-line: the track kinds the ballot line selects; every kind for a partisan office with no
 * line. On an election whose only filing track is nonpartisan (`electionTrackKinds`, every track
 * kind of the compared election), a null line, `party:<k>` and `independent` select that track
 * (D-959).
 */
export function selectedTrackKinds(
  ballotLine: string | null,
  partisan: boolean | null,
  electionTrackKinds: readonly string[],
): readonly TrackKind[] {
  if (ballotLine !== null && nonpartisanTrackServesLine(ballotLine, electionTrackKinds)) {
    return ['nonpartisan'];
  }
  if (ballotLine !== null) {
    if (ballotLine.startsWith('party:')) {
      return ['party_primary'];
    }
    if (ballotLine === 'independent') {
      return ['independent'];
    }
    if (ballotLine === 'write_in') {
      return ['write_in'];
    }
  }
  return partisan === true ? EVERY_TRACK : ['nonpartisan'];
}

/** JSON with the keys of every object sorted, so jsonb's key order never counts as a change. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function formChanged(live: FormState | undefined, staged: FormState | undefined): boolean {
  return (
    live === undefined ||
    staged === undefined ||
    live.status !== staged.status ||
    live.sha256 !== staged.sha256
  );
}

/** PIPE-loader-change-events rule 1; at most 20 changes, in rule 1's order. */
export function diffDeclaration(
  live: DeclarationSide,
  staged: DeclarationSide,
  opts: {
    overridden: ReadonlySet<OverridableColumn>;
    compareForms: boolean;
  },
): DeadlineChange[] {
  const changes: DeadlineChange[] = [];
  const byField = new Map<DeadlineChange['field'], DeadlineChange>();
  // One change per field name, with the first place's values.
  const changeOf = (
    field: Exclude<DeadlineChange['field'], 'form_status'>,
    old: string | number | null,
    next: string | number | null,
  ): DeadlineChange => {
    const found = byField.get(field);
    if (found !== undefined) {
      return found;
    }
    const change: DeadlineChange = { field, old, new: next, formId: null };
    byField.set(field, change);
    changes.push(change);
    return change;
  };
  // Text carries the field name only.
  const addText = (field: 'where_to_file' | 'eligibility'): void => {
    changeOf(field, null, null);
  };
  const add = (
    field: Exclude<DeadlineChange['field'], 'form_status' | 'where_to_file' | 'eligibility'>,
    at: DeadlinePlace,
    old: string | number | null,
    next: string | number | null,
  ): void => {
    const change = changeOf(field, old, next);
    change.places = [...(change.places ?? []), { at, old, new: next }];
  };

  if (live.electionDate !== staged.electionDate) {
    add('election_date', 'election', live.electionDate, staged.electionDate);
  }
  for (const kind of EVERY_TRACK) {
    const before = live.tracks.get(kind);
    const after = staged.tracks.get(kind);
    if (before === undefined && after === undefined) {
      continue;
    }
    for (const field of TRACK_FIELDS) {
      const old = before?.[field] ?? null;
      const next = after?.[field] ?? null;
      if (old !== next) {
        if (field === 'where_to_file') {
          addText(field);
        } else {
          add(field, kind, old, next);
        }
      }
    }
  }
  for (const { column, field } of OFFICE_FIELDS) {
    if (opts.overridden.has(column)) {
      continue; // the loader never writes an overridden column
    }
    if (column === 'eligibility') {
      if (canonicalJson(live.office.eligibility) !== canonicalJson(staged.office.eligibility)) {
        addText('eligibility');
      }
      continue;
    }
    const old = live.office[column];
    const next = staged.office[column];
    if (old !== next) {
      if (field === 'where_to_file') {
        addText('where_to_file');
      } else if (field === 'fee_cents' || field === 'signatures') {
        add(field, 'office', old, next);
      }
    }
  }
  if (opts.compareForms) {
    const ids = [...new Set([...live.forms.keys(), ...staged.forms.keys()])].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    for (const formId of ids) {
      if (formChanged(live.forms.get(formId), staged.forms.get(formId))) {
        changes.push({ field: 'form_status', old: null, new: null, formId });
      }
    }
  }
  return changes.slice(0, MAX_CHANGES);
}
