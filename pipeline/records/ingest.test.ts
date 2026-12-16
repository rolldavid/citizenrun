import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { labelFixedBlock } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { loadRecordsFiles, loadRubricFilesSync } from '../lib/data-files.ts';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import {
  BadStateError,
  createRecordsMethod,
  parseStateArg,
  recordsIngestStages,
} from './ingest.ts';
import { excerptRollCall, fixturesDir } from './motion-rules.fixtures.ts';
import { ingestRow } from './motion-rules.rows.fixtures.ts';
import { rubricFamilies, rubricForPrompt } from './rubric.ts';

const FILES = loadRecordsFiles(repoRoot());
const RUBRIC = loadRubricFilesSync(dataDir());
const BODIES: readonly RecordsBodyEntry[] = FILES.bodies ?? [];

describe('parseStateArg', () => {
  it('pilots expands from bodies.yaml in sort order', () => {
    expect(parseStateArg('pilots', BODIES)).toEqual([
      'NC',
      'WA',
      'TX',
      'LA',
      'VA',
      'AL',
      'AK',
      'AZ',
      'AR',
      'CA',
      'CO',
      'CT',
      'DE',
      'DC',
      'FL',
      'GA',
      'HI',
      'IA',
      'ID',
      'IL',
      'IN',
      'KS',
      'KY',
      'MA',
      'MD',
      'ME',
      'MI',
      'MN',
      'MO',
      'MS',
      'MT',
      'ND',
      'NE',
      'NH',
      'NJ',
      'NM',
      'NV',
      'NY',
      'OH',
      'OK',
      'OR',
      'PA',
      'RI',
      'SC',
      'SD',
      'TN',
      'UT',
      'VT',
      'WV',
      'WI',
      'WY',
    ]);
  });

  it('a comma list is kept', () => {
    expect(parseStateArg('TX,NC', BODIES)).toEqual(['TX', 'NC']);
  });

  it('unknown state throws', () => {
    expect(() => parseStateArg('ZZ', BODIES)).toThrow(BadStateError);
    // A real state with no Open States body, and a list holding one, are refused too.
    const withoutWyoming = BODIES.filter((body) => body.scope !== 'WY');
    expect(() => parseStateArg('WY', withoutWyoming)).toThrow(BadStateError);
    expect(() => parseStateArg('NC,WY', withoutWyoming)).toThrow(BadStateError);
    expect(() => parseStateArg('NC,ZZ', BODIES)).toThrow(BadStateError);
    expect(() => parseStateArg('all', BODIES)).toThrow(BadStateError);
    expect(() => parseStateArg('pilots', [])).not.toThrow();
    expect(parseStateArg('pilots', [])).toEqual([]);
  });
});

describe('createRecordsMethod', () => {
  it("the method classifies with the body's file", async () => {
    const method = createRecordsMethod(FILES, RUBRIC);
    // H.R. 1's motion to concur of 2025-07-03, as the House fixture set saves it.
    const rc = excerptRollCall(
      await readFile(join(fixturesDir('us-house'), 'house_119_1_190.csv'), 'utf8'),
    );
    const motion = `${rc.voteQuestion}: ${rc.voteDesc}`;
    const house = ingestRow({
      question: rc.voteQuestion,
      motion_text: motion,
      procedure: rc.voteDesc === '' ? [] : [rc.voteDesc],
      yes_count: 218,
      no_count: 214,
    });
    const [classified] = method.classify({ bodyKey: 'us-house', rollCalls: [house] });
    expect(classified?.rule_id).not.toBeNull();
    expect(classified?.kind).not.toBe('unknown');
    expect(classified?.contest).toBe('contested');
    // North Carolina has no motion-rule file yet: the same question is unknown, with no rule.
    const [state] = method.classify({
      bodyKey: 'nc-house',
      rollCalls: [{ ...house, body_key: 'nc-house', source_key: 'openstates:ocd-vote/fixture' }],
    });
    expect(state).toMatchObject({ kind: 'unknown', rule_id: null, yes_relation: 'none' });
  });

  it('labelBlockChars is the length of the label fixed block built from the rubric', () => {
    const method = createRecordsMethod(FILES, RUBRIC);
    const families = rubricFamilies(RUBRIC, [...RUBRIC.keys()]);
    expect(method.labelBlockChars()).toBe(labelFixedBlock(rubricForPrompt(families)).length);
    expect(method.labelBlockChars()).toBeGreaterThan(0);
    // An empty rubric still has the rules.
    expect(createRecordsMethod(FILES, new Map()).labelBlockChars()).toBeLessThan(
      method.labelBlockChars(),
    );
  });

  it('select, tie and decide run the rules for the tier', () => {
    const method = createRecordsMethod(FILES, RUBRIC);
    const [row] = method.classify({
      bodyKey: 'us-house',
      rollCalls: [ingestRow({ question: 'On Passage', yes_count: 220, no_count: 200 })],
    });
    if (row === undefined) throw new Error('no row');
    const selection = method.select({ bodyKey: 'us-house', tier: 'congress', rollCalls: [row] });
    expect(selection).toEqual([
      expect.objectContaining({ measure_key: 'congress:119:hr:1', selected: true }),
    ]);
    const map = method.tieVersions({
      bodyKey: 'us-house',
      tier: 'congress',
      rollCalls: [row],
      versions: [],
      today: '2026-12-09',
    });
    expect(map).toEqual([expect.objectContaining({ version_key: null })]);
    const [decided] = method.decide({ bodyKey: 'us-house', rollCalls: [row], versionMap: map });
    expect(decided?.not_counted_reason).toBe('no_version');
    const label = method.textToLabel({
      tier: 'state',
      abstract: 'A fixture abstract.',
      rawText: null,
      title: 'Fixture',
    });
    expect(label.basis).toBe('abstract');
  });
});

describe('recordsIngestStages', () => {
  it('gives the two ingest stages', () => {
    const stages = recordsIngestStages(FILES, RUBRIC, { states: ['NC'] });
    expect(stages.congress.id).toBe('s13-records-congress');
    expect(stages.openstates.id).toBe('s13-records-openstates');
  });
});
