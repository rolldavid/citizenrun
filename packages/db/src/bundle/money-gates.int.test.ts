import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GIFT_FIGURES_REVISION, ISSUE_IDS, TOTALS_CHECK_REVISION, newId } from '@citizenrun/shared';
import type { KindManifest, MoneyFileNameR7 } from '@citizenrun/shared/kinds';
import {
  comparisonKey,
  filerKey,
  labelChangeKey,
  moneyRowKey,
  moneyScopeKey,
} from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { fixtureEnqueue, getTestDb } from '../testing/index.ts';
import {
  FIXTURE_CAMPAIGN,
  FIXTURE_CANDIDATE,
  FIXTURE_CONDUIT,
  FIXTURE_GIVER,
  FIXTURE_CHECKED_AT,
  FIXTURE_PLATFORM,
  FIXTURE_STATE,
  MONEY_FIRST_REVISION,
  MONEY_GATE_CASES,
  STATE_BREAKING_VARIANTS,
  TOTALS_AGREE,
  TOTALS_CONFLICT,
  TOTALS_NO_SECOND_SOURCE,
  baseMoneyRows,
  buildMoneyFixture,
  campaignLink,
  closedCycleRows,
  committeeEntity,
  directReceipt,
  earmarkedReceipt,
  filerRow,
  personCycle,
  platformMoneyRows,
  platformPersonCycle,
  platformTotalOfFour,
  platformTotalOfGiver,
  replaceRow,
  stateDonorKey,
  stateMoneyRows,
  stateOptions,
  topicBundle,
  topicChecks,
  topicLink,
  totalsCheckRows,
  withChange,
  writeMoneyFixture,
} from './__fixtures__/money/build.ts';
import type { TopicRows } from './__fixtures__/money/build.ts';
import type { MoneyFixtureRows } from './__fixtures__/money/build.ts';
import {
  MONEY_LOAD_NOW,
  firstFailedGate,
  insertLoadingMoneyBundle,
  insertMoneyWorld,
  loadMoneyFixture,
  snapshotMoney,
  stagedCount,
} from './__fixtures__/money/world.ts';
import type { InsertedMoneyWorld, MoneyLoadInput } from './__fixtures__/money/world.ts';
import { loadMoneyBundle } from './load-money.ts';
import { MONEY_TOPICS_REVISION } from './load-money-stage.ts';
import {
  IDENTITY_NOT_CARRIED,
  moneyGate04,
  moneyGate05,
  moneyGate01,
  moneyGate06,
  moneyGate07,
  moneyGate09,
  moneyGate10,
  MONEY_GATE_ORDER,
} from './money-gates.ts';
import type { MoneyGateContext } from './money-gates.ts';
import { diskReader } from './reader.ts';

// TEST-money-bundle-gates (INV-70, INV-74, INV-78): one failing bundle per gate a money bundle can
// fail, each leaving every live money table as it was and no staged row behind; the topic files'
// gates at the topic revision, with the pipeline's money_gate_10 check carried unless a case says
// otherwise.

const fec = (id: string): string => `fec:${id}`;
const DIRECT_2026 = String(
  directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2026, 90000001).source_key,
);
const FIRST_ISSUE = ISSUE_IDS[0];
const SECOND_ISSUE = ISSUE_IDS[1];
const NEVER_LISTED = 'C99999903';

/** Topic lines live on the federal scope. */
function federalLive(rows: TopicRows): void {
  replaceRow(rows, 'money_scopes', 'federal', (row) => ({ ...row, topic_lines_live: true }));
}

/** Replaces the issue money list of `issueId`. */
function replaceList(
  rows: TopicRows,
  issueId: string,
  next: (row: Record<string, unknown>) => Record<string, unknown>,
): void {
  rows.issue_money_lists = rows.issue_money_lists.map((row) =>
    row.issue_id === issueId ? next(row) : row,
  );
}

let db: Db;
let dir: string;
let world: InsertedMoneyWorld;
let enqueue: Enqueue;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'money-gates-'));
  world = await insertMoneyWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

let minute = 0;
/** A fresh version for each bundle of a test. */
function nextVersion(): string {
  minute += 1;
  return `20260601T11${String(minute % 60).padStart(2, '0')}${String(Math.floor(minute / 60) % 60).padStart(2, '0')}Z-money`;
}

async function load(input: MoneyLoadInput, approved = false) {
  return loadMoneyFixture(
    db,
    dir,
    { ...input, options: { version: nextVersion(), ...input.options } },
    { enqueue, approved },
  );
}

/** Loads `rows` and expects a rejection by `gate`, with every live table unchanged and no staged row. */
async function expectRejected(input: MoneyLoadInput, gate: string): Promise<string | null> {
  const before = await snapshotMoney(db);
  const { bundleId, result } = await load(input);
  expect(result.status).toBe('rejected');
  expect(firstFailedGate(result)).toBe(gate);
  expect(await snapshotMoney(db)).toEqual(before);
  expect(await stagedCount(db, bundleId)).toBe(0);
  const [row] = await db.execute<{ status: string }>(
    sql`select status from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  expect(row?.status).toBe('rejected');
  return result.stats.gates.find((entry) => entry.name === gate)?.detail ?? null;
}

async function expectLoaded(rows: MoneyFixtureRows, approved = false): Promise<void> {
  const { bundleId, result } = await load({ rows }, approved);
  expect(firstFailedGate(result)).toBeNull();
  expect(result.status).toBe('loaded');
  expect(await stagedCount(db, bundleId)).toBe(0);
}

describe('loadMoneyBundle gates', () => {
  it('the base bundle loads', async () => {
    const { result } = await load({ rows: baseMoneyRows(world) });
    expect(result.status).toBe('loaded');
    const names = result.stats.gates.map((gate) => gate.name);
    expect(names).toEqual([
      'schema_compatible',
      'pipeline_checks',
      'checksums',
      'schema_valid',
      'references',
      ...MONEY_GATE_ORDER,
    ]);
    expect(result.stats.gates.every((gate) => gate.passed)).toBe(true);
    expect(result.stats.gates.find((gate) => gate.name === 'money_gate_10')?.detail).toBe(
      'no entity_topic_links file at revision 6',
    );
    expect(names).not.toContain('money_gate_08');
  });

  describe('every gate case fails as stated', () => {
    for (const gateCase of MONEY_GATE_CASES) {
      it(gateCase.gate, async () => {
        if (gateCase.preload !== undefined) {
          await expectLoaded(gateCase.preload(world));
        }
        const before = await snapshotMoney(db);
        const { bundleId, result } = await load(gateCase.build(world));
        expect(result.status).toBe(gateCase.outcome);
        if (gateCase.outcome === 'held') {
          expect(result.stats.holds).toContain(`${gateCase.gate}:federal:2024`);
          expect(firstFailedGate(result)).toBeNull();
        } else {
          expect(firstFailedGate(result)).toBe(gateCase.gate);
        }
        expect(await snapshotMoney(db)).toEqual(before);
        expect(await stagedCount(db, bundleId)).toBe(0);
      });
    }
  });

  describe('schema_valid', () => {
    it('names an unknown key by file and line, never its value', async () => {
      const detail = await expectRejected(
        {
          rows: withChange(world, (rows) => {
            replaceRow(rows, 'money_receipts', DIRECT_2026, (row) => ({
              ...row,
              memo_text: 'FIXTURE MEMO 4471',
            }));
          }),
        },
        'schema_valid',
      );
      expect(detail).toContain('money_receipts:1');
      expect(detail).not.toContain('FIXTURE MEMO');
      expect(detail).not.toContain('4471');
    });

    it('rejects a receipt whose key does not match its fields', async () => {
      await expectRejected(
        {
          rows: withChange(world, (rows) => {
            replaceRow(rows, 'money_receipts', DIRECT_2026, (row) => ({
              ...row,
              recipient_committee_id: 'C99999812',
            }));
          }),
        },
        'schema_valid',
      );
    });

    it('rejects a manifest of kind records', async () => {
      const detail = await expectRejected(
        { rows: baseMoneyRows(world), options: { kind: 'records' } },
        'schema_valid',
      );
      expect(detail).toBe('manifest kind');
    });

    it('rejects a revision 6 manifest listing entity_topic_links', async () => {
      const fx = buildMoneyFixture(baseMoneyRows(world), {
        version: nextVersion(),
        schemaRevision: MONEY_FIRST_REVISION,
      });
      const extra = fx.manifest.files.find((file) => file.name === 'label_changes');
      if (extra === undefined) {
        throw new Error('no label_changes entry');
      }
      const manifest: KindManifest = {
        ...fx.manifest,
        files: [...fx.manifest.files, { ...extra, name: 'entity_topic_links' }],
      };
      const path = await writeMoneyFixture({ ...fx, manifest }, dir);
      const bundleId = await insertLoadingMoneyBundle(db, fx.version);
      const before = await snapshotMoney(db);
      const result = await loadMoneyBundle(db, diskReader(path), path, {
        bundleId,
        approved: false,
        now: MONEY_LOAD_NOW,
        enqueue,
      });
      expect(result.status).toBe('rejected');
      expect(firstFailedGate(result)).toBe('schema_valid');
      expect(result.stats.gates.at(-1)?.detail).toBe('entity_topic_links');
      expect(await snapshotMoney(db)).toEqual(before);
    });

    it('rejects a money label change of a measure label', async () => {
      const measureKey = 'fixture:measure:one';
      const detail = await expectRejected(
        topicBundle(world, (rows) => {
          rows.label_changes.push({
            source_key: labelChangeKey({
              subjectType: 'measure_label',
              subjectKey: measureKey,
              changedOn: '2026-05-01',
              n: 1,
            }),
            subject_type: 'measure_label',
            subject_key: measureKey,
            measure_key: measureKey,
            entity_key: null,
            issue_id: FIRST_ISSUE,
            old_value: null,
            new_value: {
              issue_id: FIRST_ISSUE,
              family: null,
              yes_means: null,
              clean: null,
              status: 'tagged',
            },
            reason: 'owner_review',
            report_id: null,
            changed_on: '2026-05-01',
          });
        }),
        'schema_valid',
      );
      expect(detail).toBe('1 failing rows: label_changes:2');
    });

    it('rejects a topic link whose key is not the entity key and the issue id', async () => {
      const detail = await expectRejected(
        topicBundle(world, (rows) => {
          rows.entity_topic_links = rows.entity_topic_links.map((row) => ({
            ...row,
            source_key: `${FIRST_ISSUE}|${fec(FIXTURE_GIVER)}`,
          }));
        }),
        'schema_valid',
      );
      expect(detail).toBe('1 failing rows: entity_topic_links:1');
    });
  });

  describe('references', () => {
    it('rejects a topic link naming an entity the bundle does not carry', async () => {
      const detail = await expectRejected(
        topicBundle(world, (rows) => {
          rows.entity_topic_links.push(topicLink(fec('C99999999'), SECOND_ISSUE));
        }),
        'references',
      );
      expect(detail).toBe('1 failing rows: entity_topic_links=1 | entity_topic_links:2');
    });

    it('rejects a label change that gives a label to an entity the bundle does not carry', async () => {
      const detail = await expectRejected(
        topicBundle(world, (rows) => {
          rows.label_changes.push({
            source_key: labelChangeKey({
              subjectType: 'entity_display_name',
              subjectKey: fec('C99999999'),
              changedOn: '2026-05-01',
              n: 1,
            }),
            subject_type: 'entity_display_name',
            subject_key: fec('C99999999'),
            measure_key: null,
            entity_key: fec('C99999999'),
            issue_id: null,
            old_value: null,
            new_value: { display_name: 'Fixture Name' },
            reason: 'owner_review',
            report_id: null,
            changed_on: '2026-05-01',
          });
        }),
        'references',
      );
      expect(detail).toBe('1 failing rows: label_changes=1 | label_changes:2');
    });

    it('rejects an issue money list of an issue that does not exist', async () => {
      const detail = await expectRejected(
        topicBundle(world, (rows) => {
          rows.issue_money_lists.push({
            ...rows.issue_money_lists[0],
            source_key: 'not-an-issue',
            issue_id: 'not-an-issue',
          });
        }),
        'references',
      );
      expect(detail).toBe(
        `1 failing rows: issue_money_lists=1 | issue_money_lists:${String(ISSUE_IDS.length + 1)}`,
      );
    });

    it('rejects a link to a person no row has', async () => {
      const missing = 'fixture:people:missing';
      const detail = await expectRejected(
        {
          rows: withChange(world, (rows) => {
            rows.finance_filer_links.push(campaignLink(missing, 'C99999813', 2026));
          }),
        },
        'references',
      );
      expect(detail).toContain('finance_filer_links=1 | federal/fixture=1');
      expect(detail).not.toContain(missing);
    });

    it('rejects two person cycles that resolve to one person', async () => {
      await db.execute(
        sql`update people set merged_into = ${world.personBId}::uuid where id = ${world.personAId}::uuid`,
      );
      await expectRejected(
        {
          rows: withChange(world, (rows) => {
            rows.money_person_cycles.push(personCycle(world.personB, 2026));
          }),
        },
        'references',
      );
    });
  });

  describe('money_gate_01', () => {
    it('rejects a source_url off the FEC hosts', async () => {
      await expectRejected(
        {
          rows: withChange(world, (rows) => {
            replaceRow(rows, 'money_receipts', DIRECT_2026, (row) => ({
              ...row,
              source_url: 'https://example.test/fixture',
            }));
          }),
        },
        'money_gate_01',
      );
    });

    it('rejects a file number with no filing row', async () => {
      await expectRejected(
        {
          rows: withChange(world, (rows) => {
            replaceRow(rows, 'money_receipts', DIRECT_2026, (row) => ({
              ...row,
              source_files: [90000099],
            }));
          }),
        },
        'money_gate_01',
      );
    });

    it('rejects a receipt whose giver has no filer for its cycle', async () => {
      await expectRejected(
        {
          rows: withChange(world, (rows) => {
            rows.money_filers = rows.money_filers.filter(
              (row) => row.source_key !== filerKey(fec(FIXTURE_GIVER), 2026),
            );
          }),
        },
        'money_gate_01',
      );
    });
  });

  describe('money_gate_03', () => {
    const rawFiling = (rowsCents: number) => ({
      file_number: 90000011,
      form: 'F3X',
      coverage_from: '2026-01-01',
      coverage_through: '2026-03-31',
      amends: null,
      line23_cents: 600_000,
      rows_cents: rowsCents,
      rows: 12,
      own_cents: 0,
      earmark_cents: rowsCents,
    });
    const conduit = filerKey(fec(FIXTURE_CONDUIT), 2026);
    const giver = filerKey(fec(FIXTURE_GIVER), 2026);

    it('passes a raw filing within its recorded tolerance', async () => {
      await expectLoaded(
        withChange(world, (rows) => {
          replaceRow(rows, 'money_filers', conduit, (row) => ({
            ...row,
            raw_filings: [rawFiling(599_999)],
            tolerance_bp: 10,
          }));
        }),
      );
    });

    it('applies the same line 23 tolerance to a net void as a positive disbursement', async () => {
      const signed = (amount: number, tolerance: number | null) =>
        withChange(world, (rows) => {
          replaceRow(rows, 'money_filers', conduit, (row) => ({
            ...row,
            raw_filings: [{ ...rawFiling(amount), line23_cents: -600_000 }],
            tolerance_bp: tolerance,
          }));
        });
      await expectLoaded(signed(-600_000, null));
      await expectLoaded(signed(-599_400, 10));
      await expectRejected({ rows: signed(-599_399, 10) }, 'money_gate_03');
      await expectRejected({ rows: signed(-599_999, null) }, 'money_gate_03');
    });

    it('rejects a complete filer more than 0.1% from its summary and passes the boundary', async () => {
      await expectRejected(
        {
          rows: withChange(world, (rows) => {
            replaceRow(rows, 'money_filers', giver, (row) => ({
              ...row,
              line23_itemised_cents: 1_001_001,
            }));
          }),
        },
        'money_gate_03',
      );
      await expectLoaded(
        withChange(world, (rows) => {
          replaceRow(rows, 'money_filers', giver, (row) => ({
            ...row,
            line23_itemised_cents: 1_001_000,
          }));
        }),
      );
    });
  });

  describe('money_gate_05', () => {
    function withNotice(periodicThrough: string) {
      return withChange(world, (rows) => {
        replaceRow(rows, 'money_filers', filerKey(fec(FIXTURE_GIVER), 2026), (row) => ({
          ...row,
          spend_status: 'complete',
          ie_summary_cents: 10_000,
          ie_itemised_cents: 10_000,
          ie_summary_through: '2026-03-31',
          ie_periodic_through: periodicThrough,
        }));
        rows.money_receipts.push({
          ...directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2026, 90000001),
          source_key: moneyRowKey({
            form: 'federal_spending',
            cycle: 2026,
            candidateId: FIXTURE_CANDIDATE,
            committeeId: FIXTURE_GIVER,
            channel: 'ie_support',
            election: 'general',
          }),
          channel: 'ie_support',
          election: 'general',
          election_year: 2026,
          recipient_committee_id: null,
          recipient_kind: null,
          candidate_id: FIXTURE_CANDIDATE,
          amount_net_cents: 10_000,
          gross_cents: 10_000,
          count: null,
          count_kind: 'none',
          notice_cents: 10_000,
          notices_from: '2026-03-31',
        });
      });
    }

    it('rejects a notice dated within the periodic reports and passes one after them', async () => {
      await expectRejected({ rows: withNotice('2026-03-31') }, 'money_gate_05');
      await expectLoaded(withNotice('2026-03-30'));
    });
  });

  describe('money_gate_12', () => {
    it('rejects a covered cycle with no campaign link', async () => {
      await expectRejected(
        {
          rows: withChange(world, (rows) => {
            rows.money_person_cycles.push(personCycle(world.personB, 2026));
          }),
        },
        'money_gate_12',
      );
    });

    it('rejects a race covered for one candidate and not another', async () => {
      await expectRejected(
        {
          rows: withChange(world, (rows) => {
            rows.money_person_cycles.push(
              personCycle(world.personB, 2026, {
                election_key: world.electionKey,
                coverage: 'no_committee_link',
                linked_committees: [],
                candidate_ids: [],
              }),
            );
          }),
        },
        'money_gate_12',
      );
    });

    it('a candidate with a known reason for no report holds no race back', async () => {
      const { result } = await load({
        rows: withChange(world, (rows) => {
          rows.money_person_cycles.push(
            personCycle(world.personB, 2026, {
              election_key: world.electionKey,
              coverage: 'no_report',
              no_report_reason: 'office_exempt',
              no_report_url: 'https://fixture.example.test/law/1',
              linked_committees: [],
              candidate_ids: [],
            }),
          );
        }),
        options: { schemaRevision: GIFT_FIGURES_REVISION },
      });
      expect(firstFailedGate(result)).toBeNull();
    });
  });

  describe('money_gate_13', () => {
    const recipients = [
      'C99999812',
      'C99999813',
      'C99999814',
      'C99999815',
      'C99999816',
      'C99999817',
      'C99999818',
      'C99999819',
      'C99999820',
    ];
    function tenCampaigns(median: number) {
      return withChange(world, (rows) => {
        recipients.forEach((recipient, i) => {
          const amount = (i + 1) * 100_000;
          rows.finance_filer_links.push(campaignLink(world.personA, recipient, 2026));
          rows.money_receipts.push(
            earmarkedReceipt({
              source_key: moneyRowKey({
                form: 'federal_contribution',
                cycle: 2026,
                recipientCommitteeId: recipient,
                committeeId: FIXTURE_CONDUIT,
                channel: 'earmarked_through',
                jfcCommitteeId: null,
              }),
              recipient_committee_id: recipient,
              amount_net_cents: amount,
              gross_cents: amount,
            }),
          );
        });
        replaceRow(
          rows,
          'money_comparisons',
          comparisonKey({
            entityKey: fec(FIXTURE_CONDUIT),
            cycle: 2026,
            channel: 'earmarked_through',
            campaignGroup: 'house',
          }),
          (row) => ({ ...row, campaigns_count: 10, median_cents: median }),
        );
      });
    }

    it('rejects a median stated wrongly by one cent and loads the right one', async () => {
      // The ten amounts: 100,000 to 900,000 by 100,000, and the base row's 600,000.
      await expectRejected({ rows: tenCampaigns(550_001) }, 'money_gate_13');
      await expectLoaded(tenCampaigns(550_000));
    });
  });

  describe('money_gate_14', () => {
    it('loads a held drop when approved', async () => {
      await expectLoaded(closedCycleRows(world, 19));
      await expectLoaded(closedCycleRows(world, 17), true);
    });

    it('loads 19 of 20 rows of a closed cycle', async () => {
      await expectLoaded(closedCycleRows(world, 19));
      await expectLoaded(closedCycleRows(world, 18));
    });

    it('never holds a drop in the current cycle', async () => {
      const many = withChange(world, (rows) => {
        for (let n = 0; n < 19; n += 1) {
          const recipient = `C999998${String(20 + n)}`;
          rows.finance_filer_links.push(campaignLink(world.personA, recipient, 2026));
          rows.money_receipts.push(directReceipt(FIXTURE_GIVER, recipient, 2026, 90000001));
        }
      });
      await expectLoaded(many);
      await expectLoaded(baseMoneyRows(world));
    });
  });

  describe('the topic files', () => {
    it('an r7 bundle with topic files loads', async () => {
      const { bundleId, result } = await load(topicBundle(world, federalLive));
      expect(firstFailedGate(result)).toBeNull();
      expect(result.status).toBe('loaded');
      for (const gate of ['money_gate_10', 'money_gate_11']) {
        expect(result.stats.gates.find((entry) => entry.name === gate)).toEqual({
          name: gate,
          passed: true,
          detail: null,
        });
      }
      expect(await stagedCount(db, bundleId)).toBe(0);
    });

    it('money_gate_10 passes without the file', async () => {
      const gate10 = (result: { stats: { gates: { name: string; detail: string | null }[] } }) =>
        result.stats.gates.find((entry) => entry.name === 'money_gate_10')?.detail;
      const before = await load({ rows: baseMoneyRows(world) });
      expect(before.result.status).toBe('loaded');
      expect(gate10(before.result)).toBe('no entity_topic_links file at revision 6');
      const after = await load({
        rows: baseMoneyRows(world),
        options: { schemaRevision: MONEY_TOPICS_REVISION },
      });
      expect(after.result.status).toBe('loaded');
      expect(gate10(after.result)).toBe('no entity_topic_links file');
    });

    it('money_gate_10: a listed name link with no money_gate_10 check in the manifest', async () => {
      const { rows } = topicBundle(world);
      const detail = await expectRejected(
        { rows, options: { schemaRevision: MONEY_TOPICS_REVISION } },
        'money_gate_10',
      );
      expect(detail).toBe(IDENTITY_NOT_CARRIED);
    });

    const neverListed: readonly [string, Record<string, unknown>][] = [
      ['a party committee', { fec_committee_type: 'Y' }],
      ['a candidate committee', { fec_committee_type: 'H' }],
      ['a leadership PAC', { fec_designation: 'D' }],
      ['a platform', { is_platform: true, platform_basis: 'recipient_count' }],
    ];
    for (const [label, overrides] of neverListed) {
      it(`money_gate_10: a listed link of ${label}`, async () => {
        const detail = await expectRejected(
          topicBundle(world, (rows) => {
            rows.donor_entities.push(
              committeeEntity(NEVER_LISTED, 'FIXTURE NEVER LISTED', overrides),
            );
            rows.entity_topic_links.push(topicLink(fec(NEVER_LISTED), SECOND_ISSUE));
          }),
          'money_gate_10',
        );
        expect(detail).toBe('1 failing rows: entity_topic_links:2');
      });
    }

    it('money_gate_10: a withdrawn link of a party committee passes', async () => {
      const { bundleId, result } = await load(
        topicBundle(world, (rows) => {
          rows.donor_entities.push(
            committeeEntity(NEVER_LISTED, 'FIXTURE PARTY', { fec_committee_type: 'Y' }),
          );
          rows.entity_topic_links.push(
            topicLink(fec(NEVER_LISTED), SECOND_ISSUE, { status: 'withdrawn' }),
          );
        }),
      );
      expect(firstFailedGate(result)).toBeNull();
      expect(result.status).toBe('loaded');
      expect(await stagedCount(db, bundleId)).toBe(0);
    });

    it('money_gate_11: one issue has a queued committee', async () => {
      await expectRejected(
        topicBundle(world, (rows) => {
          federalLive(rows);
          replaceList(rows, SECOND_ISSUE, (row) => ({ ...row, queued_count: 1 }));
        }),
        'money_gate_11',
      );
    });

    it('money_gate_11: 18 of the 19 issues have a list', async () => {
      expect(ISSUE_IDS).toHaveLength(19);
      await expectRejected(
        topicBundle(world, (rows) => {
          federalLive(rows);
          rows.issue_money_lists = rows.issue_money_lists.slice(0, -1);
        }),
        'money_gate_11',
      );
    });

    it('money_gate_11: one list is not approved', async () => {
      await expectRejected(
        topicBundle(world, (rows) => {
          federalLive(rows);
          replaceList(rows, SECOND_ISSUE, (row) => ({ ...row, approved_on: null }));
        }),
        'money_gate_11',
      );
    });

    it('money_gate_11: a state scope live while the federal scope is not', async () => {
      const detail = await expectRejected(
        topicBundle(world, (rows) => {
          rows.money_scopes.push({
            source_key: moneyScopeKey('ZZ'),
            scope: 'ZZ',
            topic_lines_live: true,
            topics_matched_on: '2026-11-01',
            cycles: [2026],
            current_cycle: 2026,
            through: '2026-05-31',
            periods: [
              { cycle: 2026, summary_through: '2026-03-31', spending_through: '2026-05-31' },
            ],
            window_rule: 'latest_campaign',
            rule_m: null,
            official_hosts: ['fixture.example.test'],
            totals_as_filed: false,
            state_site_url: 'https://fixture.example.test/finance',
            checked_at: FIXTURE_CHECKED_AT,
          });
        }),
        'money_gate_11',
      );
      expect(detail).toBe('1 failing rows: money_scopes:2');
    });

    it('money_gate_12 with topic lines live', async () => {
      await expectRejected(
        topicBundle(world, (rows) => {
          federalLive(rows);
          rows.money_person_cycles.push(
            personCycle(world.personB, 2026, {
              election_key: world.electionKey,
              coverage: 'no_committee_link',
              linked_committees: [],
              candidate_ids: [],
            }),
          );
        }),
        'money_gate_12',
      );
    });
  });

  it('the gate cases name every gate a bundle can fail', () => {
    expect(MONEY_GATE_CASES.map((gateCase) => gateCase.gate)).toEqual([
      'schema_compatible',
      'pipeline_checks',
      'checksums',
      'schema_valid',
      'references',
      'money_gate_01',
      'money_gate_02',
      'money_gate_03',
      'money_gate_04',
      'money_gate_05',
      'money_gate_07',
      'money_gate_09',
      'money_gate_10',
      'money_gate_11',
      'money_gate_12',
      'money_gate_13',
      'money_gate_14',
      'personal_data',
    ]);
  });
});

describe('state rows', () => {
  it('the state variant loads with every gate passing', async () => {
    const { bundleId, result } = await load({
      rows: stateMoneyRows(world),
      options: stateOptions(),
    });
    expect(firstFailedGate(result)).toBeNull();
    expect(result.status).toBe('loaded');
    expect(result.stats.gates.every((gate) => gate.passed)).toBe(true);
    expect(await stagedCount(db, bundleId)).toBe(0);
    const [live] = await db.execute<{ rows: number; filers: number; filings: number }>(
      sql`select
            (select count(*)::int from money_receipts
             where scope = ${FIXTURE_STATE} and source_files is null and filer_status = 'complete') as rows,
            (select count(*)::int from money_filers f join donor_entities e on e.id = f.entity_id
             where e.source_key = ${stateDonorKey(FIXTURE_STATE)}) as filers,
            (select count(*)::int from money_filings) as filings`,
      'objects',
    );
    // Both state rows, no filer row of the state donor, and only the federal rows' three filings.
    expect(live).toEqual({ rows: 2, filers: 0, filings: 3 });
  });

  it('the LA variant, linked by name match, loads with every gate passing', async () => {
    const { result } = await load({
      rows: stateMoneyRows(world, { scope: 'LA' }),
      options: stateOptions('LA'),
    });
    expect(firstFailedGate(result)).toBeNull();
    expect(result.status).toBe('loaded');
  });

  it('a state row with source_files set fails money_gate_01', async () => {
    // The row schema refuses it first, so a bundle carrying it stops at schema_valid; the gate is
    // proved on the rows staged directly.
    const variant = STATE_BREAKING_VARIANTS.sourceFilesSet;
    const detail = await expectRejected(
      { rows: variant.build(world), options: stateOptions() },
      'schema_valid',
    );
    expect(detail).toMatch(/^1 failing rows: money_receipts:\d+$/);
    const bundleId = newId();
    await stageRows(db, bundleId, variant.build(world));
    try {
      const failing = await moneyGate01(gateContext(db, bundleId));
      expect(failing.passed).toBe(false);
      expect(failing.failures).toHaveLength(1);
      await stageRows(db, bundleId, stateMoneyRows(world));
      expect((await moneyGate01(gateContext(db, bundleId))).passed).toBe(true);
    } finally {
      await unstage(db, bundleId);
    }
  });

  it('a state row whose state filer has no staged link of its cycle fails money_gate_01', async () => {
    await expectRejected(
      { rows: STATE_BREAKING_VARIANTS.noLinkOfCycle.build(world), options: stateOptions() },
      'money_gate_01',
    );
  });

  it("a state row whose source_url host is not in its scope's official_hosts fails money_gate_01", async () => {
    const detail = await expectRejected(
      { rows: STATE_BREAKING_VARIANTS.offHost.build(world), options: stateOptions() },
      'money_gate_01',
    );
    expect(detail).not.toContain('elsewhere');
  });

  it('a name_match link (the LA variant) whose row has matched_by_name false fails money_gate_01, and a state_rule link whose LA row has it true fails too', async () => {
    await expectRejected(
      {
        rows: STATE_BREAKING_VARIANTS.nameMatchNotFlagged.build(world),
        options: stateOptions('LA'),
      },
      'money_gate_01',
    );
    await expectRejected(
      { rows: STATE_BREAKING_VARIANTS.stateRuleFlagged.build(world), options: stateOptions('LA') },
      'money_gate_01',
    );
  });

  it('a state row with filer_status partial fails money_gate_02', async () => {
    await expectRejected(
      { rows: STATE_BREAKING_VARIANTS.partialStatus.build(world), options: stateOptions() },
      'money_gate_02',
    );
  });

  it('a direct row with no staged filer still fails money_gate_01', async () => {
    const rows = stateMoneyRows(world);
    rows.money_filers = rows.money_filers.filter(
      (row) => row.source_key !== filerKey(fec(FIXTURE_GIVER), 2026),
    );
    const detail = await expectRejected({ rows, options: stateOptions() }, 'money_gate_01');
    expect(detail).toBe('1 failing rows: money_receipts:1');
  });
});

describe('platform totals', () => {
  const amountsOf = (detail: string | null): void => {
    expect(detail).not.toContain('250000');
    expect(detail).not.toContain('250,000');
    expect(detail).not.toContain('2,500');
  };

  it('a federal person cycle with one platform total of six contributions on a staged platform loads with every gate passing', async () => {
    const { result } = await load({ rows: platformMoneyRows(world) });
    expect(firstFailedGate(result)).toBeNull();
    expect(result.status).toBe('loaded');
    const [row] = await db.execute<{ totals: unknown }>(
      sql`select platform_totals as totals from money_person_cycles
          where person_id = ${world.personAId}::uuid and cycle = 2026`,
      'objects',
    );
    expect(row?.totals).toEqual([
      { entity_key: fec(FIXTURE_PLATFORM), amount_cents: 250_000, contribution_count: 6 },
    ]);
  });

  it('a platform total resting on four contributions fails money_gate_07', async () => {
    const bundleId = newId();
    const bad = platformPersonCycle(world, platformTotalOfFour());
    try {
      await stageRows(db, bundleId, { money_person_cycles: [bad] });
      const failing = await moneyGate07(gateContext(db, bundleId));
      expect(failing.passed).toBe(false);
      expect(failing.failures).toEqual([{ file: 'money_person_cycles', line: 1 }]);
      expect(failing.detail).toBe(
        `1 failing rows: money_person_cycles:1 [${String(bad.source_key)} ${fec(FIXTURE_PLATFORM)}]`,
      );
      amountsOf(failing.detail);
      await stageRows(db, bundleId, { money_person_cycles: [platformPersonCycle(world)] });
      expect(await moneyGate07(gateContext(db, bundleId))).toEqual({
        name: 'money_gate_07',
        passed: true,
        detail: null,
        failures: [],
      });
    } finally {
      await unstage(db, bundleId);
    }
    const detail = await expectRejected(
      { rows: platformMoneyRows(world, platformTotalOfFour()) },
      'schema_valid',
    );
    expect(detail).toMatch(/^1 failing rows: money_person_cycles:\d+$/);
  });

  it('a platform total whose entity is not a platform fails money_gate_09', async () => {
    const rows = platformMoneyRows(world, platformTotalOfGiver());
    const cycleKey = String(platformPersonCycle(world).source_key);
    const line = rows.money_person_cycles.findIndex((row) => row.source_key === cycleKey) + 1;
    const detail = await expectRejected({ rows }, 'money_gate_09');
    expect(detail).toBe(
      `1 failing rows: money_person_cycles:${String(line)} [${cycleKey} ${fec(FIXTURE_GIVER)}]`,
    );
    amountsOf(detail);
  });

  it('a platform total whose entity is not staged at all fails money_gate_09', async () => {
    const bundleId = newId();
    try {
      await stageRows(db, bundleId, {
        money_person_cycles: [platformPersonCycle(world)],
        donor_entities: [],
      });
      const failing = await moneyGate09(gateContext(db, bundleId));
      expect(failing.passed).toBe(false);
      expect(failing.failures).toEqual([{ file: 'money_person_cycles', line: 1 }]);
    } finally {
      await unstage(db, bundleId);
    }
  });

  it('a receipt whose entity is a platform still fails money_gate_09', async () => {
    const detail = await expectRejected(
      {
        rows: withChange(world, (rows) => {
          replaceRow(rows, 'donor_entities', fec(FIXTURE_GIVER), (row) => ({
            ...row,
            is_platform: true,
            platform_basis: 'recipient_count',
          }));
        }),
      },
      'money_gate_09',
    );
    expect(detail).toBe('2 failing rows: money_receipts:1, money_receipts:2');
  });
});

/** A gate context over the rows staged under `bundleId`. */
function gateContext(database: Db, bundleId: string): MoneyGateContext {
  return {
    db: database,
    bundleId,
    manifest: buildMoneyFixture({}).manifest,
    now: MONEY_LOAD_NOW,
    persons: new Map(),
  };
}

/** Stages every file of `rows` under `bundleId` straight into staging, replacing what it held. */
async function stageRows(database: Db, bundleId: string, rows: MoneyFixtureRows): Promise<void> {
  await unstage(database, bundleId);
  for (const [file, fileRows] of Object.entries(rows)) {
    for (const [index, row] of fileRows.entries()) {
      await database.execute(
        sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
            values (${bundleId}::uuid, 'money', ${file}, '', ${index + 1}, null, ${String(row.source_key)},
                    ${JSON.stringify(row)}::jsonb)`,
      );
    }
  }
}

async function unstage(database: Db, bundleId: string): Promise<void> {
  await database.execute(
    sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
  );
}

describe('gate rules the row schemas also enforce, on rows staged directly', () => {
  const bundleId = newId();

  function context(manifest: KindManifest = buildMoneyFixture({}).manifest): MoneyGateContext {
    return {
      db,
      bundleId,
      manifest,
      now: MONEY_LOAD_NOW,
      persons: new Map(),
    };
  }

  async function stage(file: MoneyFileNameR7, rows: Record<string, unknown>[]): Promise<void> {
    await db.execute(
      sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    );
    for (const [index, row] of rows.entries()) {
      await db.execute(
        sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
            values (${bundleId}::uuid, 'money', ${file}, '', ${index + 1}, null, ${String(row.source_key)},
                    ${JSON.stringify(row)}::jsonb)`,
      );
    }
  }

  afterEach(async () => {
    await db.execute(
      sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`,
    );
  });

  async function expectGate(
    gate: (
      c: MoneyGateContext,
    ) => Promise<{ passed: boolean; failures: readonly { line: number }[] }>,
    file: MoneyFileNameR7,
    bad: Record<string, unknown>,
    good: Record<string, unknown>,
  ): Promise<void> {
    await stage(file, [good, bad]);
    const failing = await gate(context());
    expect(failing.passed).toBe(false);
    expect(failing.failures.map((failure) => failure.line)).toEqual([2]);
    await stage(file, [good]);
    expect((await gate(context())).passed).toBe(true);
  }

  it('money_gate_04: an earmarked row not built from a raw filing', async () => {
    await expectGate(
      moneyGate04,
      'money_receipts',
      earmarkedReceipt({ built_from: 'bulk_pas2' }),
      earmarkedReceipt(),
    );
  });

  it('money_gate_05: a single expenditure over $50 million', async () => {
    const base = directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2026, 90000001);
    await expectGate(
      moneyGate05,
      'money_receipts',
      {
        ...directReceipt(FIXTURE_GIVER, 'C99999813', 2026, 90000001),
        max_single_cents: 5_000_000_001,
      },
      { ...base, max_single_cents: 5_000_000_000 },
    );
  });

  it('money_gate_06: a net that is not its parts, and a refund with no source', async () => {
    const base = directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2026, 90000001);
    await expectGate(moneyGate06, 'money_receipts', { ...base, amount_net_cents: 499_999 }, base);
    await expectGate(
      moneyGate06,
      'money_receipts',
      { ...base, amount_net_cents: 400_000, refunds_cents: 100_000, refund_source: null },
      {
        ...base,
        amount_net_cents: 400_000,
        refunds_cents: 100_000,
        refund_source: 'recipient_22z',
      },
    );
  });

  it('money_gate_10: a listed own_statement link with no saved copy, and a listed link with no review date', async () => {
    const manifest = buildMoneyFixture(
      { entity_topic_links: [] },
      { schemaRevision: MONEY_TOPICS_REVISION, checks: topicChecks() },
    ).manifest;
    const gate = (c: MoneyGateContext) => moneyGate10({ ...c, manifest });
    const quoted = topicLink(fec(FIXTURE_GIVER), FIRST_ISSUE, {
      basis: 'own_statement',
      term: null,
      quote: 'FIXTURE states a purpose.',
      quote_url: 'https://fixture.example.test/about',
      quote_read_on: '2026-10-01',
      saved_copy_sha256: 'a'.repeat(64),
    });
    await expectGate(gate, 'entity_topic_links', { ...quoted, saved_copy_sha256: null }, quoted);
    const named = topicLink(fec(FIXTURE_GIVER), FIRST_ISSUE);
    await expectGate(gate, 'entity_topic_links', { ...named, reviewed_on: null }, named);
  });

  it('money_gate_07: counts of individuals under five', async () => {
    await expectGate(
      moneyGate07,
      'money_receipts',
      earmarkedReceipt({ count: 4 }),
      earmarkedReceipt({ count: 5 }),
    );
    await expectGate(
      moneyGate07,
      'money_person_cycles',
      personCycle('fixture:people:direct', 2026, {
        form3l_lobbyist_count: 4,
        form3l_lobbyist_cents: 1,
      }),
      personCycle('fixture:people:direct', 2026, {
        form3l_lobbyist_count: 5,
        form3l_lobbyist_cents: 1,
      }),
    );
    await expectGate(
      moneyGate07,
      'money_filers',
      filerRow(FIXTURE_GIVER, 2026, {
        receipts_individuals_cents: 1,
        receipts_individual_contributors: null,
      }),
      filerRow(FIXTURE_GIVER, 2026, {
        receipts_individuals_cents: 1,
        receipts_individual_contributors: 5,
      }),
    );
    await expectGate(
      moneyGate07,
      'money_filers',
      filerRow(FIXTURE_GIVER, 2026, { receipts_individual_contributors: 4 }),
      filerRow(FIXTURE_GIVER, 2026, { receipts_individual_contributors: 5 }),
    );
  });

  it('money_gate_07: gift figures of fewer than five donors, or not all set', async () => {
    const gifts = {
      gift_donor_count: 5,
      gift_count: 5,
      gift_cents: 250_000,
      gift_median_cents: 25_000,
      gift_through: '2026-03-31',
    };
    const good = personCycle('fixture:people:direct', 2026, gifts);
    for (const bad of [
      { gift_donor_count: 1 },
      { gift_donor_count: 4, gift_count: 900 },
      { gift_donor_count: 6 },
      { gift_cents: 0 },
      { gift_median_cents: 0 },
      { gift_donor_count: null },
      { gift_through: null },
    ]) {
      await expectGate(moneyGate07, 'money_person_cycles', { ...good, ...bad }, good);
    }
  });

  it('money_gate_07: place shares of too few gifts or people, the gifts without a state included', async () => {
    const place = {
      place_base_cents: 900_000,
      home_state_cents: 500_000,
      home_district_cents: 200_000,
      district_unsure_cents: 0,
      place_gift_count: 100,
      place_min_donors: 5,
    };
    const good = personCycle('fixture:people:direct', 2026, {
      gift_donor_count: 60,
      gift_count: 105,
      gift_cents: 905_000,
      gift_median_cents: 5_000,
      gift_through: '2026-03-31',
      ...place,
    });
    const without = (figures: Record<string, unknown>) =>
      Object.fromEntries(Object.keys(figures).map((field) => [field, null]));
    for (const bad of [
      { place_min_donors: 4 },
      { place_min_donors: null },
      { place_gift_count: 99 },
      { place_gift_count: null },
      { ...without(place), home_district_cents: 200_000 },
      { ...without(place), place_min_donors: 5 },
      // One to four gifts left without a state, and five that are said to be of six people.
      { gift_count: 101 },
      { gift_count: 104 },
      { place_min_donors: 6 },
      // Amounts that do not fit the counts, and more placed gifts than gifts.
      { gift_count: 100 },
      { gift_cents: 900_000 },
      { gift_count: 99 },
      { gift_donor_count: 5, place_min_donors: 6, gift_count: 106 },
      {
        gift_donor_count: null,
        gift_count: null,
        gift_cents: null,
        gift_median_cents: null,
        gift_through: null,
      },
    ]) {
      await expectGate(moneyGate07, 'money_person_cycles', { ...good, ...bad }, good);
    }
    // Every gift has a state.
    const all = { ...good, gift_count: 100, gift_cents: 900_000 };
    await expectGate(moneyGate07, 'money_person_cycles', { ...all, gift_count: 101 }, all);
  });
});

describe('the law behind an itemisation threshold (D-1117)', () => {
  const LAW = 'https://fixture.example.test/law/2';
  function thresholdRows(urls: Record<string, string>): MoneyFixtureRows {
    const rows = totalsCheckRows(world, {
      ...TOTALS_AGREE,
      itemisation_threshold_cents: 5_000,
    });
    rows.money_scopes = rows.money_scopes.map((row) => ({
      ...row,
      itemisation_rule_url: urls[String(row.scope)] ?? null,
    }));
    return rows;
  }
  const options = () => ({ ...stateOptions(), schemaRevision: GIFT_FIGURES_REVISION });

  it("a threshold whose own scope names no law fails money_gate_01, another scope's law included", async () => {
    await expectRejected({ rows: thresholdRows({}), options: options() }, 'money_gate_01');
    await expectRejected(
      { rows: thresholdRows({ federal: LAW }), options: options() },
      'money_gate_01',
    );
  });

  it('a threshold whose scope names its law loads', async () => {
    const { result } = await load({
      rows: thresholdRows({ [FIXTURE_STATE]: LAW }),
      options: options(),
    });
    expect(firstFailedGate(result)).toBeNull();
    expect(result.status).toBe('loaded');
  });
});

describe('the totals check (D-944)', () => {
  const atRevision = (revision: number = TOTALS_CHECK_REVISION) => ({
    ...stateOptions(),
    schemaRevision: revision,
  });

  async function storedCheck(): Promise<
    { second: number | null; url: string | null; agreement: string | null }[]
  > {
    return db.execute(
      sql`select second_source_cents::float8 as second, second_source_url as url,
                 totals_agreement as agreement
          from money_person_cycles where scope = ${FIXTURE_STATE}`,
      'objects',
    );
  }

  it('a state person cycle stored as agrees whose figures conflict fails money_gate_03', async () => {
    const rows = totalsCheckRows(world, { ...TOTALS_CONFLICT, totals_agreement: 'agrees' });
    const detail = await expectRejected({ rows, options: atRevision() }, 'money_gate_03');
    const key = String(rows.money_person_cycles.find((r) => r.scope === FIXTURE_STATE)?.source_key);
    expect(detail).toContain(`money_person_cycles:`);
    expect(detail).toContain(key);
    // Never an amount.
    expect(detail).not.toContain('1010000');
    expect(detail).not.toContain('1000000');
  });

  it('a conflict stored as computed loads as filed, and so do agrees and no second source', async () => {
    for (const check of [TOTALS_CONFLICT, TOTALS_AGREE, TOTALS_NO_SECOND_SOURCE]) {
      const { result } = await load({ rows: totalsCheckRows(world, check), options: atRevision() });
      expect(firstFailedGate(result)).toBeNull();
      expect(result.status).toBe('loaded');
      expect(await storedCheck()).toEqual([
        {
          second: check.second_source_cents,
          url: check.second_source_url,
          agreement: check.totals_agreement,
        },
      ]);
    }
  });

  it('a conflict stored as agrees, or a missing check, fails at the totals-check revision', async () => {
    await expectRejected(
      {
        rows: totalsCheckRows(world, { ...TOTALS_AGREE, totals_agreement: 'conflict' }),
        options: atRevision(),
      },
      'money_gate_03',
    );
    await expectRejected({ rows: stateMoneyRows(world), options: atRevision() }, 'money_gate_03');
  });

  it('a state person cycle with no total receipts and a summary is no second source', async () => {
    const rows = totalsCheckRows(world, TOTALS_NO_SECOND_SOURCE);
    replaceRow(
      rows,
      'money_person_cycles',
      String(rows.money_person_cycles.find((r) => r.scope === FIXTURE_STATE)?.source_key),
      (row) => ({
        ...row,
        total_receipts_cents: null,
        committee_money_cents: null,
        individual_itemised_cents: null,
      }),
    );
    const { result } = await load({ rows, options: atRevision() });
    expect(firstFailedGate(result)).toBeNull();
    expect(result.status).toBe('loaded');
  });

  it('a bundle of the previous revision loads with the columns null', async () => {
    const { result } = await load({
      rows: stateMoneyRows(world),
      options: atRevision(TOTALS_CHECK_REVISION - 1),
    });
    expect(firstFailedGate(result)).toBeNull();
    expect(result.status).toBe('loaded');
    expect(await storedCheck()).toEqual([{ second: null, url: null, agreement: null }]);
  });
});
