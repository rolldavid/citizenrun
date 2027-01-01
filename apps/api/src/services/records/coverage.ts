import type { Db, Tx } from '@citizenrun/db';
import { recordBodies } from '@citizenrun/db/records';
import type { RecordCoverage } from '@citizenrun/shared';
import { BRecordBodySchema } from '@citizenrun/shared/kinds';
import { bodyStageShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';

// E-REC-07: every chamber with its stage as shown, `off` included, so coverage by state is honest,
// and the local bodies that are shown (the ones that are not are thousands); the
// composition and asymmetry numbers as the bundle stores them, renamed for the API (D-584).

type CoverageBody = RecordCoverage['bodies'][number];

const StoredCompositionSchema = BRecordBodySchema.shape.composition;
const StoredAsymmetrySchema = BRecordBodySchema.shape.asymmetry;

/** The stored composition in the API's names; null when none is stored. Throws on a stored value that is not the shape. */
function compositionOf(stored: unknown): CoverageBody['composition'] {
  const parsed = StoredCompositionSchema.parse(stored ?? null);
  if (parsed === null) {
    return null;
  }
  return {
    counted: parsed.measures_counted,
    rBackedDOpposed: parsed.r_for_d_against,
    dBackedROpposed: parsed.d_for_r_against,
    both: parsed.both_majorities,
    proceduralOnly: parsed.procedural_only,
    sinceYear: parsed.since_year,
  };
}

/** The stored asymmetry report in the API's names, `neither` kept; null when none is stored. */
function asymmetryOf(stored: unknown): CoverageBody['asymmetry'] {
  const parsed = StoredAsymmetrySchema.parse(stored ?? null);
  if (parsed === null) {
    return null;
  }
  return {
    asOf: parsed.as_of,
    byMajority: parsed.by_yes_majority.map((row) => ({
      majority: row.majority,
      labels: row.labels,
      errors: row.audit_errors,
      upheldDisputes: row.disputes_upheld,
    })),
  };
}

/** E-REC-07 `GET /v1/records/coverage`, of one scope or all, or `not_found` while `records_on` is off. */
export async function buildRecordCoverage(
  tx: Db | Tx,
  ctx: RecordContext,
  scope: string | null,
): Promise<RecordCoverage | 'not_found'> {
  if (!ctx.switches.recordsOn) {
    return 'not_found';
  }
  const bodies = await recordBodies(tx, { scope });
  return {
    bodies: bodies.flatMap((body) => {
      const stage = bodyStageShown(ctx, body);
      if (stage === 'off' && body.tier === 'local') {
        return [];
      }
      const shown = stage !== 'off';
      return {
        bodyKey: body.sourceKey,
        name: body.name,
        tier: body.tier,
        scope: body.scope,
        coverage: body.coverage,
        stage,
        asOf: body.asOf,
        minutesUrl: body.minutesUrl,
        reason: body.coverage === 'no_vote_data' ? body.coverageReason : null,
        composition: shown ? compositionOf(body.composition) : null,
        asymmetry: shown ? asymmetryOf(body.asymmetry) : null,
      };
    }),
  };
}
