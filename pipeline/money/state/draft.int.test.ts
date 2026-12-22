import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../../testing/setup.ts';
import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import { BUILD_ENV } from '../build-testing.ts';
import { addToCategoryCache, categoryInputHash } from '../categories/cache.ts';
import {
  fakeAdapterData,
  fakeEntries,
  fakeRepo,
  fakeStatewideEntry,
  fakeStatewideRepo,
  makeFakeEntry,
} from './__fixtures__/fake/zz-fake-adapter.ts';
import { writeFakeNicknames, writeFakeStageInputs } from './__fixtures__/fake/zz-fake-stage.ts';
import { DRAFT_FILES, draftEntityKey, runMoneyStateDraft } from './draft.ts';
import { runMoneyState } from './run.ts';
import type {
  StateAdapterEntry,
  StateContributionRow,
  StateSpendingRow,
  StateWindow,
} from './types.ts';

const NOW = '2026-06-01T12:00:00.000Z';
const DRAFT_DIR = join(import.meta.dirname, '__fixtures__', 'draft');
const HAL = 'openstates:ocd-person/zx-fixture-0001';
const ZX_IVY = 'openstates:ocd-person/zx-fixture-0010';

let bucket: DataBucket;
let scratch: string;

beforeEach(async () => {
  await resetStorage();
  bucket = (await getTestBucket('data')).bucket;
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'state-draft-')));
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DRAFT_DIR, name), 'utf8'));
}

function draftContributions(): StateContributionRow[] {
  return readFixture('zz-contributions.json') as StateContributionRow[];
}

function draftSpending(): StateSpendingRow[] {
  return readFixture('zz-spending.json') as StateSpendingRow[];
}

function context(fetcher: Fetcher = NO_FETCHER) {
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date(NOW),
    bucket,
    fetcher,
    log,
  });
  return {
    ctx,
    events: (event: string) =>
      lines.map((line) => line.parsed).filter((line) => line['event'] === event),
  };
}

/** The ZX entry over the fake adapter's ZX filers and the draft fixture's rows. */
function zxDraftEntry(contributions = draftContributions()) {
  return makeFakeEntry('ZX', {
    filers: fakeAdapterData('ZX').filers,
    contributions,
    spending: draftSpending(),
  });
}

/** The entry with every window its adapter is asked to read recorded, in order. */
function recordingWindows(inner: StateAdapterEntry): {
  entry: StateAdapterEntry;
  windows: StateWindow[];
} {
  const windows: StateWindow[] = [];
  return {
    windows,
    entry: {
      ...inner,
      create(classifier) {
        const adapter = inner.create(classifier);
        return {
          ...adapter,
          contributions(ctx, window) {
            windows.push(window);
            return adapter.contributions(ctx, window);
          },
        };
      },
    },
  };
}

function adaptersWith(entry: StateAdapterEntry): StateAdapterEntry[] {
  return [...fakeEntries().filter((e) => e.state !== entry.state), entry];
}

async function keys(): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('')) {
    out.push(info.key);
  }
  return out.sort();
}

function readYaml(dir: string, name: string): Record<string, unknown> {
  return parse(readFileSync(join(dir, name), 'utf8')) as Record<string, unknown>;
}

/** A fetcher that records every call and answers none. */
function recordingFetcher(): Fetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  const refuse = (req: FetchRequest) => {
    calls.push(req);
    return Promise.reject(new Error('a refused draft makes no request'));
  };
  return { calls, fetch: refuse, download: refuse, stream: refuse };
}

const OUTPUT_PREFIXES = ['stage-out/', 'reports/', 'bundles/', 'datasets/'];

describe('money-state --draft', { timeout: 60_000 }, () => {
  it("the draft writes only to --out: the bucket's keys under stage-out/, reports/, bundles/ and datasets/ are unchanged", async () => {
    const { ctx } = context();
    await writeFakeStageInputs(ctx, 'ZX');
    await writeFakeNicknames(ctx);
    const before = await keys();
    const out = join(scratch, 'zx');
    expect(
      await runMoneyStateDraft(ctx, 'ZX', out, {
        repoRoot: fakeRepo(),
        adapters: adaptersWith(zxDraftEntry()),
      }),
    ).toBe(0);
    const after = await keys();
    for (const prefix of OUTPUT_PREFIXES) {
      expect(after.filter((key) => key.startsWith(prefix))).toEqual(
        before.filter((key) => key.startsWith(prefix)),
      );
    }
    expect(after).toEqual(before);
    expect(readdirSync(out).sort()).toEqual(Object.values(DRAFT_FILES).sort());
  });

  it('spellings merge by the draft key and organisations are listed by dollars until half is covered', async () => {
    const { ctx } = context();
    await writeFakeStageInputs(ctx, 'ZX');
    // A grounded model answer for one spelling: the draft proposes it with the words that show it.
    const files = await loadCategoryFiles();
    const version = files.scheme.scheme_version;
    await addToCategoryCache(bucket, [
      {
        hash: categoryInputHash(
          version,
          DONOR_PROMPT_VERSION,
          'organisation',
          'FIXTURE NURSES UNION',
        ),
        field: 'organisation',
        code: 'ig-labor',
        quote_start: 8,
        quote_end: 20,
        model: 'fixture-model',
        scheme_version: version,
        prompt_version: DONOR_PROMPT_VERSION,
        decided_on: '2026-05-01',
      },
    ]);
    const out = join(scratch, 'zx');
    await runMoneyStateDraft(ctx, 'ZX', out, {
      repoRoot: fakeRepo(),
      adapters: adaptersWith(zxDraftEntry()),
    });
    const donors = readYaml(out, DRAFT_FILES.donors);
    expect(donors['state']).toBe('ZX');
    expect(donors['drafted_on']).toBe('2026-06-01');
    expect(donors['organisation_cents']).toBe(1_200_000);
    expect(donors['covered_cents']).toBe(850_000);
    expect(donors['proposed']).toEqual([
      {
        key: 'state:ZX:fixture-builders-assn',
        name: 'FIXTURE BUILDERS ASSN',
        cents: 500_000,
        rows: 2,
        filers: 1,
        spellings: [
          { spelling: 'FIXTURE BUILDERS ASSN', cents: 400_000, rows: 1 },
          { spelling: 'Fixture Builders Association, Inc.', cents: 100_000, rows: 1 },
        ],
        recipients: [{ filer_id: 'ZX-F-1', cents: 500_000, rows: 2 }],
        category: null,
        category_quote: null,
      },
      {
        key: 'state:ZX:fixture-nurses-union',
        name: 'FIXTURE NURSES UNION',
        cents: 350_000,
        rows: 2,
        filers: 1,
        spellings: [
          { spelling: 'FIXTURE NURSES UNION', cents: 300_000, rows: 1 },
          { spelling: 'Fixture Nurses Union PAC', cents: 50_000, rows: 1 },
        ],
        recipients: [{ filer_id: 'ZX-F-1', cents: 350_000, rows: 2 }],
        category: 'ig-labor',
        category_quote: 'NURSES UNION',
      },
    ]);
    expect(donors['remaining']).toEqual([
      { key: 'FIXTURE ENERGY', cents: 200_000, rows: 1, spellings: 1 },
      { key: 'FIXTURE TRIBE', cents: 150_000, rows: 1, spellings: 1 },
    ]);
  });

  it('party and caucus organisations and spending sponsors are listed apart', async () => {
    const { ctx } = context();
    await writeFakeStageInputs(ctx, 'ZX');
    const out = join(scratch, 'zx');
    await runMoneyStateDraft(ctx, 'ZX', out, {
      repoRoot: fakeRepo(),
      adapters: adaptersWith(zxDraftEntry()),
    });
    const party = readYaml(out, DRAFT_FILES.partyCaucus);
    expect(party['party_caucus']).toEqual([
      {
        key: 'state:ZX:fixture-county-party',
        name: 'FIXTURE COUNTY PARTY',
        cents: 70_000,
        rows: 1,
        filers: 1,
        spellings: [{ spelling: 'FIXTURE COUNTY PARTY', cents: 70_000, rows: 1 }],
        recipients: [{ filer_id: 'ZX-F-1', cents: 70_000, rows: 1 }],
        category: null,
        category_quote: null,
      },
    ]);
    expect(readYaml(out, DRAFT_FILES.sponsors)['sponsors']).toEqual([
      {
        key: 'FIXTURE VOTERS',
        name: 'FIXTURE VOTERS PAC',
        spellings: ['FIXTURE VOTERS PAC', 'Fixture Voters PAC'],
        support_cents: 200_000,
        oppose_cents: 50_000,
      },
    ]);
    const donorsText = readFileSync(join(out, DRAFT_FILES.donors), 'utf8');
    expect(donorsText).not.toContain('PARTY');
    expect(donorsText).not.toContain('VOTERS');
  });

  it('the draft runs for ZX, whose table is not reviewed', async () => {
    const { ctx } = context();
    await writeFakeStageInputs(ctx, 'ZX');
    const deps = { repoRoot: fakeRepo(), adapters: adaptersWith(zxDraftEntry()) };
    expect((await runMoneyState(ctx, 'ZX', deps)).reason).toBe('no_reviewed_table');
    const out = join(scratch, 'zx');
    expect(await runMoneyStateDraft(ctx, 'ZX', out, deps)).toBe(0);
    expect(readYaml(out, DRAFT_FILES.links)).toEqual({
      state: 'ZX',
      drafted_on: '2026-06-01',
      persons: [
        {
          person: HAL,
          name: 'Hal Fixturer',
          role: 'officeholder',
          office: 'zx-house-district-1',
          seat_group: 'house',
          chamber: 'house',
          district: 1,
          election_year: null,
          proposals: [
            {
              filer_id: 'ZX-F-1',
              filer_name: 'Hal Fixturer',
              office_text: 'STATE REPRESENTATIVE',
              district: '1',
              election_year: 2026,
              cycle: 2026,
              tier: 'chamber_district_family',
              outcome: 'proposed',
              agreeing_tokens: expect.arrayContaining(['FIXTURER']) as unknown,
              given_name_rule: 'exact',
              entry: {
                person: HAL,
                scope: 'ZX',
                decision: 'link',
                cycle: 2026,
                fec_candidate_id: null,
                fec_committee_id: null,
                state_filer_id: 'ZX-F-1',
                link_kind: 'campaign',
                decided_on: null,
              },
            },
          ],
        },
      ],
    });
    const summary = JSON.parse(readFileSync(join(out, DRAFT_FILES.summary), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(summary).toMatchObject({
      state: 'ZX',
      adapter: 'wa-pdc',
      drafted_on: '2026-06-01',
      persons: { officeholder: 1, candidate: 0, both: 0 },
      proposals: { proposed: 1, given_name_disagrees: 0, ambiguous: 0, unique_name_match: 0 },
      queue: { state_link_proposed: 1 },
      links_used: { state_rule: 0, name_match: 0 },
      rows_read: 8,
      rows_by_category: { organisation: 6, party_caucus: 1, individual: 1, self: 0 },
      organisation_cents: 1_200_000,
      covered_cents: 850_000,
      proposed_count: 2,
      remaining_count: 2,
      party_caucus_count: 1,
      sponsor_count: 1,
    });
  });

  it('the draft refuses a state with no registered adapter (no_adapter) and a registered state with no scopes.yaml entry (no_scope_entry), before any request, logging one money_state.refused line and writing nothing to --out', async () => {
    const fetcher = recordingFetcher();
    const out = join(scratch, 'refused');
    const unregistered = context(fetcher);
    expect(
      await runMoneyStateDraft(unregistered.ctx, 'ZY', out, {
        repoRoot: fakeRepo(),
        adapters: fakeEntries(),
      }),
    ).toBe(1);
    expect(unregistered.events('money_state.refused')).toEqual([
      expect.objectContaining({ state: 'ZY', reason: 'no_adapter' }),
    ]);
    const noScope = context(fetcher);
    const zw = makeFakeEntry('ZW', fakeAdapterData('ZX'));
    expect(
      await runMoneyStateDraft(noScope.ctx, 'ZW', out, {
        repoRoot: fakeRepo(),
        adapters: [...fakeEntries(), zw],
      }),
    ).toBe(1);
    expect(noScope.events('money_state.refused')).toEqual([
      expect.objectContaining({ state: 'ZW', reason: 'no_scope_entry' }),
    ]);
    expect(fetcher.calls).toEqual([]);
    expect(existsSync(out)).toBe(false);
    expect(await keys()).toEqual([]);
  });

  it('an out folder inside the repository that git does not ignore is refused with exit 2 and nothing is written', async () => {
    const repo = join(scratch, 'repo');
    cpSync(fakeRepo(), repo, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo, stdio: 'ignore' });
    writeFileSync(join(repo, '.gitignore'), 'drafts/\n');
    const { ctx, events } = context();
    await writeFakeStageInputs(ctx, 'ZX');
    const deps = { repoRoot: repo, adapters: adaptersWith(zxDraftEntry()) };
    const tracked = join(repo, 'review', 'zx');
    expect(await runMoneyStateDraft(ctx, 'ZX', tracked, deps)).toBe(2);
    expect(events('draft.out_not_ignored')).toEqual([expect.objectContaining({ state: 'ZX' })]);
    expect(existsSync(join(repo, 'review'))).toBe(false);
    expect(await runMoneyStateDraft(ctx, 'ZX', repo, deps)).toBe(2);
    expect(existsSync(join(repo, DRAFT_FILES.summary))).toBe(false);
    // The same repository's ignored folder takes the draft.
    const ignored = join(repo, 'drafts', 'zx');
    expect(await runMoneyStateDraft(ctx, 'ZX', ignored, deps)).toBe(0);
    expect(readdirSync(ignored).sort()).toEqual(Object.values(DRAFT_FILES).sort());
  });

  it('an individual row that carries a name breaks the adapter contract: exit 1 and nothing written', async () => {
    const { ctx, events } = context();
    await writeFakeStageInputs(ctx, 'ZX');
    const rows = draftContributions().map((row) =>
      row.contributorClass === 'IND' ? { ...row, organisationName: 'FIXTURE MISLABELLED' } : row,
    );
    const out = join(scratch, 'breach');
    expect(
      await runMoneyStateDraft(ctx, 'ZX', out, {
        repoRoot: fakeRepo(),
        adapters: adaptersWith(zxDraftEntry(rows)),
      }),
    ).toBe(1);
    expect(events('money_state.draft_failed')).toEqual([
      expect.objectContaining({ state: 'ZX', reason: 'adapter_contract', rows: 1 }),
    ]);
    expect(existsSync(out)).toBe(false);
  });

  it("draftEntityKey drops legal and PAC words and the state's name", () => {
    const spellings = [
      'Washington Fixture Assn PAC',
      'WA FIXTURE ASSOCIATION',
      'Fixture Association, Inc.',
    ];
    const keysOf = spellings.map((spelling) => draftEntityKey(spelling, 'WA', ['WASHINGTON']));
    expect(new Set(keysOf)).toEqual(new Set(['FIXTURE ASSN']));
  });

  it('a ZX statewide window under election_cycle_by_chamber spans the statewide term, and the draft shows each seat group', async () => {
    const { ctx } = context();
    await writeFakeStageInputs(ctx, 'ZX');
    await writeFakeNicknames(ctx);
    const repoRoot = fakeStatewideRepo({ ZX: 'election_cycle_by_chamber' });
    const terms = { termYears: { house: 2, senate: 4 } };
    const recorded = recordingWindows(
      fakeStatewideEntry('ZX', { ...terms, statewideTermYears: 4 }),
    );
    const out = join(scratch, 'zx-statewide');
    expect(
      await runMoneyStateDraft(ctx, 'ZX', out, {
        repoRoot,
        adapters: adaptersWith(recorded.entry),
      }),
    ).toBe(0);
    expect(
      recorded.windows.map((w) => [w.cycle, w.seatGroup, w.chamber, w.from, w.to, w.filerIds]),
    ).toEqual([
      [2026, 'house', 'house', '2025-01-01', '2026-12-31', ['ZX-F-1']],
      [2026, 'statewide', null, '2023-01-01', '2026-12-31', ['ZX-F-9']],
    ]);
    const links = readYaml(out, DRAFT_FILES.links) as { persons: Record<string, unknown>[] };
    expect(
      links.persons.map((p) => [p['person'], p['office'], p['seat_group'], p['chamber']]),
    ).toEqual([
      [HAL, 'zx-house-district-1', 'house', 'house'],
      [ZX_IVY, 'zx-governor', 'statewide', null],
    ]);
    expect(links.persons[1]?.['proposals']).toEqual([
      expect.objectContaining({
        filer_id: 'ZX-F-9',
        office_text: 'GOVERNOR',
        tier: 'office_full_name',
        outcome: 'proposed',
        cycle: 2026,
      }),
    ]);

    // Without the statewide term the draft fails profile_invalid and writes nothing.
    const { ctx: again, events } = context();
    const noTerm = join(scratch, 'zx-no-term');
    expect(
      await runMoneyStateDraft(again, 'ZX', noTerm, {
        repoRoot,
        adapters: adaptersWith(fakeStatewideEntry('ZX', terms)),
      }),
    ).toBe(1);
    expect(events('money_state.draft_failed')).toEqual([
      expect.objectContaining({ state: 'ZX', reason: 'profile_invalid' }),
    ]);
    expect(existsSync(noTerm)).toBe(false);
  });
});
