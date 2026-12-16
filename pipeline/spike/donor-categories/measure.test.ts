import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  EVIDENCE_DIR,
  compileRules,
  donorSource,
  eligibleTexts,
  foldDonorLines,
  loadDraftRules,
  newMeasureState,
  normaliseText,
  rulesMeasurement,
  runRulesPart,
} from './measure.ts';
import type { MeasureState } from './measure.ts';

const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'spike',
  'donor-categories',
  '__fixtures__',
  'measure',
  'zz-indiv-donors.txt',
);
const NOW = new Date('2026-12-15T12:00:00.000Z');
/** Strings that stand for an individual's name, employer or occupation in the fixture. */
const MARKERS = [
  /fixture person/i,
  /fixture employer/i,
  /fixture occupation/i,
  /fixture city/i,
  /fixture-tran/i,
];

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function folded(): Promise<MeasureState> {
  const rules = await loadDraftRules();
  const { index } = await donorSource();
  const state = newMeasureState(rules, Buffer.from('fixture-salt'));
  await foldDonorLines(state, Readable.from([await readFile(FIXTURE)]), index);
  return state;
}

async function measured() {
  const rules = await loadDraftRules();
  const state = await folded();
  return {
    state,
    figures: rulesMeasurement(state, {
      cycle: 2026,
      now: NOW,
      draftVersion: rules.draft_version,
      excludeTypes: rules.indiv_transaction_types.exclude.map((type) => type.code),
      edition: {
        url: 'https://www.fec.gov/files/bulk-downloads/2026/indiv26.zip',
        lastModified: null,
        bytes: 1,
      },
    }),
  };
}

describe('the draft rules', () => {
  it('status words win over employer words', async () => {
    const classifier = compileRules(await loadDraftRules());
    expect(classifier.classifyRow('Smith Law Firm, LLC', 'Retired')).toEqual({
      code: 'st-retired',
      method: 'status',
      ruleId: null,
    });
    expect(classifier.classifyRow('RETIRED', 'ATTORNEY')).toMatchObject({ code: 'st-retired' });
    const { figures } = await measured();
    const retired = figures.by_category.find((row) => row.code === 'st-retired');
    expect(retired).toMatchObject({ cents: 10_000, rows: 1 });
    expect(
      figures.by_category.find((row) => row.code === 'naics-5411')?.by_method.employer.rows,
    ).toBe(0);
  });

  it('an uninformative employer falls through to the occupation', async () => {
    const classifier = compileRules(await loadDraftRules());
    expect(classifier.classifyRow('Information Requested', 'Attorney')).toEqual({
      code: 'naics-5411',
      method: 'occupation',
      ruleId: 'o-attorney',
    });
    expect(classifier.classifyRow('SELF-EMPLOYED', 'Registered Nurse')).toMatchObject({
      code: 'naics-62',
      method: 'occupation',
    });
    expect(classifier.classifyRow('N/A', 'NONE')).toEqual({ code: null, bothUninformative: true });
    const { figures } = await measured();
    expect(figures.by_category.find((row) => row.code === 'naics-5411')).toMatchObject({
      cents: 25_000,
      rows: 1,
      by_method: { occupation: { cents: 25_000, rows: 1 } },
    });
  });

  it('normalises to upper-case words and drops legal forms from employers only', async () => {
    expect(normaliseText('  Acme & Sons, Inc. ')).toBe('ACME SONS INC');
    const classifier = compileRules(await loadDraftRules());
    expect(classifier.normalise('employer', 'Acme & Sons, Inc.')).toBe('ACME SONS');
    expect(classifier.normalise('occupation', 'P.A.')).toBe('P A');
  });
});

describe('the measurement', () => {
  it('keeps receipts from individuals of the included types and counts what it skips', async () => {
    const { figures } = await measured();
    expect(figures.lines).toEqual({
      total: 17,
      bad: 0,
      memo: 1,
      other_entity: 1,
      bad_amount: 0,
      excluded_type: 2,
    });
    expect(figures.excluded_types).toEqual([
      { code: '22Y', rows: 1 },
      { code: '24T', rows: 1 },
    ]);
    // 100 + 250 + 4 x 50 + 25 + 5 x 40 + 300 dollars.
    expect(figures.kept).toEqual({ cents: 107_500, rows: 13 });
    expect(figures.classified).toMatchObject({ cents: 65_000, rows: 3 });
    expect(figures.not_classified).toMatchObject({ cents: 42_500, rows: 10 });
    expect(figures.sample.committees).toBe(1);
    expect(figures.sample.kept).toEqual({ cents: 77_500, rows: 12 });
  });

  it('a text used by four contributors is not eligible and one used by five is', async () => {
    const { state, figures } = await measured();
    expect(figures.sample.employer).toEqual({
      distinct: 4,
      eligible: 1,
      eligible_unclassified: 1,
      classified_by_rules: 1,
    });
    expect(
      eligibleTexts(state)
        .map((text) => `${text.field}:${text.text}`)
        .sort(),
    ).toEqual(['employer:FIXTURE EMPLOYER 5', 'occupation:FIXTURE OCCUPATION 5']);
    expect(figures.sample.eligible_unclassified_first_month).toEqual([
      { month: '2026-10', employer: 1, occupation: 1 },
    ]);
  });

  it('the same contributor twice counts once', async () => {
    const { state } = await measured();
    // Fixture Person 3 gave twice under FIXTURE EMPLOYER 4: four contributors, five rows.
    const texts = eligibleTexts(state).map((text) => text.text);
    expect(texts).not.toContain('FIXTURE EMPLOYER 4');
    const stat = state.sample.texts.employer.get('FIXTURE EMPLOYER 4');
    expect(stat?.hashes?.size).toBe(4);
    expect(stat?.cents).toBe(22_500);
  });

  it('no output field holds a name, an employer or an occupation', async () => {
    const bucket = createMemoryBucket();
    const zip = storedZip([{ name: 'itcont.txt', data: await readFile(FIXTURE) }]);
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      download: () => Promise.reject(new Error('not used')),
      async stream(req, consume) {
        await consume(Readable.from([zip]), {
          status: 200,
          contentType: 'application/zip',
          etag: null,
          lastModified: 'Mon, 14 Dec 2026 08:00:00 GMT',
          contentRange: null,
          contentLength: zip.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: zip.length,
          aborted: false,
        };
      },
    };
    const capture = captureLogger();
    const ctx = fixtureContext({ bucket, fetcher, now: NOW, log: capture.log });
    const root = await mkdtemp(join(tmpdir(), 'donor-spike-'));
    roots.push(root);
    expect(await runRulesPart(ctx, { cycle: 2026, root, rules: await loadDraftRules() })).toBe(0);
    const written = await readFile(join(root, EVIDENCE_DIR, 'rules.json'), 'utf8');
    expect(JSON.parse(written)).toMatchObject({
      cycle: 2026,
      edition: { last_modified: 'Mon, 14 Dec 2026 08:00:00 GMT' },
      kept: { rows: 13 },
    });
    const logged = capture.lines.map((line) => line.raw).join('\n');
    for (const marker of MARKERS) {
      expect(written).not.toMatch(marker);
      expect(logged).not.toMatch(marker);
    }
    expect([...bucket.keys()]).toEqual([]);
  });
});
