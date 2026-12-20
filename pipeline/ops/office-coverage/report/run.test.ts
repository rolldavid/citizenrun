import { BundlePointerSchema } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';
import { fixtureStats } from '../../../bundle/__fixtures__/coverage-report/zz-stats.fixtures.ts';
import { CoverageStatsSchema } from '../../../bundle/coverage.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import { NO_FETCHER } from '../../../lib/runner.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../../testing/memory-bucket.ts';
import {
  AFTER_AS_OF,
  AFTER_VERSION,
  BEFORE_AS_OF,
  BEFORE_VERSION,
  FILINGS_VERSION,
  RECORDS_VERSION,
  WATER_DISTRICT,
  editionRows,
  fixtureTemplates,
  writeBothEditions,
  writeBundle,
  writeRecords,
} from './__fixtures__/zz-editions.fixtures.ts';
import { reportKeys } from './keys.ts';
import { StateIndex, StateRows } from './partition.ts';
import { EditionIncompatible, officeCoverageLines, runOfficeCoverageReport } from './run.ts';
import type { KindRequest, OfficeCoverageOptions } from './run.ts';
import { ComparisonSchema, StateReportSchema, SummarySchema } from './schema.ts';
import type { StateLedger, StateReport } from './schema.ts';

const NOW = new Date('2027-03-10T09:00:00.000Z');
const APP_SHA = '1'.repeat(40);
const ABSENT: KindRequest = { from: 'absent' };

function context(bucket: MemoryBucket): RunContext {
  return fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
}

function options(overrides: Partial<OfficeCoverageOptions> = {}): OfficeCoverageOptions {
  return {
    kinds: {
      full: { from: 'version', version: BEFORE_VERSION },
      filings: ABSENT,
      records: { from: 'version', version: RECORDS_VERSION },
      money: ABSENT,
    },
    scope: { states: ['KY', 'WA'], jurisdictions: null },
    appSha: APP_SHA,
    templateFor: fixtureTemplates,
    ...overrides,
  };
}

function after(overrides: Partial<OfficeCoverageOptions> = {}): OfficeCoverageOptions {
  return options({
    kinds: {
      full: { from: 'version', version: AFTER_VERSION },
      filings: ABSENT,
      records: ABSENT,
      money: ABSENT,
    },
    ...overrides,
  });
}

function ledgerOf(states: readonly StateReport[], state: string): StateLedger {
  const ledger = states.find((report) => report.state === state)?.ledger;
  if (ledger === null || ledger === undefined) {
    throw new Error(`no ledger for ${state}`);
  }
  return ledger;
}

async function bytesOf(bucket: MemoryBucket): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const key of bucket.keys()) {
    out.set(key, Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array()).toString('base64'));
  }
  return out;
}

describe('runOfficeCoverageReport on KY and WA', () => {
  it('streams each file once and produces the same measures as separate state reads', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const getStream = vi.spyOn(bucket, 'getStream');
    const both = await runOfficeCoverageReport(context(bucket), options());
    const keys = getStream.mock.calls.map(([key]) => key);
    expect(keys).toContain(bucketKeys.bundleFile(BEFORE_VERSION, 'offices.ndjson.gz'));
    expect(new Set(keys).size).toBe(keys.length);
    for (const report of both.states) {
      const single = await runOfficeCoverageReport(
        context(bucket),
        options({ scope: { states: [report.state], jurisdictions: null } }),
      );
      expect(single.states[0]).toEqual({ ...report, report_id: single.summary.report_id });
    }
  });

  it('isolates malformed in-scope content, retaining earlier state failures and unrelated states', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const rows = editionRows('before');
    await writeBundle(bucket, {
      version: BEFORE_VERSION,
      createdAt: BEFORE_AS_OF,
      rows: {
        ...rows,
        forms: [...(rows.forms ?? []), { state: 'KY' }, { state: 'CA' }],
        campaign_links: [...(rows.campaign_links ?? []), { subject_key: 'unrelated' }],
      },
    });
    const result = await runOfficeCoverageReport(
      context(bucket),
      options({ scope: { states: ['KY', 'WA', 'VT'], jurisdictions: null } }),
    );
    expect(result.states.map((s) => [s.state, s.incomplete])).toEqual([
      ['KY', [{ input: 'full:forms', code: 'file_invalid' }]],
      ['VT', [{ input: 'full:state:VT', code: 'file_unlisted' }]],
      ['WA', []],
    ]);
    expect(result.states[2]?.ledger).not.toBeNull();
  });

  it('treats an unreadable routing key as a shared file failure', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const rows = editionRows('before');
    await writeBundle(bucket, {
      version: BEFORE_VERSION,
      createdAt: BEFORE_AS_OF,
      rows: { ...rows, offices: [...(rows.offices ?? []), { jurisdiction_key: null }] },
    });
    const result = await runOfficeCoverageReport(context(bucket), options());
    expect(result.states.map((s) => s.incomplete)).toEqual([
      [{ input: 'full:offices', code: 'file_invalid' }],
      [{ input: 'full:offices', code: 'file_invalid' }],
    ]);
  });

  it('indexes multiple places per key without duplicating a state and preserves order across blocks', () => {
    const owners = new StateIndex();
    owners.add('person', ['KY']);
    owners.add('person', ['WA', 'KY']);
    expect(owners.lookup('person')).toEqual(['KY', 'WA']);
    expect(owners.lookup(null)).toEqual([]);
    const rows = new StateRows<{ id: number; note: string }>('test');
    const inputs: Record<string, number> = {};
    const note = 'Łódź, 東京都 – ❄\n'.repeat(2500);
    for (let id = 0; id < 25; id++) rows.add({ id, note }, owners.lookup('person'));
    rows.seal();
    owners.clear();
    expect(owners.lookup('person')).toEqual([]);
    for (const state of ['WA', 'KY']) {
      const decoded = rows.take(state, inputs);
      expect(decoded.map((r) => r.id)).toEqual(Array.from({ length: 25 }, (_, id) => id));
      expect(decoded[8]?.note).toBe(note);
      expect(inputs.test).toBe(25);
    }
    expect(rows.take('NY', inputs)).toEqual([]);
    expect(inputs.test).toBe(0);
  });

  it('counts each compatible route once, per seat and requirement, with the edition it read', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const result = await runOfficeCoverageReport(context(bucket), options());
    expect(result.summary.status).toBe('complete');
    const edition = result.summary.edition;
    expect(edition.as_of).toBe(BEFORE_AS_OF);
    expect(edition.app_sha).toBe(APP_SHA);
    expect(edition.boundary_vintage).toBe('20270101T000000Z-geometry');
    expect(edition.review_versions).toEqual({ records_rule: 'r1', records_rubric: null });
    expect(edition.kinds.filings).toEqual({ status: 'absent' });
    expect(edition.kinds.money).toEqual({ status: 'absent' });
    const full = edition.kinds.full;
    expect(full.status === 'pinned' && full.version).toBe(BEFORE_VERSION);
    expect(full.status === 'pinned' && full.files.map((file) => file.name)).toEqual([
      'jurisdictions',
      'offices',
      'elections',
      'filing_tracks',
      'officeholders',
      'people',
      'forms',
      'finance_report_deadlines',
      'filings',
      'campaign_links',
    ]);
    const records = edition.kinds.records;
    expect(records.status === 'pinned' && records.files.map((file) => file.name)).toEqual([
      'record_body_members',
    ]);

    const ky = ledgerOf(result.states, 'KY');
    expect(ky.discovery).toMatchObject({
      universe: null,
      jurisdictions: 2,
      offices: 4,
      seat_capacity: 4,
      placeholders: 1,
      coverage_report_offices: null,
      coverage_report_agrees: null,
    });
    expect(ky.run.opportunities.total).toBe(2);
    expect(ky.run.opportunities.by_status).toEqual({
      supported: 1,
      unsupported: 1,
      no_route: 0,
      inapplicable: 0,
    });
    // The clerk's date on one track and fee on another never make a route.
    expect(ky.run.opportunities.cross_track_only).toBe(1);
    expect(ky.run.routes).toMatchObject({ evaluated: 3, applicable: 3, supported: 1 });
    expect(ky.run.routes.by_track.independent).toEqual({ applicable: 2, supported: 1 });
    expect(ky.run.routes.by_track.write_in).toEqual({ applicable: 1, supported: 0 });
    expect(ky.run.requirements['run.cost']).toMatchObject({ usable: 2, missing: 1 });
    expect(ky.run.requirements['run.dates']).toMatchObject({ usable: 2, missing: 1 });
    expect(ky.run.requirements['run.post_filing']).toMatchObject({ inapplicable: 3 });
    expect(ky.run.intersections.map((row) => row.usable)).toEqual([3, 3, 3, 3, 3, 2, 1, 1, 1]);
    expect(ky.run.first_failure).toMatchObject({ 'run.dates': 1, 'run.cost': 1 });
    expect(ky.run.seats).toMatchObject({
      supported: 1,
      unsupported: 1,
      placeholder: 1,
      due_without_election: 1,
    });
    expect(ky.run.opportunities.by_window.upcoming).toMatchObject({ supported: 1, unsupported: 1 });
    expect(ky.holder).toMatchObject({ seats: 3, occupied: 2, unresolved: 1, tenures: 2 });
    expect(ky.record).toMatchObject({ kind: 'pinned', tenures: 2, joined: 1, complete: 1 });
    expect(ky.record.cells.unmeasured).toBe(2);
    expect(ky.funding).toMatchObject({ kind: 'absent', joined: null, complete: null });
    expect(ky.support).toMatchObject({ source: 'full', candidacies: 1, unlinked: 1 });
    expect(ky.support?.requirements['support.candidacy'].usable).toBe(1);
    // The tool gate is the app's: the action is unmeasured, never missing.
    expect(ky.support?.requirements['support.action']).toMatchObject({ unmeasured: 1, missing: 0 });
    expect(ky.support?.links).toEqual({ reachable: 1, unreachable: 0, unchecked: 0 });

    const kyReport = result.states.find((report) => report.state === 'KY');
    expect(kyReport?.seats).toEqual({
      'ky-fixture-assessor-1': 'due_without_election',
      'ky-fixture-clerk-1': 'unsupported',
      'ky-fixture-clerk-2': 'placeholder',
      'ky-fixture-house-1': 'supported',
    });
    expect(kyReport?.gaps).toEqual({
      keys: [
        'ky-fixture-assessor-1|none|none|due_without_election',
        'ky-fixture-clerk-1|2027-11-02|general|run.cost',
      ],
      truncated: 0,
    });

    const wa = ledgerOf(result.states, 'WA');
    expect(wa.run.opportunities.by_status).toMatchObject({ supported: 2, unsupported: 1 });
    expect(wa.run.first_failure['run.authority']).toBe(1);
    expect(wa.support).toMatchObject({ candidacies: 0, unlinked: 0 });
    expect(result.summary.unsupported_joins).toContain('record.pointer:api_coverage_gate');
    expect(result.summary.deferred.map((item) => item.item)).toContain(
      'discovery.expected_universe',
    );
  });

  it('measures one small local body on its own, with the state-wide figures left unmeasured', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const result = await runOfficeCoverageReport(
      context(bucket),
      options({ scope: { states: ['WA'], jurisdictions: [WATER_DISTRICT] } }),
    );
    const wa = ledgerOf(result.states, 'WA');
    expect(wa.discovery).toMatchObject({
      jurisdictions: 1,
      offices: 1,
      coverage_report_offices: null,
    });
    expect(wa.run.opportunities.by_status).toMatchObject({ supported: 0, unsupported: 1 });
    expect(wa.support?.unlinked).toBeNull();
    expect(result.states[0]?.gaps?.keys).toEqual([
      'wa-fixture-water-1|2027-11-02|general|run.authority',
    ]);
    expect(result.summary.edition.scope).toEqual({
      states: ['WA'],
      jurisdictions: [WATER_DISTRICT],
    });
  });

  it('is reproducible: the same edition gives the same id and the same bytes', async () => {
    const first = createMemoryBucket();
    const second = createMemoryBucket();
    await writeBothEditions(first);
    await writeBothEditions(second);
    const a = await runOfficeCoverageReport(context(first), options());
    const b = await runOfficeCoverageReport(
      fixtureContext({
        bucket: second,
        fetcher: NO_FETCHER,
        now: new Date('2027-04-01T00:00:00.000Z'),
      }),
      options(),
    );
    expect(b.summary.report_id).toBe(a.summary.report_id);
    expect(b.keys).toEqual(a.keys);
    const left = await bytesOf(first);
    const right = await bytesOf(second);
    for (const key of a.keys) {
      expect(right.get(key), key).toBe(left.get(key));
    }
    // A different edition is a different report.
    const later = await runOfficeCoverageReport(context(first), after());
    expect(later.summary.report_id).not.toBe(a.summary.report_id);
    expect(later.summary.edition.as_of).toBe(AFTER_AS_OF);
  });

  it('writes only under reports/office-coverage/ and changes no input, pointer or load state', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version: BEFORE_VERSION,
        manifest: `bundles/${BEFORE_VERSION}/manifest.json`,
        published_at: BEFORE_AS_OF,
      },
      BundlePointerSchema,
    );
    const before = await bytesOf(bucket);
    const result = await runOfficeCoverageReport(
      context(bucket),
      options({
        kinds: { full: { from: 'pointer' }, filings: ABSENT, records: ABSENT, money: ABSENT },
      }),
    );
    expect(result.summary.edition.kinds.full).toMatchObject({
      status: 'pinned',
      version: BEFORE_VERSION,
      resolved_from: 'pointer',
    });
    const now = await bytesOf(bucket);
    for (const [key, bytes] of before) {
      expect(now.get(key), key).toBe(bytes);
    }
    const added = [...now.keys()].filter((key) => !before.has(key));
    expect(added.length).toBe(3);
    for (const key of added) {
      expect(key.startsWith('reports/office-coverage/'), key).toBe(true);
    }
    expect(bucket.keys().length).toBe(before.size + 3);
  });

  it('keeps no value, name or person key in what it writes', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const result = await runOfficeCoverageReport(context(bucket), options());
    const text = (
      await Promise.all(
        result.keys.map(async (key) =>
          Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array()).toString('utf8'),
        ),
      )
    ).join('\n');
    for (const secret of [
      'Fixture Candidate',
      'Fixture Person',
      'fixture-person:',
      'Fixture filing office',
      'Fixture quote',
      'elections.example',
      'campaign.example',
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });
});

describe('comparing two editions', () => {
  it('shows a removed seat, an unrelated gain, a lost seat, a duplicate and a missing family apart', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const base = await runOfficeCoverageReport(context(bucket), options());
    const next = await runOfficeCoverageReport(
      context(bucket),
      after({ baseline: base.summary.report_id }),
    );
    expect(next.summary.status).toBe('complete');
    const comparison = next.comparison;
    expect(comparison?.comparable).toBe(true);
    const ky = comparison?.states.find((row) => row.state === 'KY');
    const wa = comparison?.states.find((row) => row.state === 'WA');
    expect(ky?.seats).toMatchObject({ lost: 1, unchanged: 3, gained: 0, retired: 0 });
    expect(ky?.lost).toEqual(['ky-fixture-house-1']);
    // Washington's supported total stays 2, but the seats under it changed.
    expect(ledgerOf(base.states, 'WA').run.seats.supported).toBe(2);
    expect(ledgerOf(next.states, 'WA').run.seats.supported).toBe(2);
    expect(wa?.seats).toMatchObject({ gained: 1, retired: 1, unchanged: 1, lost: 0 });
    // The duplicated office and route are counted once and shown as duplicates.
    expect(ledgerOf(next.states, 'WA').duplicates).toMatchObject({ offices: 1, filing_tracks: 1 });
    expect(ledgerOf(next.states, 'WA').discovery.offices).toBe(2);
    // The records family is gone from `after`: unmeasured, never a fall to 0.
    expect(ky?.counters.find((row) => row.path === 'record.joined')).toEqual({
      status: 'unmeasured',
      path: 'record.joined',
      before: 1,
      after: null,
    });
    expect(ky?.counters.find((row) => row.path === 'run.opportunities.cross_track_only')).toEqual({
      status: 'measured',
      path: 'run.opportunities.cross_track_only',
      before: 1,
      after: 1,
      delta: 0,
    });
    const stored = await bucket.getJson(
      reportKeys.comparison(next.summary.report_id, base.summary.report_id),
      ComparisonSchema,
    );
    expect(stored).toEqual(comparison);
    expect(officeCoverageLines(next).some((line) => line.startsWith('compared with'))).toBe(true);
  });

  it('marks a missing baseline incomplete and compares nothing', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const result = await runOfficeCoverageReport(
      context(bucket),
      after({ baseline: '20270101T000000Z-000000000000' }),
    );
    expect(result.comparison).toBeNull();
    expect(result.summary.status).toBe('incomplete');
    expect(result.summary.incomplete).toEqual([{ input: 'baseline', code: 'report_missing' }]);
  });
});

describe('missing or moved inputs', () => {
  it('a missing file makes every state incomplete and counts nothing from it', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    await bucket.delete([bucketKeys.bundleFile(BEFORE_VERSION, 'filing_tracks.ndjson.gz')]);
    const result = await runOfficeCoverageReport(context(bucket), options());
    expect(result.summary.status).toBe('incomplete');
    for (const report of result.states) {
      expect(report).toMatchObject({
        status: 'incomplete',
        incomplete: [{ input: 'full:filing_tracks', code: 'file_missing' }],
        ledger: null,
        seats: null,
        gaps: null,
      });
    }
    const stored = await bucket.getJson(
      reportKeys.summary(result.summary.report_id),
      SummarySchema,
    );
    expect(stored?.status).toBe('incomplete');
  });

  it('a file whose bytes no longer match its manifest is changed, not read', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const other = await bucket.getBytes(bucketKeys.bundleFile(AFTER_VERSION, 'offices.ndjson.gz'));
    await bucket.putBytes(
      bucketKeys.bundleFile(BEFORE_VERSION, 'offices.ndjson.gz'),
      other ?? new Uint8Array(),
      'application/gzip',
    );
    const result = await runOfficeCoverageReport(context(bucket), options());
    expect(result.states.map((report) => report.incomplete)).toEqual([
      [{ input: 'full:offices', code: 'file_changed' }],
      [{ input: 'full:offices', code: 'file_changed' }],
    ]);
  });

  it('a manifest at a version key that names another version is moved', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    const moved = await bucket.getBytes(bucketKeys.bundleFile(AFTER_VERSION, 'manifest.json'));
    await bucket.putBytes(
      bucketKeys.bundleFile(BEFORE_VERSION, 'manifest.json'),
      moved ?? new Uint8Array(),
      'application/json',
    );
    const result = await runOfficeCoverageReport(context(bucket), options());
    expect(result.summary.edition.kinds.full).toEqual({
      status: 'missing',
      version: BEFORE_VERSION,
      code: 'manifest_moved',
    });
    expect(result.summary.status).toBe('incomplete');
    expect(result.states.every((report) => report.status === 'incomplete')).toBe(true);
  });

  it('a requested records version that is not there makes every state incomplete', async () => {
    const bucket = createMemoryBucket();
    await writeBundle(bucket, {
      version: BEFORE_VERSION,
      createdAt: BEFORE_AS_OF,
      rows: editionRows('before'),
    });
    const result = await runOfficeCoverageReport(context(bucket), options());
    expect(result.summary.edition.kinds.records).toEqual({
      status: 'missing',
      version: RECORDS_VERSION,
      code: 'manifest_missing',
    });
    expect(result.states.map((report) => report.incomplete)).toEqual([
      [{ input: 'records:manifest', code: 'manifest_missing' }],
      [{ input: 'records:manifest', code: 'manifest_missing' }],
    ]);
  });

  it('a file the revision should carry but the manifest leaves out is unlisted', async () => {
    const bucket = createMemoryBucket();
    const withoutForms = { ...editionRows('before') };
    delete withoutForms.forms;
    await writeBundle(bucket, {
      version: BEFORE_VERSION,
      createdAt: BEFORE_AS_OF,
      rows: withoutForms,
    });
    await writeRecords(bucket);
    const result = await runOfficeCoverageReport(context(bucket), options());
    expect(result.states[0]?.incomplete).toEqual([{ input: 'full:forms', code: 'file_unlisted' }]);
  });

  it('an older revision without the file reads the family as unmeasured, not missing', async () => {
    const bucket = createMemoryBucket();
    const older = { ...editionRows('before') };
    delete older.forms;
    delete older.finance_report_deadlines;
    delete older.campaign_links;
    await writeBundle(bucket, {
      version: BEFORE_VERSION,
      createdAt: BEFORE_AS_OF,
      rows: older,
      revision: 1,
    });
    const result = await runOfficeCoverageReport(
      context(bucket),
      options({
        kinds: {
          full: { from: 'version', version: BEFORE_VERSION },
          filings: ABSENT,
          records: ABSENT,
          money: ABSENT,
        },
      }),
    );
    expect(result.summary.status).toBe('complete');
    const ky = ledgerOf(result.states, 'KY');
    expect(ky.run.requirements['run.documents']).toMatchObject({ usable: 0 });
    expect(ky.run.routes.supported).toBe(0);
    expect(ky.run.routes.unmeasured_only).toBeGreaterThan(0);
  });

  it('a coverage report the manifest names but the home lacks makes the summary incomplete', async () => {
    const bucket = createMemoryBucket();
    await writeBundle(bucket, {
      version: BEFORE_VERSION,
      createdAt: BEFORE_AS_OF,
      rows: editionRows('before'),
      coverage: true,
    });
    await writeRecords(bucket);
    const missing = await runOfficeCoverageReport(context(bucket), options());
    expect(missing.summary.status).toBe('incomplete');
    expect(missing.summary.incomplete).toEqual([
      { input: 'coverage_report', code: 'report_missing' },
    ]);
    expect(missing.states.every((report) => report.status === 'complete')).toBe(true);

    const stats = fixtureStats(['KY', 'WA'], {
      KY: { offices: { total: 4, placeholder: 1 } },
      WA: { offices: { total: 5, placeholder: 0 } },
    });
    await bucket.putJson(bucketKeys.coverage(BEFORE_VERSION), stats, CoverageStatsSchema);
    const present = await runOfficeCoverageReport(context(bucket), options());
    expect(present.summary.status).toBe('complete');
    expect(ledgerOf(present.states, 'KY').discovery).toMatchObject({
      coverage_report_offices: 4,
      coverage_report_agrees: true,
    });
    expect(ledgerOf(present.states, 'WA').discovery).toMatchObject({
      coverage_report_offices: 5,
      coverage_report_agrees: false,
    });
  });
});

describe('incompatible editions', () => {
  it('refuses a filings bundle of another revision and writes nothing', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    await writeBundle(bucket, {
      version: FILINGS_VERSION,
      kind: 'filings',
      createdAt: '2027-03-01T11:00:00.000Z',
      rows: { filings: editionRows('before').filings ?? [] },
      revision: 21,
    });
    const keys = bucket.keys().length;
    await expect(
      runOfficeCoverageReport(
        context(bucket),
        options({
          kinds: {
            full: { from: 'version', version: BEFORE_VERSION },
            filings: { from: 'version', version: FILINGS_VERSION },
            records: ABSENT,
            money: ABSENT,
          },
        }),
      ),
    ).rejects.toThrow(EditionIncompatible);
    expect(bucket.keys().length).toBe(keys);
  });

  it('refuses an as-of instant before a pinned manifest was made', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    await expect(
      runOfficeCoverageReport(context(bucket), options({ asOf: '2027-02-01T00:00:00.000Z' })),
    ).rejects.toThrow(/full:created_after_as_of/);
  });

  it('reads candidacies from a pinned filings bundle of the same revision', async () => {
    const bucket = createMemoryBucket();
    await writeBothEditions(bucket);
    await writeBundle(bucket, {
      version: FILINGS_VERSION,
      kind: 'filings',
      createdAt: '2027-03-01T11:00:00.000Z',
      rows: { filings: (editionRows('before').filings ?? []).slice(0, 1) },
    });
    const result = await runOfficeCoverageReport(
      context(bucket),
      options({
        kinds: {
          full: { from: 'version', version: BEFORE_VERSION },
          filings: { from: 'version', version: FILINGS_VERSION },
          records: ABSENT,
          money: ABSENT,
        },
      }),
    );
    expect(ledgerOf(result.states, 'KY').support).toMatchObject({
      source: 'filings',
      candidacies: 1,
      unlinked: 0,
    });
    const stored = await bucket.getJson(
      reportKeys.state(result.summary.report_id, 'KY'),
      StateReportSchema,
    );
    expect(stored?.ledger?.support?.source).toBe('filings');
  });
});
