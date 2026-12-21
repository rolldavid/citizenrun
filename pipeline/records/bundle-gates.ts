// PIPE-records-bundle step 4: the pipeline-side record gates (PIPE-records-loader-gates; the loader runs
// them again and is authoritative), the per-body checks the scope outputs carry, `rubric_phrases`
// and `personal_data`. A detail holds counts and, on a failure, the first 20 failing keys: never a
// row's content, a quote or a vote. Counts are recomputed only through the claim builders'
// `claimCounts` (INV-71).
import { bodyCheckName } from './body-check-name.ts';
import { looksPersonal } from '@citizenrun/shared';
import { RECORDS_FILES_R7, RECORDS_ROW_SCHEMAS } from '@citizenrun/shared/kinds';
import type { BIssueFamily, BPositionClaim, BRollCall } from '@citizenrun/shared/kinds';
import { memberVoteKey, scanRubricPhrase } from '@citizenrun/shared/record';
import type { ClaimCounts } from '@citizenrun/shared/record';
import { claimCounts } from './claims.ts';
import type { CheckLine } from './bundle-rows.ts';
import type { FinalRows } from './bundle-assemble.ts';
import type { PreviousBundle } from './bundle-inputs.ts';

type FamilyRow = BIssueFamily;
type ClaimRow = BPositionClaim;

export type GateResult = { name: string; passed: boolean; detail: string };

const SHOWN_KEYS = 20;
const DETAIL_MAX = 2000;
/** A body part holds when its staged roll calls fall below 95% of the live ones (records_gate_10). */
const HOLD_SHARE = 95;

function clip(text: string): string {
  return text.length <= DETAIL_MAX ? text : `${text.slice(0, DETAIL_MAX - 1)}…`;
}

/** A gate's result: the number checked, the number failing, and the first failing keys. */
function gate(name: string, checked: number, failures: readonly string[]): GateResult {
  const unique = [...new Set(failures)];
  const detail =
    unique.length === 0
      ? `checked ${String(checked)}; failed 0`
      : `checked ${String(checked)}; failed ${String(unique.length)}: ${unique.slice(0, SHOWN_KEYS).join(', ')}`;
  return { name, passed: unique.length === 0, detail: clip(detail) };
}

function index<T extends { source_key: string }>(rows: readonly T[]): Map<string, T> {
  return new Map(rows.map((row) => [row.source_key, row]));
}

function safeMemberVoteKey(rollCallKey: string, personKey: string): string | null {
  try {
    return memberVoteKey({ rollCallKey, personKey });
  } catch {
    return null;
  }
}

/** 01: every evidence entry resolves inside the bundle. */
function gate01(rows: FinalRows): GateResult {
  const rollCalls = index(rows.roll_calls);
  const votes = new Set(rows.member_votes.map((vote) => vote.source_key));
  const labels = new Set(rows.measure_labels.map((label) => label.source_key));
  const measures = new Set(rows.measures.map((measure) => measure.source_key));
  const quotes = new Set(rows.person_quotes.map((quote) => quote.source_key));
  const failures: string[] = [];
  for (const claim of rows.position_claims) {
    for (const entry of claim.evidence) {
      let ok = true;
      if (entry.type === 'roll_call') {
        const vote = safeMemberVoteKey(entry.key, claim.person_key);
        ok =
          rollCalls.has(entry.key) && vote !== null && votes.has(vote) && labels.has(entry.label);
      } else if (entry.type === 'measure') {
        ok = measures.has(entry.key) && labels.has(entry.label);
      } else if (entry.type === 'quote') {
        ok = quotes.has(entry.key);
      }
      if (!ok) failures.push(claim.source_key);
    }
  }
  return gate('records_gate_01', rows.position_claims.length, failures);
}

function countsAgree(claim: ClaimRow, counts: ClaimCounts): boolean {
  const notVoting = claim.evidence.filter(
    (entry) => entry.type === 'roll_call' && !entry.counted,
  ).length;
  const passedOk =
    claim.kind === 'sponsorship'
      ? claim.advances.passed >= 0 &&
        claim.advances.passed <= claim.advances.of &&
        claim.reverses.passed >= 0 &&
        claim.reverses.passed <= claim.reverses.of
      : claim.advances.passed === counts.bodyPassed.advances &&
        claim.reverses.passed === counts.bodyPassed.reverses;
  return (
    passedOk &&
    claim.advances.for === counts.advances.for &&
    claim.advances.of === counts.advances.of &&
    claim.reverses.for === counts.reverses.for &&
    claim.reverses.of === counts.reverses.of &&
    claim.k_side === counts.kSide &&
    claim.m_counted === counts.mCounted &&
    claim.fast_track === counts.fastTrack.advances + counts.fastTrack.reverses &&
    claim.category === counts.category &&
    claim.not_voting === notVoting
  );
}

/** 02: every claim's numbers equal the shared rule's recount of its evidence. */
function gate02(rows: FinalRows): GateResult {
  const rollCalls = index(rows.roll_calls);
  const failures: string[] = [];
  for (const claim of rows.position_claims) {
    let ok: boolean;
    try {
      ok = countsAgree(claim, claimCounts(claim, rollCalls));
    } catch {
      ok = false;
    }
    if (!ok) failures.push(claim.source_key);
  }
  return gate('records_gate_02', rows.position_claims.length, failures);
}

/** 03: no category under five counted votes, or on a kind other than votes. */
function gate03(rows: FinalRows): GateResult {
  const failures = rows.position_claims
    .filter(
      (claim) =>
        claim.category !== null &&
        (claim.m_counted < 5 || (claim.kind !== 'votes' && claim.kind !== 'prior_office_votes')),
    )
    .map((claim) => claim.source_key);
  return gate('records_gate_03', rows.position_claims.length, failures);
}

/** 04: every counted vote rests on an audited, clean, binding label of the version voted on. */
function gate04(rows: FinalRows): GateResult {
  const rollCalls = index(rows.roll_calls);
  const labels = index(rows.measure_labels);
  const versions = index(rows.measure_versions);
  const failures: string[] = [];
  let checked = 0;
  for (const claim of rows.position_claims) {
    for (const entry of claim.evidence) {
      if (entry.type !== 'roll_call' || !entry.counted) continue;
      checked += 1;
      const label = labels.get(entry.label);
      const rollCall = rollCalls.get(entry.key);
      const version = label === undefined ? undefined : versions.get(label.version_key);
      const ok =
        label !== undefined &&
        rollCall !== undefined &&
        version !== undefined &&
        label.status === 'audited' &&
        label.clean === 'clean' &&
        label.binding === true &&
        label.yes_means !== null &&
        label.yes_means === entry.yes_means &&
        (version.text_basis === 'whole' || version.text_basis === 'abstract') &&
        label.version_key === rollCall.version_key &&
        rollCall.not_counted_reason === null &&
        label.family_id === claim.family_id;
      if (!ok) failures.push(claim.source_key);
    }
  }
  return gate('records_gate_04', checked, failures);
}

/** 05: a count needs the member's complete row for the body. */
function gate05(rows: FinalRows): GateResult {
  const members = index(rows.record_body_members);
  const failures: string[] = [];
  let checked = 0;
  for (const claim of rows.position_claims) {
    if ((claim.kind !== 'votes' && claim.kind !== 'prior_office_votes') || claim.m_counted === 0) {
      continue;
    }
    checked += 1;
    const member = members.get(`${claim.body_key}|${claim.person_key}`);
    if (member?.complete !== true) failures.push(claim.source_key);
  }
  return gate('records_gate_05', checked, failures);
}

/** 06: no claim lists money beside a roll call. */
function gate06(rows: FinalRows): GateResult {
  const failures = rows.position_claims
    .filter(
      (claim) =>
        claim.evidence.some((entry) => entry.type === 'money') &&
        claim.evidence.some((entry) => entry.type === 'roll_call'),
    )
    .map((claim) => claim.source_key);
  return gate('records_gate_06', rows.position_claims.length, failures);
}

/** 07: `directed` only with a passed audit and never local; claims only on directed bodies. */
function gate07(rows: FinalRows): GateResult {
  const bodies = index(rows.record_bodies);
  const failures: string[] = [];
  for (const body of rows.record_bodies) {
    if (body.stage !== 'directed') continue;
    if (body.audit_status !== 'passed' || body.audited_on === null || body.tier === 'local') {
      failures.push(body.source_key);
    }
  }
  for (const claim of rows.position_claims) {
    const body = bodies.get(claim.body_key);
    if (body === undefined || body.stage !== 'directed' || body.tier === 'local') {
      failures.push(claim.source_key);
    }
  }
  return gate('records_gate_07', rows.record_bodies.length + rows.position_claims.length, failures);
}

/** 08: no evidence cites a label that rests on a title alone. */
function gate08(rows: FinalRows): GateResult {
  const labels = index(rows.measure_labels);
  const versions = index(rows.measure_versions);
  const failures: string[] = [];
  let checked = 0;
  for (const claim of rows.position_claims) {
    for (const entry of claim.evidence) {
      if (entry.type !== 'roll_call' && entry.type !== 'measure') continue;
      checked += 1;
      const label = labels.get(entry.label);
      if (label === undefined) continue; // records_gate_01's
      const version = versions.get(label.version_key);
      if (label.method === 'title_only' || version?.text_basis === 'title') {
        failures.push(claim.source_key);
      }
    }
  }
  return gate('records_gate_08', checked, failures);
}

/** 09: labels, families and roll calls agree with the rubric and the versions. */
function gate09(rows: FinalRows, families: ReadonlyMap<string, FamilyRow>): GateResult {
  const versions = index(rows.measure_versions);
  const failures: string[] = [];
  for (const label of rows.measure_labels) {
    if (label.family_id === null) {
      if (label.yes_means !== null) failures.push(label.source_key);
      continue;
    }
    const family = families.get(label.family_id);
    if (
      family === undefined ||
      family.issue_id !== label.issue_id ||
      family.country !== label.country
    ) {
      failures.push(label.source_key);
    }
  }
  const topicOf = new Map<string, string>();
  for (const family of families.values()) {
    const topic = topicOf.get(family.issue_id);
    if (topic === undefined) {
      topicOf.set(family.issue_id, family.issue_topic_name);
    } else if (topic !== family.issue_topic_name) {
      failures.push(family.source_key);
    }
  }
  for (const rollCall of rows.roll_calls) {
    if (rollCall.version_key === null) continue;
    const version = versions.get(rollCall.version_key);
    if (version?.measure_key !== rollCall.measure_key) failures.push(rollCall.source_key);
  }
  return gate(
    'records_gate_09',
    rows.measure_labels.length + families.size + rows.roll_calls.length,
    failures,
  );
}

/** The roll calls of each body. */
function rollCallsPerBody(rollCalls: readonly BRollCall[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const rollCall of rollCalls) {
    out.set(rollCall.body_key, (out.get(rollCall.body_key) ?? 0) + 1);
  }
  return out;
}

/** 10, the hold: per body part with coverage `votes`, staged roll calls against the last bundle's. */
function gate10(rows: FinalRows, previous: PreviousBundle | null): GateResult {
  const staged = rollCallsPerBody(rows.roll_calls);
  const lines: string[] = [];
  for (const body of rows.record_bodies) {
    if (previous === null || body.coverage !== 'votes') continue;
    const live = previous.manifest.files
      .filter((file) => file.name === 'roll_calls' && file.part === body.source_key)
      .reduce((sum, file) => sum + file.rows, 0);
    if (live === 0) continue;
    const n = staged.get(body.source_key) ?? 0;
    const hold = n * 100 < live * HOLD_SHARE;
    lines.push(
      `${body.source_key}: staged ${String(n)}, live ${String(live)}, hold_expected ${String(hold)}`,
    );
  }
  return {
    name: 'records_gate_10',
    passed: true,
    detail: clip(lines.length === 0 ? 'no body part compared' : lines.join('; ')),
  };
}

/** Gates 01 to 10 over the final rows; 10 is the hold and always passes. */
export function checkRecordsGates(
  rows: FinalRows,
  ctx: { families: ReadonlyMap<string, FamilyRow>; previous: PreviousBundle | null },
): GateResult[] {
  return [
    gate01(rows),
    gate02(rows),
    gate03(rows),
    gate04(rows),
    gate05(rows),
    gate06(rows),
    gate07(rows),
    gate08(rows),
    gate09(rows, ctx.families),
    gate10(rows, ctx.previous),
  ];
}

const PER_BODY_CHECKS = ['motion_rules', 'recall', 'people_missing'] as const;

/**
 * `motion_rules:<body>`, `recall:<body>` and `people_missing:<body>` for every body, copied from
 * the scope outputs' `_meta.json` checks; one the outputs lack is a failure.
 */
export function perBodyChecks(
  bodies: readonly string[],
  scopeChecks: readonly CheckLine[],
): GateResult[] {
  const byName = new Map(scopeChecks.map((check) => [check.name, check]));
  const out: GateResult[] = [];
  for (const body of bodies) {
    for (const kind of PER_BODY_CHECKS) {
      const name = bodyCheckName(kind, body);
      const found = byName.get(name);
      out.push(
        found === undefined
          ? { name, passed: false, detail: 'not in the scope output' }
          : { name, passed: found.passed, detail: found.detail === '' ? '-' : clip(found.detail) },
      );
    }
  }
  return out;
}

export type PhraseFamily = {
  readonly id: string;
  readonly effect_phrase: string;
  readonly reverse_phrase: string;
  readonly effect_phrase_es: string | null;
  readonly reverse_phrase_es: string | null;
};

/** `rubric_phrases`: L-never-used over every family's two phrases and their Spanish forms. */
export function rubricPhrasesCheck(families: readonly PhraseFamily[]): GateResult {
  const failures: string[] = [];
  for (const family of families) {
    const fields = [
      ['effect_phrase', family.effect_phrase, 'en'],
      ['reverse_phrase', family.reverse_phrase, 'en'],
      ['effect_phrase_es', family.effect_phrase_es, 'es'],
      ['reverse_phrase_es', family.reverse_phrase_es, 'es'],
    ] as const;
    for (const [field, phrase, locale] of fields) {
      if (phrase === null) continue;
      for (const finding of scanRubricPhrase(phrase, locale)) {
        failures.push(`${family.id} ${field} ${finding.rule}`);
      }
    }
  }
  return gate('rubric_phrases', families.length, failures);
}

/**
 * `personal_data`: the personal-data patterns (D-084) over every quote, body name and roll-call motion text (the
 * fields the loader scans; label quotes are bill text), with `more`, the hits a caller found in the
 * person documents' titles and quotes. A hit names the file, key and field.
 */
export function personalDataCheck(rows: FinalRows, more: readonly string[] = []): GateResult {
  const failures: string[] = [...more];
  for (const quote of rows.person_quotes) {
    if (looksPersonal(quote.quote)) failures.push(`person_quotes ${quote.source_key} quote`);
  }
  for (const body of rows.record_bodies) {
    if (looksPersonal(body.name)) failures.push(`record_bodies ${body.source_key} name`);
  }
  for (const rollCall of rows.roll_calls) {
    if (looksPersonal(rollCall.motion_text)) {
      failures.push(`roll_calls ${rollCall.source_key} motion_text`);
    }
  }
  return gate(
    'personal_data',
    rows.person_quotes.length + rows.record_bodies.length + rows.roll_calls.length,
    failures,
  );
}

/** `schema_valid`: every row parses with its row schema in strict mode. */
export function schemaValidCheck(rows: FinalRows): GateResult {
  const failures: string[] = [];
  let checked = 0;
  for (const file of RECORDS_FILES_R7) {
    for (const row of rows[file] as readonly unknown[]) {
      checked += 1;
      if (!RECORDS_ROW_SCHEMAS[file].safeParse(row).success) {
        const key = (row as { source_key?: unknown }).source_key;
        failures.push(`${file} ${typeof key === 'string' ? key : '(no key)'}`);
      }
    }
  }
  return gate('schema_valid', checked, failures);
}
