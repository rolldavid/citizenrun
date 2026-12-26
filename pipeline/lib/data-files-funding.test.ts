import { readFileSync } from 'node:fs';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INDIVIDUAL_LIMIT_CENTS_BY_CYCLE } from '@citizenrun/shared/funding';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DATA_FILE_LOADERS,
  FUNDING_FILES,
  SourcesFileSchema,
  checkDisplayNames,
  loadFundingFiles,
  loadSources,
  sourceHostRules,
} from './data-files.ts';
import type { DisplayNameEntry } from './data-files.ts';
import { isForbiddenHost } from './fetch/hosts.ts';
import { form3lThresholdFor, validateFundingDir } from './data-files-funding.ts';
import { findMoneyLinkIntegrityViolations } from './sources-audit.ts';
import { repoRoot } from './paths.ts';
import { DataFileError } from './yaml.ts';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

/** A copy of the committed funding files in a temporary repository root, with `files` written over them. */
async function fixtureRoot(files: Readonly<Record<string, string>> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'funding-files-'));
  roots.push(root);
  await cp(join(repoRoot(), 'data', 'funding'), join(root, 'data', 'funding'), {
    recursive: true,
  });
  for (const [file, text] of Object.entries(files)) {
    await writeFile(join(root, 'data', 'funding', file), text);
  }
  return root;
}

function problemsOf(root: string): string[] {
  try {
    loadFundingFiles(root);
  } catch (error) {
    if (error instanceof DataFileError) {
      return [...error.problems];
    }
    throw error;
  }
  return [];
}

// Fixture entries: made-up committee and candidate ids, never a real filer.
const PLATFORM = `- entity: fec:C00000001
  basis: recipient_count
  cycle: 2026
  recipient_count: 1000
  quote: null
  quote_url: null
  read_on: null
  saved_copy_sha256: null
  decided_on: 2026-11-15
`;
const OWN_WORDS = `- entity: fec:C00000002
  basis: own_words
  cycle: null
  recipient_count: null
  quote: Fixture words of the committee.
  quote_url: https://fixture.example/about
  read_on: 2026-11-15
  saved_copy_sha256: null
  decided_on: 2026-11-15
`;
const LINK = `- person: bioguide:Z000001
  scope: federal
  decision: link
  cycle: 2026
  fec_candidate_id: H0ZZ00001
  fec_committee_id: null
  state_filer_id: null
  link_kind: null
  decided_on: 2026-11-15
`;
const HELD = `- entity: fec:C00000001
  cycle: 2026
  ruling: hold
  decided_on: 2026-11-15
`;
const TOLERANCE = `- entity: fec:C00000001
  cycle: 2026
  tolerance_bp: 10
  decided_on: 2026-11-15
`;
const DISPLAY = `- entity: fec:C00000001
  display_name: Fixture Civic PAC
  decided_on: 2026-11-15
`;
const GROUP = `- group: group:fixture-organisation
  name: FIXTURE ORGANISATION
  decided_on: 2026-11-15
  members:
    - entity: fec:C00000001
      evidence: connected_org
      cycle: null
      source_url: https://www.fec.gov/data/committee/C00000001/
      quote: null
      quote_url: null
      read_on: null
      saved_copy_sha256: null
  excluded_facts: []
`;
const SENATE = `- state: ZZ
  class: 3
  person: bioguide:Z000002
  special_election_year: 2026
  next_election_year: 2026
  source_url: https://fixture.example/notice
  decided_on: 2026-11-15
`;
const CORRECTION = `- row: fec:2026:C00000001:C00000002:direct
  action: set
  fields:
    gross_cents: 10000
    voids_cents: 0
    refunds_cents: 0
    refund_source: null
    count: 1
    count_kind: contributions
  source_url: https://docquery.fec.gov/cgi-bin/forms/C00000002/1000001/
  report_id: null
  override_id: null
  decided_on: 2026-11-15
`;
const STATE_SCOPE = (host: string): string => `- scope: federal
  topic_lines_live: false
  window_rule: fec_period
  cycles: [2024, 2026]
- scope: ZZ
  topic_lines_live: false
  window_rule: latest_campaign
  topics_matched_on: null
  official_hosts: ['${host}']
  totals_as_filed: false
  state_site_url: https://search.fixture.example/finance
`;

/** One valid entry or object per file, with a key that no schema allows added. */
const WITH_EXTRA_KEY: Readonly<Record<keyof typeof FUNDING_FILES, string>> = {
  scopes: `- scope: federal\n  topic_lines_live: false\n  window_rule: fec_period\n  cycles: [2026]\n  extra: 1\n`,
  ruleM: `version: 1\ndirect_cents: 50000000\nindependent_cents: 100000000\nearmarked_cents: 100000000\nwindow: current_or_previous_cycle\nkept_for: cycle_and_next\nexcluded: [party]\nextra: 1\n`,
  senateSpecialElections: `${SENATE}  extra: 1\n`,
  platforms: `${PLATFORM}  extra: 1\n`,
  links: `${LINK}  extra: 1\n`,
  heldSpenders: `${HELD}  extra: 1\n`,
  tolerances: `${TOLERANCE}  extra: 1\n`,
  displayNames: `${DISPLAY}  extra: 1\n`,
  groups: `${GROUP}  extra: 1\n`,
  rowCorrections: `${CORRECTION}  extra: 1\n`,
};

describe('the funding files', () => {
  it('the committed funding files validate', () => {
    const files = loadFundingFiles(repoRoot());
    expect(files.scopes.find((scope) => scope.scope === 'federal')).toBeDefined();
  });

  it("rule-m.yaml holds L-32's values", () => {
    const { ruleM } = loadFundingFiles(repoRoot());
    expect([ruleM.direct_cents, ruleM.independent_cents, ruleM.earmarked_cents]).toEqual([
      50_000_000, 100_000_000, 100_000_000,
    ]);
    expect(ruleM.excluded).toEqual(['party', 'candidate', 'leadership_pac', 'platform']);
  });

  it('six reviewed and correction files are empty', () => {
    const files = loadFundingFiles(repoRoot());
    expect([
      files.platforms,
      files.heldSpenders,
      files.tolerances,
      files.displayNames,
      files.groups,
      files.rowCorrections,
    ]).toEqual([[], [], [], [], [], []]);
  });

  it('links.yaml holds only reviewed state links', () => {
    const { links, stateDonors } = loadFundingFiles(repoRoot());
    const reviewedStates = new Set(
      [...stateDonors.entries()]
        .filter(([, table]) => table.reviewed_on !== null)
        .map(([state]) => state),
    );
    expect(links.length).toBeGreaterThan(0);
    for (const entry of links) {
      expect(reviewedStates.has(entry.scope), `unreviewed scope ${entry.scope}`).toBe(true);
      expect(entry).toMatchObject({ decision: 'link', fec_candidate_id: null });
      expect(entry.state_filer_id).not.toBeNull();
    }
  });

  it('links.yaml rejects unverified name-only or ambiguous link tiers and multi-person filer collisions', async () => {
    const { links } = loadFundingFiles(repoRoot());
    const raw = readFileSync(join(repoRoot(), 'data', 'funding', 'links.yaml'), 'utf8');
    expect(findMoneyLinkIntegrityViolations(links, raw)).toEqual([]);

    for (const badField of [
      '  match_tier: full_name\n',
      '  match_tier: ambiguous\n',
      '  match_tier: given_name_disagrees\n',
      '  outcome: ambiguous\n',
      '  outcome: given_name_disagrees\n',
    ]) {
      const root = await fixtureRoot({ 'links.yaml': `${LINK}${badField}` });
      expect(problemsOf(root).length, badField.trim()).toBeGreaterThan(0);
    }
  });

  it('the federal scope loads 2024 and the current cycle', () => {
    const federal = loadFundingFiles(repoRoot()).scopes.find((scope) => scope.scope === 'federal');
    expect(federal?.cycles).toContain(2024);
    expect(federal?.cycles).toContain(2026);
  });

  it('the federal cycles reach back to 2018, each published cycle with its individual limit and Form 3L thresholds', () => {
    const files = loadFundingFiles(repoRoot());
    const federal = files.scopes.find((scope) => scope.scope === 'federal');
    expect(federal?.cycles[0]).toBe(2018);
    for (const cycle of federal?.cycles ?? []) {
      const limit = INDIVIDUAL_LIMIT_CENTS_BY_CYCLE[cycle];
      // Future cycles (e.g. 2028) may be pre-configured before the FEC publishes their limits.
      if (cycle > 2026 && limit === undefined) continue;
      // A cycle with no limit would hide every earmarked amount as a small group.
      expect(limit, String(cycle)).toBeGreaterThan(0);
      for (const year of [cycle - 1, cycle]) {
        expect(form3lThresholdFor(files.form3lThresholds, year), String(year)).not.toBeNull();
      }
    }
  });

  it.each(Object.entries(WITH_EXTRA_KEY))('an unknown key fails %s', async (key, text) => {
    const file = FUNDING_FILES[key as keyof typeof FUNDING_FILES].file;
    const root = await fixtureRoot({ [file]: text });
    const problems = problemsOf(root);
    expect(problems.length).toBeGreaterThan(0);
    expect(
      problems.every((line) => line.startsWith(`data/funding/${file}`) || line.includes(file)),
    ).toBe(true);
  });

  it('the valid fixture entries pass', async () => {
    const root = await fixtureRoot({
      'platforms.yaml': PLATFORM,
      'links.yaml': LINK,
      'held-spenders.yaml': HELD,
      'tolerances.yaml': TOLERANCE,
      'display-names.yaml': DISPLAY,
      'groups.yaml': GROUP,
      'senate-special-elections.yaml': SENATE,
      'row-corrections.yaml': CORRECTION,
    });
    expect(problemsOf(root)).toEqual([]);
  });

  it('a problem names the file and the path, never the value', async () => {
    const root = await fixtureRoot({
      'display-names.yaml': DISPLAY.replace('fec:C00000001', 'fec:SECRET-VALUE'),
    });
    const problems = problemsOf(root);
    expect(problems.join('\n')).toContain('display-names.yaml');
    expect(problems.join('\n')).toContain('[0].entity');
    expect(problems.join('\n')).not.toContain('SECRET-VALUE');
  });

  it('a platform with basis recipient_count and 999 recipients fails', async () => {
    const root = await fixtureRoot({
      'platforms.yaml': PLATFORM.replace('recipient_count: 1000', 'recipient_count: 999'),
    });
    expect(problemsOf(root).join('\n')).toContain('recipient_count');
  });

  it('own_words without saved_copy_sha256 fails', async () => {
    const root = await fixtureRoot({ 'platforms.yaml': OWN_WORDS });
    expect(problemsOf(root).join('\n')).toContain('saved_copy_sha256');
    const sha = 'a'.repeat(64);
    const fixed = await fixtureRoot({
      'platforms.yaml': OWN_WORDS.replace('saved_copy_sha256: null', `saved_copy_sha256: ${sha}`),
    });
    expect(problemsOf(fixed)).toEqual([]);
  });

  it('a links entry unregistered with a state scope fails', async () => {
    const root = await fixtureRoot({
      'links.yaml': LINK.replace('scope: federal', 'scope: ZZ')
        .replace('decision: link', 'decision: unregistered')
        .replace('fec_candidate_id: H0ZZ00001', 'fec_candidate_id: null')
        .replace('state_filer_id: null', 'state_filer_id: ZZ-0001'),
    });
    expect(problemsOf(root).join('\n')).toContain('unregistered is federal only');
  });

  it('two identical link entries fail', async () => {
    const root = await fixtureRoot({ 'links.yaml': `${LINK}${LINK}` });
    expect(problemsOf(root).join('\n')).toContain('two entries share');
  });

  it('a link to a filing: key parses', async () => {
    const root = await fixtureRoot({
      'links.yaml': LINK.replace('bioguide:Z000001', "'filing:fixture|zz|0001'"),
    });
    expect(problemsOf(root)).toEqual([]);
    const notAPerson = await fixtureRoot({
      'links.yaml': LINK.replace('bioguide:Z000001', 'fixture-person'),
    });
    expect(problemsOf(notAPerson).join('\n')).toContain('[0].person');
  });

  it("a state link to a local holder's legistar: people key parses", async () => {
    const local = LINK.replace('bioguide:Z000001', 'legistar:fixtureville:12345')
      .replace('scope: federal', 'scope: ZZ')
      .replace('cycle: 2026', 'cycle: 2025')
      .replace('fec_candidate_id: H0ZZ00001', 'fec_candidate_id: null')
      .replace('state_filer_id: null', 'state_filer_id: ZZ-0001')
      .replace('link_kind: null', 'link_kind: campaign');
    const root = await fixtureRoot({ 'links.yaml': local });
    expect(problemsOf(root)).toEqual([]);
    expect(loadFundingFiles(root).links.map((entry) => entry.person)).toEqual([
      'legistar:fixtureville:12345',
    ]);
    // Only the local holder's form: a client name and a numeric person id.
    for (const key of [
      'legistar:fixtureville',
      'legistar:fixtureville:12345:1',
      'legistar:Fixtureville:12345',
      'legistar:fixtureville:fixture',
      'legistar::12345',
    ]) {
      const bad = await fixtureRoot({
        'links.yaml': local.replace('legistar:fixtureville:12345', `'${key}'`),
      });
      expect(problemsOf(bad).join('\n'), key).toContain('[0].person');
    }
  });

  it('a federal link of a committee needs its link kind', async () => {
    const root = await fixtureRoot({
      'links.yaml': LINK.replace('fec_candidate_id: H0ZZ00001', 'fec_candidate_id: null').replace(
        'fec_committee_id: null',
        'fec_committee_id: C00000003',
      ),
    });
    expect(problemsOf(root).join('\n')).toContain('link_kind');
  });

  it('a tolerance of 1001 fails', async () => {
    const root = await fixtureRoot({
      'tolerances.yaml': TOLERANCE.replace('tolerance_bp: 10', 'tolerance_bp: 1001'),
    });
    expect(problemsOf(root).join('\n')).toContain('tolerance_bp');
  });

  it('a held spender with an odd cycle fails', async () => {
    const root = await fixtureRoot({
      'held-spenders.yaml': HELD.replace('cycle: 2026', 'cycle: 2025'),
    });
    expect(problemsOf(root).join('\n')).toContain('[0].cycle');
  });

  it('a state scope whose state_site_url host is not in official_hosts fails', async () => {
    const root = await fixtureRoot({ 'scopes.yaml': STATE_SCOPE('other.fixture.example') });
    expect(problemsOf(root).join('\n')).toContain('state_site_url');
  });

  it('one whose host matches a *. pattern passes', async () => {
    const root = await fixtureRoot({ 'scopes.yaml': STATE_SCOPE('*.fixture.example') });
    expect(problemsOf(root)).toEqual([]);
  });

  it("a state scope entry's statewide key is false when absent, true when given, and must be a boolean", async () => {
    const stateOf = (root: string) =>
      loadFundingFiles(root).scopes.find((scope) => scope.scope === 'ZZ');
    const absent = await fixtureRoot({ 'scopes.yaml': STATE_SCOPE('*.fixture.example') });
    expect(stateOf(absent)).toMatchObject({ scope: 'ZZ', statewide: false });
    const given = await fixtureRoot({
      'scopes.yaml': `${STATE_SCOPE('*.fixture.example')}  statewide: true\n`,
    });
    expect(stateOf(given)).toMatchObject({ scope: 'ZZ', statewide: true });
    const text = await fixtureRoot({
      'scopes.yaml': `${STATE_SCOPE('*.fixture.example')}  statewide: 'yes'\n`,
    });
    // The entry matches neither the federal nor the state form.
    expect(problemsOf(text).join('\n')).toContain('scopes.yaml: [1]');
    // A federal entry has no statewide key.
    const federal = await fixtureRoot({
      'scopes.yaml': STATE_SCOPE('*.fixture.example').replace(
        '  cycles: [2024, 2026]\n',
        '  cycles: [2024, 2026]\n  statewide: true\n',
      ),
    });
    expect(problemsOf(federal).length).toBeGreaterThan(0);
  });

  it('a local scope loads with its jurisdictions, and a state scope may cover local offices', async () => {
    const LOCAL = `- scope: ZZ-TOWN
  topic_lines_live: false
  window_rule: two_year_dated
  topics_matched_on: null
  official_hosts: ['*.fixture.example']
  totals_as_filed: false
  state_site_url: https://search.fixture.example/town
`;
    const scopesOf = (root: string) => loadFundingFiles(root).scopes;
    const listed = await fixtureRoot({
      'scopes.yaml': `${STATE_SCOPE('*.fixture.example')}  local:\n    jurisdictions: all\n${LOCAL}  local:\n    jurisdictions: [tiger:place:9912345]\n`,
    });
    expect(problemsOf(listed)).toEqual([]);
    expect(
      scopesOf(listed).map((s): [string, unknown] => [s.scope, 'local' in s ? s.local : null]),
    ).toEqual([
      ['federal', null],
      ['ZZ', { jurisdictions: 'all' }],
      ['ZZ-TOWN', { jurisdictions: ['tiger:place:9912345'] }],
    ]);
    // A local scope lists its jurisdictions, covers no statewide office and never `all`.
    for (const local of [
      '',
      '  local:\n    jurisdictions: all\n',
      '  statewide: true\n  local:\n    jurisdictions: [tiger:place:9912345]\n',
      '  local:\n    jurisdictions: [state:ZZ]\n',
      '  local:\n    jurisdictions: []\n',
    ]) {
      const root = await fixtureRoot({
        'scopes.yaml': `${STATE_SCOPE('*.fixture.example')}${LOCAL}${local}`,
      });
      expect(problemsOf(root).join('\n')).toContain('scopes.yaml: [2]');
    }
    // A scope's local part is upper case, two to eight letters or digits.
    for (const scope of ['zz-town', 'ZZ-', 'ZZ-TOWNSHIPS', 'ZZTOWN']) {
      const root = await fixtureRoot({
        'scopes.yaml': `${STATE_SCOPE('*.fixture.example')}${LOCAL.replace('ZZ-TOWN', scope)}  local:\n    jurisdictions: [tiger:place:9912345]\n`,
      });
      expect(problemsOf(root).length).toBeGreaterThan(0);
    }
  }, 60_000);

  it('scopes need exactly one federal entry and ascending cycles', async () => {
    const none = await fixtureRoot({ 'scopes.yaml': '[]\n' });
    expect(problemsOf(none).length).toBeGreaterThan(0);
    const unordered = await fixtureRoot({
      'scopes.yaml':
        '- scope: federal\n  topic_lines_live: false\n  window_rule: fec_period\n  cycles: [2026, 2024]\n',
    });
    expect(problemsOf(unordered).length).toBeGreaterThan(0);
  });

  it('scopes refuse itemisation_threshold_cents without itemisation_rule_url and accept both together', async () => {
    const missingUrl = await fixtureRoot({
      'scopes.yaml': `${STATE_SCOPE('*.fixture.example')}  itemisation_threshold_cents: 10000\n`,
    });
    expect(problemsOf(missingUrl).join('\n')).toContain('itemisation_rule_url');
    const valid = await fixtureRoot({
      'scopes.yaml': `${STATE_SCOPE('*.fixture.example')}  itemisation_threshold_cents: 10000\n  itemisation_rule_url: https://law.fixture.example/itemisation\n`,
    });
    expect(problemsOf(valid)).toEqual([]);
  });

  it('a row correction set with refund_source and zero refunds fails', async () => {
    const root = await fixtureRoot({
      'row-corrections.yaml': CORRECTION.replace(
        'refund_source: null',
        'refund_source: giver_line16',
      ),
    });
    expect(problemsOf(root).join('\n')).toContain('refund_source');
  });

  it('a correction source_url on an unlisted host fails', async () => {
    const root = await fixtureRoot({
      'row-corrections.yaml': CORRECTION.replace(
        'https://docquery.fec.gov/cgi-bin/forms/C00000002/1000001/',
        'https://fixture.example/filing',
      ),
    });
    expect(problemsOf(root).join('\n')).toContain('source_url');
  });

  it('a withdraw correction has fields null', async () => {
    const root = await fixtureRoot({
      'row-corrections.yaml': CORRECTION.replace('action: set', 'action: withdraw'),
    });
    expect(problemsOf(root).join('\n')).toContain('fields');
  });

  it('an entity in two groups fails', async () => {
    const second = GROUP.replace('group:fixture-organisation', 'group:fixture-other');
    const root = await fixtureRoot({ 'groups.yaml': `${GROUP}${second}` });
    expect(problemsOf(root).join('\n')).toContain('at most one group');
  });

  it('two senate entries for one seat fail', async () => {
    const root = await fixtureRoot({ 'senate-special-elections.yaml': `${SENATE}${SENATE}` });
    expect(problemsOf(root).join('\n')).toContain('one entry per state and class');
  });
});

describe('the start-of-command check', () => {
  it('runs the ten funding files at the start of every command', async () => {
    expect(DATA_FILE_LOADERS['funding']).toBe(validateFundingDir);
    const root = await fixtureRoot({ 'tolerances.yaml': TOLERANCE.replace('10', '5000') });
    await expect(validateFundingDir(join(root, 'data'))).rejects.toBeInstanceOf(DataFileError);
    const fine = await fixtureRoot();
    expect(await validateFundingDir(join(fine, 'data'))).not.toBeNull();
    // A data folder without funding/ (another register's fixture copy) has none to check.
    expect(await validateFundingDir(join(fine, 'no-such-data'))).toBeNull();
  });
});

describe('checkDisplayNames', () => {
  const entry = (displayName: string): DisplayNameEntry => ({
    entity: 'fec:C00000001',
    display_name: displayName,
    decided_on: '2026-11-15',
  });

  it('checkDisplayNames flags an added never-used word', () => {
    expect(checkDisplayNames([entry('Pro-Fixture Civic PAC')], () => 'FIXTURE CIVIC PAC')).toEqual([
      expect.objectContaining({ entity: 'fec:C00000001', rule: 'person_label' }),
    ]);
    expect(checkDisplayNames([entry('Pro-Fixture PAC')], () => 'PRO-FIXTURE PAC')).toEqual([]);
    expect(checkDisplayNames([entry('Fixture Civic PAC')], () => null)).toEqual([
      { entity: 'fec:C00000001', rule: 'no_filed_name', match: null },
    ]);
  });
});

describe('data/sources.yaml', () => {
  const BASE = {
    id: 'zz-fixture',
    kind: 'dataset',
    name: 'Fixture',
    publisher: 'Fixture',
    url: 'https://fixture.example/file.csv',
    terms_url: 'https://fixture.example/terms',
    terms_read_on: '2026-12-01',
    basis: 'Fixture',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: '2026-12-01',
    ci_status: 'unknown',
    notes: null,
    cadence: 'weekly',
    schedule: { none: 'Fixture schedule.' },
    fetch_class: 'dataset',
    fields: ['A', 'B'],
  } as const;
  const HOST = {
    ...BASE,
    id: 'zz-host',
    kind: 'crawl_host',
    terms_url: null,
    terms_read_on: null,
    robots_checked_on: null,
    cadence: undefined,
    schedule: undefined,
    fetch_class: undefined,
    fields: undefined,
  };
  const parses = (entry: Record<string, unknown>): boolean =>
    SourcesFileSchema.safeParse([
      Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined)),
    ]).success;

  it('the fixture entries pass', () => {
    expect(parses(BASE)).toBe(true);
    expect(parses({ ...HOST, link_only: true })).toBe(true);
  });

  it('a sources entry with link_only and fields fails', () => {
    expect(parses({ ...HOST, link_only: true, fields: ['A'] })).toBe(false);
  });

  it('a sources entry with forbidden and fields fails', () => {
    expect(parses({ ...HOST, forbidden: true, fields: ['A'] })).toBe(false);
  });

  it('an entry with an unknown key such as columns fails', () => {
    expect(parses({ ...BASE, columns: ['A'] })).toBe(false);
    expect(parses({ ...HOST, link_only: false })).toBe(false);
  });

  it('every dataset entry has fetch_class and cadence', async () => {
    expect(parses({ ...BASE, cadence: undefined })).toBe(false);
    expect(parses({ ...BASE, fetch_class: undefined })).toBe(false);
    // The field-verified datasets, and the status page whose fields robots.txt kept unread.
    const fec = (await loadSources()).filter(
      (entry) =>
        entry.kind === 'dataset' &&
        entry.id.startsWith('fec-') &&
        (entry.fields !== undefined || entry.id === 'fec-status'),
    );
    expect(fec.length).toBeGreaterThanOrEqual(18);
    for (const entry of fec) {
      expect([entry.id, entry.fetch_class !== undefined, entry.cadence !== undefined]).toEqual([
        entry.id,
        true,
        true,
      ]);
    }
  });

  it('OpenSecrets is link_only, FollowTheMoney is keyed_api archival, and lda.gov is forbidden', async () => {
    const sources = await loadSources();
    const byId = new Map(sources.map((entry) => [entry.id, entry]));
    expect(byId.get('opensecrets')?.link_only).toBe(true);
    expect(byId.get('followthemoney')?.link_only).toBeUndefined();
    expect(byId.get('followthemoney')?.fetch_class).toBe('api');
    expect(byId.get('lda-gov')?.forbidden).toBe(true);
    expect(byId.get('lda-senate')?.forbidden).toBe(true);
    const rules = sourceHostRules(sources);
    for (const host of ['www.opensecrets.org', 'lda.gov', 'lda.senate.gov']) {
      expect([host, isForbiddenHost(host, rules)]).toEqual([host, true]);
    }
    expect(isForbiddenHost('api.followthemoney.org', rules)).toBe(false);
    expect(isForbiddenHost('www.fec.gov', rules)).toBe(false);
  });

  it('the FEC entries carry the verified field counts', async () => {
    const byId = new Map((await loadSources()).map((entry) => [entry.id, entry]));
    const counts = Object.fromEntries(
      ['fec-cm', 'fec-cn', 'fec-ccl', 'fec-pas2', 'fec-oth', 'fec-webk', 'fec-indiv'].map((id) => [
        id,
        byId.get(id)?.fields?.length,
      ]),
    );
    expect(counts).toEqual({
      'fec-cm': 15,
      'fec-cn': 15,
      'fec-ccl': 7,
      'fec-pas2': 22,
      'fec-oth': 21,
      'fec-webk': 27,
      'fec-indiv': 21,
    });
    expect(byId.get('fec-api')?.attribution).toBe('openFEC API');
  });
});
