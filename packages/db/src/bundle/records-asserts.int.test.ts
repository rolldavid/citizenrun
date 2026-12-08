import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db, Tx } from '../client.ts';
import {
  getTestDb,
  insertIssueFamily,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertPerson,
  insertPositionClaim,
  insertPositionClaimEvidence,
  insertRecordBody,
  insertRecordBodyMember,
  insertRollCall,
} from '../testing/index.ts';
import { runRecordsAssertions } from './records-asserts.ts';

// 12a 5.3 row 19: the five statements of the receipts rule on factory rows of one consistent
// claim, each broken in a transaction the test rolls back.

let db: Db;
let bodyId: string;
let claimId: string;
let personId: string;
let labelIds: string[];
let memberId: string;
let world: {
  person: { id: string; sourceKey: string };
  body: { id: string; sourceKey: string };
  family: { id: string; sourceKey: string; issueId: string };
};

/** Five measures with an audited, clean, binding label each, a contested vote on each, and the person's yes on all five. */
beforeEach(async () => {
  db = getTestDb();
  const person = await insertPerson(db);
  const body = await insertRecordBody(db, {
    stage: 'directed',
    auditStatus: 'passed',
    auditedOn: '2026-05-01',
    listedOn: '2026-04-01',
    directedOn: '2026-05-02',
  });
  const family = await insertIssueFamily(db);
  world = {
    person: { id: person.id, sourceKey: person.sourceKey },
    body: { id: body.id, sourceKey: body.sourceKey },
    family: { id: family.id, sourceKey: family.sourceKey, issueId: family.issueId },
  };
  personId = person.id;
  bodyId = body.id;
  const claim = await insertPositionClaim(db, {
    person: world.person,
    body: world.body,
    family: world.family,
    advancesFor: 5,
    advancesOf: 5,
    advancesPassed: 5,
    kSide: 5,
    mCounted: 5,
    category: 'mostly_for',
  });
  claimId = claim.id;
  labelIds = [];
  for (let ordinal = 1; ordinal <= 5; ordinal += 1) {
    const { label, rollCallId } = await labelledVote();
    labelIds.push(label);
    await insertPositionClaimEvidence(db, {
      claimId,
      personId,
      ordinal,
      rollCallId,
      measureLabelId: label,
    });
  }
  memberId = (await insertRecordBodyMember(db, { body: world.body, person: world.person })).id;
});

/** A measure with its version, an audited label on the family, a roll call of the body on it and the person's yes. */
async function labelledVote(): Promise<{
  label: string;
  versionId: string;
  measureId: string;
  rollCallId: string;
}> {
  const measure = await insertMeasure(db);
  const version = await insertMeasureVersion(db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
  });
  const label = await insertMeasureLabel(db, {
    version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
    family: world.family,
    status: 'audited',
    auditedOn: '2026-05-01',
  });
  const rollCall = await insertRollCall(db, {
    body: world.body,
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    version: { id: version.id, sourceKey: version.sourceKey },
  });
  await insertMemberVote(db, {
    rollCall: { id: rollCall.id, measureVersionId: version.id },
    person: world.person,
  });
  return { label: label.id, versionId: version.id, measureId: measure.id, rollCallId: rollCall.id };
}

/** Thrown to roll a test transaction back. */
class RolledBack extends Error {}

/** Runs `change` and the assertions in a transaction that is rolled back; returns their result. */
async function brokenBy(
  change: (tx: Tx) => Promise<void>,
): Promise<{ gate: string; rows: number } | null> {
  let found: { gate: string; rows: number } | null = null;
  try {
    await db.transaction(async (tx) => {
      await change(tx);
      found = await runRecordsAssertions(tx, [bodyId]);
      throw new RolledBack();
    });
  } catch (error) {
    if (!(error instanceof RolledBack)) {
      throw error;
    }
  }
  return found;
}

describe('runRecordsAssertions', () => {
  it('passes one consistent claim', async () => {
    expect(await brokenBy(() => Promise.resolve())).toBeNull();
  });

  it('returns null for no body', async () => {
    let found: unknown = 'not run';
    await db.transaction(async (tx) => {
      found = await runRecordsAssertions(tx, []);
    });
    expect(found).toBeNull();
  });

  it('records_gate_02: counts lowered below the evidence', async () => {
    const found = await brokenBy(async (tx) => {
      await tx.execute(sql`alter table position_claims drop constraint position_claims_k_check`);
      await tx.execute(
        sql`update position_claims set advances_for = advances_for - 1, k_side = k_side - 1, category = null
            where id = ${claimId}::uuid`,
      );
    });
    expect(found).toEqual({ gate: 'records_gate_02', rows: 1 });
  });

  it('records_gate_04: a counted vote on a tagged label', async () => {
    const found = await brokenBy(async (tx) => {
      await tx.execute(
        sql`update measure_labels set status = 'tagged', audited_on = null where id = ${labelIds[0] ?? ''}::uuid`,
      );
    });
    expect(found).toEqual({ gate: 'records_gate_04', rows: 1 });
  });

  it('records_gate_05: a member row set incomplete', async () => {
    const found = await brokenBy(async (tx) => {
      await tx.execute(
        sql`update record_body_members
            set roll_calls_in_service = 100, roll_calls_linked = 94, complete = false, votes_cast = 90
            where id = ${memberId}::uuid`,
      );
    });
    expect(found).toEqual({ gate: 'records_gate_05', rows: 1 });
  });

  it('records_gate_07: the body set to listed', async () => {
    const found = await brokenBy(async (tx) => {
      await tx.execute(sql`update record_bodies set stage = 'listed' where id = ${bodyId}::uuid`);
    });
    expect(found).toEqual({ gate: 'records_gate_07', rows: 1 });
  });

  it('records_gate_08: a sponsorship claim on a label whose version is a title', async () => {
    const sponsored = await labelledVote();
    const sponsorship = await insertPositionClaim(db, {
      person: world.person,
      body: world.body,
      family: world.family,
      kind: 'sponsorship',
    });
    await db.execute(
      sql`insert into position_claim_evidence (claim_id, ordinal, type, measure_id, measure_label_id, yes_means, counted)
          values (${sponsorship.id}::uuid, 1, 'measure', ${sponsored.measureId}::uuid, ${sponsored.label}::uuid,
                  'advances', true)`,
    );
    expect(await brokenBy(() => Promise.resolve())).toBeNull();
    const found = await brokenBy(async (tx) => {
      await tx.execute(
        sql`update measure_versions set text_basis = 'title', text_sha256 = null, text_chars = null
            where id = ${sponsored.versionId}::uuid`,
      );
    });
    expect(found).toEqual({ gate: 'records_gate_08', rows: 1 });
  });
});
