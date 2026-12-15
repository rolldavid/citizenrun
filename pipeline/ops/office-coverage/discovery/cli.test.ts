import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repoRoot } from '../../../lib/paths.ts';
import { AS_OF, expectedRow, fixtureUnit } from './__fixtures__/zz-discovery.fixtures.ts';
import { DiscoveryArgsError, parseDiscoveryArgs, parseNdjson, runDiscovery } from './cli.ts';
import { REPORT_FILES } from './report.ts';
import { UnitLineSchema } from './schema.ts';

const dirs: string[] = [];

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'discovery-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('parseDiscoveryArgs', () => {
  it('needs --out, takes every state by default and refuses unknown codes and bad dates', () => {
    expect(() => parseDiscoveryArgs([])).toThrow(DiscoveryArgsError);
    const all = parseDiscoveryArgs(['--out', 'x']);
    expect(all.states).toHaveLength(51);
    expect(all.asOf).toBeNull();
    expect(parseDiscoveryArgs(['--out', 'x', '--states', 'wa, tx']).states).toEqual(['WA', 'TX']);
    expect(() => parseDiscoveryArgs(['--out', 'x', '--states', 'ZZ'])).toThrow(/unknown state/);
    expect(() => parseDiscoveryArgs(['--out', 'x', '--as-of', '12/01/2026'])).toThrow(/YYYY/);
  });
});

describe('parseNdjson', () => {
  it('names the line that does not match, never its content', () => {
    const good = JSON.stringify(fixtureUnit({ key: 'census:990001' }));
    expect(parseNdjson(`${good}\n\n`, UnitLineSchema, 'units')).toHaveLength(1);
    expect(() =>
      parseNdjson(`${good}\n{"key":"Fixture Secret"}\n`, UnitLineSchema, 'units'),
    ).toThrow(/^units line 2 does not match its schema$/);
  });
});

describe('runDiscovery', () => {
  it('writes every report file from local templates, units and expected rows', async () => {
    const root = await scratch();
    const templates = join(root, 'templates');
    await mkdir(templates);
    await copyFile(
      join(repoRoot(), 'pipeline', 'templates', '__fixtures__', 'zz-template.yaml'),
      join(templates, 'zz.yaml'),
    );
    const units = join(root, 'units.ndjson');
    await writeFile(units, `${JSON.stringify(fixtureUnit({ key: 'census:990001' }))}\n`);
    const expected = join(root, 'expected.ndjson');
    await writeFile(
      expected,
      `${JSON.stringify(
        expectedRow({
          source_id: 'c-commission',
          unit_key: 'census:990001',
          office_type: 'county-commission',
          seats: 7,
        }),
      )}\n`,
    );
    const stageMap = join(root, 'stages.json');
    await writeFile(stageMap, JSON.stringify({ review: 'fixture-review-lane' }));
    const out = join(root, 'out');
    const summary = await runDiscovery(
      {
        out,
        states: ['ZZ'],
        asOf: AS_OF,
        units,
        expected,
        contests: null,
        stageMap,
        templates,
      },
      '2000-01-01',
    );
    expect(summary).toMatchObject({
      as_of: AS_OF,
      units_traced: 1,
      dispositions: { matched: 1 },
      exceptions: { office_unconfirmed: 1, seat_count_mismatch: 1 },
    });
    const written = new Map<string, string>();
    for (const name of REPORT_FILES) {
      written.set(name, await readFile(join(out, name), 'utf8'));
    }
    expect(written.get('collisions.ndjson')).toBe('');
    expect(written.get('unmeasured.ndjson')).toBe('');
    expect(written.get('traces.ndjson')?.trim().split('\n')).toHaveLength(1);
    const exceptions = (await readFile(join(out, 'exceptions.ndjson'), 'utf8')).trim().split('\n');
    expect(
      exceptions.map((line) => JSON.parse(line) as { code: string; stage: string | null }),
    ).toEqual([
      expect.objectContaining({ code: 'office_unconfirmed', stage: 'fixture-review-lane' }),
      expect.objectContaining({ code: 'seat_count_mismatch', stage: 'fixture-review-lane' }),
    ]);
  });

  it('reads a single-file and a folder template from the repository with no units', async () => {
    const out = join(await scratch(), 'out');
    const summary = await runDiscovery(
      {
        out,
        states: ['WA', 'CA', 'AK'],
        asOf: AS_OF,
        units: null,
        expected: null,
        contests: null,
        stageMap: null,
        templates: null,
      },
      '2000-01-01',
    );
    expect(summary).toMatchObject({ units_traced: 0, unmeasured_cells: 3 });
    const unmeasured = (await readFile(join(out, 'unmeasured.ndjson'), 'utf8')).trim().split('\n');
    expect(
      unmeasured.map((line) => (JSON.parse(line) as { state: string; reason: string }).reason),
    ).toEqual(['no_template_and_no_units', 'no_units', 'no_units']);
  }, 30_000);
});
