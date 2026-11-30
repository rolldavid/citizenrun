// The walk of the ten roll calls (PIPE-spike-labels step 6 `walk.csv`): what the code produced for
// each walked roll call, compared field by field with WALKED, whose expected values are the rules'
// values on the saved records wherever those differ from the appendix (D-783).
import {
  ROLL_CALL_NOT_COUNTED_REASONS,
  notCountedReason,
  rowPlainWords,
} from '@citizenrun/shared/record';
import type { NotCountedReason } from '@citizenrun/shared/record';
import type { StoredLabel } from '../../records/label-collect.ts';
import { toCountabilityRollCall } from '../../records/select.ts';
import type { RollCallFacts } from '../../records/select.ts';
import { parseRollCallKey } from '@citizenrun/shared/record';
import { byKey } from './random.ts';
import type { VersionRow } from './resolver.ts';
import { WALKED } from './walk-expected.ts';
import type { WalkAssertion } from './walk-expected.ts';
import { csvText } from './worksheets.ts';

/** The order of a measure's roll calls: date, then session and number. */
export function factOrder(a: RollCallFacts, b: RollCallFacts): number {
  if (a.date !== b.date) return byKey(a.date, b.date);
  const x = parseRollCallKey(a.key);
  const y = parseRollCallKey(b.key);
  if (x?.source === 'congress' && y?.source === 'congress') {
    return x.session - y.session || x.number - y.number;
  }
  return byKey(a.key, b.key);
}

function last<T>(items: readonly T[]): T | null {
  return items.length === 0 ? null : (items[items.length - 1] ?? null);
}

const BODY_OF_CHAMBER = { house: 'us-house', senate: 'us-senate' } as const;

/** The fact a walked row names: by measure, body and date, or date prefix and kind (the last). */
export function findWalked(
  facts: readonly RollCallFacts[],
  a: WalkAssertion,
): RollCallFacts | null {
  const body = a.group === 'washington' ? `wa-${a.chamber}` : BODY_OF_CHAMBER[a.chamber];
  const found = facts
    .filter(
      (f) =>
        f.measureKey === a.measureKey &&
        f.body === body &&
        (a.date !== null
          ? f.date === a.date
          : a.datePrefix !== null && f.date.startsWith(a.datePrefix) && f.kind === a.kind),
    )
    .sort(factOrder);
  return last(found);
}

export type Check = 'ok' | 'off' | 'pending';

export type WalkRow = {
  readonly walked: string;
  readonly rollCallKey: string | null;
  readonly measureKey: string | null;
  readonly body: string | null;
  readonly date: string | null;
  readonly kind: string | null;
  readonly yesRelation: string | null;
  readonly contest: string | null;
  readonly fastTrackStatute: string | null;
  readonly versionCode: string | null;
  readonly storedReason: string | null;
  readonly codeMixed: boolean | null;
  readonly label: string | null;
  readonly modelMixed: boolean | null;
  readonly binding: boolean | null;
  readonly countedOrReason: string;
  readonly plainWords: string | null;
  readonly checks: readonly (readonly [string, Check])[];
  readonly result: 'match' | 'mismatch' | 'pending';
};

export const WALK_COLUMNS = [
  'walked',
  'roll_call_key',
  'measure_key',
  'body',
  'date',
  'kind',
  'yes_relation',
  'contest',
  'fast_track_statute',
  'version_code',
  'stored_reason',
  'code_mixed',
  'label',
  'model_mixed',
  'binding',
  'counted_or_reason',
  'plain_words',
  'checks',
  'result',
] as const;

const ROLL_CALL_REASONS: ReadonlySet<string> = new Set(ROLL_CALL_NOT_COUNTED_REASONS);

/** The listed version a roll call speaks for: its tied version, else the measure's one listed version. */
function versionFor(f: RollCallFacts, versions: readonly VersionRow[]): VersionRow | null {
  const ofMeasure = versions.filter((v) => v.measure_key === f.measureKey);
  const tied = ofMeasure.find((v) => v.version_code === f.versionCode);
  if (tied !== undefined) return tied;
  return ofMeasure.length === 1 ? (ofMeasure[0] ?? null) : null;
}

function matchLabel(
  labels: readonly StoredLabel[],
  want: NonNullable<WalkAssertion['label']>,
): StoredLabel | null {
  const candidates = labels.filter(
    (l) => l.issue === want.issue && (want.family === null || l.family === want.family),
  );
  const fits = (l: StoredLabel) =>
    want.yesMeans === 'any' ||
    (want.yesMeans === 'none' ? l.yesMeans === null : l.yesMeans === want.yesMeans);
  return candidates.find(fits) ?? candidates[0] ?? null;
}

function same(expected: unknown, got: unknown): Check {
  return expected === got ? 'ok' : 'off';
}

/**
 * One row per walked roll call: each asserted field `ok` or `off`, or `pending` for a field that
 * waits on a label while no label exists. `counted` treats every label as audited and the body's
 * audit as passed, for the spike only.
 */
export function walkRows(input: {
  facts: readonly RollCallFacts[];
  versions: readonly VersionRow[];
  labels: ReadonlyMap<string, readonly StoredLabel[]> | null;
}): readonly WalkRow[] {
  const found = new Map<string, RollCallFacts | null>(
    WALKED.map((a) => [a.id, findWalked(input.facts, a)]),
  );
  return WALKED.map((a): WalkRow => {
    const f = found.get(a.id) ?? null;
    if (f === null) {
      return {
        walked: a.id,
        rollCallKey: null,
        measureKey: a.measureKey,
        body: null,
        date: null,
        kind: null,
        yesRelation: null,
        contest: null,
        fastTrackStatute: null,
        versionCode: null,
        storedReason: null,
        codeMixed: null,
        label: null,
        modelMixed: null,
        binding: null,
        countedOrReason: '',
        plainWords: null,
        checks: [['found', 'off']],
        result: 'mismatch',
      };
    }
    const version = versionFor(f, input.versions);
    const versionLabels =
      input.labels === null || version === null
        ? null
        : (input.labels.get(version.version_key) ?? []);
    const label =
      a.label === null || versionLabels === null ? null : matchLabel(versionLabels, a.label);
    const binding =
      versionLabels === null || versionLabels.length === 0
        ? null
        : !versionLabels.some((l) => l.labelReason === 'non_binding');
    const reason: NotCountedReason | null = notCountedReason(
      {
        rollCall: toCountabilityRollCall(f, binding ?? true),
        label:
          label === null || version === null
            ? null
            : {
                status: 'audited',
                yesMeans: label.yesMeans,
                clean: label.mixed ? 'mixed' : 'clean',
                textBasis: version.basis,
              },
        body: { auditStatus: 'passed' },
      },
      true,
    );
    // Without a label only a roll-call reason decides the count.
    const countKnown = versionLabels !== null || (reason !== null && ROLL_CALL_REASONS.has(reason));
    const plain = rowPlainWords(f.kind, f.yesRelation)?.template ?? null;
    const checks: [string, Check][] = [];
    const check = (name: string, asserted: boolean, value: () => Check) => {
      if (asserted) checks.push([name, value()]);
    };
    check('kind', a.kind !== null, () => same(a.kind, f.kind));
    check('yes_relation', a.yesRelation !== null, () => same(a.yesRelation, f.yesRelation));
    check('contest', a.contest !== null, () => same(a.contest, f.contest));
    check('fast_track_statute', a.fastTrackStatute !== null, () =>
      same(a.fastTrackStatute, f.fastTrackStatute),
    );
    check('stored_reason', a.storedReason !== 'not_asserted', () =>
      same(a.storedReason, f.storedReason),
    );
    check('version_code', a.versionCode !== null, () => same(a.versionCode, f.versionCode));
    check('version_differs', a.versionDiffersFrom !== null, () => {
      const other = found.get(a.versionDiffersFrom ?? '') ?? null;
      return f.versionCode !== null &&
        other?.versionCode != null &&
        other.versionCode !== f.versionCode
        ? 'ok'
        : 'off';
    });
    check('code_mixed', a.codeMixed !== null, () => {
      if (version !== null && version.code_mixed === a.codeMixed) return 'ok';
      // The model half can make a version mixed that the code half calls clean.
      if (a.codeMixed === true && versionLabels === null) return 'pending';
      return label !== null && label.mixed === a.codeMixed ? 'ok' : 'off';
    });
    check('text_basis', a.textBasis !== null, () => same(a.textBasis, version?.basis ?? null));
    check('label', a.label !== null, () => {
      if (versionLabels === null) return 'pending';
      if (label === null || a.label === null) return 'off';
      const want = a.label.yesMeans;
      const fits =
        want === 'any' || (want === 'none' ? label.yesMeans === null : label.yesMeans === want);
      return fits ? 'ok' : 'off';
    });
    check('binding', a.binding !== null, () =>
      versionLabels === null ? 'pending' : same(a.binding, binding),
    );
    check('counted', a.counted !== null, () =>
      countKnown ? same(a.counted, reason === null) : 'pending',
    );
    check('plain_words', a.plainWords !== null, () => same(a.plainWords, plain));
    const result = checks.some(([, c]) => c === 'off')
      ? 'mismatch'
      : checks.some(([, c]) => c === 'pending')
        ? 'pending'
        : 'match';
    return {
      walked: a.id,
      rollCallKey: f.key,
      measureKey: f.measureKey,
      body: f.body,
      date: f.date,
      kind: f.kind,
      yesRelation: f.yesRelation,
      contest: f.contest,
      fastTrackStatute: f.fastTrackStatute,
      versionCode: f.versionCode,
      storedReason: f.storedReason,
      codeMixed: version?.code_mixed ?? null,
      label: label === null ? null : `${label.family}:${label.yesMeans ?? 'none'}`,
      modelMixed: label?.mixed ?? null,
      binding,
      countedOrReason: countKnown ? (reason ?? 'counted') : 'pending',
      plainWords: plain,
      checks,
      result,
    };
  });
}

function cell(value: string | boolean | null): string {
  return value === null ? '' : String(value);
}

/** `walk.csv`: the header and one line per walked roll call. */
export function walkCsv(rows: readonly WalkRow[]): string {
  return csvText(
    WALK_COLUMNS,
    rows.map((r) => [
      r.walked,
      cell(r.rollCallKey),
      cell(r.measureKey),
      cell(r.body),
      cell(r.date),
      cell(r.kind),
      cell(r.yesRelation),
      cell(r.contest),
      cell(r.fastTrackStatute),
      cell(r.versionCode),
      cell(r.storedReason),
      cell(r.codeMixed),
      cell(r.label),
      cell(r.modelMixed),
      cell(r.binding),
      r.countedOrReason,
      cell(r.plainWords),
      r.checks.map(([name, c]) => `${name}=${c}`).join(';'),
      r.result,
    ]),
  );
}
