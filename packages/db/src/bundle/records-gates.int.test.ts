import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ISSUE_IDS, LOADER_SCHEMA_REVISION, newId } from '@citizenrun/shared';
import {
  bodyMemberKey,
  committeeKey,
  measureSponsorKey,
  memberVoteKey,
  personQuoteKey,
} from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import {
  fixtureEnqueue,
  getTestDb,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '../testing/index.ts';
import {
  FIXTURE_COMMITTEE_SCOPE,
  FIXTURE_HOUSE,
  FIXTURE_MEASURE_PART,
  FIXTURE_SENATE,
  RECORDS_GATE_CASES,
  addRollCallSix,
  attendanceRow,
  baseClaimKey,
  baseRecordsRows,
  claimRow,
  committeeKeyOf,
  committeeRow,
  dropFile,
  executiveAgreementRow,
  executiveBillRow,
  executiveLabelRow,
  executiveOrderRow,
  familyOf,
  familyRow,
  labelKeyOf,
  labelRow,
  measureKeyOf,
  memberRow,
  memberVoteRow,
  rebuildClaim,
  replaceRecordsRow,
  rollCallKeyOf,
  rollCallRow,
  rollCallVolumeRows,
  seatRow,
  summaryRow,
  versionKeyOf,
  versionRow,
  voteEvidence,
  withRecordsChange,
} from './__fixtures__/records/build.ts';
import type { RecordsFixtureRows } from './__fixtures__/records/build.ts';
import {
  firstFailedGate,
  insertRecordsWorld,
  loadRecordsFixture,
  snapshotRecords,
  stageRecordsDirectly,
  stagedCount,
} from './__fixtures__/records/world.ts';
import type { InsertedRecordsWorld, RecordsLoadInput } from './__fixtures__/records/world.ts';
import {
  RECORDS_GATE_ORDER,
  recordsGate02,
  recordsGate03,
  recordsGate07,
  recordsGate08,
  recordsGate09,
  recordsGate12,
  recordsGate13,
  recordsGate14,
} from './records-gates.ts';
import type { RecordsGateResult } from './records-gates.ts';

// TEST-records-bundle-gates (INV-70, INV-71, INV-79): one failing bundle per gate a records bundle
// can fail, each leaving every record table as it was and no staged row behind; the rules the row
// schemas already enforce are proved on rows staged straight into staging.

let db: Db;
let dir: string;
let world: InsertedRecordsWorld;
let enqueue: Enqueue;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'records-gates-'));
  world = await insertRecordsWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

let minute = 0;
/** A fresh version for each bundle of a test. */
function nextVersion(): string {
  minute += 1;
  return `20260601T11${String(minute % 60).padStart(2, '0')}${String(Math.floor(minute / 60) % 60).padStart(2, '0')}Z-records`;
}

async function load(input: RecordsLoadInput, approved = false) {
  return loadRecordsFixture(
    db,
    dir,
    { ...input, options: { version: nextVersion(), ...input.options } },
    { enqueue, approved },
  );
}

/** Loads `input` and expects a rejection by `gate`, with every record table unchanged and no staged row. */
async function expectRejected(input: RecordsLoadInput, gate: string): Promise<string | null> {
  const before = await snapshotRecords(db);
  const { bundleId, result } = await load(input);
  expect(result.status).toBe('rejected');
  expect(firstFailedGate(result)).toBe(gate);
  expect(await snapshotRecords(db)).toEqual(before);
  expect(await stagedCount(db, bundleId)).toBe(0);
  const [row] = await db.execute<{ status: string }>(
    sql`select status from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  expect(row?.status).toBe('rejected');
  return result.stats.gates.find((entry) => entry.name === gate)?.detail ?? null;
}

async function expectLoaded(rows: RecordsFixtureRows, approved = false): Promise<void> {
  const { bundleId, result } = await load({ rows }, approved);
  expect(firstFailedGate(result)).toBeNull();
  expect(result.status).toBe('loaded');
  expect(await stagedCount(db, bundleId)).toBe(0);
}

const familyA = (): string => familyOf(world.issueId);
const claimA = (): string => baseClaimKey(world, world.personA);
const labelOne = (): string => labelKeyOf(1, world.issueId, familyA());

describe('loadRecordsBundle gates', () => {
  it('the base bundle loads', async () => {
    const { result } = await load({ rows: baseRecordsRows(world) });
    expect(result.status).toBe('loaded');
    expect(result.stats.gates.map((gate) => gate.name)).toEqual([
      'schema_compatible',
      'pipeline_checks',
      'checksums',
      'schema_valid',
      'references',
      ...RECORDS_GATE_ORDER,
    ]);
    expect(result.stats.gates.every((gate) => gate.passed)).toBe(true);
  });

  describe('every gate case fails as stated', () => {
    for (const gateCase of RECORDS_GATE_CASES) {
      it(gateCase.gate, async () => {
        if (gateCase.preload !== undefined) {
          await expectLoaded(gateCase.preload(world));
        }
        const before = await snapshotRecords(db);
        const { bundleId, result } = await load(gateCase.build(world));
        expect(result.status).toBe(gateCase.outcome);
        if (gateCase.outcome === 'held') {
          expect(result.stats.holds).toEqual([`${gateCase.gate}:${FIXTURE_HOUSE}`]);
          expect(firstFailedGate(result)).toBeNull();
        } else {
          expect(firstFailedGate(result)).toBe(gateCase.gate);
        }
        expect(await snapshotRecords(db)).toEqual(before);
        expect(await stagedCount(db, bundleId)).toBe(0);
      });
    }
  });

  it('schema_compatible: a revision above the loader', async () => {
    const detail = await expectRejected(
      { rows: baseRecordsRows(world), options: { schemaRevision: LOADER_SCHEMA_REVISION + 1 } },
      'schema_compatible',
    );
    expect(detail).toContain(String(LOADER_SCHEMA_REVISION + 1));
  });

  it('pipeline_checks: a failed recall check', async () => {
    const [house] = RECORDS_GATE_CASES.filter((c) => c.gate === 'pipeline_checks');
    if (house === undefined) {
      throw new Error('no pipeline_checks case');
    }
    const detail = await expectRejected(house.build(world), 'pipeline_checks');
    expect(detail).toBe(`recall:${FIXTURE_HOUSE}`);
  });

  it('checksums: a corrupt roll call part is named by file and part', async () => {
    const detail = await expectRejected(
      { rows: baseRecordsRows(world), corrupt: ['roll_calls', FIXTURE_HOUSE] },
      'checksums',
    );
    expect(detail).toBe(`roll_calls/${FIXTURE_HOUSE}`);
  });

  describe('schema_valid', () => {
    it('a claim with an extra key is named by file, part and line, never its value', async () => {
      const detail = await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            replaceRecordsRow(rows, 'position_claims', claimA(), (row) => ({
              ...row,
              summary: 'Fixture prose 4471',
            }));
          }),
        },
        'schema_valid',
      );
      expect(detail).toBe(`1 failing rows: position_claims/${FIXTURE_HOUSE}:1`);
      expect(detail).not.toContain('4471');
    });

    it('a measure whose slug is not measureSlug of its fields', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            replaceRecordsRow(rows, 'measures', measureKeyOf(2), (row) => ({
              ...row,
              slug: 'zz-2025-hb-2-00000000',
            }));
          }),
        },
        'schema_valid',
      );
    });

    it('a member vote whose key does not match its fields', async () => {
      const key = String(memberVoteRow(1, world.personA, 'yes').source_key);
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            replaceRecordsRow(rows, 'member_votes', key, (row) => ({
              ...row,
              roll_call_key: rollCallKeyOf(2),
            }));
          }),
        },
        'schema_valid',
      );
    });

    it('a body file whose rows name another body', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            replaceRecordsRow(rows, 'roll_calls', rollCallKeyOf(1), (row) => ({
              ...row,
              body_key: FIXTURE_SENATE,
            }));
          }),
        },
        'schema_valid',
      );
    });

    it('a manifest of kind money', async () => {
      const detail = await expectRejected(
        { rows: baseRecordsRows(world), options: { kind: 'money' } },
        'schema_valid',
      );
      expect(detail).toBe('manifest kind');
    });

    it('a body missing its member_votes file', async () => {
      const detail = await expectRejected(
        {
          rows: baseRecordsRows(world),
          edit: (fx) => dropFile(fx, 'member_votes', FIXTURE_SENATE),
        },
        'schema_valid',
      );
      expect(detail).toBe(`member_votes/${FIXTURE_SENATE}`);
    });

    it('a measure part missing one of its files', async () => {
      const detail = await expectRejected(
        {
          rows: baseRecordsRows(world),
          edit: (fx) => dropFile(fx, 'measure_sponsors', FIXTURE_MEASURE_PART),
        },
        'schema_valid',
      );
      expect(detail).toBe(`measure_sponsors/${FIXTURE_MEASURE_PART}`);
    });

    it('a label change of subject entity_link', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            rows.label_changes = [
              {
                part: '',
                row: {
                  source_key: 'entity_link|fec:C99999901|2026-05-01|1',
                  subject_type: 'entity_link',
                  subject_key: 'fec:C99999901',
                  measure_key: null,
                  entity_key: 'fec:C99999901',
                  issue_id: null,
                  old_value: null,
                  new_value: { link_type: 'funded_by', to_key: 'fec:C99999902', shown: true },
                  reason: 'owner_review',
                  report_id: null,
                  changed_on: '2026-05-01',
                },
              },
            ];
          }),
        },
        'schema_valid',
      );
    });
  });

  describe('references', () => {
    it('a roll call of a listed body with no record_bodies row', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            rows.roll_calls.push({
              part: 'zz-assembly',
              row: rollCallRow(6, { body_key: 'zz-assembly' }),
            });
          }),
          options: { bodies: [FIXTURE_HOUSE, FIXTURE_SENATE, 'zz-assembly'] },
        },
        'references',
      );
    });

    it('a member row of an unknown person key', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            rows.record_body_members.push({
              part: FIXTURE_HOUSE,
              row: memberRow(FIXTURE_HOUSE, 'fixture:unknown-person'),
            });
          }),
        },
        'references',
      );
    });

    it('two member rows of one body for one person under two keys', async () => {
      const survivor = await insertPerson(db);
      await db.execute(
        sql`update people set merged_into = ${survivor.id}::uuid where id = ${world.personAId}::uuid`,
      );
      const detail = await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            rows.record_body_members.push({
              part: FIXTURE_HOUSE,
              row: memberRow(FIXTURE_HOUSE, survivor.sourceKey),
            });
          }),
        },
        'references',
      );
      expect(detail).toContain(`record_body_members/${FIXTURE_HOUSE}:`);
      expect(detail).not.toContain(survivor.sourceKey);
    });
  });

  describe('records_gate_01', () => {
    it('an evidence entry naming a roll call that does not exist', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            replaceRecordsRow(rows, 'position_claims', claimA(), (row) => {
              const evidence = structuredClone(row.evidence as Record<string, unknown>[]);
              evidence[0] = { ...evidence[0], key: rollCallKeyOf(99) };
              return { ...row, evidence };
            });
          }),
        },
        'records_gate_01',
      );
    });

    it('an evidence entry naming a roll call person A did not vote in', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            addRollCallSix(world, rows, null, 'no');
            replaceRecordsRow(rows, 'position_claims', claimA(), (row) => {
              const evidence = structuredClone(row.evidence as Record<string, unknown>[]);
              evidence[4] = voteEvidence(6, labelKeyOf(6, world.issueId, familyA()), 'yes');
              return { ...row, evidence };
            });
          }),
        },
        'records_gate_01',
      );
    });

    it('an evidence entry resting on a vote worked out from the result', async () => {
      const vote = (): string =>
        memberVoteKey({ rollCallKey: rollCallKeyOf(1), personKey: world.personA });
      const derived = (rollCall: string, own: string | null) => ({
        rows: withRecordsChange(world, (rows) => {
          replaceRecordsRow(rows, 'roll_calls', rollCallKeyOf(1), (row) => ({
            ...row,
            vote_basis: rollCall,
          }));
          if (own !== null) {
            replaceRecordsRow(rows, 'member_votes', vote(), (row) => ({ ...row, vote_basis: own }));
          }
        }),
      });
      await expectRejected(derived('tally_derived', 'tally_derived'), 'records_gate_01');
      // The vote says nothing of its own, so its roll call's basis holds.
      await expectRejected(derived('tally_derived', null), 'records_gate_01');
    });
  });

  describe('records_gate_02', () => {
    it("person A's claim counting 4 for over five yes votes", async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            replaceRecordsRow(rows, 'position_claims', claimA(), (row) => ({
              ...row,
              advances: { for: 4, of: 5, passed: 5 },
              k_side: 4,
            }));
          }),
        },
        'records_gate_02',
      );
    });

    it('mostly_for on 4 of 5, which the Wilson rule refuses', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            const vote = String(memberVoteRow(5, world.personA, 'yes').source_key);
            replaceRecordsRow(rows, 'member_votes', vote, (row) => ({ ...row, option: 'no' }));
            replaceRecordsRow(rows, 'position_claims', claimA(), (row) => {
              const evidence = structuredClone(row.evidence as Record<string, unknown>[]);
              evidence[4] = voteEvidence(5, labelKeyOf(5, world.issueId, familyA()), 'no');
              return {
                ...row,
                evidence,
                advances: { for: 4, of: 5, passed: 5 },
                k_side: 4,
                category: 'mostly_for',
              };
            });
          }),
        },
        'records_gate_02',
      );
    });
  });

  describe('records_gate_04', () => {
    const labelChange = (change: Record<string, unknown>) =>
      withRecordsChange(world, (rows) => {
        replaceRecordsRow(rows, 'measure_labels', labelOne(), (row) => ({ ...row, ...change }));
      });

    it('a label tagged, not audited', async () => {
      await expectRejected(
        { rows: labelChange({ status: 'tagged', audited_on: null }) },
        'records_gate_04',
      );
    });

    it('a label mixed, with its quote', async () => {
      await expectRejected(
        { rows: labelChange({ clean: 'mixed', clean_quote: 'Fixture mixed quote' }) },
        'records_gate_04',
      );
    });

    it('a version capped', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            replaceRecordsRow(rows, 'measure_versions', versionKeyOf(1), (row) => ({
              ...row,
              text_basis: 'capped',
            }));
          }),
        },
        'records_gate_04',
      );
    });

    it('a roll call tied to another version of its measure', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            const other = versionRow(1, {
              source_key: `${measureKeyOf(1)}@t000000000901`,
              version_code: 't000000000901',
            });
            rows.measure_versions.push({ part: FIXTURE_MEASURE_PART, row: other });
            replaceRecordsRow(rows, 'roll_calls', rollCallKeyOf(1), (row) => ({
              ...row,
              version_key: other.source_key,
            }));
          }),
        },
        'records_gate_04',
      );
    });

    it('a roll call with not_counted_reason not_contested', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            replaceRecordsRow(rows, 'roll_calls', rollCallKeyOf(1), (row) => ({
              ...row,
              not_counted_reason: 'not_contested',
            }));
          }),
        },
        'records_gate_04',
      );
    });

    it('a label of family b under a family a claim', async () => {
      await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            const familyB = familyOf(world.issueId, 'b');
            const moved = labelKeyOf(1, world.issueId, familyB);
            replaceRecordsRow(rows, 'measure_labels', labelOne(), () =>
              labelRow(1, world.issueId, familyB),
            );
            for (const person of [world.personA, world.personB]) {
              replaceRecordsRow(rows, 'position_claims', baseClaimKey(world, person), (row) => ({
                ...row,
                evidence: (row.evidence as Record<string, unknown>[]).map((entry) =>
                  entry.label === labelOne() ? { ...entry, label: moved } : entry,
                ),
              }));
            }
          }),
        },
        'records_gate_04',
      );
    });
  });

  it("records_gate_05: person A's member row with 94 of 100 linked", async () => {
    await expectRejected(
      {
        rows: withRecordsChange(world, (rows) => {
          replaceRecordsRow(
            rows,
            'record_body_members',
            bodyMemberKey({ bodyKey: FIXTURE_HOUSE, personKey: world.personA }),
            (row) => ({
              ...row,
              roll_calls_in_service: 100,
              roll_calls_linked: 94,
              complete: false,
              votes_cast: 90,
            }),
          );
        }),
      },
      'records_gate_05',
    );
  });

  it('records_gate_06: a money entry beside the roll-call entries', async () => {
    await expectRejected(
      {
        rows: withRecordsChange(world, (rows) => {
          replaceRecordsRow(rows, 'position_claims', claimA(), (row) => ({
            ...row,
            evidence: [
              ...(row.evidence as Record<string, unknown>[]),
              { type: 'money', key: world.receiptKey, counted: false },
            ],
          }));
        }),
      },
      'records_gate_06',
    );
  });

  it('records_gate_07: a claim of person A on the listed zz-senate', async () => {
    const [senate] = RECORDS_GATE_CASES.filter((c) => c.gate === 'records_gate_07');
    if (senate === undefined) {
      throw new Error('no records_gate_07 case');
    }
    const detail = await expectRejected(senate.build(world), 'records_gate_07');
    expect(detail).toBe(`1 failing rows: position_claims/${FIXTURE_SENATE}:1`);
  });

  it('records_gate_09: a label of country US on a family with none', async () => {
    await expectRejected(
      {
        rows: withRecordsChange(world, (rows) => {
          replaceRecordsRow(rows, 'measure_labels', labelOne(), (row) => ({
            ...row,
            country: 'US',
          }));
        }),
      },
      'records_gate_09',
    );
  });

  it('personal_data: names the quote by file and line, never its words', async () => {
    const [personal] = RECORDS_GATE_CASES.filter((c) => c.gate === 'personal_data');
    if (personal === undefined) {
      throw new Error('no personal_data case');
    }
    const detail = await expectRejected(personal.build(world), 'personal_data');
    expect(detail).toBe('1 failing rows: person_quotes:1');
  });

  describe('records_gate_10', () => {
    it("a fall below 95% of a body's roll calls holds, and approval loads", async () => {
      await expectLoaded(rollCallVolumeRows(world, 95));
      const before = await snapshotRecords(db);
      const rows = rollCallVolumeRows(world, 89);
      const held = await load({ rows });
      expect(held.result.status).toBe('held');
      expect(held.result.stats.holds).toEqual([`records_gate_10:${FIXTURE_HOUSE}`]);
      expect(await snapshotRecords(db)).toEqual(before);
      expect(await stagedCount(db, held.bundleId)).toBe(0);
      await expectLoaded(rows, true);
      const [count] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from roll_calls`,
        'objects',
      );
      expect(count?.n).toBe(94);
    });

    it('95 of 100 loads', async () => {
      await expectLoaded(rollCallVolumeRows(world, 95));
      await expectLoaded(rollCallVolumeRows(world, 90));
    });

    it('a body that turns no_vote_data is not held', async () => {
      await expectLoaded(rollCallVolumeRows(world, 95));
      const rows = rollCallVolumeRows(world, 89);
      replaceRecordsRow(rows, 'record_bodies', FIXTURE_HOUSE, (row) => ({
        ...row,
        coverage: 'no_vote_data',
        coverage_reason: 'Fixture source gap',
        stage: 'off',
      }));
      rows.position_claims = [];
      rows.record_body_members = [];
      await expectLoaded(rows);
    });
  });
  describe('records_gate_13', () => {
    const US_COMMITTEE = committeeKey({ congressThomasId: 'HSZZ' });

    /** The base rows with fixture committee 1, its subcommittee 2 and person A's seat on 1. */
    const withCommittees = (change: (rows: ReturnType<typeof baseRecordsRows>) => void) =>
      withRecordsChange(world, (rows) => {
        rows.record_committees = [
          { part: FIXTURE_COMMITTEE_SCOPE, row: committeeRow(1) },
          { part: FIXTURE_COMMITTEE_SCOPE, row: committeeRow(2, committeeKeyOf(1)) },
        ];
        rows.committee_seats = [
          { part: FIXTURE_COMMITTEE_SCOPE, row: seatRow(committeeKeyOf(1), world.personA) },
        ];
        change(rows);
      });

    it('passes committees, seats and attendance that resolve', async () => {
      await expectLoaded(
        withCommittees((rows) => {
          rows.member_attendance.push({
            part: FIXTURE_HOUSE,
            row: attendanceRow(FIXTURE_HOUSE, world.personB, 's2025'),
          });
        }),
      );
    });

    it('refuses an unresolved person', async () => {
      const detail = await expectRejected(
        {
          rows: withCommittees((rows) => {
            rows.committee_seats?.push({
              part: FIXTURE_COMMITTEE_SCOPE,
              row: seatRow(committeeKeyOf(2), 'fixture:unknown-person'),
            });
          }),
        },
        'records_gate_13',
      );
      expect(detail).toBe(`1 failing rows: committee_seats/${FIXTURE_COMMITTEE_SCOPE}:2`);
    });

    it('refuses attendance without a member row', async () => {
      const detail = await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            rows.member_attendance.push({
              part: FIXTURE_SENATE,
              row: attendanceRow(FIXTURE_SENATE, world.personA, 'term'),
            });
          }),
        },
        'records_gate_13',
      );
      expect(detail).toBe(`1 failing rows: member_attendance/${FIXTURE_SENATE}:1`);
      expect(detail).not.toContain(world.personA);
    });

    it('refuses attendance of an unresolved person', async () => {
      const detail = await expectRejected(
        {
          rows: withRecordsChange(world, (rows) => {
            rows.member_attendance.push({
              part: FIXTURE_HOUSE,
              row: attendanceRow(FIXTURE_HOUSE, 'fixture:unknown-person', 'term'),
            });
          }),
        },
        'records_gate_13',
      );
      expect(detail).toBe(`1 failing rows: member_attendance/${FIXTURE_HOUSE}:1`);
    });

    it('refuses a seat on a committee of another scope', async () => {
      const detail = await expectRejected(
        {
          rows: withCommittees((rows) => {
            rows.record_committees?.push({
              part: 'US',
              row: committeeRow(0, null, {
                source_key: US_COMMITTEE,
                scope: 'US',
                chamber: 'house',
              }),
            });
            rows.committee_seats?.push({
              part: 'US',
              row: seatRow(committeeKeyOf(1), world.personB),
            });
          }),
        },
        'records_gate_13',
      );
      expect(detail).toBe('1 failing rows: committee_seats/US:1');
    });

    it('refuses a seat on a committee that is in no part and not live', async () => {
      const detail = await expectRejected(
        {
          rows: withCommittees((rows) => {
            rows.committee_seats?.push({
              part: FIXTURE_COMMITTEE_SCOPE,
              row: seatRow(committeeKeyOf(9), world.personB),
            });
          }),
        },
        'records_gate_13',
      );
      expect(detail).toBe(`1 failing rows: committee_seats/${FIXTURE_COMMITTEE_SCOPE}:2`);
    });

    it('refuses a subcommittee whose parent is not in its part', async () => {
      const detail = await expectRejected(
        {
          rows: withCommittees((rows) => {
            rows.record_committees?.push({
              part: 'US',
              row: committeeRow(0, null, {
                source_key: US_COMMITTEE,
                scope: 'US',
                chamber: 'house',
              }),
            });
            rows.record_committees?.push({
              part: FIXTURE_COMMITTEE_SCOPE,
              row: committeeRow(3, US_COMMITTEE),
            });
          }),
        },
        'records_gate_13',
      );
      expect(detail).toBe(`1 failing rows: record_committees/${FIXTURE_COMMITTEE_SCOPE}:3`);
    });

    it('refuses two seats on one committee for one person under two keys', async () => {
      const survivor = await insertPerson(db);
      await db.execute(
        sql`update people set merged_into = ${survivor.id}::uuid where id = ${world.personAId}::uuid`,
      );
      const detail = await expectRejected(
        {
          rows: withCommittees((rows) => {
            rows.committee_seats?.push({
              part: FIXTURE_COMMITTEE_SCOPE,
              row: seatRow(committeeKeyOf(1), survivor.sourceKey),
            });
          }),
        },
        'records_gate_13',
      );
      expect(detail).toContain(`committee_seats/${FIXTURE_COMMITTEE_SCOPE}:`);
      expect(detail).not.toContain(survivor.sourceKey);
    });
  });
});

describe('records_gate_12', () => {
  /** Person A holds a fixture office from 2025-01-01 to 2025-06-30. */
  async function heldOffice(since: string | null = '2025-01-01'): Promise<string> {
    const office = await insertOffice(db);
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: world.personAId,
      since,
      until: '2025-06-30',
    });
    return office.slug;
  }

  const withAction = (row: Record<string, unknown>): RecordsFixtureRows =>
    withRecordsChange(world, (rows) => {
      rows.executive_actions = [{ part: FIXTURE_MEASURE_PART, row }];
    });

  it('an action of the holder inside the term loads', async () => {
    const officeKey = await heldOffice();
    await expectLoaded(withAction(executiveOrderRow({ officeKey, personKey: world.personA })));
  });

  it('refuses an office key that resolves to no office, named by file, part and line', async () => {
    const detail = await expectRejected(
      { rows: withAction(executiveOrderRow({ officeKey: 'fixture-office-with-no-row' })) },
      'records_gate_12',
    );
    expect(detail).toBe(`1 failing rows: executive_actions/${FIXTURE_MEASURE_PART}:1`);
  });

  it('refuses a person whose officeholder row for the office does not cover the date', async () => {
    const officeKey = await heldOffice();
    const detail = await expectRejected(
      {
        rows: withAction(
          executiveOrderRow({ officeKey, personKey: world.personA, date: '2025-07-01' }),
        ),
      },
      'records_gate_12',
    );
    expect(detail).not.toContain(world.personA);
  });

  it('refuses a person who holds another office, not the acting one', async () => {
    await heldOffice();
    const other = await insertOffice(db);
    await expectRejected(
      { rows: withAction(executiveOrderRow({ officeKey: other.slug, personKey: world.personA })) },
      'records_gate_12',
    );
  });

  it('refuses a person whose officeholder row has no since', async () => {
    const officeKey = await heldOffice(null);
    await expectRejected(
      { rows: withAction(executiveOrderRow({ officeKey, personKey: world.personA })) },
      'records_gate_12',
    );
  });

  it('refuses a person key that resolves to no person', async () => {
    const officeKey = await heldOffice();
    await expectRejected(
      {
        rows: withAction(executiveOrderRow({ officeKey, personKey: 'fixture:unknown-person' })),
      },
      'records_gate_12',
    );
  });

  it('an action with no person on a known office loads, and a bill kind needs its measure key', async () => {
    const officeKey = await heldOffice();
    await expectLoaded(
      withAction(executiveBillRow({ officeKey, measureKey: measureKeyOf(2), date: '2025-08-01' })),
    );
  });
});

describe('records_gate_12 on rows the schema refuses, staged directly', () => {
  const bundleId = newId();

  afterEach(async () => {
    await db.execute(
      sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    );
  });

  it('refuses a bill kind with no measure key and a person with no holder basis', async () => {
    const office = await insertOffice(db);
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: world.personAId,
      since: '2025-01-01',
      until: null,
    });
    const good = executiveOrderRow({ officeKey: office.slug, personKey: world.personA });
    const passing = await recordsGate12(
      await stageRecordsDirectly(db, bundleId, {
        executive_actions: [{ part: FIXTURE_MEASURE_PART, row: good }],
      }),
    );
    expect(passing.passed).toBe(true);
    const failing = await recordsGate12(
      await stageRecordsDirectly(db, bundleId, {
        executive_actions: [
          { part: FIXTURE_MEASURE_PART, row: { ...good, holder_basis: null } },
          {
            part: FIXTURE_MEASURE_PART,
            row: { ...good, key: 'exec:ZZ:executive_order:2', kind: 'bill_signed', number: '2' },
          },
        ],
      }),
    );
    expect(failing.passed).toBe(false);
    expect(failing.failures).toEqual([
      { file: 'executive_actions', part: FIXTURE_MEASURE_PART, line: 1 },
      { file: 'executive_actions', part: FIXTURE_MEASURE_PART, line: 2 },
    ]);
  });
});

describe('the gates on rows the schemas refuse, staged directly', () => {
  const bundleId = newId();

  afterEach(async () => {
    await db.execute(
      sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    );
  });

  async function expectGate(
    gate: (c: Awaited<ReturnType<typeof stageRecordsDirectly>>) => Promise<RecordsGateResult>,
    bad: RecordsFixtureRows,
    file: string,
  ): Promise<void> {
    const good = await gate(await stageRecordsDirectly(db, bundleId, baseRecordsRows(world)));
    expect(good.passed).toBe(true);
    const failing = await gate(await stageRecordsDirectly(db, bundleId, bad));
    expect(failing.passed).toBe(false);
    expect(failing.failures.map((failure) => failure.file)).toContain(file);
    expect(failing.detail).not.toContain(world.personA);
  }

  it('records_gate_03: a category on a sponsorship claim', async () => {
    const rows = withRecordsChange(world, (r) => {
      r.position_claims.push({
        part: FIXTURE_HOUSE,
        row: claimRow(
          r,
          {
            personKey: world.personA,
            bodyKey: FIXTURE_HOUSE,
            issueId: world.issueId,
            familyId: familyA(),
            kind: 'sponsorship',
            evidence: [
              {
                type: 'measure',
                key: measureKeyOf(1),
                label: labelOne(),
                yes_means: 'advances',
                counted: true,
              },
            ],
            windowFrom: '2025-02-01',
          },
          { category: 'mostly_for' },
        ),
      });
    });
    await expectGate(recordsGate03, rows, 'position_claims');
  });

  it('records_gate_07: zz-house directed with its audit in progress', async () => {
    const rows = withRecordsChange(world, (r) => {
      replaceRecordsRow(r, 'record_bodies', FIXTURE_HOUSE, (row) => ({
        ...row,
        audit_status: 'in_progress',
      }));
    });
    await expectGate(recordsGate07, rows, 'record_bodies');
  });

  it('records_gate_08: a title-only label cited by a claim', async () => {
    const rows = withRecordsChange(world, (r) => {
      replaceRecordsRow(r, 'measure_labels', labelOne(), (row) => ({
        ...row,
        method: 'title_only',
      }));
    });
    await expectGate(recordsGate08, rows, 'position_claims');
  });

  describe('records_gate_09', () => {
    it('a label whose family belongs to another issue', async () => {
      const other = ISSUE_IDS[1];
      const rows = withRecordsChange(world, (r) => {
        r.issue_families.push({ part: '', row: familyRow(other, 'c') });
        replaceRecordsRow(r, 'measure_labels', labelKeyOf(6, world.issueId, familyA()), (row) => ({
          ...row,
          family_id: familyOf(other, 'c'),
        }));
      });
      await expectGate(recordsGate09, rows, 'measure_labels');
    });

    it('a label with a direction and no family', async () => {
      const rows = withRecordsChange(world, (r) => {
        r.measure_labels.push({
          part: FIXTURE_MEASURE_PART,
          row: labelRow(6, world.issueId, familyA(), {
            source_key: labelKeyOf(6, world.issueId, null),
            family_id: null,
            method: 'tag_only',
          }),
        });
      });
      await expectGate(recordsGate09, rows, 'measure_labels');
    });

    it('a roll call whose version is a version of another measure', async () => {
      const rows = withRecordsChange(world, (r) => {
        replaceRecordsRow(r, 'roll_calls', rollCallKeyOf(1), (row) => ({
          ...row,
          version_key: versionKeyOf(2),
        }));
      });
      await expectGate(recordsGate09, rows, 'roll_calls');
    });
  });

  it('records_gate_13: attendance whose counts break the table checks', async () => {
    const counts = withRecordsChange(world, (r) => {
      r.member_attendance.push({
        part: FIXTURE_HOUSE,
        row: attendanceRow(FIXTURE_HOUSE, world.personA, 's2025', { present: 4 }),
      });
    });
    await expectGate(recordsGate13, counts, 'member_attendance');
    const complete = withRecordsChange(world, (r) => {
      r.member_attendance.push({
        part: FIXTURE_HOUSE,
        row: attendanceRow(FIXTURE_HOUSE, world.personA, 's2025', {
          roll_calls_held: 20,
          recorded: 18,
          present: 18,
          complete: true,
        }),
      });
    });
    await expectGate(recordsGate13, complete, 'member_attendance');
  });

  it('records_gate_02 passes a claim rebuilt over a sixth vote, and fails it unrebuilt', async () => {
    const extended = (rebuild: boolean) =>
      withRecordsChange(world, (r) => {
        addRollCallSix(world, r, 'yes', 'no');
        replaceRecordsRow(r, 'position_claims', claimA(), (row) => ({
          ...row,
          evidence: [
            ...(row.evidence as Record<string, unknown>[]),
            voteEvidence(6, labelKeyOf(6, world.issueId, familyA()), 'yes'),
          ],
        }));
        if (rebuild) {
          rebuildClaim(r, claimA());
        }
      });
    expect(
      (await recordsGate02(await stageRecordsDirectly(db, bundleId, extended(true)))).passed,
    ).toBe(true);
    const stale = await recordsGate02(await stageRecordsDirectly(db, bundleId, extended(false)));
    expect(stale.passed).toBe(false);
    expect(stale.failures).toEqual([{ file: 'position_claims', part: FIXTURE_HOUSE, line: 1 }]);
  });
});

describe('records_gate_14', () => {
  const ORDER = 'exec:ZZ:executive_order:1';

  const order = (number = '1') => ({
    part: FIXTURE_MEASURE_PART,
    row: executiveOrderRow({ officeKey: officeSlug, number }),
  });
  let officeSlug = '';

  beforeEach(async () => {
    officeSlug = (await insertOffice(db)).slug;
  });

  const withLabels = (
    actions: NonNullable<RecordsFixtureRows['executive_actions']> | undefined,
    labels: NonNullable<RecordsFixtureRows['executive_action_labels']>,
  ): RecordsFixtureRows =>
    withRecordsChange(world, (rows) => {
      if (actions !== undefined) {
        rows.executive_actions = actions;
      }
      rows.executive_action_labels = labels;
    });

  const label = (overrides: Record<string, unknown> = {}, familyId: string | null = familyA()) => ({
    part: FIXTURE_MEASURE_PART,
    row: executiveLabelRow({ actionKey: ORDER, issueId: world.issueId, familyId }, overrides),
  });

  it('a label of a staged action loads, and so does a label of a live action whose part is not staged', async () => {
    await expectLoaded(withLabels([order()], [label()]));
    const tagged = label({}, null);
    const { result } = await load({ rows: withLabels([order()], [label(), tagged]) });
    expect(firstFailedGate(result)).toBeNull();
    expect(result.stats.parts_loaded).toContain('executive_action_labels/ZZ');
    expect(result.stats.parts_loaded).not.toContain('executive_actions/ZZ');
  });

  it('refuses a label whose action is in neither the bundle nor the live rows', async () => {
    await expectRejected({ rows: withLabels([order('2')], [label()]) }, 'records_gate_14');
  });

  it('refuses a labels part whose actions part the manifest does not list', async () => {
    const detail = await expectRejected(
      {
        rows: withLabels([order()], [label()]),
        edit: (fx) => dropFile(fx, 'executive_actions', FIXTURE_MEASURE_PART),
      },
      'schema_valid',
    );
    expect(detail).toBe(`executive_actions/${FIXTURE_MEASURE_PART}`);
  });

  it('a rule label on a 287(g) agreement loads', async () => {
    const agreement = executiveAgreementRow({ officeKey: officeSlug });
    await expectLoaded(
      withLabels(
        [{ part: FIXTURE_MEASURE_PART, row: agreement }],
        [
          {
            part: FIXTURE_MEASURE_PART,
            row: executiveLabelRow({
              actionKey: String(agreement.key),
              issueId: world.issueId,
              method: 'rule',
            }),
          },
        ],
      ),
    );
  });
});

describe('records_gate_14 on rows the schema refuses, staged directly', () => {
  const bundleId = newId();

  afterEach(async () => {
    await db.execute(
      sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    );
  });

  it('refuses a rule label with a quote, a pass label on a 287(g) agreement and a family on tag_only', async () => {
    const office = await insertOffice(db);
    const order = executiveOrderRow({ officeKey: office.slug });
    const agreement = executiveAgreementRow({ officeKey: office.slug });
    const family = familyOf(world.issueId);
    const actions = [
      { part: FIXTURE_MEASURE_PART, row: order },
      { part: FIXTURE_MEASURE_PART, row: agreement },
    ];
    const good = [
      {
        part: FIXTURE_MEASURE_PART,
        row: executiveLabelRow({
          actionKey: String(order.key),
          issueId: world.issueId,
          familyId: family,
        }),
      },
      {
        part: FIXTURE_MEASURE_PART,
        row: executiveLabelRow({
          actionKey: String(agreement.key),
          issueId: world.issueId,
          method: 'rule',
        }),
      },
    ];
    const base = baseRecordsRows(world);
    const passing = await recordsGate14(
      await stageRecordsDirectly(db, bundleId, {
        ...base,
        executive_actions: actions,
        executive_action_labels: good,
      }),
    );
    expect(passing.passed).toBe(true);
    const failing = await recordsGate14(
      await stageRecordsDirectly(db, bundleId, {
        ...base,
        executive_actions: actions,
        executive_action_labels: [
          { part: FIXTURE_MEASURE_PART, row: { ...good[1]?.row, quote: 'Fixture quote.' } },
          {
            part: FIXTURE_MEASURE_PART,
            row: executiveLabelRow({
              actionKey: String(agreement.key),
              issueId: world.issueId,
              familyId: family,
            }),
          },
          {
            part: FIXTURE_MEASURE_PART,
            row: { ...good[0]?.row, method: 'tag_only', rubric_version: null },
          },
        ],
      }),
    );
    expect(failing.passed).toBe(false);
    expect(failing.failures).toEqual([
      { file: 'executive_action_labels', part: FIXTURE_MEASURE_PART, line: 1 },
      { file: 'executive_action_labels', part: FIXTURE_MEASURE_PART, line: 2 },
      { file: 'executive_action_labels', part: FIXTURE_MEASURE_PART, line: 3 },
    ]);
  });

  it('refuses a label whose family belongs to another issue', async () => {
    const office = await insertOffice(db);
    const order = executiveOrderRow({ officeKey: office.slug });
    const other = ISSUE_IDS.find((id) => id !== world.issueId) ?? world.issueId;
    const rows = withRecordsChange(world, (r) => {
      r.issue_families.push({ part: '', row: familyRow(other, 'c') });
      r.executive_actions = [{ part: FIXTURE_MEASURE_PART, row: order }];
    });
    const own = executiveLabelRow({
      actionKey: String(order.key),
      issueId: world.issueId,
      familyId: familyA(),
    });
    const passing = await recordsGate14(
      await stageRecordsDirectly(db, bundleId, {
        ...rows,
        executive_action_labels: [{ part: FIXTURE_MEASURE_PART, row: own }],
      }),
    );
    expect(passing.passed).toBe(true);
    const failing = await recordsGate14(
      await stageRecordsDirectly(db, bundleId, {
        ...rows,
        executive_action_labels: [
          { part: FIXTURE_MEASURE_PART, row: own },
          {
            part: FIXTURE_MEASURE_PART,
            row: {
              ...own,
              source_key: `${String(order.key)}|${world.issueId}|${familyOf(other, 'c')}`,
              family_id: familyOf(other, 'c'),
            },
          },
        ],
      }),
    );
    expect(failing.failures).toEqual([
      { file: 'executive_action_labels', part: FIXTURE_MEASURE_PART, line: 2 },
    ]);
    expect(failing.detail).toBe(
      `1 failing rows: executive_action_labels/${FIXTURE_MEASURE_PART}:2`,
    );
  });
});

describe('records_gate_15', () => {
  const QUOTE = 'Fixture words of person A on the fixture topic.';

  /** Person A holds a seat of `officeTypeId` (default the state house: tier 2). */
  async function seatPersonA(officeTypeId = 'state-house'): Promise<void> {
    const office = await insertOffice(db, { officeTypeId });
    await insertOfficeholder(db, { personId: world.personAId, officeId: office.id });
  }

  /** The base rows with person A's summary of `sentences` on the base issue. */
  function withSummary(
    sentences: ReadonlyArray<{ text: string; cites: readonly string[] }>,
    overrides: Record<string, unknown> = {},
  ): RecordsFixtureRows {
    return withRecordsChange(world, (rows) => {
      rows.position_summaries = [
        { part: '', row: summaryRow(world.personA, world.issueId, sentences, overrides) },
      ];
    });
  }

  const voteA = (): string =>
    memberVoteKey({ rollCallKey: rollCallKeyOf(1), personKey: world.personA });
  const sponsorA = (): string =>
    measureSponsorKey({ measureKey: measureKeyOf(1), personKey: world.personA });
  const quoteA = (): string =>
    personQuoteKey({ personKey: world.personA, issueId: world.issueId, quote: QUOTE });

  it("a summary whose cites are the person's own vote, sponsorship and words loads", async () => {
    await seatPersonA();
    await expectLoaded(
      withSummary([
        { text: 'Voted yes on the fixture measure on March 1, 2025.', cites: [voteA()] },
        { text: 'Sponsored the fixture measure.', cites: [sponsorA()] },
        // A stance word inside the person's own quoted words is theirs, and is not scanned.
        { text: 'Said "I support the fixture plan" on the fixture topic.', cites: [quoteA()] },
      ]),
    );
    const stored = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from position_summaries where person_id = ${world.personAId}::uuid`,
      'objects',
    );
    expect(stored[0]?.n).toBe(1);
  });

  it("records_gate_15 rejects a cite to another person's row", async () => {
    await seatPersonA();
    const voteB = memberVoteKey({ rollCallKey: rollCallKeyOf(1), personKey: world.personB });
    const detail = await expectRejected(
      { rows: withSummary([{ text: 'Voted no on the fixture measure.', cites: [voteB] }]) },
      'records_gate_15',
    );
    expect(detail).toBe('1 failing rows: position_summaries:1');
  });

  it('records_gate_15 rejects a cite to a vote worked out from the result', async () => {
    await seatPersonA();
    const cited = memberVoteKey({ rollCallKey: rollCallKeyOf(5), personKey: world.personA });
    const rows = withSummary([{ text: 'Voted on the fixture measure.', cites: [cited] }]);
    replaceRecordsRow(rows, 'member_votes', cited, (row) => ({
      ...row,
      vote_basis: 'tally_derived',
    }));
    // With no claim resting on the vote, only the summary does.
    rows.position_claims = [];
    await expectRejected({ rows }, 'records_gate_15');
  });

  it('records_gate_15 rejects a cite that resolves to no row', async () => {
    await seatPersonA();
    const missing = memberVoteKey({ rollCallKey: rollCallKeyOf(9), personKey: world.personA });
    await expectRejected(
      { rows: withSummary([{ text: 'Voted on the fixture measure.', cites: [missing] }]) },
      'records_gate_15',
    );
  });

  it('records_gate_15 rejects a sentence of 241 characters and keeps one of 240', async () => {
    await seatPersonA();
    const text = (length: number): string =>
      'Voted yes on the fixture measure. '.repeat(10).slice(0, length);
    await expectRejected(
      { rows: withSummary([{ text: text(241), cites: [voteA()] }]) },
      'records_gate_15',
    );
    await expectLoaded(withSummary([{ text: text(240), cites: [voteA()] }]));
  });

  it('records_gate_15 rejects a banned term outside a quote', async () => {
    await seatPersonA();
    for (const text of [
      'A progressive member voted yes on the fixture measure.',
      'Voted yes on the fixture measure and will likely do so again.',
      'Vote for the fixture member.',
    ]) {
      await expectRejected({ rows: withSummary([{ text, cites: [voteA()] }]) }, 'records_gate_15');
    }
  });

  it("records_gate_15 rejects a tier that is not the person's office tier", async () => {
    await seatPersonA();
    await expectRejected(
      {
        rows: withSummary([{ text: 'Voted yes on the fixture measure.', cites: [voteA()] }], {
          tier: 1,
        }),
      },
      'records_gate_15',
    );
  });

  it('records_gate_15 rejects a summary of a person who holds and seeks no office', async () => {
    await expectRejected(
      { rows: withSummary([{ text: 'Voted yes on the fixture measure.', cites: [voteA()] }]) },
      'records_gate_15',
    );
  });

  it('a federal seat takes tier 1', async () => {
    await seatPersonA('us-house');
    await expectLoaded(
      withSummary([{ text: 'Voted yes on the fixture measure.', cites: [voteA()] }], { tier: 1 }),
    );
  });
});
