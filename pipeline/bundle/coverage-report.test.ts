import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LevelSchema, RefIdSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { dataDir } from '../lib/paths.ts';
import { NO_FETCHER, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule } from '../lib/runner.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { TemplateOutput } from '../templates/output.ts';
import {
  FIXTURE_AS_OF,
  FIXTURE_GENERATED_AT,
  FIXTURE_VERSION,
  ZERO_TYPE,
  fixtureOfficeTypes,
  fixtureStats,
  fixtureTallies,
  fixtureType,
  noOffices,
} from './__fixtures__/coverage-report/zz-stats.fixtures.ts';
import type { StateOverride } from './__fixtures__/coverage-report/zz-stats.fixtures.ts';
import {
  ZY_SELECTION_CITATION,
  ZZ_SELECTION_CITATION,
  zyTemplateOutput,
  zzTemplateOutput,
} from './__fixtures__/coverage-report/zz-template.fixtures.ts';
import { writeZzBundle, zzBundleRows } from './__fixtures__/coverage-report/zz-bundle.fixtures.ts';
import {
  CoverageReportError,
  JURISDICTIONS_51,
  OFFICE_TYPES_NOT_ELECTED,
  findLeftOut,
  renderCoverageReport,
  runCoverageReport,
  tallyBundle,
} from './coverage-report.ts';
import type { BundleTallies, LeftOut, PartyMethod } from './coverage-report.ts';
import { CoverageStatsSchema } from './coverage.ts';
import type { CoverageStats } from './coverage.ts';

const NOW = new Date(FIXTURE_GENERATED_AT);
const TYPES = fixtureOfficeTypes();
const TYPE_IDS = TYPES.map((type) => type.id);
const LEVELS: ReadonlyMap<string, string> = new Map(TYPES.map((type) => [type.id, type.level]));
const ELECTED_NOWHERE = '### No jurisdiction elects this type';

function context(bucket: MemoryBucket): RunContext {
  return fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
}

function render(
  stats: CoverageStats,
  opts: {
    tallies?: BundleTallies;
    partyMethods?: Readonly<Record<string, PartyMethod>>;
    leftOut?: LeftOut;
    notElected?: readonly string[];
  } = {},
): string {
  return renderCoverageReport({
    version: FIXTURE_VERSION,
    generatedAt: FIXTURE_GENERATED_AT,
    stats,
    tallies: opts.tallies ?? fixtureTallies(stats),
    partyMethods: opts.partyMethods ?? {},
    officeTypes: TYPES,
    leftOut: opts.leftOut ?? findLeftOut(stats, TYPE_IDS, opts.notElected ?? []),
    ...(opts.notElected === undefined ? {} : { notElected: opts.notElected }),
  });
}

/** The report's `## ` headings, in order. */
function headings(text: string): string[] {
  return text.split('\n').filter((line) => line.startsWith('## '));
}

/** The lines of the section whose heading starts `## <start>`, heading excluded. */
function section(text: string, start: string): string[] {
  const lines = text.split('\n');
  const from = lines.findIndex((line) => line.startsWith(`## ${start}`));
  expect(from, `no section ${start}`).toBeGreaterThanOrEqual(0);
  const to = lines.findIndex((line, i) => i > from && line.startsWith('## '));
  return lines.slice(from + 1, to === -1 ? undefined : to);
}

/** The Summary row of a jurisdiction, as its cells. */
function summaryRow(text: string, code: string): string[] {
  const row = section(text, 'Summary').find((line) => line.startsWith(`| ${code} |`));
  expect(row, `no summary row ${code}`).toBeDefined();
  return (row ?? '')
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim());
}

function without(codes: readonly string[], code: string): string[] {
  return codes.filter((c) => c !== code);
}

async function writeStats(bucket: MemoryBucket, stats: CoverageStats): Promise<void> {
  await bucket.putJson(bucketKeys.coverage(stats.version), stats, CoverageStatsSchema);
}

/** Writes each output as the one line of stage-out/s03-templates/<ST>/template.ndjson.gz, through the runner. */
async function writeTemplateOutputs(
  ctx: RunContext,
  outputs: readonly TemplateOutput[],
): Promise<void> {
  const byState = new Map(outputs.map((output) => [output.state, output]));
  const stage: StageModule = {
    id: 's03-templates',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve([...byState.keys()]),
    async run(_ctx, state, opts) {
      const output = byState.get(state);
      if (output === undefined) {
        throw new Error('no fixture output for the state');
      }
      return {
        files: [await opts.out.writeRows('template', [output])],
        checks: [],
        datasets: {},
      };
    },
  };
  const result = await runStage(stage, ctx, [...byState.keys()], { dryRun: false });
  expect(result.exitCode).toBe(0);
}

describe('findLeftOut and the Left out section', () => {
  it('no state or office type left out', () => {
    const stats = fixtureStats(JURISDICTIONS_51);
    expect(findLeftOut(stats, TYPE_IDS)).toEqual({ jurisdictions: [], officeTypes: [] });
    expect(render(stats)).toContain('## Left out\n\nNone.\n\n## ');
  });

  it('a missing jurisdiction is listed', () => {
    const all = fixtureStats(JURISDICTIONS_51);
    expect(render(all, { tallies: fixtureTallies(all, { names: { AK: 'Alaska' } }) })).toContain(
      '\n## Alaska (AK)\n',
    );
    const stats = fixtureStats(without(JURISDICTIONS_51, 'AK'));
    const leftOut = findLeftOut(stats, TYPE_IDS);
    expect(leftOut).toEqual({ jurisdictions: ['AK'], officeTypes: [] });
    const text = render(stats, { tallies: fixtureTallies(stats, { names: { AK: 'Alaska' } }) });
    expect(text).not.toContain('Alaska');
    expect(text).toContain('\n## AK (partial)\n\nNo offices in this bundle: left out.\n');
    expect(section(text, 'Left out')).toContain('- AK: no offices in the bundle.');
    expect(summaryRow(text, 'AK').at(-1)).toBe('partial');
  });

  it('a jurisdiction with no offices is listed', () => {
    const stats = fixtureStats(JURISDICTIONS_51, { WY: noOffices() });
    expect(stats.states.WY?.offices.total).toBe(0);
    expect(findLeftOut(stats, TYPE_IDS)).toEqual({ jurisdictions: ['WY'], officeTypes: [] });
    const text = render(stats);
    expect(section(text, 'WY (partial)')).toContain('No offices in this bundle: left out.');
    expect(section(text, 'WY')).toContain(
      '- Record completeness: 0 complete, 0 partial, 0 minimal',
    );
  });

  it('an office type with no office is listed', () => {
    const stats = fixtureStats(JURISDICTIONS_51, {
      '*': { by_office_type: { 'fire-district-board': ZERO_TYPE } },
    });
    const leftOut = findLeftOut(stats, TYPE_IDS, []);
    expect(leftOut).toEqual({ jurisdictions: [], officeTypes: ['fire-district-board'] });
    const text = render(stats, { leftOut, notElected: [] });
    expect(section(text, 'Left out')).toContain(
      '- Office type `fire-district-board`: no office in any jurisdiction.',
    );
    expect(text).not.toContain(ELECTED_NOWHERE);
  });

  it('an office type elected nowhere is listed apart', () => {
    const stats = fixtureStats(JURISDICTIONS_51, {
      '*': { by_office_type: { 'fire-district-board': ZERO_TYPE } },
    });
    const notElected = ['fire-district-board'];
    const leftOut = findLeftOut(stats, TYPE_IDS, notElected);
    expect(leftOut).toEqual({ jurisdictions: [], officeTypes: [] });
    const text = render(stats, { leftOut, notElected });
    expect(text).toContain(
      '## Left out\n\nNone.\n\n### No jurisdiction elects this type\n\n' +
        '- Office type `fire-district-board`: no jurisdiction of the 51 elects it.\n\n## ',
    );
    expect(headings(text)).toEqual([
      '## Summary',
      '## Left out',
      ...JURISDICTIONS_51.map((code) => `## ${code}`),
    ]);
  });

  it('a listed type that has offices is not listed apart', () => {
    const stats = fixtureStats(JURISDICTIONS_51, {
      '*': { by_office_type: { 'fire-district-board': null } },
      AK: { by_office_type: { 'fire-district-board': {} } },
    });
    const notElected = ['fire-district-board'];
    const leftOut = findLeftOut(stats, TYPE_IDS, notElected);
    expect(leftOut).toEqual({ jurisdictions: [], officeTypes: [] });
    const text = render(stats, { leftOut, notElected });
    expect(text).not.toContain(ELECTED_NOWHERE);
    const row = section(text, 'AK').find((line) => line.startsWith('| `fire-district-board` |'));
    expect(row).toBe(
      '| `fire-district-board` | 1 | 1 | 1 | 1 | 1 | 1 | medsl | 0 | 5 | 0 | 1 | 0 | 0 | |',
    );
    expect(section(text, 'AL').some((line) => line.includes('fire-district-board'))).toBe(false);
  });

  it('an id of notElected that has no office is never left out, whatever the default', () => {
    const stats = fixtureStats(JURISDICTIONS_51, {
      '*': { by_office_type: { 'fire-district-board': null } },
    });
    expect(findLeftOut(stats, TYPE_IDS, ['fire-district-board']).officeTypes).toEqual([]);
    expect(findLeftOut(stats, TYPE_IDS).officeTypes).toEqual(
      OFFICE_TYPES_NOT_ELECTED.includes('fire-district-board') ? [] : ['fire-district-board'],
    );
  });

  it('every listed id is an office type', async () => {
    const rows = await readYamlFile(
      join(dataDir(), 'office-types.yaml'),
      z.array(z.looseObject({ id: RefIdSchema, level: LevelSchema })),
    );
    const ids = rows.map((row) => row.id);
    const positions = OFFICE_TYPES_NOT_ELECTED.map((id) => ids.indexOf(id));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('JURISDICTIONS_51 holds the 50 states and DC, sorted, and no territory', () => {
    expect(JURISDICTIONS_51).toHaveLength(51);
    expect(JURISDICTIONS_51).toContain('DC');
    for (const territory of ['PR', 'GU', 'VI', 'AS', 'MP']) {
      expect(JURISDICTIONS_51).not.toContain(territory);
    }
    expect([...JURISDICTIONS_51].sort()).toEqual(JURISDICTIONS_51);
  });
});

describe('renderCoverageReport', () => {
  it('one section per jurisdiction', () => {
    const stats = fixtureStats([...JURISDICTIONS_51, 'ZZ']);
    const text = render(stats);
    const found = headings(text);
    expect(found.slice(0, 2)).toEqual(['## Summary', '## Left out']);
    expect(found.slice(2)).toEqual([...JURISDICTIONS_51, 'ZZ'].map((code) => `## ${code}`));
    expect(found).toHaveLength(54);
    expect(text.startsWith(`# Coverage report, bundle ${FIXTURE_VERSION}\n\nGenerated `)).toBe(
      true,
    );
    expect(text).toContain(`as of ${FIXTURE_AS_OF}, and the newest template outputs.`);
  });

  it('office-type columns', () => {
    const stats = fixtureStats(['ZZ'], {
      ZZ: {
        by_office_type: {
          'county-commission': {
            offices: 3,
            pay_known: 1,
            deadline_known: 3,
            fee_known: 2,
            signatures_known: 0,
            where_known: 3,
            results_source: 'medsl',
            confidence: { high: 4, medium: 3, low: 2 },
          },
        },
      },
    });
    const tallies = fixtureTallies(stats, {
      completeness: { ZZ: { 'county-commission': { complete: 1, partial: 1, minimal: 1 } } },
    });
    const lines = section(render(stats, { tallies }), 'ZZ');
    expect(lines).toContain(
      '| Office type | Offices | Pay known | Deadline known | Fee known | Signatures known | Where to file known | Results | High | Medium | Low | Complete | Partial | Minimal | |',
    );
    expect(lines).toContain(
      '| `county-commission` | 3 | 1 | 3 | 2 | 0 | 3 | medsl | 4 | 3 | 2 | 1 | 1 | 1 | partial |',
    );
    // Rows follow data/office-types.yaml.
    const rows = lines.filter((line) => line.startsWith('| `'));
    expect(rows.map((row) => row.split('`')[1])).toEqual(TYPE_IDS);
  });

  it('the three gaps', () => {
    const stats = fixtureStats(['ZZ'], {
      ZZ: {
        units: {
          county: 1,
          city: 3,
          township: 2,
          school_district: 2,
          special_district: 2,
          coop: 0,
          party: 0,
        },
        units_with_website: 4,
        districts: { exact: 7, parent_fallback: 2, county_approx: 0 },
      },
    });
    const lines = section(render(stats), 'ZZ');
    expect(lines).toContain(
      '- Units: 1 counties, 3 cities, 2 townships, 2 school districts, 2 special districts, 0 co-ops, 0 party units',
    );
    expect(lines).toContain('- Units with no listed website: 6 of 10 (partial)');
    expect(lines).toContain('- Ward seats without boundaries: 2 (partial)');
    expect(lines).toContain('- Special districts without boundaries: 0');
  });

  it('incumbent cash', async () => {
    const bucket = createMemoryBucket();
    const tallies = await tallyBundle(context(bucket), await writeZzBundle(bucket), LEVELS);
    expect(tallies.cash).toEqual({
      ZZ: {
        federal: { holders: 2, known: 1 },
        state: { holders: 0, known: 0 },
        local: { holders: 3, known: 0 },
      },
    });
    const stats = fixtureStats(['ZZ']);
    expect(section(render(stats, { tallies }), 'Fixture State (ZZ)')).toContain(
      '- Incumbent cash known: federal 1 of 2; state 0 of 0; local not known yet (3 holders)',
    );
    const known = render(stats, {
      tallies: {
        ...tallies,
        cash: {
          ZZ: {
            federal: { holders: 2, known: 1 },
            state: { holders: 3, known: 3 },
            local: { holders: 4, known: 1 },
          },
        },
      },
    });
    expect(known).toContain('- Incumbent cash known: federal 1 of 2; state 3 of 3; local 1 of 4\n');
    expect(section(render(stats), 'ZZ')).toContain('- Incumbent cash known: not known yet');
  });

  it('prints 3-way seat counts and on_hold per state and office kind when present', () => {
    const stats = fixtureStats(['ZZ'], {
      ZZ: {
        by_office_type: {
          'county-commission': {
            seats_with_person: 4,
            seats_with_address: 2,
            seats_with_neither: 1,
            seats_on_hold: 0,
          },
          'water-district-board': {
            seats_with_person: 0,
            seats_with_address: 0,
            seats_with_neither: 0,
            seats_on_hold: 5,
          },
          'party-precinct-committee': {
            seats_with_person: 10,
            seats_with_address: 3,
            seats_with_neither: 0,
            seats_on_hold: 0,
          },
        },
      },
    });
    const lines = section(render(stats), 'ZZ');
    expect(lines).toContain(
      '- Seats: 4 with_person, 2 with_address, 1 with_neither; 5 on_hold; party committees apart: 10 with_person, 3 with_address, 0 with_neither',
    );
    expect(lines).toContain(
      '| Office kind | with_person | with_address | with_neither | on_hold |',
    );
    expect(lines).toContain('| county-commission | 4 | 2 | 1 | 0 |');
    expect(lines).toContain('| water-district-board | 0 | 0 | 0 | 5 |');
  });

  it('filing adapter and blocked hosts', () => {
    const stats = fixtureStats(['ZY', 'ZZ'], {
      ZZ: {
        filing_adapter: { id: 'zz-fixture', status: 'adapter', reason: null },
        blocked_hosts: ['elections.fixture.example.gov'],
      },
      ZY: { filing_adapter: { id: null, status: 'none', reason: 'no statewide list' } },
    });
    const text = render(stats);
    expect(section(text, 'ZZ')).toContain('- Filing adapter: `zz-fixture`');
    expect(section(text, 'ZZ')).toContain(
      '- Blocked hosts: `elections.fixture.example.gov` (partial)',
    );
    expect(section(text, 'ZY')).toContain('- Filing adapter: none: no statewide list (partial)');
    expect(section(text, 'ZY')).toContain('- Blocked hosts: none');
    expect(summaryRow(text, 'ZZ')[8]).toBe('`zz-fixture`');
    expect(summaryRow(text, 'ZY')[8]).toBe('none');
  });

  it('every partial area is labelled', () => {
    const conditions: Readonly<Record<string, StateOverride>> = {
      QA: { template: 'invalid' },
      QB: { template: 'none' },
      QC: { rules: null },
      QD: { rules: { fixtures: 42, passing: false, newest_source: '2026-10-01' } },
      QE: { filing_adapter: { id: null, status: 'none', reason: 'no statewide list' } },
      QF: { blocked_hosts: ['elections.fixture.example.gov'] },
      QG: { units_with_website: 7 },
      QH: { districts: { exact: 10, parent_fallback: 1, county_approx: 0 } },
      QI: { districts: { exact: 10, parent_fallback: 0, county_approx: 1 } },
      QJ: { ai: { units_extracted: 5, units_queued: 1, budget_exhausted: false } },
      QK: { ai: { units_extracted: 5, units_queued: 0, budget_exhausted: true } },
      QL: { by_office_type: { mayor: { pay_known: 0 } } },
      QM: { by_office_type: { mayor: { results_source: 'estimate' } } },
      QN: {},
    };
    const stats = fixtureStats([...Object.keys(conditions), 'QZ'], conditions);
    const tallies = fixtureTallies(stats, {
      completeness: { QN: { mayor: { complete: 0, partial: 1, minimal: 0 } } },
    });
    const text = render(stats, { tallies });
    for (const code of Object.keys(conditions)) {
      expect(headings(text), code).toContain(`## ${code} (partial)`);
      expect(summaryRow(text, code).at(-1), code).toBe('partial');
    }
    expect(headings(text)).toContain('## QZ');
    expect(summaryRow(text, 'QZ').at(-1)).toBe('complete');
    expect(section(text, 'QZ').some((line) => line.includes('(partial)'))).toBe(false);
    expect(section(text, 'QK')).toContain(
      '- Crawled detail: 5 units extracted, 0 queued, AI budget used up this month (partial)',
    );
    expect(section(text, 'QN')).toContain(
      `- Record completeness: ${String(TYPE_IDS.length - 1)} complete, 1 partial, 0 minimal (partial)`,
    );
    expect(section(text, 'QA')).toContain('- Template: invalid (partial)');
    expect(section(text, 'QB')).toContain('- Template: none (partial)');
    expect(section(text, 'QD')).toContain('- Deadline rules: 42 fixtures, failing (partial)');
  });

  it('unknown values say not known yet', () => {
    const stats = fixtureStats(['ZZ'], { ZZ: { rules: null } });
    const text = render(stats, { tallies: { ...fixtureTallies(stats), completeness: {} } });
    const lines = section(text, 'ZZ');
    expect(lines).toContain('- Deadline rules: not known yet (partial)');
    expect(lines).toContain('- Party committee selection: not known yet');
    expect(lines).toContain('- Record completeness: not known yet (partial)');
    expect(lines).toContain('- Incumbent cash known: not known yet');
    expect(lines.find((line) => line.startsWith('| `mayor` |'))).toBe(
      '| `mayor` | 1 | 1 | 1 | 1 | 1 | 1 | medsl | 0 | 5 | 0 | not known yet | not known yet | not known yet | partial |',
    );
    expect(summaryRow(text, 'ZZ').slice(3, 6)).toEqual([
      'not known yet',
      'not known yet',
      'not known yet',
    ]);
    expect(summaryRow(text, 'ZZ')[7]).toBe('not known yet');
  });

  it('same inputs, same bytes', () => {
    const stats = fixtureStats([...JURISDICTIONS_51, 'ZZ'], {
      ZZ: { blocked_hosts: ['b.fixture.example.gov', 'a.fixture.example.gov'] },
    });
    const reordered: CoverageStats = {
      ...stats,
      states: Object.fromEntries(Object.entries(stats.states).reverse()),
    };
    const first = render(stats);
    expect(render(stats)).toBe(first);
    expect(render(reordered, { tallies: fixtureTallies(stats) })).toBe(first);
    expect(first).toContain('`a.fixture.example.gov`, `b.fixture.example.gov`');
  });
});

describe('tallyBundle', () => {
  it('completeness through the shared function', async () => {
    const bucket = createMemoryBucket();
    const tallies = await tallyBundle(context(bucket), await writeZzBundle(bucket), LEVELS);
    expect(tallies.asOf).toBe(FIXTURE_AS_OF);
    expect(tallies.stateNames).toEqual({ ZZ: 'Fixture State' });
    // Hand-worked labels: see the ZZ bundle fixture.
    expect(tallies.completeness).toEqual({
      ZZ: {
        'us-house': { complete: 1, partial: 0, minimal: 0 },
        'county-commission': { complete: 0, partial: 1, minimal: 0 },
        'school-board': { complete: 0, partial: 1, minimal: 1 },
        'party-precinct-committee': { complete: 0, partial: 0, minimal: 1 },
      },
    });
    const text = render(fixtureStats(['ZZ']), { tallies });
    expect(section(text, 'Fixture State (ZZ)')).toContain(
      '- Record completeness: 1 complete, 2 partial, 2 minimal (partial)',
    );
  });

  it("the next election uses the jurisdiction's day", async () => {
    const zoned = createMemoryBucket();
    const inZone = await tallyBundle(context(zoned), await writeZzBundle(zoned), LEVELS);
    // The deadline is the ZZ day of the bundle's created_at: still open there, so it is known.
    expect(inZone.completeness.ZZ?.['county-commission']).toEqual({
      complete: 0,
      partial: 1,
      minimal: 0,
    });
    // The same rows with the county in UTC, where that day has passed: the deadline is not known.
    const utc = createMemoryBucket();
    const inUtc = await tallyBundle(
      context(utc),
      await writeZzBundle(utc, zzBundleRows({ countyZone: 'Etc/UTC' })),
      LEVELS,
    );
    expect(inUtc.completeness.ZZ?.['county-commission']).toEqual({
      complete: 0,
      partial: 0,
      minimal: 1,
    });
  });

  it('refuses a bundle file that differs from its manifest entry', async () => {
    const bucket = createMemoryBucket();
    const manifestKey = await writeZzBundle(bucket);
    const offices = bucketKeys.bundleFile(FIXTURE_VERSION, 'offices.ndjson.gz');
    const other = await bucket.getBytes(
      bucketKeys.bundleFile(FIXTURE_VERSION, 'elections.ndjson.gz'),
    );
    await bucket.putBytes(offices, other ?? new Uint8Array(), 'application/gzip');
    await expect(tallyBundle(context(bucket), manifestKey, LEVELS)).rejects.toMatchObject({
      name: 'CoverageReportError',
      code: 'bundle_invalid',
    });
  });
});

describe('runCoverageReport', () => {
  it('the command exits 1 and still writes', async () => {
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    await writeStats(bucket, fixtureStats(without(JURISDICTIONS_51, 'AK')));
    await writeZzBundle(bucket);
    const result = await runCoverageReport(ctx, {
      version: FIXTURE_VERSION,
      out: null,
      dryRun: false,
    });
    expect(result.reportKey).toBe(`reports/coverage/${FIXTURE_VERSION}.md`);
    expect(result.leftOut).toEqual({ jurisdictions: ['AK'], officeTypes: [] });
    expect(result.partialStates).toContain('AK');
    const head = await bucket.head(result.reportKey);
    expect(head?.contentType).toBe('text/markdown; charset=utf-8');
    const bytes = await bucket.getBytes(result.reportKey);
    const text = new TextDecoder().decode(bytes ?? new Uint8Array());
    expect(text).toContain('- AK: no offices in the bundle.');
    expect(text).toContain(`Generated ${FIXTURE_GENERATED_AT} from reports/coverage/`);
  });

  it('party committee method', async () => {
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    await writeTemplateOutputs(ctx, [zzTemplateOutput(), zyTemplateOutput()]);
    expect(bucket.keys()).toContain('stage-out/s03-templates/ZZ/template.ndjson.gz');
    expect(bucket.keys().some((key) => key.endsWith('template.json'))).toBe(false);
    await writeStats(bucket, fixtureStats(['YY', 'ZY', 'ZZ']));
    await writeZzBundle(bucket);
    const result = await runCoverageReport(ctx, {
      version: FIXTURE_VERSION,
      out: null,
      dryRun: false,
    });
    const text = new TextDecoder().decode(
      (await bucket.getBytes(result.reportKey)) ?? new Uint8Array(),
    );
    expect(section(text, 'Fixture State (ZZ)')).toContain(
      `- Party committee selection: primary ballot (${ZZ_SELECTION_CITATION})`,
    );
    expect(section(text, 'ZY')).toContain(
      `- Party committee selection: none (no party committee offices) (${ZY_SELECTION_CITATION})`,
    );
    expect(section(text, 'YY')).toContain('- Party committee selection: not known yet');
  });

  it('writes the ZZ report to --out with the same bytes, and nothing on a dry run', async () => {
    const out = join(tmpdir(), 'coverage-report-test', 'zz.md');
    await rm(out, { force: true });
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    await writeTemplateOutputs(ctx, [zzTemplateOutput()]);
    await writeStats(
      bucket,
      fixtureStats(['ZZ'], {
        ZZ: {
          by_office_type: Object.fromEntries(
            TYPE_IDS.map((id) => [
              id,
              [
                'us-house',
                'county-commission',
                'school-board',
                'party-precinct-committee',
              ].includes(id)
                ? fixtureType({ offices: id === 'school-board' ? 2 : 1 })
                : null,
            ]),
          ),
          offices: { total: 5, placeholder: 1 },
        },
      }),
    );
    await writeZzBundle(bucket);

    const dry = await runCoverageReport(ctx, { version: FIXTURE_VERSION, out, dryRun: true });
    expect(await bucket.getBytes(dry.reportKey)).toBeNull();
    await expect(readFile(out)).rejects.toThrow();

    const result = await runCoverageReport(ctx, { version: FIXTURE_VERSION, out, dryRun: false });
    const local = await readFile(out, 'utf8');
    expect(
      new TextDecoder().decode((await bucket.getBytes(result.reportKey)) ?? new Uint8Array()),
    ).toBe(local);
    expect(local).toContain('## Fixture State (ZZ) (partial)');
    expect(result.leftOut.jurisdictions).toEqual(JURISDICTIONS_51);
  });

  it('stats missing', async () => {
    const bucket = createMemoryBucket();
    const run = runCoverageReport(context(bucket), {
      version: FIXTURE_VERSION,
      out: null,
      dryRun: false,
    });
    await expect(run).rejects.toBeInstanceOf(CoverageReportError);
    await expect(run).rejects.toMatchObject({
      code: 'stats_missing',
      objectKey: `reports/coverage/${FIXTURE_VERSION}.json`,
    });
  });

  it('stats that fail their schema read as missing', async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      bucketKeys.coverage(FIXTURE_VERSION),
      new TextEncoder().encode('{"version":"not a version"}'),
      'application/json',
    );
    await expect(
      runCoverageReport(context(bucket), { version: FIXTURE_VERSION, out: null, dryRun: false }),
    ).rejects.toMatchObject({ code: 'stats_missing' });
  });

  it('bundle missing', async () => {
    const bucket = createMemoryBucket();
    await writeStats(bucket, fixtureStats(['ZZ']));
    await expect(
      runCoverageReport(context(bucket), { version: FIXTURE_VERSION, out: null, dryRun: false }),
    ).rejects.toMatchObject({
      code: 'bundle_missing',
      objectKey: `bundles/${FIXTURE_VERSION}/manifest.json`,
    });
  });
});
