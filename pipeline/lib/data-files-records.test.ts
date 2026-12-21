import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { DATA_FILE_LOADERS } from './data-files.ts';
import {
  loadFecMappingSource,
  loadMotionRules,
  loadRubricFiles,
  loadScreenKeywords,
} from './data-files-records.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

/** A scratch data folder holding `files` (relative path to text) and a copy of issues.yaml. */
async function withData<T>(
  files: Readonly<Record<string, string>>,
  run: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'records-data-'));
  try {
    await copyFile(join(dataDir(), 'issues.yaml'), join(dir, 'issues.yaml'));
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function problemsOf(load: () => Promise<unknown>): Promise<readonly string[]> {
  const failure = await load().then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(DataFileError);
  return (failure as DataFileError).problems;
}

const RULES = {
  body: 'us-senate',
  version: '2026.1',
  rules: [
    { id: 'senate-table', match: { question_pattern: '^On the Motion to Table' }, kind: 'killing' },
  ],
  default: 'unknown',
};

function setFirstRule(file: Record<string, unknown>, key: string, value: unknown): void {
  const [first] = file['rules'] as Record<string, unknown>[];
  if (first === undefined) throw new Error('no rule');
  first[key] = value;
}

function rulesYaml(change: (file: Record<string, unknown>) => void): string {
  const file = structuredClone(RULES) as Record<string, unknown>;
  change(file);
  return stringify(file);
}

function family(issue: string, name: string, change: Record<string, unknown> = {}) {
  return {
    id: `${issue}.${name}`,
    topic_name: 'Fixture topic',
    effect_phrase: 'limit how much fixture rent can rise each year',
    reverse_phrase: 'remove a limit on how much fixture rent can rise',
    outcome_name: 'limits on fixture rent increases',
    topic_name_es: null,
    effect_phrase_es: null,
    reverse_phrase_es: null,
    outcome_name_es: null,
    exclusions: [],
    country: null,
    audit_full: false,
    sort: 1,
    version: '2026.1',
    examples: { counted: ['congress:119:hr:1834'], not_counted: [] },
    ...change,
  };
}

function rubricYaml(
  issue: string,
  change: Record<string, unknown> = {},
  familyChange: Record<string, unknown> = {},
) {
  return stringify({
    issue,
    version: '2026.1',
    topic_name: 'Fixture heading',
    topic_name_es: null,
    families: [family(issue, 'fixture-family', familyChange)],
    money: { subject: 'Fixture heading', scan_terms: [], exclusions: [], approved_on: null },
    ...change,
  });
}

describe('the record reference files', () => {
  it('the committed rule files, rubric files, screen keywords and mapping source validate', async () => {
    const rules = await loadMotionRules();
    expect([...rules.keys()].sort()).toEqual([
      'al-house',
      'al-senate',
      'az-house',
      'az-senate',
      'ca-house',
      'ca-senate',
      'co-house',
      'co-senate',
      'ct-house',
      'ct-senate',
      'dc-legislature',
      'de-house',
      'de-senate',
      'fl-house',
      'fl-senate',
      'ga-house',
      'ga-senate',
      'hi-house',
      'hi-senate',
      'ia-house',
      'ia-senate',
      'id-house',
      'id-senate',
      'il-house',
      'il-senate',
      'in-house',
      'in-senate',
      'ks-house',
      'ks-senate',
      'ky-house',
      'ky-senate',
      'ma-house',
      'ma-senate',
      'md-house',
      'md-senate',
      'me-house',
      'me-senate',
      'mi-house',
      'mi-senate',
      'mn-house',
      'mn-senate',
      'ms-house',
      'ms-senate',
      'mt-house',
      'mt-senate',
      'nd-house',
      'nd-senate',
      'ne-legislature',
      'nh-house',
      'nh-senate',
      'nj-house',
      'nj-senate',
      'nm-house',
      'nm-senate',
      'nv-house',
      'nv-senate',
      'ny-house',
      'ny-senate',
      'oh-house',
      'oh-senate',
      'ok-house',
      'ok-senate',
      'or-house',
      'or-senate',
      'pa-house',
      'pa-senate',
      'ri-house',
      'ri-senate',
      'sc-house',
      'sc-senate',
      'sd-house',
      'sd-senate',
      'tn-house',
      'tn-senate',
      'us-house',
      'us-senate',
      'ut-house',
      'ut-senate',
      'vt-house',
      'vt-senate',
      'wa-house',
      'wi-house',
      'wi-senate',
      'wv-house',
      'wv-senate',
      'wy-house',
      'wy-senate',
    ]);
    expect(Object.isFrozen(rules.get('us-senate'))).toBe(true);
    // Absent files are allowed: each loader gives an empty map or null for them.
    const rubric = await loadRubricFiles();
    for (const [issue, file] of rubric) expect(file.issue).toBe(issue);
    const keywords = await loadScreenKeywords();
    expect(keywords === null || Array.isArray(keywords)).toBe(true);
    const source = await loadFecMappingSource();
    expect(source?.project).toBe('fecfile');
    await withData({}, async (dir) => {
      expect((await loadMotionRules(dir)).size).toBe(0);
      expect((await loadRubricFiles(dir)).size).toBe(0);
      expect(await loadScreenKeywords(dir)).toBeNull();
      expect(await loadFecMappingSource(dir)).toBeNull();
    });
  });

  it('registers the four loaders with the start-of-command validation', () => {
    expect(DATA_FILE_LOADERS).toMatchObject({
      motionRules: loadMotionRules,
      rubric: loadRubricFiles,
      screenKeywords: loadScreenKeywords,
      fecMappingSource: loadFecMappingSource,
    });
  });

  it('an unknown key fails with its YAML path', async () => {
    await withData(
      {
        'records/motion-rules/us-senate.yaml': rulesYaml((file) => {
          setFirstRule(file, 'colour', 'blue');
        }),
      },
      async (dir) => {
        const problems = await problemsOf(() => loadMotionRules(dir));
        expect(problems).toHaveLength(1);
        expect(problems[0]).toMatch(/^.*us-senate\.yaml: rules\[0\]\.colour \(line \d+\): /);
        expect(problems[0]).not.toContain('blue');
      },
    );
  });

  it('a rule file with a placeholder fails', async () => {
    await withData(
      {
        'records/motion-rules/us-senate.yaml': rulesYaml((file) => {
          setFirstRule(file, 'match', { question_pattern: '<pattern>' });
        }),
        // Fixtures are never loaded, whatever they hold.
        'records/motion-rules/__fixtures__/us-senate/expected.yaml': 'x: "<pattern>"\n',
      },
      async (dir) => {
        expect(await problemsOf(() => loadMotionRules(dir))).toEqual([
          expect.stringMatching(
            /us-senate\.yaml: rules\[0\]\.match\.question_pattern: placeholder$/,
          ),
        ]);
      },
    );
    await withData(
      { 'records/motion-rules/__fixtures__/us-senate/expected.yaml': 'x: "<pattern>"\n' },
      async (dir) => {
        expect((await loadMotionRules(dir)).size).toBe(0);
      },
    );
  });

  it('a fast_track rule without fast_track_statute fails', async () => {
    const yaml = rulesYaml((file) => {
      file['statutes'] = { cra: ['providing for congressional disapproval under chapter 8'] };
      file['rules'] = [
        {
          id: 'senate-discharge-cra',
          match: { question_pattern: '^On the Motion to Discharge', statute: 'cra' },
          kind: 'fast_track',
        },
      ];
    });
    await withData({ 'records/motion-rules/us-senate.yaml': yaml }, async (dir) => {
      expect(await problemsOf(() => loadMotionRules(dir))).toEqual([
        expect.stringMatching(
          /rules\[0\]\.fast_track_statute \(line \d+\): fast_track_statute is given exactly/,
        ),
      ]);
    });
    const other = rulesYaml((file) => {
      file['rules'] = [
        {
          id: 'x',
          match: { question: 'On the Fixture' },
          kind: 'procedure',
          fast_track_statute: 'cra',
        },
      ];
      file['statutes'] = { cra: ['fixture'] };
    });
    await withData({ 'records/motion-rules/us-senate.yaml': other }, async (dir) => {
      expect((await problemsOf(() => loadMotionRules(dir))).join('\n')).toContain(
        'rules[0].fast_track_statute',
      );
    });
  });

  it('a rule naming a statute with no statutes entry fails', async () => {
    const yaml = rulesYaml((file) => {
      file['statutes'] = { cra: ['fixture'] };
      file['rules'] = [
        {
          id: 'senate-discharge-nea',
          match: { question_pattern: '^On the Motion to Discharge', statute: 'nea' },
          kind: 'fast_track',
          fast_track_statute: 'nea',
        },
      ];
    });
    await withData({ 'records/motion-rules/us-senate.yaml': yaml }, async (dir) => {
      const problems = await problemsOf(() => loadMotionRules(dir));
      expect(problems).toEqual([
        expect.stringMatching(
          /rules\[0\]\.match\.statute \(line \d+\): the statute has no entry in statutes/,
        ),
        expect.stringMatching(
          /rules\[0\]\.fast_track_statute \(line \d+\): the statute has no entry in statutes/,
        ),
      ]);
    });
  });

  it('a statutes block in a file whose rules name no statute fails', async () => {
    const yaml = rulesYaml((file) => {
      file['statutes'] = { cra: ['fixture'] };
    });
    await withData({ 'records/motion-rules/us-senate.yaml': yaml }, async (dir) => {
      expect(await problemsOf(() => loadMotionRules(dir))).toEqual([
        expect.stringMatching(
          /statutes \(line \d+\): a file whose rules name no statute has no statutes block/,
        ),
      ]);
    });
  });

  it('refuses a file named after another body, a pattern that does not compile, and a bare version number', async () => {
    await withData(
      { 'records/motion-rules/us-house.yaml': rulesYaml(() => undefined) },
      async (dir) => {
        expect(await problemsOf(() => loadMotionRules(dir))).toEqual([
          expect.stringMatching(/us-house\.yaml: body: the file is not named after its body$/),
        ]);
      },
    );
    const broken = rulesYaml((file) => {
      setFirstRule(file, 'match', { question_pattern: '(' });
      // A bare `2026.1` is read from its source text; a year alone is not a version.
      file['version'] = 2026;
    });
    await withData({ 'records/motion-rules/us-senate.yaml': broken }, async (dir) => {
      const problems = (await problemsOf(() => loadMotionRules(dir))).join('\n');
      expect(problems).toContain('rules[0].match.question_pattern');
      expect(problems).toContain('version');
    });
  });

  it('a rubric phrase starting with would fails', async () => {
    await withData(
      {
        'rubric/rent-housing.yaml': rubricYaml(
          'rent-housing',
          {},
          { effect_phrase: 'would limit how much rent can rise' },
        ),
      },
      async (dir) => {
        expect(await problemsOf(() => loadRubricFiles(dir))).toEqual([
          expect.stringMatching(
            /rent-housing\.yaml: families\[0\]\.effect_phrase \(line \d+\): rubric phrase rule starts_with_would$/,
          ),
        ]);
      },
    );
  });

  it('a rubric phrase naming a party fails', async () => {
    await withData(
      {
        'rubric/rent-housing.yaml': rubricYaml(
          'rent-housing',
          {},
          { outcome_name: 'the Republican fixture plan' },
        ),
        'rubric/climate.yaml': rubricYaml('climate', { topic_name_es: 'plan del Green  Party' }),
      },
      async (dir) => {
        const problems = await problemsOf(() => loadRubricFiles(dir));
        expect(problems).toEqual([
          expect.stringMatching(
            /climate\.yaml: topic_name_es \(line \d+\): rubric phrase rule party$/,
          ),
          expect.stringMatching(
            /rent-housing\.yaml: families\[0\]\.outcome_name \(line \d+\): rubric phrase rule party$/,
          ),
        ]);
        expect(problems.join('\n')).not.toContain('Republican');
      },
    );
  });

  it('a rubric topic name equal to the goal name fails', async () => {
    await withData(
      {
        'rubric/medicare-for-all.yaml': rubricYaml('medicare-for-all', {
          topic_name: 'Medicare for All',
        }),
      },
      async (dir) => {
        expect(await problemsOf(() => loadRubricFiles(dir))).toEqual([
          expect.stringMatching(
            /medicare-for-all\.yaml: topic_name: the topic name is the issue's goal name/,
          ),
        ]);
      },
    );
    await withData(
      {
        'rubric/medicare-for-all.yaml': rubricYaml('medicare-for-all', {
          topic_name: 'Health coverage',
        }),
      },
      async (dir) => {
        expect((await loadRubricFiles(dir)).get('medicare-for-all')?.topic_name).toBe(
          'Health coverage',
        );
      },
    );
  });

  it('a family id of another issue fails', async () => {
    await withData(
      {
        'rubric/rent-housing.yaml': rubricYaml(
          'rent-housing',
          {},
          { id: 'climate.fixture-family' },
        ),
      },
      async (dir) => {
        expect(await problemsOf(() => loadRubricFiles(dir))).toEqual([
          expect.stringMatching(
            /families\[0\]\.id \(line \d+\): not a family of the file's issue$/,
          ),
        ]);
      },
    );
    await withData({ 'rubric/climate.yaml': rubricYaml('rent-housing') }, async (dir) => {
      expect(await problemsOf(() => loadRubricFiles(dir))).toEqual([
        expect.stringMatching(/climate\.yaml: issue: the file is not named after its issue$/),
      ]);
    });
  });

  it('a rubric with a money block validates and one without fails', async () => {
    const money = {
      subject: 'Housing costs',
      scan_terms: ['HOUSING', 'TENANTS UNION'],
      exclusions: ['FIXTURE BANK'],
      approved_on: null,
    };
    await withData(
      {
        'rubric/rent-housing.yaml': rubricYaml('rent-housing', { money }),
        'rubric/climate.yaml': rubricYaml('climate'),
      },
      async (dir) => {
        const files = await loadRubricFiles(dir);
        expect(files.get('rent-housing')?.money.scan_terms).toEqual(['HOUSING', 'TENANTS UNION']);
        expect(files.get('climate')?.money.scan_terms).toEqual([]);
      },
    );
    await withData(
      { 'rubric/climate.yaml': rubricYaml('climate', { money: undefined }) },
      async (dir) => {
        expect((await problemsOf(() => loadRubricFiles(dir))).join('\n')).toContain('money');
      },
    );
    await withData(
      {
        'rubric/rent-housing.yaml': rubricYaml('rent-housing', {
          money: { ...money, scan_terms: ['GUN SAFETY'], approved_on: '2026-11-15' },
        }),
      },
      async (dir) => {
        expect((await problemsOf(() => loadRubricFiles(dir))).join('\n')).toContain(
          'money.scan_terms[0]',
        );
      },
    );
  });

  it('a screen keyword that does not compile fails', async () => {
    await withData(
      {
        'records/screen-keywords.yaml': stringify([
          { issue: 'rent-housing', keywords: ['\\brent\\b', 'tenant('], negatives: [] },
        ]),
      },
      async (dir) => {
        expect(await problemsOf(() => loadScreenKeywords(dir))).toEqual([
          expect.stringMatching(
            /screen-keywords\.yaml: \[0\]\.keywords\[1\] \(line \d+\): not a regular expression that compiles with flags iu$/,
          ),
        ]);
      },
    );
    await withData(
      {
        'records/screen-keywords.yaml': stringify([
          { issue: 'climate', keywords: ['\\bclimate\\b'], negatives: ['fixture'] },
        ]),
      },
      async (dir) => {
        expect(await loadScreenKeywords(dir)).toEqual([
          { issue: 'climate', keywords: ['\\bclimate\\b'], negatives: ['fixture'] },
        ]);
      },
    );
  });

  it('a mapping source whose hash differs fails', async () => {
    const source = {
      project: 'fecfile',
      version: 'a'.repeat(40),
      url: 'https://example.org/mappings.json',
      licence: 'Apache-2.0',
      sha256: 'b'.repeat(64),
    };
    await withData(
      {
        'funding/fec-mapping/source.json': JSON.stringify(source),
        'funding/fec-mapping/mapping.json': '{}',
      },
      async (dir) => {
        expect(await problemsOf(() => loadFecMappingSource(dir))).toEqual([
          expect.stringMatching(/source\.json: sha256: mapping\.json does not hash to it$/),
        ]);
      },
    );
    await withData(
      {
        'funding/fec-mapping/source.json': JSON.stringify({
          ...source,
          sha256: '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
        }),
        'funding/fec-mapping/mapping.json': '{}',
      },
      async (dir) => {
        expect((await loadFecMappingSource(dir))?.version).toBe('a'.repeat(40));
      },
    );
  });
});
