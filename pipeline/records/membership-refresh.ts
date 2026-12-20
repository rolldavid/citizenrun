// A change of representative, service period or office in the full publication can
// change which stored votes are attributable, even in recess. Compare only the
// jurisdictions and roles each scope actually uses. Proof timestamps and unrelated
// edits to another state's directory must not trigger a national replay.
import { createHash } from 'node:crypto';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { readPeopleRows } from './own-words-people.ts';
import type { OfficeFactsRow, OfficeholderFactsRow, PersonFactsRow } from './own-words-people.ts';

const MARK = 'roster_inputs';
type Inputs = {
  readonly people: readonly PersonFactsRow[];
  readonly officeholders: readonly OfficeholderFactsRow[];
  readonly offices: readonly OfficeFactsRow[];
};
type Body = Pick<RecordsBodyEntry, 'scope' | 'office_type_ids' | 'jurisdiction' | 'state' | 'key'>;

export function membershipInputs(rows: Inputs, bodies: readonly Body[]) {
  const byType = new Map<string, Map<string, Set<string>>>();
  const parts = new Map<string, string[]>();
  for (const body of bodies) {
    const bucket = parts.get(body.scope) ?? [];
    const unit = body.jurisdiction ?? (body.state ? 'state:' + body.state : '');
    for (const type of body.office_type_ids) {
      const units = byType.get(type) ?? new Map<string, Set<string>>();
      const scopes = units.get(unit) ?? new Set<string>();
      scopes.add(body.scope);
      units.set(unit, scopes);
      byType.set(type, units);
      bucket.push(JSON.stringify(['body', body.key, type, unit]));
    }
    parts.set(body.scope, bucket);
  }
  const offices = new Map<string, { row: OfficeFactsRow; scopes: Set<string> }>();
  for (const o of rows.offices) {
    const units = byType.get(o.office_type_id);
    if (!units) continue;
    const scopes = new Set([...(units.get(o.jurisdiction_key) ?? []), ...(units.get('') ?? [])]);
    if (scopes.size) offices.set(o.source_key, { row: o, scopes });
  }
  const people = new Map(rows.people.map((p) => [p.source_key, p]));
  for (const h of rows.officeholders) {
    const o = offices.get(h.office_key);
    if (!o) continue;
    const p = people.get(h.person_key);
    // A stable digest leaves names and individual identifiers out of the report.
    const value = JSON.stringify([
      'holder',
      h.office_key,
      o.row.jurisdiction_key,
      o.row.office_type_id,
      o.row.term_years ?? null,
      h.person_key,
      h.since ?? null,
      h.until,
      h.term_end ?? null,
      p ? [p.name, p.last_name, p.party, p.website] : null,
    ]);
    for (const scope of o.scopes) parts.get(scope)?.push(value);
  }
  return new Map(
    [...parts].map(([scope, values]) => [
      scope,
      'v1:' + createHash('sha256').update(JSON.stringify(values.sort())).digest('hex'),
    ]),
  );
}

export function membershipCheck(digests: ReadonlyMap<string, string>, scope: string) {
  const digest = digests.get(scope);
  if (!digest) throw Error('Missing scope for membership comparison');
  return { name: MARK, passed: true, detail: digest };
}

export function needsMembershipRefresh(
  state: string,
  digest: string,
  stage: StageMeta | null,
  ingest: StageMeta | null,
) {
  if (
    !ingest ||
    ingest.state !== state ||
    ingest.stage !== 's13-records-openstates' ||
    ingest.checks.some((c) => !c.passed)
  )
    return false;
  if (!stage) return true;
  if (stage.state !== state || stage.stage !== 's13-records' || stage.checks.some((c) => !c.passed))
    return false;
  const comparisons = stage.checks.filter((c) => c.name === MARK);
  return (
    comparisons.length !== 1 ||
    comparisons[0]?.detail !== digest ||
    Date.parse(ingest.finished_at) > Date.parse(stage.started_at)
  );
}

// No new upstream requests. Stage metadata is read in small groups, and invalid or
// unavailable hints never prevent the workflow's normal state list from running.
export async function membershipRebuilds(
  ctx: RunContext,
  bodies: readonly RecordsBodyEntry[],
  states: readonly string[],
) {
  if (!states.length) return [];
  const out: string[] = [];
  let unavailable = 0;
  try {
    const people = await readPeopleRows(ctx);
    const digests = membershipInputs(people, bodies);
    for (let i = 0; i < states.length; i += 4) {
      const group = await Promise.all(
        states.slice(i, i + 4).map(async (state) => {
          try {
            const digest = digests.get(state);
            if (!digest) return null;
            const [stage, ingest] = await Promise.all([
              readStageMeta(ctx.bucket, 's13-records', state),
              readStageMeta(ctx.bucket, 's13-records-openstates', state),
            ]);
            return needsMembershipRefresh(state, digest, stage, ingest) ? state : null;
          } catch {
            unavailable++;
            return null;
          }
        }),
      );
      for (const state of group) if (state) out.push(state);
    }
    if (unavailable) ctx.log.warn('records.roster_metadata_unavailable', { states: unavailable });
    ctx.log.info('records.roster_refresh', {
      version: people.fullVersion,
      checked: states.length,
      refresh: out.length,
    });
    return out;
  } catch {
    ctx.log.warn('records.roster_refresh_unavailable', { states: states.length });
    return [];
  }
}
