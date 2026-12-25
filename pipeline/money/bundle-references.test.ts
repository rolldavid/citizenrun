import { gunzipSync } from 'node:zlib';
import {
  BUNDLE_LOAD_STATUS_KEY,
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BundleLoadStatusSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  LoaderInfoSchema,
} from '@citizenrun/shared';
import type { BundleLoadStatus, BundleManifest } from '@citizenrun/shared';
import { categoryBreakdownKey, winBenchmarkKey } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../bundle/files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { runMoneyBundle } from './bundle.ts';
import {
  AcceptedDirectoryUnavailableError,
  filterLobbyingByAcceptedPeople,
  filterMoneyRowsByAcceptedPeople,
  filterSpendingByAcceptedPeople,
  isAcceptedPerson,
  loadAcceptedDirectory,
  shouldRetryRejectedMoney,
} from './bundle-references.ts';
import { personCommittees, schemeRows } from './bundle-categories-testing.ts';
import { assembleCategoryRows, categoryGate, personCycleKeys } from './bundle-categories.ts';
import { gate18 } from './bundle-spending.ts';
import {
  buildFiles,
  fixtureRows,
  fundingFiles,
  ndjsonGz,
  passRows,
  writeBundleInputs,
} from './bundle-testing.ts';
import { citedFileNumbers, moneyFilingsFrom } from './bundle-write.ts';
import { checkMoneyGates, gate15, gate17, recomputeComparisons } from './gates.ts';
import { employerYearRow, officialRow } from './__fixtures__/lobbying-state-bundle/zz-lobbying.ts';
import { rawContext } from './raw-testing.ts';
import { personCyclesByKey, refreshWinBenchmark } from './win-benchmarks.ts';
import type { BFinanceFilerLink, BMoneyPersonCycle, BMoneyReceipt, FilingFact } from './types.ts';

const NOW = '2026-12-04T12:00:00.000Z';
const ACTIVE_FULL = '20261203T060000Z-full';
const NEWER_FULL = '20261204T060000Z-full';
const ACCEPTED_PERSON = 'bioguide:Z000001';
const MISSING_FEDERAL = 'bioguide:Z999001';
const MISSING_LOCAL = 'roster:ca-los-angeles-council:fixture-0052';
const FILING_CANDIDATE = 'filing:zz-sos:pending-candidate';

async function writeFullEdition(
  bucket: DataBucket,
  version: string,
  peopleKeys: readonly string[],
  opts: {
    corruptPeople?: boolean;
    offices?: readonly Record<string, unknown>[];
    officeholders?: readonly Record<string, unknown>[];
  } = {},
): Promise<BundleManifest> {
  const peopleBytes = ndjsonGz(peopleKeys.map((source_key) => ({ source_key })));
  const files: BundleManifest['files'] = [
    {
      name: 'people',
      state: 'US',
      path: 'people-US.ndjson.gz',
      sha256: sha256Hex(peopleBytes),
      bytes: peopleBytes.byteLength,
      rows: peopleKeys.length,
    },
  ];
  await bucket.putBytes(
    bucketKeys.bundleFile(version, 'people-US.ndjson.gz'),
    opts.corruptPeople ? ndjsonGz([{ source_key: 'bioguide:CORRUPT' }]) : peopleBytes,
    'application/gzip',
  );
  if (opts.offices !== undefined && opts.officeholders !== undefined) {
    const officeBytes = ndjsonGz(opts.offices);
    const holderBytes = ndjsonGz(opts.officeholders);
    await bucket.putBytes(
      bucketKeys.bundleFile(version, 'offices-US.ndjson.gz'),
      officeBytes,
      'application/gzip',
    );
    await bucket.putBytes(
      bucketKeys.bundleFile(version, 'officeholders-US.ndjson.gz'),
      holderBytes,
      'application/gzip',
    );
    files.push(
      {
        name: 'offices',
        state: 'US',
        path: 'offices-US.ndjson.gz',
        sha256: sha256Hex(officeBytes),
        bytes: officeBytes.byteLength,
        rows: opts.offices.length,
      },
      {
        name: 'officeholders',
        state: 'US',
        path: 'officeholders-US.ndjson.gz',
        sha256: sha256Hex(holderBytes),
        bytes: holderBytes.byteLength,
        rows: opts.officeholders.length,
      },
    );
  }
  const manifest: BundleManifest = {
    format: 'citizenrun-bundle',
    kind: 'full',
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: BUNDLE_SCHEMA_REVISION,
    created_at: '2026-12-03T06:00:00.000Z',
    git_sha: 'b'.repeat(40),
    states: ['US'],
    geometry_version: '20261203T060000Z-geometry',
    tiger_vintage: '2025',
    files,
    assets: [],
    filing_sources: [],
    two_source_fields: 0,
    datasets: {},
    checks: [],
    coverage_path: `bundles/${version}/coverage.json`,
    attribution_path: `bundles/${version}/ATTRIBUTION.md`,
  };
  await bucket.putJson(
    bucketKeys.bundleFile(version, 'manifest.json'),
    manifest,
    BundleManifestSchema,
  );
  return manifest;
}

async function writeLoadStatus(
  bucket: DataBucket,
  activeVersion: string,
  latestVersion = activeVersion,
): Promise<void> {
  const status: BundleLoadStatus = {
    checked_at: NOW,
    loads: [
      {
        kind: 'full',
        latest: latestVersion,
        status: latestVersion === activeVersion ? 'loaded' : 'rejected',
        failed_gate: latestVersion === activeVersion ? null : 'shrink:office_powers',
        active: {
          version: activeVersion,
          loaded_at: '2026-12-03T06:15:00.000Z',
          rows: { people: 1 },
        },
      },
    ],
  };
  await bucket.putJson(BUNDLE_LOAD_STATUS_KEY, status, BundleLoadStatusSchema);
}

async function readBundleRows(
  bucket: DataBucket,
  version: string,
  name: string,
): Promise<Record<string, unknown>[]> {
  const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, `${name}.ndjson.gz`));
  if (bytes === null) throw new Error(`missing ${name}`);
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function must<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new Error(`missing ${label}`);
  }
  return value;
}

function makeExtraFederalRows(): {
  links: BFinanceFilerLink[];
  receipts: BMoneyReceipt[];
  cycles: BMoneyPersonCycle[];
} {
  const base = passRows();
  const sampleCand = must(base.finance_filer_links[2], 'candidate link');
  const sampleCmte = must(base.finance_filer_links[3], 'committee link');
  const sampleReceipt = must(base.money_receipts[2], 'receipt');
  const sampleCycle = must(base.money_person_cycles[1], 'person cycle');
  return {
    links: [
      {
        ...sampleCand,
        source_key: `${MISSING_FEDERAL}|H6ZZ09999|2026`,
        person_key: MISSING_FEDERAL,
        fec_candidate_id: 'H6ZZ09999',
      },
      {
        ...sampleCmte,
        source_key: `${MISSING_FEDERAL}|C99999999|2026`,
        person_key: MISSING_FEDERAL,
        fec_candidate_id: 'H6ZZ09999',
        fec_committee_id: 'C99999999',
      },
      {
        ...sampleCand,
        source_key: `${FILING_CANDIDATE}|H6ZZ08888|2026`,
        person_key: FILING_CANDIDATE,
        fec_candidate_id: 'H6ZZ08888',
      },
      {
        ...sampleCmte,
        source_key: `${FILING_CANDIDATE}|C99999888|2026`,
        person_key: FILING_CANDIDATE,
        fec_candidate_id: 'H6ZZ08888',
        fec_committee_id: 'C99999888',
      },
    ],
    receipts: [
      {
        ...sampleReceipt,
        source_key: 'fec:2026:C99999999:C99999101:direct',
        recipient_committee_id: 'C99999999',
      },
      {
        ...sampleReceipt,
        source_key: 'fec:2026:C99999888:C99999101:direct',
        recipient_committee_id: 'C99999888',
      },
    ],
    cycles: [
      {
        ...sampleCycle,
        source_key: `${MISSING_FEDERAL}|federal|2026`,
        person_key: MISSING_FEDERAL,
        office_key: 'us-house-zz-09',
        linked_committees: [{ committee_id: 'C99999999', designation: 'P', link_kind: 'campaign' }],
        candidate_ids: ['H6ZZ09999'],
        total_receipts_cents: 120_000,
      },
      {
        ...sampleCycle,
        source_key: `${FILING_CANDIDATE}|federal|2026`,
        person_key: FILING_CANDIDATE,
        role: 'candidate',
        office_key: 'us-house-zz-08',
        linked_committees: [{ committee_id: 'C99999888', designation: 'P', link_kind: 'campaign' }],
        candidate_ids: ['H6ZZ08888'],
      },
    ],
  };
}

function makeExtraLocalRows(): {
  link: BFinanceFilerLink;
  receipt: BMoneyReceipt;
  cycle: BMoneyPersonCycle;
} {
  const base = passRows();
  const sampleCycle = must(base.money_person_cycles[1], 'person cycle');
  return {
    link: {
      source_key: `${MISSING_LOCAL}|CA-LAC:LA-F-052|2026`,
      person_key: MISSING_LOCAL,
      scope: 'CA-LAC',
      cycle: 2026,
      filer_kind: 'state_filer',
      fec_candidate_id: null,
      fec_committee_id: null,
      state_filer_id: 'LA-F-052',
      committee_name: 'Fixture Council 2026',
      fec_committee_type: null,
      fec_designation: null,
      link_kind: 'campaign',
      campaign_group: null,
      method: 'state_rule',
      reviewed_on: '2026-12-01',
      checked_at: NOW,
    },
    receipt: {
      source_key: 'CA-LAC:2026:LA-F-052:fec:C99999101:state_direct',
      scope: 'CA-LAC',
      cycle: 2026,
      channel: 'state_direct',
      election: null,
      election_year: null,
      position: null,
      entity_key: 'fec:C99999101',
      committee_id: null,
      recipient_committee_id: null,
      candidate_id: null,
      state_filer_id: 'LA-F-052',
      recipient_kind: 'campaign',
      via_committee_id: null,
      via_committee_name: null,
      jfc_own_cents: null,
      amount_net_cents: 50_000,
      gross_cents: 50_000,
      voids_cents: 0,
      refunds_cents: 0,
      refund_source: null,
      voids_unloaded_cents: null,
      count: 1,
      count_kind: 'contributions',
      small_group: false,
      built_from: 'state_file',
      earmark_text: false,
      notice_cents: null,
      notices_from: null,
      max_single_cents: null,
      matched_by_name: false,
      through: '2026-09-30',
      source_files: null,
      source_url: 'https://ethics.lacity.org/data',
      filer_status: 'complete',
      checked_at: NOW,
    },
    cycle: {
      ...sampleCycle,
      source_key: `${MISSING_LOCAL}|CA-LAC|2026`,
      person_key: MISSING_LOCAL,
      scope: 'CA-LAC',
      office_key: 'ca-los-angeles-council-1',
      window_from: '2025-01-01',
      window_to: '2026-12-31',
      linked_committees: [{ filer_id: 'LA-F-052', link_kind: 'campaign' }],
      candidate_ids: [],
      elections_in_cycle: null,
      total_receipts_cents: 50_000,
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: 'no_second_source',
    },
  };
}

describe('accepted-directory filtering', () => {
  it('treats filing: keys and accepted people as valid while rejecting absent bioguide and local keys', () => {
    const accepted = new Set([ACCEPTED_PERSON]);
    expect(isAcceptedPerson(ACCEPTED_PERSON, accepted)).toBe(true);
    expect(isAcceptedPerson(FILING_CANDIDATE, accepted)).toBe(true);
    expect(isAcceptedPerson(MISSING_FEDERAL, accepted)).toBe(false);
    expect(isAcceptedPerson(MISSING_LOCAL, accepted)).toBe(false);
  });

  it('cascades missing federal/bioguide and local person_key rows across all money tables without failing gates 1 to 18', async () => {
    const base = passRows();
    const extraFed = makeExtraFederalRows();
    const extraLocal = makeExtraLocalRows();
    const combined = {
      ...base,
      money_scopes: [
        ...base.money_scopes,
        {
          source_key: 'CA-LAC',
          scope: 'CA-LAC',
          cycles: [2026],
          current_cycle: 2026,
          through: '2026-09-30',
          periods: [{ cycle: 2026, summary_through: '2026-09-30', spending_through: null }],
          window_rule: 'two_year_dated' as const,
          topic_lines_live: false,
          topics_matched_on: null,
          totals_as_filed: false,
          official_hosts: ['ethics.lacity.org'],
          state_site_url: 'https://ethics.lacity.org/',
          rule_m: null,
          category_split: null,
          checked_at: NOW,
        },
      ],
      finance_filer_links: [...base.finance_filer_links, ...extraFed.links, extraLocal.link],
      money_receipts: [...base.money_receipts, ...extraFed.receipts, extraLocal.receipt],
      money_person_cycles: [...base.money_person_cycles, ...extraFed.cycles, extraLocal.cycle],
      money_filings: moneyFilingsFrom(
        fixtureRows('pass', 'filing_facts') as unknown as FilingFact[],
        citedFileNumbers({
          receipts: [...base.money_receipts, ...extraFed.receipts, extraLocal.receipt],
          filers: base.money_filers,
        }),
        NOW,
      ),
    };

    const acceptedPeople = new Set([ACCEPTED_PERSON]);
    const filtered = filterMoneyRowsByAcceptedPeople(combined, acceptedPeople);
    expect(filtered.changed).toBe(true);
    expect(filtered.droppedPeople).toEqual(new Set([MISSING_FEDERAL, MISSING_LOCAL]));
    expect(filtered.counts).toEqual({
      financeFilerLinks: 3,
      moneyReceipts: 2,
      moneyPersonCycles: 2,
      labelChanges: 0,
    });
    // Accepted person and pending filing: candidate both remain.
    expect(filtered.rows.money_person_cycles.map((c) => c.person_key)).toEqual([
      ACCEPTED_PERSON,
      ACCEPTED_PERSON,
      FILING_CANDIDATE,
    ]);

    const finalRows = {
      ...filtered.rows,
      money_comparisons: recomputeComparisons(filtered.rows, [], NOW),
    };
    const gates1to14 = checkMoneyGates(finalRows, {
      currentOfficeholders: [],
      previous: null,
      files: fundingFiles(),
    });
    expect(gates1to14.filter((g) => !g.passed)).toEqual([]);

    // Lobbying (gate 15): drops missing official row, keeps employer_year row.
    const lobbying = filterLobbyingByAcceptedPeople(
      [employerYearRow('CA', 1), officialRow('CA', 2, { person_key: MISSING_LOCAL })],
      acceptedPeople,
    );
    expect(lobbying.dropped).toBe(1);
    expect(gate15(lobbying.rows, finalRows.donor_entities).passed).toBe(true);

    // Category breakdowns (gate 16): drops missing person breakdown, keeps accepted person.
    const scheme = await schemeRows();
    const schemeVersion = must(scheme[0], 'scheme row').scheme_version;
    const acceptedBreakdown = personCommittees(schemeVersion);
    const missingBreakdown = {
      ...acceptedBreakdown,
      source_key: categoryBreakdownKey('federal', 2026, 'person', MISSING_FEDERAL, 'committees'),
      person_key: MISSING_FEDERAL,
    };
    const categories = assembleCategoryRows({
      output: null,
      stateBreakdowns: [acceptedBreakdown, missingBreakdown],
      previousListed: false,
      schemeRows: () => scheme,
      builtPersonCycles: personCycleKeys(combined.money_person_cycles),
      finalPersonCycles: personCycleKeys(finalRows.money_person_cycles),
      acceptedPeople,
    });
    expect(categories.leftOutByAccepted).toBe(1);
    expect(
      categoryGate({
        categories: categories.rows?.donor_categories ?? [],
        breakdowns: categories.rows?.money_category_breakdowns ?? [],
        personCycles: personCycleKeys(finalRows.money_person_cycles),
        entities: new Set(finalRows.donor_entities.map((e) => e.source_key)),
      }).passed,
    ).toBe(true);

    // Win benchmarks (gate 17): drops unaccepted winner and recomputes sample/median.
    const benchmark = refreshWinBenchmark(
      {
        source_key: winBenchmarkKey({
          scope: 'federal',
          officeTypeId: 'us-house',
          state: 'ZZ',
          newestCycle: 2026,
        }),
        scope: 'federal',
        office_type_id: 'us-house',
        state: 'ZZ',
        level: 'federal',
        cycles: [2026],
        sample: 1,
        median_receipts_cents: null,
        group_level: 'state',
        winner_person_cycles: [`${MISSING_FEDERAL}|federal|2026`],
        checked_at: NOW,
      },
      personCyclesByKey(finalRows.money_person_cycles),
    );
    expect(benchmark.sample).toBe(0);
    expect(benchmark.winner_person_cycles).toEqual([]);
    expect(gate17([benchmark], finalRows.money_person_cycles).passed).toBe(true);

    // Own spending (gate 18): drops lines & payees for both missing federal & missing local filers.
    const spending = filterSpendingByAcceptedPeople(
      {
        lines: [
          {
            source_key: 'fec:2026:C99999201:spend:advertising',
            scope: 'federal',
            cycle: 2026,
            filer_kind: 'fec_committee',
            fec_committee_id: 'C99999201',
            state_filer_id: null,
            purpose: 'advertising',
            basis: 'filed_code',
            amount_cents: 25_000,
            count: 1,
            filer_itemised_cents: 25_000,
            second_source_cents: 25_000,
            second_source_url: 'https://www.fec.gov/data/committee/C99999201/?cycle=2026',
            totals_agreement: 'agrees',
            built_from: 'bulk_oppexp',
            through: '2026-09-30',
            source_url:
              'https://www.fec.gov/data/disbursements/?committee_id=C99999201&two_year_transaction_period=2026',
            source_files: [1000001],
            checked_at: NOW,
            individual_payees_cents: null,
            individual_payees_few: false,
          },
          {
            source_key: 'fec:2026:C99999999:spend:advertising',
            scope: 'federal',
            cycle: 2026,
            filer_kind: 'fec_committee',
            fec_committee_id: 'C99999999',
            state_filer_id: null,
            purpose: 'advertising',
            basis: 'filed_code',
            amount_cents: 40_000,
            count: 1,
            filer_itemised_cents: 40_000,
            second_source_cents: 40_000,
            second_source_url: 'https://www.fec.gov/data/committee/C99999999/?cycle=2026',
            totals_agreement: 'agrees',
            built_from: 'bulk_oppexp',
            through: '2026-09-30',
            source_url:
              'https://www.fec.gov/data/disbursements/?committee_id=C99999999&two_year_transaction_period=2026',
            source_files: [1000001],
            checked_at: NOW,
            individual_payees_cents: null,
            individual_payees_few: false,
          },
          {
            source_key: 'CA-LAC:2026:LA-F-052:spend:advertising',
            scope: 'CA-LAC',
            cycle: 2026,
            filer_kind: 'state_filer',
            fec_committee_id: null,
            state_filer_id: 'LA-F-052',
            purpose: 'advertising',
            basis: 'purpose_map',
            amount_cents: 15_000,
            count: 1,
            filer_itemised_cents: 15_000,
            second_source_cents: null,
            second_source_url: null,
            totals_agreement: 'no_second_source',
            built_from: 'state_agency',
            through: '2026-09-30',
            source_url: 'https://ethics.lacity.org/data',
            source_files: null,
            checked_at: NOW,
            individual_payees_cents: null,
            individual_payees_few: false,
          },
        ],
        payees: [
          {
            source_key: 'fec:2026:C99999201:spend:advertising:payee:0123456789abcdef',
            line_source_key: 'fec:2026:C99999201:spend:advertising',
            scope: 'federal',
            cycle: 2026,
            purpose: 'advertising',
            payee_name: 'Fixture Broadcast LLC',
            payee_entity: 'ORG',
            amount_cents: 25_000,
            count: 1,
            latest_date: '2026-09-30',
            source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999201/1000001/',
            checked_at: NOW,
          },
          {
            source_key: 'fec:2026:C99999999:spend:advertising:payee:0123456789abcdef',
            line_source_key: 'fec:2026:C99999999:spend:advertising',
            scope: 'federal',
            cycle: 2026,
            purpose: 'advertising',
            payee_name: 'Fixture Broadcast LLC',
            payee_entity: 'ORG',
            amount_cents: 40_000,
            count: 1,
            latest_date: '2026-09-30',
            source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999999/1000001/',
            checked_at: NOW,
          },
          {
            source_key: 'CA-LAC:2026:LA-F-052:spend:advertising:payee:0123456789abcdef',
            line_source_key: 'CA-LAC:2026:LA-F-052:spend:advertising',
            scope: 'CA-LAC',
            cycle: 2026,
            purpose: 'advertising',
            payee_name: 'Fixture Printing Inc',
            payee_entity: 'ORG',
            amount_cents: 15_000,
            count: 1,
            latest_date: '2026-09-30',
            source_url: 'https://ethics.lacity.org/data',
            checked_at: NOW,
          },
        ],
      },
      combined.finance_filer_links,
      finalRows.finance_filer_links,
    );
    expect(spending.linesDropped).toBe(2);
    expect(spending.payeesDropped).toBe(2);
    expect(gate18(spending.files, finalRows).passed).toBe(true);
  });

  it('loads the accepted full edition from currentLoads rather than a newer unaccepted pointer', async () => {
    const bucket = createMemoryBucket();
    await writeFullEdition(bucket, ACTIVE_FULL, [ACCEPTED_PERSON]);
    await writeFullEdition(bucket, NEWER_FULL, [ACCEPTED_PERSON, MISSING_FEDERAL]);
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version: NEWER_FULL,
        manifest: bucketKeys.bundleFile(NEWER_FULL, 'manifest.json'),
        published_at: '2026-12-04T06:00:00.000Z',
      },
      BundlePointerSchema,
    );
    await writeLoadStatus(bucket, ACTIVE_FULL, NEWER_FULL);
    const { ctx } = await rawContext(bucket, new Map());
    const directory = await loadAcceptedDirectory(ctx, () => new Date(NOW));
    expect(directory?.version).toBe(ACTIVE_FULL);
    expect(directory?.people).toEqual(new Set([ACCEPTED_PERSON]));
  });

  it('throws AcceptedDirectoryUnavailableError when the active accepted full edition cannot be verified', async () => {
    const bucket = createMemoryBucket();
    await writeFullEdition(bucket, ACTIVE_FULL, [ACCEPTED_PERSON], { corruptPeople: true });
    await writeLoadStatus(bucket, ACTIVE_FULL);
    const { ctx } = await rawContext(bucket, new Map());
    await expect(loadAcceptedDirectory(ctx, () => new Date(NOW))).rejects.toThrow(
      AcceptedDirectoryUnavailableError,
    );
  });

  it('runMoneyBundle filters against the accepted full edition, logs counts, writes accepted-directory.json, and republishes when a newer full edition is accepted', async () => {
    const bucket = createMemoryBucket();
    const extraFed = makeExtraFederalRows();
    const baseFiles = buildFiles();
    const baseMoney = passRows();
    const fullMoney = {
      ...baseMoney,
      finance_filer_links: [...baseMoney.finance_filer_links, ...extraFed.links],
      money_receipts: [...baseMoney.money_receipts, ...extraFed.receipts],
      money_person_cycles: [...baseMoney.money_person_cycles, ...extraFed.cycles],
    };
    await writeBundleInputs(bucket, {
      files: {
        finance_filer_links: [...(baseFiles.finance_filer_links ?? []), ...extraFed.links],
        money_receipts: [...(baseFiles.money_receipts ?? []), ...extraFed.receipts],
        money_person_cycles: [...(baseFiles.money_person_cycles ?? []), ...extraFed.cycles],
        money_comparisons: recomputeComparisons(fullMoney, [], NOW),
      },
    });
    await writeFullEdition(bucket, ACTIVE_FULL, [ACCEPTED_PERSON]);
    await writeLoadStatus(bucket, ACTIVE_FULL);

    const first = await rawContext(bucket, new Map());
    const outcome1 = await runMoneyBundle(first.ctx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      clock: () => new Date(NOW),
    });
    const published1 = must(outcome1.published, 'first published version');
    expect(outcome1.result.checks.filter((c) => !c.passed)).toEqual([]);
    expect(outcome1.result.checks).toContainEqual(
      expect.objectContaining({
        name: 'accepted_directory',
        passed: true,
        detail: expect.stringContaining(`full=${ACTIVE_FULL}; people_dropped=1`),
      }),
    );
    const publishedCycles1 = await readBundleRows(bucket, published1, 'money_person_cycles');
    expect(publishedCycles1.map((r) => r['person_key'])).toEqual([
      ACCEPTED_PERSON,
      ACCEPTED_PERSON,
      FILING_CANDIDATE,
    ]);
    const reportBytes = must(
      await bucket.getBytes(bucketKeys.fundingReportKey(published1, 'accepted-directory.json')),
      'accepted-directory.json',
    );
    const report = JSON.parse(Buffer.from(reportBytes).toString('utf8')) as {
      full_version: string;
      counts: Record<string, number>;
    };
    expect(report.full_version).toBe(ACTIVE_FULL);
    expect(report.counts.peopleDropped).toBe(1);
    expect(report.counts.financeFilerLinks).toBe(2);
    expect(report.counts.moneyReceipts).toBe(1);
    expect(report.counts.moneyPersonCycles).toBe(1);

    const logEvents = first
      .events()
      .filter((e) => e['event'] === 'money.accepted_directory_filtered');
    expect(logEvents).toHaveLength(1);
    expect(JSON.stringify(logEvents)).not.toContain(MISSING_FEDERAL);

    // When a newer full edition is accepted with MISSING_FEDERAL, the bundle republishes automatically.
    await writeFullEdition(bucket, NEWER_FULL, [ACCEPTED_PERSON, MISSING_FEDERAL]);
    await writeLoadStatus(bucket, NEWER_FULL);
    const second = await rawContext(bucket, new Map());
    const outcome2 = await runMoneyBundle(second.ctx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      clock: () => new Date(NOW),
    });
    const published2 = must(outcome2.published, 'second published version');
    expect(published2).not.toBe(published1);
    const publishedCycles2 = await readBundleRows(bucket, published2, 'money_person_cycles');
    expect(publishedCycles2.map((r) => r['person_key'])).toContain(MISSING_FEDERAL);
  }, 60_000);

  it('retries a rejected money edition once when loader.json or an accepted full edition advances, and never loops on repeat rejection', async () => {
    const bucket = createMemoryBucket();
    await writeBundleInputs(bucket);
    await writeFullEdition(bucket, ACTIVE_FULL, [ACCEPTED_PERSON]);
    await writeLoadStatus(bucket, ACTIVE_FULL);

    const t1 = '2026-12-04T12:00:00.000Z';
    const first = await rawContext(bucket, new Map());
    const outcome1 = await runMoneyBundle(first.ctx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      clock: () => new Date(t1),
    });
    const v1 = must(outcome1.published, 'initial money version');

    // Mark v1 rejected in load-status.json, with loader and active full still older than v1's published_at.
    const t2 = '2026-12-04T12:10:00.000Z';
    const writeMoneyRejected = async (
      rejectedVersion: string,
      checkedAt: string,
      fullLoadedAt: string,
    ) => {
      await bucket.putJson(
        BUNDLE_LOAD_STATUS_KEY,
        {
          checked_at: checkedAt,
          loads: [
            {
              kind: 'full',
              latest: ACTIVE_FULL,
              status: 'loaded',
              failed_gate: null,
              active: { version: ACTIVE_FULL, loaded_at: fullLoadedAt, rows: {} },
            },
            {
              kind: 'money',
              latest: rejectedVersion,
              status: 'rejected',
              failed_gate: 'references',
              active: null,
            },
          ],
        },
        BundleLoadStatusSchema,
      );
    };

    await writeMoneyRejected(v1, t2, '2026-12-04T11:00:00.000Z');
    const unchanged = await rawContext(bucket, new Map());
    const skipped1 = await runMoneyBundle(unchanged.ctx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
      clock: () => new Date(t2),
    });
    expect(skipped1.published).toBeNull();
    expect(skipped1.result.checks).toEqual([
      { name: 'bundle_skipped', passed: true, detail: 'nothing_new' },
    ]);

    // Update loader.json after v1 was published -> permits exactly one rebuild on unchanged inputs.
    const t3 = '2026-12-04T12:20:00.000Z';
    await bucket.putJson(
      bucketKeys.loaderInfo(),
      {
        schema_version: BUNDLE_SCHEMA_VERSION,
        schema_revision: BUNDLE_SCHEMA_REVISION,
        updated_at: '2026-12-04T12:15:00.000Z',
      },
      LoaderInfoSchema,
    );
    await writeMoneyRejected(v1, t3, '2026-12-04T11:00:00.000Z');
    const retryCtx = await rawContext(bucket, new Map());
    const retried = await runMoneyBundle(
      { ...retryCtx.ctx, now: new Date(t3) },
      {
        exportsDir: null,
        artifactDir: null,
        files: fundingFiles(),
        clock: () => new Date(t3),
      },
    );
    const v2 = must(retried.published, 'rebuilt money version after loader update');
    expect(v2).not.toBe(v1);

    // If v2 is also rejected with the same loader timestamp, the next run skips cleanly (no loop).
    const t4 = '2026-12-04T12:30:00.000Z';
    await writeMoneyRejected(v2, t4, '2026-12-04T11:00:00.000Z');
    const noLoopCtx = await rawContext(bucket, new Map());
    const skipped2 = await runMoneyBundle(
      { ...noLoopCtx.ctx, now: new Date(t4) },
      {
        exportsDir: null,
        artifactDir: null,
        files: fundingFiles(),
        clock: () => new Date(t4),
      },
    );
    expect(skipped2.published).toBeNull();
    expect(skipped2.result.checks).toEqual([
      { name: 'bundle_skipped', passed: true, detail: 'nothing_new' },
    ]);

    // Pure helper also triggers when a full edition is accepted after the rejected money edition.
    expect(
      shouldRetryRejectedMoney({
        loads: BundleLoadStatusSchema.parse({
          checked_at: t4,
          loads: [
            {
              kind: 'full',
              latest: ACTIVE_FULL,
              status: 'loaded',
              failed_gate: null,
              active: { version: ACTIVE_FULL, loaded_at: '2026-12-04T12:25:00.000Z', rows: {} },
            },
            {
              kind: 'money',
              latest: v2,
              status: 'rejected',
              failed_gate: 'references',
              active: null,
            },
          ],
        }),
        last: { version: v2, published_at: t3 },
        loaderUpdatedAt: '2026-12-04T12:15:00.000Z',
        now: new Date(t4),
      }),
    ).toBe(true);
  }, 60_000);
});
