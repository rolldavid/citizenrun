import type { Db, Tx } from '@citizenrun/db';
import { issueFamilies, recordBodies } from '@citizenrun/db/records';
import type { FamilyRow, RecordBodyRow } from '@citizenrun/db/records';
import type { Logger, Rubric } from '@citizenrun/shared';
import { MotionRuleRowSchema } from '@citizenrun/shared/kinds';
import {
  bodyStageShown,
  CATEGORY_MIN,
  CLAIM_RULE_VERSION,
  COMPLETENESS_MIN_BP,
  CONTESTED_MIN_SHARE_BP,
  DIRECTION_LINE_MIN,
  SMALLEST_PASSING,
  WILSON_Z,
} from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { z } from 'zod';

// E-REC-04: the rubric and the method numbers of `/how-we-count`, read from the constants and the
// rubric's rows, never retyped. Families are published whole, exclusions included.

/** The counts whose smallest passing number the method page prints (L-wilson). */
const PRINTED_SMALLEST_PASSING: ReadonlySet<number> = new Set([
  5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20,
]);

const MotionRulesSchema = z.array(MotionRuleRowSchema);

type MotionKind = Rubric['motionRules'][number]['kinds'][number];
type StoredRule = z.infer<typeof MotionRuleRowSchema>;

/** A rubric version `YYYY.N` as year then number, so `2027.10` follows `2027.9`. */
function versionParts(version: string): [number, number] {
  const [year, number] = version.split('.');
  return [Number(year), Number(number)];
}

function laterVersion(a: string, b: string): string {
  const [ay, an] = versionParts(a);
  const [by, bn] = versionParts(b);
  return by > ay || (by === ay && bn > an) ? b : a;
}

/** How a stored motion rule reads on the method page, the first that applies (D-584). */
function countedOf(rule: StoredRule): MotionKind['counted'] {
  if (rule.counted && rule.fast_track_statute !== null) {
    return 'counted_fast_track';
  }
  if (rule.counted) {
    return 'counted';
  }
  if (rule.kind === 'special_rule') {
    return 'not_listed';
  }
  if (rule.kind === 'nomination' || rule.kind === 'committee') {
    return 'out_of_scope';
  }
  return 'listed';
}

function issuesOf(families: readonly FamilyRow[]): Rubric['issues'] {
  const issues: Rubric['issues'] = [];
  // issueFamilies reads them in issue order, then the family's own order.
  for (const family of families) {
    let issue = issues.at(-1);
    if (issue?.issueId !== family.issueId) {
      issue = {
        issueId: family.issueId,
        topicName: family.issueTopicName,
        version: family.version,
        families: [],
      };
      issues.push(issue);
    }
    issue.version = laterVersion(issue.version, family.version);
    issue.families.push({
      familyId: family.sourceKey,
      outcomeName: family.outcomeName,
      effectPhrase: family.effectPhrase,
      reversePhrase: family.reversePhrase,
      exclusions: family.exclusions,
      country: family.country,
      sort: family.sort,
    });
  }
  return issues;
}

function motionRulesOf(
  ctx: RecordContext & { log: Logger },
  bodies: readonly RecordBodyRow[],
): Rubric['motionRules'] {
  return bodies.flatMap((body) => {
    if (bodyStageShown(ctx, body) === 'off') {
      return [];
    }
    // A local body's action table lives with its client's data, and the body stores only two
    // never-counted rows with no version: it is left out by its tier, before the null check, so no
    // real local body logs a warning (E-REC-04).
    if (body.tier === 'local') {
      return [];
    }
    const parsed = MotionRulesSchema.safeParse(body.motionRules);
    if (body.motionRules === null || body.motionRulesVersion === null || !parsed.success) {
      ctx.log.warn('record.motion_rules_missing', { bodyKey: body.sourceKey });
      return [];
    }
    return [
      {
        bodyKey: body.sourceKey,
        bodyName: body.name,
        version: body.motionRulesVersion,
        kinds: parsed.data.map((rule) => ({
          kind: rule.kind,
          examples: rule.examples,
          yesRelation: rule.yes_relation,
          counted: countedOf(rule),
        })),
      },
    ];
  });
}

/** E-REC-04 `GET /v1/rubric`, or `not_found` while `records_on` is off. */
export async function buildRubric(
  tx: Db | Tx,
  ctx: RecordContext & { log: Logger },
): Promise<Rubric | 'not_found'> {
  if (!ctx.switches.recordsOn) {
    return 'not_found';
  }
  const [families, bodies] = await Promise.all([issueFamilies(tx), recordBodies(tx, {})]);
  return {
    ruleVersion: CLAIM_RULE_VERSION,
    thresholds: {
      directionLineMin: DIRECTION_LINE_MIN,
      categoryMin: CATEGORY_MIN,
      contestedShareBp: CONTESTED_MIN_SHARE_BP,
      lopsidedBelowBp: CONTESTED_MIN_SHARE_BP,
      completenessBp: COMPLETENESS_MIN_BP,
      wilsonZ: WILSON_Z,
      smallestPassing: SMALLEST_PASSING.filter((row) => PRINTED_SMALLEST_PASSING.has(row.of)).map(
        (row) => ({ of: row.of, for: row.for }),
      ),
    },
    issues: issuesOf(families),
    motionRules: motionRulesOf(ctx, bodies),
    modelUse: { labelPasses: 2, stateScreen: true, ownWords: true },
  };
}
