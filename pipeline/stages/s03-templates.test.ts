import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StateRules } from '@citizenrun/rules';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { zzStage1 } from '../__fixtures__/s04/zz-units.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { StageFailedSchema, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { ZZ_RULES } from '../templates/__fixtures__/zz-rules.ts';
import { citedNodes } from '../templates/cited.ts';
import { readTemplateFile } from '../templates/load.ts';
import { copyFragmentFixture } from '../templates/testing.ts';
import { validateTemplateText } from '../templates/validate.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { NAME_RULES_MATCHED, checkTemplates, makeS03Templates } from './s03-templates.ts';
import type { S03Deps } from './s03-templates.ts';
import { loadReferenceIds } from './shared/reference.ts';
import { repoRoot } from './shared/repo.ts';

const FIXTURES = join(import.meta.dirname, '..', 'templates', '__fixtures__');

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 's03-check-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function deps(
  rulesFor: (state: string) => StateRules | null = (st) => (st === 'ZZ' ? ZZ_RULES : null),
): S03Deps {
  return { templatesDir: dir, rulesFor, loadReference: () => loadReferenceIds(repoRoot()) };
}

async function edit(path: string, from: string, to: string): Promise<void> {
  const text = await readFile(path, 'utf8');
  expect(text).toContain(from);
  await writeFile(
    path,
    text.replace(from, () => to),
  );
}

describe('checkTemplates with template folders', () => {
  it('checkTemplates checks an unfinished folder by fragment', async () => {
    await copyFragmentFixture('zz-unfinished', join(dir, 'zz'));
    await edit(
      join(dir, 'zz', 'party.yaml'),
      'office_type: party-precinct-committee',
      'office_type: sheriff',
    );
    expect(await checkTemplates(deps())).toEqual([
      { state: 'ZZ/counties', ok: true, errors: [] },
      {
        state: 'ZZ/party',
        ok: false,
        errors: [
          {
            path: 'party.yaml: party_committee.offices.0.office_type',
            message: 'office type sheriff belongs to the counties family, not the party family',
          },
        ],
      },
    ]);
  });

  it('an unknown file in an unfinished folder is a failing line', async () => {
    await copyFragmentFixture('zz-unfinished', join(dir, 'zz'));
    await writeFile(join(dir, 'zz', 'notes.txt'), 'fixture\n');
    const lines = await checkTemplates(deps());
    expect(lines.map((line) => [line.state, line.ok])).toEqual([
      ['ZZ/counties', true],
      ['ZZ/party', true],
      ['ZZ/notes.txt', false],
    ]);
    expect(lines[2]?.errors).toEqual([
      { path: 'file', message: 'a template folder holds only state.yaml and the family fragments' },
    ]);
  });

  it('a single file beside an unfinished folder is checked with the folder by fragment', async () => {
    await copyFile(join(FIXTURES, 'zz-template.yaml'), join(dir, 'zz.yaml'));
    await copyFragmentFixture('zz-unfinished', join(dir, 'zz'));
    expect((await checkTemplates(deps())).map((line) => [line.state, line.ok])).toEqual([
      ['ZZ', true],
      ['ZZ/counties', true],
      ['ZZ/party', true],
    ]);
  });

  it('a folder state validates like its single file', async () => {
    await copyFragmentFixture('zz', join(dir, 'zz'));
    expect(await checkTemplates(deps())).toEqual([{ state: 'ZZ', ok: true, errors: [] }]);

    // The same template, the same cited paths, so grounding marks carry over unchanged.
    const reference = await loadReferenceIds(repoRoot());
    const ctx = { state: 'ZZ', ...reference, rules: ZZ_RULES, isFixture: false };
    const folder = validateTemplateText(await readTemplateFile(join(dir, 'zz')), ctx);
    const single = validateTemplateText(
      await readFile(join(FIXTURES, 'zz-template.yaml'), 'utf8'),
      ctx,
    );
    expect(folder.ok && single.ok).toBe(true);
    if (folder.ok && single.ok) {
      expect(folder.template).toEqual(single.template);
      expect(citedNodes(folder.template)).toEqual(citedNodes(single.template));
    }

    await edit(
      join(dir, 'zz', 'municipal.yaml'),
      'track_set: zz_nonpartisan',
      'track_set: zz_none',
    );
    expect(await checkTemplates(deps())).toEqual([
      {
        state: 'ZZ',
        ok: false,
        errors: [
          {
            path: 'municipal.yaml: government_types.0.offices.0.track_set',
            message: 'the rules module exports no such track set',
          },
        ],
      },
    ]);
  });

  it('a shape error of a folder state names the fragment', async () => {
    await copyFragmentFixture('zz', join(dir, 'zz'));
    await edit(join(dir, 'zz', 'courts.yaml'), 'value: 6', 'value: 99');
    const [line] = await checkTemplates(deps());
    expect(line?.ok).toBe(false);
    expect(line?.errors.map((error) => error.path)).toEqual([
      'courts.yaml: statewide.0.term_years.value',
    ]);
  });

  it('a merge error fails the state line with its fragment path', async () => {
    await copyFragmentFixture('bad-duplicate-county-set', join(dir, 'zz'));
    expect(await checkTemplates(deps())).toEqual([
      {
        state: 'ZZ',
        ok: false,
        errors: [{ path: 'courts.yaml: county_sets.0.id', message: 'duplicate county set id' }],
      },
    ]);
  });

  it('a placeholder in a fragment is named by its file and line', async () => {
    await copyFragmentFixture('zz', join(dir, 'zz'));
    await edit(
      join(dir, 'zz', 'party.yaml'),
      'term_years: null',
      "term_years: '<<placeholder: term>>'",
    );
    const [line] = await checkTemplates(deps());
    expect(line?.ok).toBe(false);
    expect(line?.errors.map((error) => error.message)).toEqual(['placeholder']);
    expect(line?.errors[0]?.path).toMatch(/^party\.yaml: line \d+$/);
  });

  it('a file beside a folder holding state.yaml is a failing line', async () => {
    await copyFile(join(FIXTURES, 'zz-template.yaml'), join(dir, 'zz.yaml'));
    await copyFragmentFixture('zz', join(dir, 'zz'));
    expect(await checkTemplates(deps())).toEqual([
      {
        state: 'ZZ',
        ok: false,
        errors: [
          {
            path: 'file',
            message: 'the state is both a template file and a folder with state.yaml',
          },
        ],
      },
    ]);
  });
});

describe('s03-templates name-rule matching check', () => {
  const CODE_URL = 'https://example.test/zz/code';

  async function writeStage1(bucket: ReturnType<typeof createMemoryBucket>) {
    const stage1 = zzStage1();
    const writer: StageModule = {
      id: 's01-base',
      milestone: 1,
      blockingChecks: [],
      states: () => Promise.resolve(['ZZ']),
      async run(_ctx, _state, opts) {
        return {
          files: [
            await opts.out.writeRows('jurisdictions', stage1.jurisdictions),
            await opts.out.writeRows('districts', stage1.districts),
          ],
          checks: [],
          datasets: {},
        };
      },
    };
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-11-21T20:00:00.000Z'),
      runId: 's01-seed',
    });
    const res = await runStage(writer, ctx, ['ZZ'], { dryRun: false });
    expect(res.exitCode).toBe(0);
  }

  it('fails name_rules_matched and names the rule when a name pattern matches no unit in stage 1', async () => {
    await copyFile(join(FIXTURES, 'zz-template.yaml'), join(dir, 'zz.yaml'));
    await edit(
      join(dir, 'zz.yaml'),
      "name_patterns: ['\\bwater\\b']",
      "name_patterns: ['^No Such Water$']",
    );
    const statutes = await readFile(join(FIXTURES, 'zz-statutes.html'), 'utf8');
    const bucket = createMemoryBucket();
    await writeStage1(bucket);
    const fetcher = fakeFetcher(bucket, {
      [CODE_URL]: { body: statutes, contentType: 'text/html; charset=utf-8' },
    });
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-11-21T20:00:00.000Z'),
      runId: 's03-fail',
    });
    const result = await runStage(makeS03Templates(deps()), ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    expect(result.summaries[0]?.failedChecks).toEqual([NAME_RULES_MATCHED]);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s03-templates', 'ZZ', ctx.runId),
      StageFailedSchema,
    );
    expect(failed?.checks).toEqual([
      { name: 'template_valid', passed: true, detail: 'errors=0' },
      {
        name: NAME_RULES_MATCHED,
        passed: false,
        detail: 'unmatched=1 checked=1 paths=special_districts.1.classifier.name_patterns',
      },
    ]);
    // Fails before grounding quotes so no HTTP requests are made.
    expect(fetcher.requests).toHaveLength(0);
  });

  it('passes name_rules_matched when every name pattern matches an active stage 1 unit', async () => {
    await copyFile(join(FIXTURES, 'zz-template.yaml'), join(dir, 'zz.yaml'));
    const statutes = await readFile(join(FIXTURES, 'zz-statutes.html'), 'utf8');
    const bucket = createMemoryBucket();
    await writeStage1(bucket);
    const fetcher = fakeFetcher(bucket, {
      [CODE_URL]: { body: statutes, contentType: 'text/html; charset=utf-8' },
    });
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-11-21T20:00:00.000Z'),
      runId: 's03-pass',
    });
    const result = await runStage(makeS03Templates(deps()), ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    expect(result.summaries[0]?.failedChecks).toEqual([]);
  });

  it('passes name_rules_matched with units_absent when stage 1 has not run', async () => {
    await copyFile(join(FIXTURES, 'zz-template.yaml'), join(dir, 'zz.yaml'));
    const statutes = await readFile(join(FIXTURES, 'zz-statutes.html'), 'utf8');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [CODE_URL]: { body: statutes, contentType: 'text/html; charset=utf-8' },
    });
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-11-21T20:00:00.000Z'),
      runId: 's03-absent',
    });
    const result = await runStage(makeS03Templates(deps()), ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    expect(result.summaries[0]?.failedChecks).toEqual([]);
  });
});
