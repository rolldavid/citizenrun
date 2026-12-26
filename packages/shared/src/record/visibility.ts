// L-record-visibility: what may show, from the kill switches, the per-scope record rules, a body's
// stage and audit, and the loaded money scopes. Pure: no clock, no environment, no logging.
import { FIXED_STATE_BY_OFFICE_TYPE } from './constants.ts';

type RecordStage = 'off' | 'listed' | 'directed';
type RecordBodyCoverage = 'votes' | 'no_vote_data' | 'documents_only' | 'no_recorded_votes';
type PersonRecordCoverage =
  | 'covered'
  | 'no_votes_yet'
  | 'incomplete'
  | 'no_vote_data'
  | 'documents_only'
  | 'no_recorded_votes'
  | 'prior_office_only'
  | 'no_covered_office';

/** The switches, scope rules and money scopes a request reads once (the record context). */
export type RecordContext = {
  /**
   * The moment of the request, which says which race of a candidate is the one they stand in now; a
   * context built without it follows their newest candidacy.
   */
  now?: Date;
  /**
   * `disclosuresOn` is `disclosures_on`, `lobbyingOn` is `lobbying_on`; a context built without one
   * reads it as off.
   */
  switches: {
    fundingOn: boolean;
    recordsOn: boolean;
    topicLinesOn: boolean;
    disclosuresOn?: boolean;
    lobbyingOn?: boolean;
  };
  /** Keyed by record scope: `US` and state codes. */
  scopeRules: ReadonlyMap<string, { lists: 'on' | 'off'; directions: 'on' | 'off' }>;
  /** Keyed by money scope: `federal` and, later, state codes. */
  moneyScopes: ReadonlyMap<string, { loadedCycles: readonly number[]; topicLinesLive: boolean }>;
};

/**
 * The stage a body is shown at: `off` unless `records_on`, the scope's `lists` rule and a stage of
 * `listed` or `directed`; `directed` only with a passed audit and the scope's `directions` rule.
 */
export function bodyStageShown(
  ctx: RecordContext,
  body: { scope: string; stage: RecordStage; auditStatus: string },
): RecordStage {
  const rule = ctx.scopeRules.get(body.scope);
  if (!ctx.switches.recordsOn || rule?.lists !== 'on' || body.stage === 'off') {
    return 'off';
  }
  return body.stage === 'directed' && body.auditStatus === 'passed' && rule.directions === 'on'
    ? 'directed'
    : 'listed';
}

/** True when `records_on` is on and the scope's `lists` rule is on; false for no scope. */
export function recordShownForScope(ctx: RecordContext, recordScope: string | null): boolean {
  if (recordScope === null || !ctx.switches.recordsOn) {
    return false;
  }
  return ctx.scopeRules.get(recordScope)?.lists === 'on';
}

/** A person's own words show where their Record section does. */
export function ownWordsShown(ctx: RecordContext, recordScope: string | null): boolean {
  return recordShownForScope(ctx, recordScope);
}

/** The right of reply: the Record section shows and the person's state has candidate tools on. */
export function replyShown(
  ctx: RecordContext,
  recordScope: string | null,
  candidateToolsOn: boolean,
): boolean {
  return recordShownForScope(ctx, recordScope) && candidateToolsOn;
}

/** A person's disclosures and ethics documents: `disclosures_on` is on and the person resolved. */
export function documentsShown(ctx: RecordContext, personResolved: boolean): boolean {
  return ctx.switches.disclosuresOn === true && personResolved;
}

/** True when `funding_on` is on and the money scope has at least one loaded cycle. */
export function fundingShown(ctx: RecordContext, moneyScope: string): boolean {
  if (!ctx.switches.fundingOn) {
    return false;
  }
  const scope = ctx.moneyScopes.get(moneyScope);
  return scope !== undefined && scope.loadedCycles.length > 0;
}

/**
 * The state lobbying rows: their own switch, for every state alike, whatever campaign money the
 * state has loaded. They stand in the Funding section, so `funding_on` off hides them too.
 */
export function lobbyingShown(ctx: RecordContext): boolean {
  return ctx.switches.fundingOn && ctx.switches.lobbyingOn === true;
}

/** Topic lines: both switches, the money scope's topic lines live, and the Record section shown. */
export function topicLinesShown(
  ctx: RecordContext,
  recordScope: string | null,
  moneyScope: string,
): boolean {
  return (
    ctx.switches.fundingOn &&
    ctx.switches.topicLinesOn &&
    ctx.moneyScopes.get(moneyScope)?.topicLinesLive === true &&
    recordShownForScope(ctx, recordScope)
  );
}

/** The fixed record state of an office type no body covers; null for an unknown type or a type with none. */
export function fixedStateOf(officeTypeId: string): 'no_recorded_votes' | 'documents_only' | null {
  return Object.hasOwn(FIXED_STATE_BY_OFFICE_TYPE, officeTypeId)
    ? (FIXED_STATE_BY_OFFICE_TYPE[officeTypeId] ?? null)
    : null;
}

/** Whether an office is of a kind that casts no recorded votes, so that none of its holder is missing. */
export function castsNoRecordedVotes(officeTypeId: string): boolean {
  return fixedStateOf(officeTypeId) === 'no_recorded_votes';
}

/**
 * The record state of a person: the first current `votes` body's member coverage (`no_votes_yet`
 * without a member row), else the first current body's own coverage (a fixed office joins as a
 * body of its fixed state), else `prior_office_only` when an earlier office's body is shown, else
 * `no_covered_office` for a candidate in a covered scope, else null (no Record section).
 */
export function personCoverage(i: {
  currentBodies: Array<{
    coverage: RecordBodyCoverage;
    memberCoverage: 'covered' | 'no_votes_yet' | 'incomplete' | null;
  }>;
  hasShownPriorBody: boolean;
  hasCandidacyInCoveredScope: boolean;
}): PersonRecordCoverage | null {
  const votes = i.currentBodies.find((body) => body.coverage === 'votes');
  if (votes !== undefined) {
    return votes.memberCoverage ?? 'no_votes_yet';
  }
  const first = i.currentBodies[0];
  if (first !== undefined && first.coverage !== 'votes') {
    return first.coverage;
  }
  if (i.hasShownPriorBody) {
    return 'prior_office_only';
  }
  return i.hasCandidacyInCoveredScope ? 'no_covered_office' : null;
}
