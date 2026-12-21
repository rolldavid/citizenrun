import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId } from '@citizenrun/shared';
import { personCycleKey } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { getTestDb } from '../testing/index.ts';
import {
  bundledKey,
  LA_DIRECT_KEY,
  M16_FORM3L_FILES,
  M16_LOAD_NOW,
  M16_LOBBYIST_CENTS,
  M16_LOBBYIST_COUNT,
  M16_LOCAL_BODY,
  M16_PLATFORM,
  M16_PLATFORM_CENTS,
  M16_REGISTRANT,
  US_HOUSE,
  WA_DIRECT_KEY,
  ZZ_HOUSE_REASON,
  buildM16Bundles,
  insertM16World,
  laLinkKey,
  loadM16Money,
  loadM16Records,
  localLabelKeyOf,
  localRollCallKeyOf,
  m16MoneyRows,
  m16RecordsRows,
  m16StateRowUrls,
  priorClaimKey,
  recordingEnqueue,
} from '../testing/m16-bundles.ts';
import type { InsertedM16World, MoneyRows, RecordsRows } from '../testing/m16-bundles.ts';
import { FIXTURE_GIVER, replaceRow } from './__fixtures__/money/build.ts';
import type { MoneyFixtureRows } from './__fixtures__/money/build.ts';
import {
  firstFailedGate as firstMoneyGate,
  snapshotMoney,
  stagedCount as stagedMoney,
} from './__fixtures__/money/world.ts';
import {
  FIXTURE_SENATE,
  claimRow,
  familyOf,
  labelKeyOf,
  memberRow,
  replaceRecordsRow,
  voteEvidence,
} from './__fixtures__/records/build.ts';
import type { RecordsFixtureRows } from './__fixtures__/records/build.ts';
import {
  firstFailedGate as firstRecordsGate,
  snapshotRecords,
  stageRecordsDirectly,
  stagedCount as stagedRecords,
} from './__fixtures__/records/world.ts';
import { recordsGate07 } from './records-gates.ts';

// TEST-money-bundle-gates and TEST-records-bundle-gates for the state scopes, Form 3L rows,
// platform totals, registrants, earlier offices and local lists: the fixture bundles load through
// the real loaders with every gate passed, and one change per rule each rejects a bundle, leaving
// every live table of its kind as it was and no staged row behind.

const fec = (id: string): string => `fec:${id}`;

let db: Db;
let dir: string;
let world: InsertedM16World;
let enqueue: Enqueue;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'm16-rows-'));
  world = await insertM16World(db);
  enqueue = recordingEnqueue().enqueue;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

let minute = 0;
/** A fresh version for each bundle of a test. */
function nextVersion(kind: 'money' | 'records'): string {
  minute += 1;
  return `20261116T12${String(minute % 60).padStart(2, '0')}00Z-${kind}`;
}

async function loadMoney(rows: MoneyFixtureRows = m16MoneyRows(world)) {
  const { money } = buildM16Bundles(world, { money: rows, moneyVersion: nextVersion('money') });
  return loadM16Money(db, money, dir, M16_LOAD_NOW, enqueue);
}

async function loadRecords(rows: RecordsFixtureRows = m16RecordsRows(world)) {
  const { records } = buildM16Bundles(world, {
    records: rows,
    recordsVersion: nextVersion('records'),
  });
  return loadM16Records(db, records, dir, M16_LOAD_NOW, enqueue);
}

/** The money rows with `change` applied to a deep copy. */
function moneyWith(change: (rows: MoneyRows) => void): MoneyFixtureRows {
  const rows = structuredClone(m16MoneyRows(world));
  change(rows);
  return rows;
}

/** The records rows with `change` applied to a deep copy. */
function recordsWith(change: (rows: RecordsRows) => void): RecordsFixtureRows {
  const rows = structuredClone(m16RecordsRows(world));
  change(rows);
  return rows;
}

async function expectMoneyRejected(rows: MoneyFixtureRows, gate: string): Promise<void> {
  const before = await snapshotMoney(db);
  const { bundleId, result } = await loadMoney(rows);
  expect(result.status).toBe('rejected');
  expect(firstMoneyGate(result)).toBe(gate);
  expect(await snapshotMoney(db)).toEqual(before);
  expect(await stagedMoney(db, bundleId)).toBe(0);
}

async function expectRecordsRejected(rows: RecordsFixtureRows, gate: string): Promise<void> {
  const before = await snapshotRecords(db);
  const { bundleId, result } = await loadRecords(rows);
  expect(result.status).toBe('rejected');
  expect(firstRecordsGate(result)).toBe(gate);
  expect(await snapshotRecords(db)).toEqual(before);
  expect(await stagedRecords(db, bundleId)).toBe(0);
}

const personACycle2026 = (): string =>
  personCycleKey({ personKey: world.personA, scope: 'federal', cycle: 2026 });

describe('the money bundle with state scopes, Form 3L rows, a platform total and a registrant', () => {
  it('the money bundle with state, Form 3L, platform and registrant rows loads with every gate passed', async () => {
    const { result } = await loadMoney();
    expect(result.status).toBe('loaded');
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(result.stats.gates.length).toBeGreaterThan(0);

    const scopes = await db.execute<{
      scope: string;
      official_hosts: string[] | null;
      totals_as_filed: boolean;
      state_site_url: string | null;
    }>(
      sql`select scope, official_hosts, totals_as_filed, state_site_url from money_scopes
          order by scope collate "C"`,
      'objects',
    );
    expect(scopes).toEqual([
      {
        scope: 'LA',
        official_hosts: [world.laHost],
        totals_as_filed: true,
        state_site_url: `https://${world.laHost}/`,
      },
      {
        scope: 'WA',
        official_hosts: [world.waHost],
        totals_as_filed: false,
        state_site_url: `https://${world.waHost}/`,
      },
      { scope: 'federal', official_hosts: null, totals_as_filed: false, state_site_url: null },
    ]);

    const stateRows = await db.execute<{
      source_key: string;
      source_files: unknown;
      source_url: string;
    }>(
      sql`select source_key, source_files, source_url from money_receipts
          where channel in ('state_direct', 'state_ie') order by source_key`,
      'objects',
    );
    const urls = m16StateRowUrls(world);
    expect(stateRows.map((row) => row.source_key).sort()).toEqual(Object.keys(urls).sort());
    for (const row of stateRows) {
      expect(row.source_files, row.source_key).toBeNull();
      expect(row.source_url, row.source_key).toBe(urls[row.source_key]);
    }

    const bundled = await db.execute<{ source_key: string; source_files: unknown }>(
      sql`select source_key, source_files from money_receipts where channel = 'bundled_3l'`,
      'objects',
    );
    expect(bundled.map((row) => row.source_key)).toEqual([bundledKey()]);
    expect((bundled[0]?.source_files as unknown[]).map(Number)).toEqual([...M16_FORM3L_FILES]);
    const filings = await db.execute<{ file_number: string; form: string }>(
      sql`select file_number::text, form from money_filings where form = 'F3L' order by file_number`,
      'objects',
    );
    expect(filings).toEqual(M16_FORM3L_FILES.map((n) => ({ file_number: String(n), form: 'F3L' })));

    const cycles = await db.execute<{
      source_key: string;
      scope: string;
      form3l_lobbyist_count: number | null;
      form3l_lobbyist_cents: string | null;
      platform_totals: unknown;
    }>(
      sql`select source_key, scope, form3l_lobbyist_count, form3l_lobbyist_cents::text,
                 platform_totals
          from money_person_cycles order by source_key`,
      'objects',
    );
    const a2026 = cycles.find((row) => row.source_key === personACycle2026());
    expect(a2026).toMatchObject({
      form3l_lobbyist_count: M16_LOBBYIST_COUNT,
      form3l_lobbyist_cents: String(M16_LOBBYIST_CENTS),
      platform_totals: [
        { entity_key: fec(M16_PLATFORM), amount_cents: M16_PLATFORM_CENTS, contribution_count: 12 },
      ],
    });
    const stateCycles = cycles.filter((row) => row.scope !== 'federal');
    expect(stateCycles.map((row) => row.scope).sort()).toEqual(['LA', 'WA']);
    for (const row of stateCycles) {
      expect(row.platform_totals, row.source_key).toEqual([]);
    }

    const [registrant] = await db.execute<{
      lda_registrant_ids: string[];
      lda_registrant_name: string;
      lda_issue_codes: string[];
    }>(
      sql`select lda_registrant_ids, lda_registrant_name, lda_issue_codes
          from donor_entities where source_key = ${fec(FIXTURE_GIVER)}`,
      'objects',
    );
    expect(registrant).toEqual({
      lda_registrant_ids: [...M16_REGISTRANT.ids],
      lda_registrant_name: M16_REGISTRANT.name,
      lda_issue_codes: [...M16_REGISTRANT.issueCodes],
    });
  });

  it('a platform total resting on four contributions does not load', async () => {
    await expectMoneyRejected(
      moneyWith((rows) => {
        replaceRow(rows, 'money_person_cycles', personACycle2026(), (row) => ({
          ...row,
          platform_totals: [
            {
              entity_key: fec(M16_PLATFORM),
              amount_cents: M16_PLATFORM_CENTS,
              contribution_count: 4,
            },
          ],
        }));
      }),
      'schema_valid',
    );
  });

  it('a platform total of an entity not flagged a platform is rejected by money_gate_09', async () => {
    await expectMoneyRejected(
      moneyWith((rows) => {
        replaceRow(rows, 'donor_entities', fec(M16_PLATFORM), (row) => ({
          ...row,
          is_platform: false,
          platform_basis: null,
        }));
      }),
      'money_gate_09',
    );
  });

  it('a Louisiana link matched by name loads without a review date and marks its rows', async () => {
    const { result } = await loadMoney();
    expect(result.status).toBe('loaded');
    const [link] = await db.execute<{ method: string; reviewed_on: string | null }>(
      sql`select method, reviewed_on::text from finance_filer_links where source_key = ${laLinkKey(world)}`,
      'objects',
    );
    expect(link).toEqual({ method: 'name_match', reviewed_on: null });
    const rows = await db.execute<{ source_key: string; matched_by_name: boolean }>(
      sql`select source_key, matched_by_name from money_receipts
          where channel in ('state_direct', 'state_ie') order by source_key`,
      'objects',
    );
    expect(rows.filter((row) => row.matched_by_name).map((row) => row.source_key)).toEqual([
      LA_DIRECT_KEY,
    ]);
  });

  it('a state row whose mark differs from its link is rejected by money_gate_01', async () => {
    await expectMoneyRejected(
      moneyWith((rows) => {
        replaceRow(rows, 'money_receipts', LA_DIRECT_KEY, (row) => ({
          ...row,
          matched_by_name: false,
        }));
      }),
      'money_gate_01',
    );
  });

  it("a state row whose report link is off its scope's hosts is rejected by money_gate_01", async () => {
    await expectMoneyRejected(
      moneyWith((rows) => {
        replaceRow(rows, 'money_receipts', WA_DIRECT_KEY, (row) => ({
          ...row,
          source_url: 'https://elsewhere.example.test/',
        }));
      }),
      'money_gate_01',
    );
  });

  it("a lobbyists' total under five does not load", async () => {
    await expectMoneyRejected(
      moneyWith((rows) => {
        replaceRow(rows, 'money_person_cycles', personACycle2026(), (row) => ({
          ...row,
          form3l_lobbyist_count: 4,
        }));
      }),
      'schema_valid',
    );
  });

  it('a registrant id without its name does not load', async () => {
    await expectMoneyRejected(
      moneyWith((rows) => {
        replaceRow(rows, 'donor_entities', fec(FIXTURE_GIVER), (row) => ({
          ...row,
          lda_registrant_name: null,
        }));
      }),
      'schema_valid',
    );
  });
});

describe('the records bundle with a local body, tag-only labels and an earlier office', () => {
  it('the records bundle with a local body and an earlier office loads with every gate passed', async () => {
    const { result } = await loadRecords();
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(result.status).toBe('loaded');

    const bodies = await db.execute<{
      source_key: string;
      tier: string;
      stage: string;
      coverage: string;
      coverage_reason: string | null;
    }>(
      sql`select source_key, tier, stage, coverage, coverage_reason from record_bodies
          where retired_at is null order by source_key`,
      'objects',
    );
    expect(bodies).toEqual([
      {
        source_key: M16_LOCAL_BODY,
        tier: 'local',
        stage: 'listed',
        coverage: 'votes',
        coverage_reason: null,
      },
      {
        source_key: US_HOUSE,
        tier: 'congress',
        stage: 'directed',
        coverage: 'votes',
        coverage_reason: null,
      },
      {
        source_key: 'zz-house',
        tier: 'state',
        stage: 'off',
        coverage: 'no_vote_data',
        coverage_reason: ZZ_HOUSE_REASON,
      },
      {
        source_key: FIXTURE_SENATE,
        tier: 'state',
        stage: 'directed',
        coverage: 'votes',
        coverage_reason: null,
      },
    ]);

    const labels = await db.execute<{
      source_key: string;
      family_id: string | null;
      yes_means: string | null;
      clean: string | null;
      country: string | null;
      rubric_version: string | null;
      status: string;
    }>(
      sql`select source_key, family_id::text, yes_means, clean, country, rubric_version, status from measure_labels
          where method = 'tag_only' order by source_key`,
      'objects',
    );
    expect(labels.map((label) => label.source_key)).toEqual([
      localLabelKeyOf(101, world.issueId),
      localLabelKeyOf(102, world.issueId),
    ]);
    for (const label of labels) {
      expect(label).toMatchObject({
        family_id: null,
        yes_means: null,
        clean: null,
        country: null,
        rubric_version: null,
        status: 'tagged',
      });
    }

    const [member] = await db.execute<{
      is_current: boolean;
      first_day: string;
      last_day: string | null;
      complete: boolean;
    }>(
      sql`select m.is_current, m.first_day::text, m.last_day::text, m.complete
          from record_body_members m join record_bodies b on b.id = m.body_id
          where b.source_key = ${FIXTURE_SENATE} and m.person_id = ${world.personAId}::uuid`,
      'objects',
    );
    expect(member).toEqual({
      is_current: false,
      first_day: '2019-01-14',
      last_day: '2024-12-31',
      complete: true,
    });

    const [claim] = await db.execute<{
      kind: string;
      evidence: number;
      advances_for: number;
      advances_of: number;
      m_counted: number;
    }>(
      sql`select c.kind, c.advances_for, c.advances_of, c.m_counted,
                 (select count(*)::int from position_claim_evidence e where e.claim_id = c.id) as evidence
          from position_claims c where c.source_key = ${priorClaimKey(world)}`,
      'objects',
    );
    expect(claim).toMatchObject({
      kind: 'prior_office_votes',
      evidence: 3,
      m_counted: 3,
      advances_for: 2,
      advances_of: 3,
    });

    const local = await db.execute<{ source_key: string; contest: string; passed: boolean }>(
      sql`select source_key, contest, passed from roll_calls r
          where r.source_key like ${`${M16_LOCAL_BODY}:%`} order by source_key`,
      'objects',
    );
    expect(local).toEqual([
      { source_key: localRollCallKeyOf(201), contest: 'unanimous', passed: true },
      { source_key: localRollCallKeyOf(202), contest: 'contested', passed: true },
    ]);
  });

  it('a claim on the local body is rejected by records_gate_07', async () => {
    // Person A's counted House votes, claimed under the local body, with a complete member row there.
    const family = familyOf(world.issueId);
    const rows = recordsWith((r) => {
      const evidence = [1, 2, 3, 4, 5].map((n) =>
        voteEvidence(n, labelKeyOf(n, world.issueId, family), 'yes'),
      );
      const built = claimRow(r, {
        personKey: world.personA,
        bodyKey: US_HOUSE,
        issueId: world.issueId,
        familyId: family,
        evidence,
      });
      r.record_body_members.push({
        part: M16_LOCAL_BODY,
        row: {
          ...memberRow(US_HOUSE, world.personA),
          source_key: `${M16_LOCAL_BODY}|${world.personA}`,
          body_key: M16_LOCAL_BODY,
        },
      });
      r.position_claims.push({
        part: M16_LOCAL_BODY,
        row: {
          ...built,
          source_key: `${world.personA}|${M16_LOCAL_BODY}|${family}|votes`,
          body_key: M16_LOCAL_BODY,
        },
      });
    });
    // The load refuses it at the claim's key check, which reads a chamber's body key only, and
    // leaves every live table unchanged.
    await expectRecordsRejected(rows, 'schema_valid');
    // records_gate_07 refuses the same claim once it is staged.
    const bundleId = newId();
    try {
      const failing = await recordsGate07(await stageRecordsDirectly(db, bundleId, rows));
      expect(failing.passed).toBe(false);
      expect(failing.failures.map((failure) => failure.file)).toEqual(['position_claims']);
    } finally {
      await db.execute(
        sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
      );
    }
  });

  it('a local body at directed is rejected at schema_valid', async () => {
    await expectRecordsRejected(
      recordsWith((r) => {
        replaceRecordsRow(r, 'record_bodies', M16_LOCAL_BODY, (row) => ({
          ...row,
          stage: 'directed',
          audit_status: 'passed',
          audited_on: '2026-05-01',
          directed_on: '2026-05-02',
        }));
      }),
      'schema_valid',
    );
  });

  it('records_gate_07 refuses a local body at directed staged directly', async () => {
    const bundleId = newId();
    try {
      const good = await recordsGate07(
        await stageRecordsDirectly(db, bundleId, m16RecordsRows(world)),
      );
      expect(good.passed).toBe(true);
      const bad = recordsWith((r) => {
        replaceRecordsRow(r, 'record_bodies', M16_LOCAL_BODY, (row) => ({
          ...row,
          stage: 'directed',
          audit_status: 'passed',
          audited_on: '2026-05-01',
          directed_on: '2026-05-02',
        }));
      });
      const failing = await recordsGate07(await stageRecordsDirectly(db, bundleId, bad));
      expect(failing.passed).toBe(false);
      expect(failing.failures.map((failure) => failure.file)).toContain('record_bodies');
    } finally {
      await db.execute(
        sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
      );
    }
  });

  it('a tag_only label with a direction is rejected at schema_valid', async () => {
    await expectRecordsRejected(
      recordsWith((r) => {
        replaceRecordsRow(r, 'measure_labels', localLabelKeyOf(101, world.issueId), (row) => ({
          ...row,
          yes_means: 'advances',
        }));
      }),
      'schema_valid',
    );
  });

  it('a prior office claim whose numbers differ from its evidence is rejected by records_gate_02', async () => {
    await expectRecordsRejected(
      recordsWith((r) => {
        replaceRecordsRow(r, 'position_claims', priorClaimKey(world), (row) => ({
          ...row,
          advances: { for: 3, of: 3, passed: 3 },
          k_side: 3,
        }));
      }),
      'records_gate_02',
    );
  });
});
