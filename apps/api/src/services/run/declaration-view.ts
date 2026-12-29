import { officeZoneSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { countStepsDone, isListedPublicly, readPlanState } from '@citizenrun/shared';
import type { DeclarationView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Platform, Viewer } from '../../middleware/session.ts';
import { loadOfficeSummaries } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import type { DeclarationRow } from './own-declaration.ts';

/** The owner of the declarations a Run service reads or writes, with the request's platform. */
export type RunViewer = {
  userId: string;
  status: 'active' | 'suspended' | 'deleting';
  createdAt: Date;
  platform: Platform | null;
};

/** The RunViewer of a request: the session's viewer and the parsed `X-OS-Client` platform. */
export function runViewerOf(viewer: Viewer | null, platform: Platform | null): RunViewer {
  if (viewer === null) {
    throw new Error('The middleware chain set no viewer.');
  }
  return {
    userId: viewer.userId,
    status: viewer.status,
    createdAt: viewer.createdAt,
    platform,
  };
}

type ElectionRow = {
  id: string;
  filing_deadline: string | null;
  election_date: string;
  timezone: string | null;
};
type ElectionDates = { filingDeadline: string | null; electionDate: string; zone: string | null };

async function loadElectionDates(
  db: Db | Tx,
  electionIds: readonly string[],
): Promise<Map<string, ElectionDates>> {
  const result = new Map<string, ElectionDates>();
  if (electionIds.length === 0) {
    return result;
  }
  // index: elections_pkey, offices_pkey, jurisdictions_pkey
  const rows = await db.execute<ElectionRow>(
    sql`select e.id, e.filing_deadline::text as filing_deadline,
               e.election_date::text as election_date, ${officeZoneSql('j')} as timezone
        from elections e
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where e.id = any(${sql.param([...electionIds])}::uuid[])`,
    'objects',
  );
  for (const row of rows) {
    result.set(row.id, {
      filingDeadline: row.filing_deadline,
      electionDate: row.election_date,
      zone: row.timezone,
    });
  }
  return result;
}

/** Builds the owner's views of the given rows in two queries whatever their number. */
export async function toDeclarationViews(
  db: Db | Tx,
  rows: readonly DeclarationRow[],
  viewer: RunViewer,
  now: Date,
  ctx: CivicReadContext,
): Promise<DeclarationView[]> {
  if (rows.length === 0) {
    return [];
  }
  const officeIds = [...new Set(rows.map((row) => row.officeId))];
  const electionIds = [
    ...new Set(rows.flatMap((row) => (row.electionId === null ? [] : [row.electionId]))),
  ];
  const [offices, elections] = await Promise.all([
    loadOfficeSummaries(db, { ids: officeIds, viewerId: viewer.userId, now, ctx }),
    loadElectionDates(db, electionIds),
  ]);
  return rows.map((row) => {
    const office = offices.get(row.officeId);
    if (office === undefined) {
      throw new Error('A declaration names an office that does not exist.');
    }
    const state = readPlanState(row.planState);
    const election = row.electionId === null ? null : (elections.get(row.electionId) ?? null);
    return {
      id: row.id,
      office,
      electionId: row.electionId,
      electionDate: election?.electionDate ?? null,
      ballotLine: row.ballotLine,
      isPublic: row.isPublic,
      nameInAlerts: row.nameInAlerts,
      announcedAt: row.announcedAt?.toISOString() ?? null,
      hiddenAt: row.hiddenAt?.toISOString() ?? null,
      endedAt: row.endedAt?.toISOString() ?? null,
      candidacyId: row.candidacyId,
      createdAt: row.createdAt.toISOString(),
      stepsDone: countStepsDone(state),
      petition: state.petition,
      filed: state.filed,
      // No block rule applies yet; the owner sees whether the listing shows now (L-declaration-visibility).
      publicListed:
        // Nobody is listed as running for an office whose government ended (D-1111).
        office.endedOn === null &&
        isListedPublicly(
          {
            isPublic: row.isPublic,
            endedAt: row.endedAt,
            hiddenAt: row.hiddenAt,
            candidacyId: row.candidacyId,
          },
          election,
          { status: viewer.status, blockedWithViewer: false },
          now,
        ),
    };
  });
}
