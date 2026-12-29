import { declarations, jurisdictions, offices, officeZoneSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, PlanStateSchema, newId } from '@citizenrun/shared';
import type {
  BallotLine,
  DeclarationDetail,
  DeclarationView,
  FieldCode,
  Page,
  PlanState,
  UpdateDeclarationBody,
} from '@citizenrun/shared';
import { and, desc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { writeAppEvent } from '../events/app-events.ts';
import { governmentHasEnded, resolveOfficeById } from '../offices/resolve-office.ts';
import { assertBallotLine, loadBallotContext, selectBallot } from './ballot-select.ts';
import type { BallotContext } from './ballot-select.ts';
import { buildRunPlan } from './build-run-plan.ts';
import { toDeclarationViews } from './declaration-view.ts';
import type { RunViewer } from './declaration-view.ts';
import { syncElectionId } from './election-sync.ts';
import { loadOwnDeclaration } from './own-declaration.ts';
import type { DeclarationRow } from './own-declaration.ts';
import { checkCanGoPublic, checkOpenRunLimit, checkRunTapLimit } from './run-limits.ts';
import { lockRunState } from './run-lock.ts';

// E-RUN-01 to E-RUN-05. The line a runner picks and plan_state are private (INV-06): nothing
// here writes a log line, the one job (E-RUN-04's notify.event) carries ids only (INV-37), and no
// thrown code names a line, a step id or a body value.

/** E-RUN-02's cursor: the id of the last row returned. */
const DeclarationCursorSchema = z.object({ i: z.uuid() });

/** Rule 5 sync for an open declaration, then the plan and the view (DeclarationDetail). */
export async function buildDeclarationDetail(
  db: Db | Tx,
  viewer: RunViewer,
  row: DeclarationRow,
  now: Date,
  ctx: CivicReadContext,
): Promise<DeclarationDetail> {
  const ballot = await loadBallotContext(db, row.officeId, now);
  const selection = selectBallot(ballot, row.ballotLine);
  const electionId = await syncElectionId(
    db,
    {
      declarationId: row.id,
      endedAt: row.endedAt,
      storedElectionId: row.electionId,
      selection,
    },
    ballot,
  );
  const plan = await buildRunPlan(
    db,
    {
      id: row.id,
      officeId: row.officeId,
      ballotLine: row.ballotLine,
      planState: row.planState,
    },
    now,
    ctx,
    { ballot },
  );
  const [declaration] = await toDeclarationViews(db, [{ ...row, electionId }], viewer, now, ctx);
  if (declaration === undefined) {
    throw new Error('The declaration view was not built.');
  }
  return { declaration, plan };
}

async function openDeclaration(
  tx: Tx,
  userId: string,
  officeId: string,
): Promise<DeclarationRow | undefined> {
  // index: declarations_one_open
  const [row] = await tx
    .select()
    .from(declarations)
    .where(
      and(
        eq(declarations.userId, userId),
        eq(declarations.officeId, officeId),
        isNull(declarations.endedAt),
      ),
    );
  return row;
}

/**
 * With the last day of the government on file and no election before it, nobody can be elected to
 * the office again: a new run, and a run that goes public, is refused as on an ended one (D-1111).
 */
function noElectionLeft(
  office: { governmentEndsOn: string | null },
  ballot: BallotContext,
): boolean {
  return office.governmentEndsOn !== null && ballot.upcoming.length === 0;
}

/**
 * Ends an open declaration of the user's own and keeps the row (PC-53): every listing, reminder and
 * calendar reads `ended_at`. False when nothing of that id is open for them.
 */
async function endDeclaration(
  db: Db | Tx,
  userId: string,
  declarationId: string,
  now: Date,
): Promise<boolean> {
  // index: declarations_pkey
  const ended = await db
    .update(declarations)
    .set({ endedAt: now })
    .where(
      and(
        eq(declarations.id, declarationId),
        eq(declarations.userId, userId),
        isNull(declarations.endedAt),
      ),
    )
    .returning({ id: declarations.id });
  return ended.length > 0;
}

/**
 * E-RUN-01: a new private declaration, or the open one; the Run-tap limit (CTL-40) and the limit of
 * open runs (D-1161). `insteadOf` ends another open run of the viewer's in the same transaction, so
 * whatever refuses the new run leaves that one open.
 */
export async function runForOffice(
  deps: Deps,
  viewer: RunViewer,
  officeId: string,
  { ballotLine, insteadOf }: { ballotLine: BallotLine | null; insteadOf: string | null },
  now: Date,
): Promise<{ created: boolean; detail: DeclarationDetail }> {
  const result = await deps.db.transaction(
    async (tx): Promise<{ created: boolean; row: DeclarationRow }> => {
      await lockRunState(tx, viewer.userId);
      // The office is checked even when an open declaration exists.
      // index: offices_pkey, jurisdictions_pkey
      const [office] = await tx
        .select({
          retiredAt: offices.retiredAt,
          placeholder: offices.placeholder,
          governmentEndsOn: jurisdictions.endedOn,
          timezone: sql<string | null>`${officeZoneSql('jurisdictions')}`,
        })
        .from(offices)
        .innerJoin(jurisdictions, eq(jurisdictions.id, offices.jurisdictionId))
        .where(eq(offices.id, officeId));
      if (office === undefined) {
        throw new ApiError('not_found');
      }
      if (office.retiredAt !== null || governmentHasEnded(office, now)) {
        throw new ApiError('office_retired');
      }
      if (office.placeholder) {
        throw new ApiError('office_not_runnable');
      }
      const existing = await openDeclaration(tx, viewer.userId, officeId);
      if (existing !== undefined) {
        // The request's line is ignored for an open declaration (PB-48).
        await writeAppEvent(tx, {
          userId: viewer.userId,
          name: 'run_tap',
          props: { created: false },
          platform: viewer.platform,
        });
        return { created: false, row: existing };
      }
      const ballot = await loadBallotContext(tx, officeId, now);
      if (noElectionLeft(office, ballot)) {
        throw new ApiError('office_retired');
      }
      await checkRunTapLimit(tx, viewer, now);
      if (insteadOf !== null && !(await endDeclaration(tx, viewer.userId, insteadOf, now))) {
        throw new ApiError('not_found');
      }
      await checkOpenRunLimit(tx, viewer.userId);
      assertBallotLine(ballot, ballotLine);
      const selection = selectBallot(ballot, ballotLine);
      // is_public, plan_state and name_in_alerts take their defaults: the declaration is private.
      // index: declarations_one_open
      const [inserted] = await tx
        .insert(declarations)
        .values({
          id: newId(),
          userId: viewer.userId,
          officeId,
          electionId: selection.electionId,
          ballotLine,
          createdAt: now,
        })
        .onConflictDoNothing({
          target: [declarations.userId, declarations.officeId],
          where: sql`ended_at is null`,
        })
        .returning();
      if (inserted !== undefined) {
        await writeAppEvent(tx, {
          userId: viewer.userId,
          name: 'run_tap',
          props: { created: true },
          platform: viewer.platform,
        });
        return { created: true, row: inserted };
      }
      // A concurrent tap won; the lock makes this unreachable, and the statement still handles it.
      const won = await openDeclaration(tx, viewer.userId, officeId);
      if (won === undefined) {
        throw new Error('The open declaration was not found after a conflict.');
      }
      await writeAppEvent(tx, {
        userId: viewer.userId,
        name: 'run_tap',
        props: { created: false },
        platform: viewer.platform,
      });
      return { created: false, row: won };
    },
  );
  // No notification: the declaration is private.
  const detail = await buildDeclarationDetail(
    deps.db,
    viewer,
    result.row,
    now,
    civicReadContextOf(deps),
  );
  return { created: result.created, detail };
}

/** E-RUN-02: the viewer's declarations by id descending; no plan and no rule 5 write on a list. */
export async function listMyDeclarations(
  deps: Deps,
  viewer: RunViewer,
  query: { status: 'open' | 'ended' | 'all'; cursor: string | null; limit: number },
  now: Date,
): Promise<Page<DeclarationView>> {
  const conditions: SQL[] = [eq(declarations.userId, viewer.userId)];
  if (query.status === 'open') {
    conditions.push(isNull(declarations.endedAt));
  } else if (query.status === 'ended') {
    conditions.push(isNotNull(declarations.endedAt));
  }
  if (query.cursor !== null) {
    const { i } = decodeCursor(DeclarationCursorSchema, query.cursor);
    conditions.push(lt(declarations.id, i));
  }
  // index: declarations_user
  const rows = await deps.db
    .select()
    .from(declarations)
    .where(and(...conditions))
    .orderBy(desc(declarations.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > query.limit && last !== undefined
      ? encodeCursor(DeclarationCursorSchema, { i: last.id })
      : null;
  const items = await toDeclarationViews(deps.db, page, viewer, now, civicReadContextOf(deps));
  return { items, nextCursor };
}

/** E-RUN-03: the owner's declaration with its plan; an ended one is history and still answers. */
export async function getDeclarationDetail(
  deps: Deps,
  viewer: RunViewer,
  declarationId: string,
  now: Date,
): Promise<DeclarationDetail> {
  const row = await loadOwnDeclaration(deps.db, viewer.userId, declarationId);
  return buildDeclarationDetail(deps.db, viewer, row, now, civicReadContextOf(deps));
}

const PATCH_KEYS = [
  'isPublic',
  'ballotLine',
  'nameInAlerts',
  'steps',
  'petitionCollected',
  'filed',
] as const;

/** The stored plan_state as its schema reads it; a value the schema refuses is read as empty, as readPlanState reads it. */
function storedPlanState(stored: unknown): PlanState {
  const parsed = PlanStateSchema.safeParse(stored);
  return parsed.success ? parsed.data : {};
}

/** E-RUN-04: the one write of the owner's declaration; announced_at is set on the first public toggle only (CTL-47). */
export async function updateDeclaration(
  deps: Deps,
  viewer: RunViewer,
  declarationId: string,
  patch: UpdateDeclarationBody,
  now: Date,
): Promise<DeclarationDetail> {
  if (!PATCH_KEYS.some((key) => patch[key] !== undefined)) {
    throw new ApiError('invalid_request', { fields: {} });
  }
  const ctx = civicReadContextOf(deps);
  const updated = await deps.db.transaction(async (tx): Promise<DeclarationRow> => {
    await lockRunState(tx, viewer.userId);
    let row = await loadOwnDeclaration(tx, viewer.userId, declarationId, { forUpdate: true });
    if (row.endedAt !== null) {
      throw new ApiError('declaration_ended');
    }
    const changes: Partial<typeof declarations.$inferInsert> = {};
    let announce = false;

    // The public toggle (CTL-41).
    if (patch.isPublic === true && !row.isPublic) {
      const office = await resolveOfficeById(tx, row.officeId);
      if (
        office !== null &&
        (governmentHasEnded(office, now) ||
          noElectionLeft(office, await loadBallotContext(tx, row.officeId, now)))
      ) {
        // Nobody can be listed as running for it (D-1111); the plan itself stays the owner's.
        throw new ApiError('office_retired');
      }
      await checkCanGoPublic(
        tx,
        {
          userId: viewer.userId,
          userCreatedAt: viewer.createdAt,
          declarationId: row.id,
          hiddenAt: row.hiddenAt,
        },
        now,
      );
      changes.isPublic = true;
      if (row.announcedAt === null) {
        // The first public toggle.
        changes.announcedAt = now;
        announce = true;
      }
    } else if (patch.isPublic === false) {
      // Nobody is told.
      changes.isPublic = false;
    }

    // The ballot line, written now so the step check below sees it (L-ballot-select rule 5).
    if (patch.ballotLine !== undefined) {
      const line = patch.ballotLine;
      const ballot = await loadBallotContext(tx, row.officeId, now);
      assertBallotLine(ballot, line);
      const selection = selectBallot(ballot, line);
      // index: declarations_pkey
      const [moved] = await tx
        .update(declarations)
        .set({ ballotLine: line, electionId: selection.electionId })
        .where(eq(declarations.id, row.id))
        .returning();
      if (moved === undefined) {
        throw new Error('The declaration was not updated.');
      }
      row = moved;
    }

    if (patch.nameInAlerts !== undefined) {
      changes.nameInAlerts = patch.nameInAlerts;
    }

    // plan_state: only the keys set are written.
    let planState: PlanState | null = null;
    if (patch.steps !== undefined) {
      const plan = await buildRunPlan(
        tx,
        {
          id: row.id,
          officeId: row.officeId,
          ballotLine: row.ballotLine,
          planState: row.planState,
        },
        now,
        ctx,
      );
      const known = new Set(plan.steps.map((step) => step.id));
      const unknown: Record<string, FieldCode> = {};
      for (const id of Object.keys(patch.steps)) {
        if (!known.has(id)) {
          unknown[`steps.${id}`] = 'invalid_value';
        }
      }
      if (Object.keys(unknown).length > 0) {
        throw new ApiError('invalid_request', { fields: unknown });
      }
      planState = storedPlanState(row.planState);
      const steps = { ...planState.steps };
      for (const [id, done] of Object.entries(patch.steps)) {
        steps[id] = done
          ? { done: true, done_at: now.toISOString() }
          : { done: false, done_at: null };
      }
      planState = { ...planState, steps };
    }
    if (patch.petitionCollected !== undefined) {
      planState ??= storedPlanState(row.planState);
      planState = {
        ...planState,
        petition:
          patch.petitionCollected === null
            ? null
            : { collected: patch.petitionCollected, updated_at: now.toISOString() },
      };
    }
    if (patch.filed !== undefined) {
      planState ??= storedPlanState(row.planState);
      planState = { ...planState, filed: patch.filed };
    }
    if (planState !== null) {
      changes.planState = PlanStateSchema.parse(planState);
    }

    if (Object.keys(changes).length === 0) {
      return row;
    }
    // index: declarations_pkey
    const [written] = await tx
      .update(declarations)
      .set(changes)
      .where(eq(declarations.id, row.id))
      .returning();
    if (written === undefined) {
      throw new Error('The declaration was not updated.');
    }
    if (announce) {
      // In the transaction: a rollback takes the job with the row (CTL-47).
      await enqueueOf(deps)(
        'notify.event',
        { event: 'public_declaration', declarationId: row.id },
        { tx },
      );
    }
    return written;
  });
  return buildDeclarationDetail(deps.db, viewer, updated, now, ctx);
}

/** E-RUN-05: sets ended_at and keeps the row (PC-53); a repeat keeps the first ended_at. */
export async function withdrawDeclaration(
  deps: Deps,
  viewer: RunViewer,
  declarationId: string,
  now: Date,
): Promise<void> {
  if (await endDeclaration(deps.db, viewer.userId, declarationId, now)) {
    return;
  }
  // index: declarations_pkey
  const [found] = await deps.db
    .select({ id: declarations.id })
    .from(declarations)
    .where(and(eq(declarations.id, declarationId), eq(declarations.userId, viewer.userId)));
  if (found === undefined) {
    throw new ApiError('not_found');
  }
}
