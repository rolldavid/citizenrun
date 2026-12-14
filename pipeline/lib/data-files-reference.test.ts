// The reference data files of the records and funding families: YAML reading, the placeholder
// rule, every file's schema, the cross-file rules and the repository's own files.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { z } from 'zod';
import {
  RubricMoneyBlockSchema,
  SourceEntrySchema,
  RULE_FILE_MISSING,
  checkRecordsFiles,
  isPlaceholder,
  loadFundingFiles,
  loadRecordsDir,
  loadRecordsFiles,
  loadRubricFilesSync,
  parseDataYaml,
} from './data-files.ts';
import type { RecordsFiles } from './data-files.ts';
import { loadFundingDir } from './data-files-funding.ts';
import { parseDataFile } from './data-files-yaml.ts';
import { dataDir, repoRoot } from './paths.ts';
import { DataFileError } from './yaml.ts';

const UUID = '00000000-0000-4000-8000-000000000001';
const VERSION_KEY = 'congress:119:hr:23@eh';

/** A scratch data folder holding `files` and copies of issues.yaml and office-types.yaml. */
function withData<T>(files: Readonly<Record<string, string>>, run: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'reference-data-'));
  try {
    copyFileSync(join(dataDir(), 'issues.yaml'), join(dir, 'issues.yaml'));
    copyFileSync(join(dataDir(), 'office-types.yaml'), join(dir, 'office-types.yaml'));
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function problemsOf(load: () => unknown): readonly string[] {
  try {
    load();
  } catch (error) {
    expect(error).toBeInstanceOf(DataFileError);
    return (error as DataFileError).problems;
  }
  throw new Error('the load did not fail');
}

function passes(files: Readonly<Record<string, string>>): RecordsFiles {
  return withData(files, (dir) => loadRecordsDir(dir));
}

function fails(files: Readonly<Record<string, string>>, path: string): void {
  const problems = withData(files, (dir) => problemsOf(() => loadRecordsDir(dir))).join('\n');
  expect(problems).toContain(path);
}

// --- fixtures ---

type Body = Record<string, unknown>;

function body(key: string, sort: number, change: Body = {}): Body {
  const congress = key.startsWith('us-');
  const state = congress ? null : key.slice(0, 2).toUpperCase();
  return {
    key,
    name: congress ? 'Fixture Congress chamber' : 'Fixture state chamber',
    tier: congress ? 'congress' : 'state',
    scope: state ?? 'US',
    state,
    office_type_ids: [congress ? key : key.endsWith('senate') ? 'state-senate' : 'state-house'],
    jurisdiction: null,
    legistar_client: null,
    source: congress ? 'voteview' : 'openstates',
    screen: congress ? null : 'on',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: congress ? 'directed' : 'listed',
    window_from: congress ? '2023-01-03' : '2023-01-10',
    minutes_url: null,
    official_hosts: congress ? ['clerk.house.gov', '*.senate.gov'] : ['www.example.gov'],
    sort,
    ...change,
  };
}

const TWELVE: Body[] = [
  body('us-house', 10),
  body('us-senate', 20),
  ...['nc', 'wa', 'tx', 'la', 'va'].flatMap((st, i) => [
    body(`${st}-house`, (i + 1) * 100 + 10),
    body(`${st}-senate`, (i + 1) * 100 + 20),
  ]),
];

function bodiesWith(index: number, change: Body): string {
  return stringify(TWELVE.map((entry, i) => (i === index ? { ...entry, ...change } : entry)));
}

function localBody(change: Body = {}): Body {
  return {
    ...body('nc-house', 150),
    key: 'legistar:fixture-city',
    tier: 'local',
    screen: null,
    jurisdiction: 'fixture-city',
    legistar_client: 'fixture-city',
    source: 'legistar',
    office_type_ids: ['city-council'],
    ...change,
  };
}

function run(change: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    run_id: UUID,
    drawn_on: '2026-12-01',
    rubric_version: '2026.1',
    recall_by: 'agent',
    labels: [],
    lines: [],
    recall: [{ measure: 'congress:119:hr:23', belongs_under: null }],
    composition_signed_on: null,
    result: 'in_progress',
    monthly: [],
    ...change,
  };
}

function rubricText(issue: string, money: unknown): string {
  return stringify({
    issue,
    version: '2026.1',
    topic_name: 'Fixture heading',
    topic_name_es: null,
    families: [
      {
        id: `${issue}.fixture-family`,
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
        examples: { counted: [], not_counted: [] },
      },
    ],
    ...(money === undefined ? {} : { money }),
  });
}

const DRAFT = { subject: 'Fixture heading', scan_terms: [], exclusions: [], approved_on: null };

function moneyProblems(money: unknown): string {
  return withData({ 'rubric/rent-housing.yaml': rubricText('rent-housing', money) }, (dir) => {
    try {
      loadRubricFilesSync(dir);
      return '';
    } catch (error) {
      if (!(error instanceof DataFileError)) throw error;
      return error.problems.join('\n');
    }
  });
}

const TERMS = ['ISRAELI', 'PALESTINIAN', 'JEWISH', 'ARAB', 'MUSLIM', 'IRANIAN', 'LEBANESE'];

function fundingProblems(files: Readonly<Record<string, string>>): string {
  // The funding loader needs its required files: copy the repository's.
  return withData({}, (dir) => {
    for (const file of [
      'scopes.yaml',
      'rule-m.yaml',
      'senate-special-elections.yaml',
      'platforms.yaml',
      'links.yaml',
      'held-spenders.yaml',
      'tolerances.yaml',
      'display-names.yaml',
      'groups.yaml',
      'row-corrections.yaml',
      'form3l-thresholds.yaml',
      'lda-registrants.yaml',
    ]) {
      mkdirSync(join(dir, 'funding'), { recursive: true });
      copyFileSync(join(dataDir(), 'funding', file), join(dir, 'funding', file));
    }
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    try {
      loadFundingDir(dir);
      return '';
    } catch (error) {
      if (!(error instanceof DataFileError)) throw error;
      return error.problems.join('\n');
    }
  });
}

function decision(change: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    entity: 'fec:C00000001',
    status: 'listed',
    basis: 'own_statement',
    term: null,
    quote: 'A fixture purpose sentence.',
    quote_url: 'https://example.org/about',
    read_on: '2026-11-15',
    saved_copy_sha256: 'a'.repeat(64),
    connected_org: null,
    decided_on: '2026-11-15',
    ...change,
  };
}

// --- the cases ---

describe('reading the reference files', () => {
  it('screen on stays a string', () => {
    expect(parseDataYaml('screen: on\n', 'fixture.yaml')).toEqual({ screen: 'on' });
  });

  it('version 2027.10 is read as text', () => {
    expect(
      parseDataYaml('version: 2027.10\nfamilies:\n  - rubric_version: 2026.20\n', 'f.yaml'),
    ).toEqual({
      version: '2027.10',
      families: [{ rubric_version: '2026.20' }],
    });
  });

  it('quoted version reads as written', () => {
    expect(parseDataYaml("version: '2027.10'\n", 'f.yaml')).toEqual({ version: '2027.10' });
    expect(parseDataYaml('version: 1\n', 'f.yaml')).toEqual({ version: 1 });
  });
});

describe('the placeholder rule', () => {
  it('placeholder refused', () => {
    for (const value of [
      '<pattern>',
      '<host>',
      "https://<the agency's search page>",
      '<uuid or null>',
    ]) {
      expect(isPlaceholder(value), value).toBe(true);
      const problems = withData({}, (dir) =>
        problemsOf(() =>
          parseDataFile(stringify({ a: [value] }), join(dir, 'records', 'x.yaml'), z.unknown()),
        ),
      );
      expect(problems).toEqual([expect.stringMatching(/x\.yaml: a\[0\]: placeholder$/)]);
      expect(problems.join('\n')).not.toContain(value);
    }
  });

  it('named group allowed', () => {
    expect(isPlaceholder('(?<year>\\d{4})')).toBe(false);
    expect(isPlaceholder('(?<=H\\.)R')).toBe(false);
    expect(isPlaceholder('(?<!pro-)\\bisrael\\b')).toBe(false);
  });

  it('fixture folder exempt', () => {
    const textValue = stringify({ a: ['<pattern>'] });
    expect(
      parseDataFile(
        textValue,
        join('data', 'records', 'motion-rules', '__fixtures__', 'x.yaml'),
        z.unknown(),
      ),
    ).toEqual({ a: ['<pattern>'] });
  });
});

describe('DATA-funding-identity-terms and DATA-funding-topics', () => {
  it('identity terms', () => {
    expect(
      fundingProblems({
        'funding/identity-terms.yaml': stringify({ version: 1, identity_terms: TERMS }),
      }),
    ).toBe('');
    expect(
      fundingProblems({
        'funding/identity-terms.yaml': stringify({
          version: 1,
          identity_terms: [...TERMS, 'Israeli'],
        }),
      }),
    ).toContain('identity_terms[7]');
    expect(
      fundingProblems({
        'funding/identity-terms.yaml': stringify({
          version: 1,
          identity_terms: [...TERMS, 'ARAB'],
        }),
      }),
    ).toContain('identity_terms[7]');
  });

  it('topics', () => {
    const topics = (issue: string, decisions: unknown[]) => stringify({ issue, decisions });
    expect(
      fundingProblems({
        'funding/topics/defund-israel.yaml': topics('defund-israel', [decision()]),
      }),
    ).toBe('');
    expect(
      fundingProblems({
        'funding/topics/defund-israel.yaml': topics('defund-israel', [
          decision({ saved_copy_sha256: null }),
        ]),
      }),
    ).toContain('decisions[0].saved_copy_sha256');
    expect(
      fundingProblems({
        'funding/topics/defund-israel.yaml': topics('defund-israel', [decision({ basis: 'name' })]),
      }),
    ).toContain('decisions[0].term');
    expect(
      fundingProblems({
        'funding/topics/defund-israel.yaml': topics('defund-israel', [
          decision({ basis: 'described_by' }),
        ]),
      }),
    ).toContain('decisions[0].basis');
    expect(
      fundingProblems({ 'funding/topics/climate.yaml': topics('defund-israel', [decision()]) }),
    ).toContain('issue: the file is not named after its issue');
  });
});

describe('DATA-rubric money block', () => {
  it('rubric money block', () => {
    expect(moneyProblems(undefined)).toContain('money');
    expect(moneyProblems(DRAFT)).toBe('');
    for (const term of ['GUN OWNERS', 'CRYPTO', 'ABORTION RIGHTS', 'PRO LIFE']) {
      expect(moneyProblems({ ...DRAFT, scan_terms: [term] }), term).toContain(
        'money.scan_terms[0]',
      );
    }
    expect(moneyProblems({ ...DRAFT, scan_terms: ['ISRAEL', 'GAZA'] })).toBe('');
    expect(moneyProblems({ ...DRAFT, scan_terms: ['A'.repeat(61)] })).toContain(
      'money.scan_terms[0]',
    );
    expect(moneyProblems({ ...DRAFT, scan_terms: ['ISRAEL  GAZA'] })).toContain(
      'money.scan_terms[0]',
    );
    expect(moneyProblems({ ...DRAFT, exclusions: ['ISRAEL BONDS'] })).toBe('');
    expect(moneyProblems({ ...DRAFT, exclusions: ['Israel bonds'] })).toContain(
      'money.exclusions[0]',
    );
    expect(moneyProblems({ ...DRAFT, exclusions: ['PRO-ISRAEL'] })).toContain(
      'money.exclusions[0]',
    );
    expect(moneyProblems({ ...DRAFT, exclusions: ['ISRAEL BONDS.'] })).toContain(
      'money.exclusions[0]',
    );
    expect(moneyProblems({ ...DRAFT, approved_on: '2026-12-01' })).toContain('money');
    expect(moneyProblems({ ...DRAFT, scan_terms: ['ISRAEL'], approved_on: '2026-12-01' })).toBe('');
  });
});

describe('DATA-records-bodies', () => {
  it('bodies', () => {
    expect(passes({ 'records/bodies.yaml': stringify(TWELVE) }).bodies).toHaveLength(12);
    fails({ 'records/bodies.yaml': bodiesWith(0, { state: 'NC' }) }, '[0].state');
    fails({ 'records/bodies.yaml': bodiesWith(0, { screen: 'on' }) }, '[0].screen');
    fails({ 'records/bodies.yaml': bodiesWith(3, { sort: 20 }) }, '[3].sort');
    fails(
      { 'records/bodies.yaml': bodiesWith(2, { office_type_ids: ['fixture-office'] }) },
      '[2].office_type_ids[0]',
    );
    fails(
      { 'records/bodies.yaml': bodiesWith(2, { coverage: 'no_vote_data' }) },
      '[2].coverage_reason',
    );
    expect(
      passes({
        'records/bodies.yaml': bodiesWith(2, {
          coverage: 'no_vote_data',
          coverage_reason: 'Fixture',
        }),
      }).bodies,
    ).toHaveLength(12);
    expect(
      passes({ 'records/bodies.yaml': stringify([...TWELVE, localBody()]) }).bodies,
    ).toHaveLength(13);
    fails(
      { 'records/bodies.yaml': stringify([...TWELVE, localBody({ stage_target: 'directed' })]) },
      '[12].stage_target',
    );
  });
});

describe('DATA-records-motion-rules', () => {
  const rules = (change: Record<string, unknown>) =>
    stringify({
      body: 'us-senate',
      version: '2026.1',
      rules: [
        {
          id: 'senate-table',
          match: { question_pattern: '^On the Motion to Table' },
          kind: 'killing',
          ...change,
        },
      ],
      default: 'unknown',
    });

  it('motion rules', () => {
    expect(passes({ 'records/motion-rules/us-senate.yaml': rules({}) }).motionRules.size).toBe(1);
    fails(
      {
        'records/motion-rules/us-senate.yaml': rules({
          match: { question: 'On the Motion', statute: 'nea' },
        }),
      },
      'rules[0].match.statute',
    );
    fails(
      { 'records/motion-rules/us-senate.yaml': rules({ kind: 'fast_track' }) },
      'rules[0].fast_track_statute',
    );
    fails(
      { 'records/motion-rules/us-senate.yaml': rules({ match: { question_pattern: '(' } }) },
      'rules[0].match.question_pattern',
    );
  });
});

describe('DATA-records-label-overrides and DATA-records-corrections', () => {
  const override = (change: Record<string, unknown> = {}) => ({
    label: `${VERSION_KEY}|defund-israel|defund-israel.fixture-family`,
    action: 'set',
    fields: { yes_means: 'reverses' },
    reason: 'dispute_upheld',
    report_id: UUID,
    override_id: null,
    decided_on: '2026-12-01',
    ...change,
  });

  it('label overrides', () => {
    const file = (entries: unknown[]) => ({ 'records/label-overrides.yaml': stringify(entries) });
    expect(passes(file([override()])).labelOverrides).toHaveLength(1);
    expect(
      passes(file([override({ action: 'withdraw', fields: null })])).labelOverrides,
    ).toHaveLength(1);
    expect(passes(file([override({ fields: { yes_means: null } })])).labelOverrides).toHaveLength(
      1,
    );
    fails(
      file([override({ label: `${VERSION_KEY}|defund-israel|climate.fixture-family` })]),
      '[0].label',
    );
    fails(file([override({ fields: {} })]), '[0].fields');
    fails(file([override({ fields: null })]), '[0].fields');
    fails(file([override({ action: 'withdraw' })]), '[0].fields');
    fails(file([override({ fields: { clean: 'partly' } })]), '[0].fields.clean');
    fails(file([override({ reason: 'other' })]), '[0].reason');
    fails(file([override({ report_id: 'not-a-uuid' })]), '[0].report_id');
    fails(file([override(), override()]), '[1].label');
  });

  it('corrections', () => {
    const vote = (change: Record<string, unknown> = {}) => ({
      target: 'member_vote',
      key: 'house:119:1:17|bioguide:A000001',
      action: 'set',
      option: 'no',
      report_id: null,
      override_id: UUID,
      decided_on: '2026-12-01',
      ...change,
    });
    const quote = (change: Record<string, unknown> = {}) => ({
      ...vote(),
      target: 'person_quote',
      key: `bioguide:A000001|climate|${'0'.repeat(16)}`,
      action: 'withdraw',
      option: null,
      ...change,
    });
    const file = (entries: unknown[]) => ({ 'records/corrections.yaml': stringify(entries) });
    expect(
      passes(
        file([
          vote(),
          vote({ key: 'house:119:1:18|bioguide:A000001', action: 'withdraw', option: null }),
          quote(),
        ]),
      ).corrections,
    ).toHaveLength(3);
    fails(file([vote({ key: 'house:119:1:17' })]), '[0].key');
    fails(file([vote({ option: null })]), '[0].option');
    fails(file([vote({ action: 'withdraw' })]), '[0].option');
    fails(file([quote({ key: 'bioguide:A000001|climate' })]), '[0].key');
    fails(file([quote({ action: 'set' })]), '[0].action');
    fails(file([quote({ option: 'no' })]), '[0].option');
    fails(file([vote(), vote()]), '[1].key');
  });
});

describe('DATA-records-audits', () => {
  const audits = (bodyKey: string, runs: unknown[]) => stringify({ body: bodyKey, runs });

  it('audits', () => {
    expect(
      passes({ 'records/audits/us-house.yaml': audits('us-house', [run()]) }).audits.size,
    ).toBe(1);
    fails(
      { 'records/audits/us-house.yaml': audits('us-house', [run({ result: 'passed' })]) },
      'runs[0].result',
    );
    fails(
      {
        'records/audits/us-house.yaml': audits('us-house', [
          run({ labels: [{ label: `${VERSION_KEY}|climate|`, verdict: 'correct' }] }),
        ]),
      },
      'runs[0].labels',
    );
    const owner = run({
      recall_by: 'owner',
      labels: Array.from({ length: 65 }, () => ({
        label: `${VERSION_KEY}|climate|`,
        verdict: 'correct',
      })),
      lines: [{ claim: 'bioguide:A000001|us-house|climate.fixture-family|votes', verdict: true }],
      composition_signed_on: '2026-12-05',
      result: 'passed',
    });
    expect(
      passes({ 'records/audits/us-house.yaml': audits('us-house', [owner]) }).audits.get('us-house')
        ?.runs,
    ).toHaveLength(1);
    const recall = Array.from({ length: 31 }, () => ({
      measure: 'congress:119:hr:23',
      belongs_under: null,
    }));
    fails(
      { 'records/audits/us-house.yaml': audits('us-house', [run({ recall })]) },
      'runs[0].recall',
    );
    fails(
      { 'records/audits/us-senate.yaml': audits('us-house', [run()]) },
      'body: the file is not named after its body',
    );
  });
});

describe('DATA-records-fairness', () => {
  it('fairness', () => {
    const rubric = withData(
      {
        'rubric/rent-housing.yaml': rubricText('rent-housing', DRAFT),
        'rubric/defund-israel.yaml': rubricText('defund-israel', DRAFT),
      },
      (dir) => loadRubricFilesSync(dir),
    );
    const check = (family: string) =>
      checkRecordsFiles(
        passes({ 'records/fairness.yaml': stringify([{ family, signed_on: '2026-12-01' }]) }),
        { rubric },
      );
    expect(check('rent-housing.fixture-family')).toEqual([
      {
        file: 'data/records/fairness.yaml',
        path: '[0].family',
        message: 'not a family of defund-israel or medicare-for-all in the rubric',
      },
    ]);
    expect(check('defund-israel.fixture-family')).toEqual([]);
  });

  it('cross-file bodies', () => {
    const files = passes({
      'records/bodies.yaml': stringify(TWELVE.slice(0, 2)),
      'records/motion-rules/wa-house.yaml': stringify({
        body: 'wa-house',
        version: '2026.1',
        rules: [{ id: 'wa-table', match: { question_pattern: '^Table' }, kind: 'killing' }],
        default: 'unknown',
      }),
      'records/audits/wa-house.yaml': stringify({ body: 'wa-house', runs: [run()] }),
    });
    expect(checkRecordsFiles(files, { rubric: new Map() }).map((finding) => finding.file)).toEqual([
      'data/records/motion-rules/wa-house.yaml',
      'data/records/audits/wa-house.yaml',
      // us-house and us-senate are votes bodies with no rule file in this folder.
      'data/records/bodies.yaml',
      'data/records/bodies.yaml',
    ]);
  });
});

describe('DATA-records-own-words-sources', () => {
  const source = (change: Record<string, unknown> = {}) => ({
    person: 'bioguide:A000001',
    urls: ['https://example.org/issues'],
    source_kind: 'campaign_site',
    reviewed_on: '2026-12-01',
    ...change,
  });
  const file = (entries: unknown[]) => ({ 'records/own-words-sources.yaml': stringify(entries) });

  it('own-words sources', () => {
    expect(passes(file([source()])).ownWordsSources).toHaveLength(1);
    fails(file([source({ urls: ['http://example.org/issues'] })]), '[0].urls[0]');
    fails(
      file([
        source({ urls: Array.from({ length: 11 }, (_, i) => `https://example.org/${String(i)}`) }),
      ]),
      '[0].urls',
    );
    expect(
      passes(file([source({ person: 'filing:fixture-filing-1' })])).ownWordsSources,
    ).toHaveLength(1);
    fails(file([source(), source()]), '[1].person');
  });
});

describe('the source register cadence', () => {
  it('source cadence', () => {
    // `monthly` parses; `per_run` and `per_filing` are withdrawn values (PIPE-data-registers).
    const entry = {
      id: 'fixture-source',
      kind: 'dataset',
      name: 'Fixture',
      publisher: 'Fixture',
      url: 'https://example.org/data.csv',
      terms_url: 'https://example.org/terms',
      terms_read_on: '2026-12-01',
      basis: 'Fixture',
      licence_spdx: null,
      attribution: null,
      robots_checked_on: '2026-12-01',
      ci_status: 'unknown',
      notes: null,
      cadence: 'monthly',
    };
    expect(SourceEntrySchema.safeParse(entry).success).toBe(true);
  });
});

describe("the repository's files", () => {
  it("the repository's files pass", () => {
    const files = loadRecordsFiles(repoRoot());
    const rubric = loadRubricFilesSync(dataDir());
    // The pilot chambers' rule files are not committed yet: those bodies are held off
    // (no_rule_file), so their one finding is left out here as at the start of a command.
    expect(
      checkRecordsFiles(files, { rubric }).filter(
        (finding) => finding.message !== RULE_FILE_MISSING,
      ),
    ).toEqual([]);
    const funding = loadFundingFiles(repoRoot());
    expect(funding.topics).toBeInstanceOf(Map);
    expect(rubric.size).toBeGreaterThan(0);
    for (const [issueId, file] of rubric) {
      expect(RubricMoneyBlockSchema.safeParse(file.money).success, issueId).toBe(true);
      expect(file.money.approved_on, issueId).toBeNull();
    }
  });

  it('an empty folder gives null files and empty maps', () => {
    const empty = mkdtempSync(join(tmpdir(), 'records-empty-'));
    try {
      expect(loadRecordsFiles(empty)).toEqual({
        bodies: null,
        labelOverrides: null,
        corrections: null,
        audits: new Map(),
        fairness: null,
        ownWordsSources: null,
        motionRules: new Map(),
        screenKeywords: null,
        aliases: new Map(),
        localSalience: null,
        legistarClients: null,
        priorOffice: null,
      });
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
