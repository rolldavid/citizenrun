import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { TRAINING_LINKS } from '@citizenrun/rules';
import { BSearchSynonymSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import type { z } from 'zod';
import { renderPhrasesYaml } from '../extract/phrases-draft.ts';
import { SEED_PHRASES, phraseKey } from './data-files-phrases.ts';
import { findDuplicateAdapterUrls } from './sources-audit.ts';
import {
  COUNTY_DIRECTORY_UNIT_ALIASES_FILE,
  CountyDirectoryUnitAliasesFileSchema,
  EXPECTED_DIRECTORY_LOSSES_FILE,
  ExpectedDirectoryLossesFileSchema,
  loadCountyDirectoryUnitAliases,
  loadCountyDirectoryUnitAliasesSync,
  loadExpectedDirectoryLosses,
  loadExpectedDirectoryLossesSync,
  DATA_FILE_LOADERS,
  ExecutiveActionIssuesFileSchema,
  FundingTopicsFileSchema,
  PartiesFileSchema,
  PrecinctMapsSchema,
  PrecinctRolloutSchema,
  RegistryEntrySchema,
  MUNICIPAL_PARTISAN_FILE,
  MunicipalPartisanFileSchema,
  REGISTER_FILES,
  SnapshotSourcesFileSchema,
  SourcesFileSchema,
  TimezonesFileSchema,
  TrainingFileSchema,
  UnitOverrideSchema,
  WaveDateRowSchema,
  WaveDatesSchema,
  checkMedslOfficeMap,
  checkPowerPhrases,
  checkPrecinctMaps,
  checkSearchSynonyms,
  hasMarker,
  BoundarySourceSchema,
  boundaryStateFips,
  boundaryUnitGeoid,
  loadBoundarySources,
  loadWholeUnitDistricts,
  loadCoopEinOverrides,
  loadCountyNameOverrides,
  loadExecutiveActionIssues,
  loadNicknameSupplement,
  loadIssues,
  loadMedslOfficeMap,
  loadParties,
  loadPhotoTerms,
  loadPrecinctMaps,
  loadPrecinctRollout,
  precinctMapForState,
  loadPowerPhrases,
  loadPowers,
  loadRegistries,
  loadSnapshotSources,
  loadSources,
  GovernorTermsFileSchema,
  loadMunicipalPartisan,
  loadGovernorTerms,
  loadStatewideWikidata,
  loadTimezones,
  loadTraining,
  loadSearchSynonyms,
  loadUnitOverrides,
  isReadSource,
  loadWaveDates,
  precinctSeatStates,
  sourceHostRules,
  validateDataFiles,
  Form3lThresholdsFileSchema,
  FundingScopesFileSchema,
  LdaRegistrantsFileSchema,
  LegistarClientsFileSchema,
  LinksFileSchema,
  LocalSalienceFileSchema,
  PriorOfficeFileSchema,
  RULE_FILE_MISSING,
  RecordsAliasesFileSchema,
  RecordsBodiesFileSchema,
  StateDonorsFileSchema,
  checkRecordsFiles,
  checkStateDonorCategories,
  stateDonorCategoryProblems,
  form3lThresholdFor,
  loadFundingFiles,
  loadRecordsDir,
  loadRecordsFiles,
  loadRubricFilesSync,
  FINANCE_CALENDARS_FILE,
  FinanceCalendarRowSchema,
  FinanceCalendarsFileSchema,
  financeCalendarProblems,
  loadFinanceCalendars,
  BUNDLE_WITHHOLDS_FILE,
  BundleWithholdsFileSchema,
  COUNTY_COMBINED_OFFICES_FILE,
  activeBundleWithholds,
  buildCountyCombinedOfficeIndex,
  loadBundleWithholds,
  loadCountyCombinedOffices,
  parseCountyCombinedOfficesCsv,
  SPECIAL_ELECTIONS_FILE,
  SpecialElectionsFileSchema,
  UNOPPOSED_RULES_FILE,
  WINNER_HOLDS_FILE,
  WinnerHoldsFileSchema,
  loadSpecialElections,
  loadUnopposedRules,
  loadWinnerHolds,
  COUNTY_LOCAL_DIRECTORIES_FILE,
  CountyLocalDirectoriesFileSchema,
  loadCountyLocalDirectories,
  loadCountyLocalDirectoriesSync,
  VOTE_DESK_FILE,
  loadVoteDesk,
  loadVoteDeskSync,
  SEASON_FILINGS_FILE,
  SeasonFilingsFileSchema,
  loadSeasonFilings,
  SPECIAL_WATCH_LIST_FILE,
  SpecialWatchListFileSchema,
  loadSpecialWatchList,
  NON_CENSUS_UNITS_FILE,
  NonCensusUnitEntrySchema,
  NonCensusUnitsFileSchema,
  loadNonCensusUnits,
} from './data-files.ts';
import { loadCrawlRegistries } from '../crawl/registry-schema.ts';
import { chooseListLink } from './reachability.ts';
import type {
  DataFileFinding,
  RecordsFiles,
  PowerPhrasesRow,
  SearchSynonymRow,
  SnapshotSource,
  SourceEntry,
} from './data-files.ts';
import { effectiveMode } from './fetch/modes.ts';
import { normaliseParty } from './party.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../stages/shared/reference.ts';
import { parseDataFile } from './data-files-yaml.ts';
import { dataDir, repoRoot } from './paths.ts';
import { PIPELINE_STATES } from './states.ts';
import { DataFileError, parseYamlWith } from './yaml.ts';

function problemsOf<T>(text: string, schema: z.ZodType<T>): readonly string[] {
  try {
    parseYamlWith(text, 'data/fixture.yaml', schema);
  } catch (error) {
    if (error instanceof DataFileError) {
      return error.problems;
    }
    throw error;
  }
  return [];
}

/** An override value that leaves the key out of the fixture entry. */
const OMIT = '<omit>';

/**
 * One fixture source entry as YAML lines (15 of them), with `overrides` replacing whole lines by
 * key, or leaving a key out with OMIT.
 */
function sourceYaml(overrides: Record<string, string> = {}): string {
  const fields: Record<string, string> = {
    id: 'fixture-dataset',
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: 'https://example.com/fixture.csv',
    terms_url: 'https://example.com/terms',
    terms_read_on: '2026-11-20',
    basis: 'Fixture basis.',
    licence_spdx: 'CC0-1.0',
    attribution: 'null',
    robots_checked_on: '2026-11-20',
    ci_status: 'unknown',
    notes: 'null',
    cadence: 'yearly',
    schedule: "{ none: 'Fixture schedule.' }",
    fetch_class: 'dataset',
    ...overrides,
  };
  return Object.entries(fields)
    .filter(([, value]) => value !== OMIT)
    .map(([key, value], i) => `${i === 0 ? '- ' : '  '}${key}: ${value}`)
    .join('\n');
}

function snapshotYaml(recipe: string, extra = ''): string {
  return `- source: zz-fixture\n  state: ZZ\n  always: true\n${extra}  recipe:\n${recipe}`;
}

describe('the register files', () => {
  it('every register file in data/ validates', async () => {
    const loaded = await Promise.all([
      loadSources(),
      loadPhotoTerms(),
      loadBoundarySources(),
      loadRegistries(),
      loadCoopEinOverrides(),
      loadCountyNameOverrides(),
      loadUnitOverrides(),
      loadNicknameSupplement(),
      loadSnapshotSources(),
      loadTimezones(),
      loadParties(),
      loadWaveDates(),
      loadTraining(),
      loadStatewideWikidata(),
      loadGovernorTerms(),
    ]);
    expect(loaded).toHaveLength(Object.keys(REGISTER_FILES).length);
    const [
      sources,
      ,
      ,
      ,
      ,
      ,
      unitOverrides,
      nicknames,
      snapshots,
      timezones,
      parties,
      ,
      ,
      statewideWikidata,
      governorTerms,
    ] = loaded;
    const glenLyn = unitOverrides.find((entry) => entry.pid6 === '187861');
    expect(glenLyn).toMatchObject({ pid6: '187861', exclude: true });
    const specials = await loadSpecialElections();
    expect(
      specials.find((entry) => entry.id === 'ma-2027-burlington-annual-town-select-board'),
    ).toMatchObject({
      state: 'MA',
      kind: 'general',
      election_date: '2027-04-03',
      filing: [
        expect.objectContaining({
          track: 'nonpartisan',
          opens_on: '2027-01-04',
          closes_on: null,
          petition_opens: '2027-01-04',
          petition_due: null,
        }),
      ],
    });
    expect(statewideWikidata.entries.length).toBeGreaterThanOrEqual(150);
    expect(governorTerms.entries).toHaveLength(114);
    expect(new Set(governorTerms.entries.map((entry) => entry.state)).size).toBe(50);
    expect(
      governorTerms.entries
        .filter((entry) => entry.until === '2027-01-01')
        .map((entry) => entry.state)
        .sort(),
    ).toEqual(['MI', 'NM']);
    expect(
      governorTerms.entries
        .filter((entry) => entry.until === '2027-01-04')
        .map((entry) => entry.state)
        .sort(),
    ).toEqual(['CA', 'MN', 'NV', 'WI', 'WY']);
    // No incoming future term has an open-ended until.
    expect(
      governorTerms.entries.filter((entry) => entry.until === null && entry.since >= '2027-01-01'),
    ).toEqual([]);
    // Reject overlapping terms and multiple open-ended governors in one state.
    expect(
      problemsOf(
        [
          'schema_version: 1',
          'entries:',
          "  - state: 'MI'",
          "    position_id: 'Q5589680'",
          "    person_id: 'Q887111'",
          "    since: '2011-01-01'",
          "    until: '2019-01-02'",
          "    agrees_with_openstates: 'not in that file'",
          "  - state: 'MI'",
          "    position_id: 'Q5589680'",
          "    person_id: 'Q5607720'",
          "    since: '2019-01-01'",
          "    until: '2027-01-01'",
          "    agrees_with_openstates: 'not in that file'",
        ].join('\n'),
        GovernorTermsFileSchema,
      ).join('\n'),
    ).toMatch(/entries.*1.*since.*governor terms in one state must not overlap/u);
    expect(
      problemsOf(
        [
          'schema_version: 1',
          'entries:',
          "  - state: 'MI'",
          "    position_id: 'Q5589680'",
          "    person_id: 'Q5607720'",
          "    since: '2019-01-01'",
          '    until: null',
          "    agrees_with_openstates: 'not in that file'",
          "  - state: 'MI'",
          "    position_id: 'Q5589680'",
          "    person_id: 'Q9999999'",
          "    since: '2027-01-01'",
          '    until: null',
          "    agrees_with_openstates: 'not in that file'",
        ].join('\n'),
        GovernorTermsFileSchema,
      ).join('\n'),
    ).toMatch(/entries.*1.*until.*a state may have at most one open-ended governor term/u);
    expect(sources.length).toBeGreaterThan(30);
    expect(Object.isFrozen(sources)).toBe(true);
    expect(Object.isFrozen(sources[0])).toBe(true);
    expect(nicknames).toEqual([
      { canonical: 'jose', alias: 'pepe', note: 'Spanish hypocorism' },
      { canonical: 'francisco', alias: 'paco', note: 'Spanish hypocorism' },
    ]);
    expect(timezones.map((entry) => entry.state).sort()).toEqual([
      'AK',
      'AL',
      'AR',
      'AZ',
      'CA',
      'CO',
      'CT',
      'DC',
      'DE',
      'FL',
      'GA',
      'HI',
      'IA',
      'ID',
      'IL',
      'IN',
      'KS',
      'KY',
      'LA',
      'MA',
      'MD',
      'ME',
      'MI',
      'MN',
      'MO',
      'MS',
      'MT',
      'NC',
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
      'TX',
      'UT',
      'VA',
      'VT',
      'WA',
      'WI',
      'WV',
      'WY',
    ]);
    expect(Object.keys(parties.aliases)).toContain('independent');
    // A window read from the file stays a calendar date string.
    const tx = snapshots.find((entry) => entry.source === 'tx-2027-05-01');
    expect(tx?.windows?.[0]).toEqual({ from: '2027-01-13', to: '2027-02-12' });
  });

  it('every snapshot source has a sources entry of kind adapter or crawl_host', async () => {
    const sources = await loadSources();
    const snapshots = await loadSnapshotSources();
    const kinds = new Map(sources.map((entry) => [entry.id, entry.kind]));
    for (const entry of snapshots) {
      // A list recorded before its adapter exists is a crawl_host row under the same id.
      expect(['adapter', 'crawl_host']).toContain(kinds.get(entry.source));
    }
    expect(snapshots.some((entry) => entry.state === 'IL')).toBe(false);
  });

  it('validateDataFiles accepts the repository files', async () => {
    await expect(validateDataFiles()).resolves.toBeUndefined();
  });

  it('records ci_status unknown everywhere and the state results exports as results hosts', async () => {
    const sources = await loadSources();
    expect(sources.every((entry) => entry.ci_status === 'unknown')).toBe(true);
    // Private election/legislative databases plus technical walls (Senate eFD click-through terms
    // gate and hard-403 BoardDocs challenge).
    expect(
      sources
        .filter((entry) => entry.forbidden)
        .map((entry) => entry.id)
        .sort(),
    ).toEqual([
      'ballotpedia',
      'ballotready',
      'boarddocs',
      'cicero',
      'csg',
      'legiscan',
      'littlesis',
      'ncsl',
      'senate-efd',
      'track-aipac',
    ]);
    expect(
      sources
        .filter((entry) => entry.results_host)
        .map((entry) => entry.id)
        .sort(),
    ).toEqual([
      'ak-county-results',
      'ak-doe-results',
      'al-sos-results',
      'ar-results',
      'as-eo',
      'az-enhanced-county-results',
      'az-sos-results',
      'ca-ceda-city-results',
      'ca-ceda-school-results',
      'ca-county-files',
      'ca-county-results',
      'ca-sos-results',
      'civera-archives',
      'clarity-enr',
      'co-colorado-springs',
      'co-sos-results',
      'co-wbapc-abstracts',
      'county-archive-official',
      'county-local-vote-papers',
      'ct-ctems-results',
      'ct-sots-results',
      'dc-boe-certified-results',
      'de-sos-results',
      'enhanced-voting',
      'fl-dos-results',
      'ga-sos-results',
      'gu-gec',
      'hi-oe-results',
      'ia-clarity-results',
      'ia-sos-results',
      'id-results',
      'il-county-results',
      'il-electionstats-results',
      'il-kane-results',
      'il-liberty-txt',
      'il-platinum-results',
      'il-regional-enr',
      'il-sbe-results',
      'in-results',
      'ks-local-results',
      'ks-sos-results',
      'ky-sbe-results',
      'ky-wkyt-results',
      'la-results',
      'ma-sos-results',
      'ma-town-results',
      'md-municipal-results',
      'md-sbe-results',
      'md-sbe-results-dem',
      'md-sbe-results-np',
      'md-sbe-results-rep',
      'me-sos-results',
      'mi-county-pdfs',
      'mi-county-pdfs-south',
      'mi-marquette-archive',
      'mi-sos-results',
      'mn-sos-results',
      'mo-county-results',
      'mo-sos-results',
      'mp-cec',
      'ms-sos-results',
      'mt-county-results',
      'mt-results',
      'nc-enrs',
      'nd-enr-results',
      'nd-results',
      'ne-canvass-book',
      'ne-county-results',
      'ne-sos-results',
      'nh-sos-results',
      'nj-county-results',
      'nj-dos-results',
      'nj-gloucester-civera',
      'nm-sos-results',
      'nv-clark-results',
      'nv-sos-results',
      'ny-dutchess-results',
      'ny-greene-results',
      'ny-monroe-villages',
      'ny-nyc-boe-results',
      'ny-oswego-results',
      'ny-otsego-results',
      'ny-sboe-results',
      'ny-schoharie-results',
      'ny-seneca-results',
      'ny-westchester-canvass',
      'oh-boe-county-pdfs',
      'oh-county-canvass',
      'oh-county-results',
      'oh-sos-results',
      'ok-sos-results',
      'openelections-county-officers',
      'or-county-results',
      'or-sos-results',
      'pa-county-results',
      'pa-dos-results',
      'pr-cee-results',
      'ri-boe-results',
      'sc-results',
      'sd-sos-results',
      'sd-sos-results-leg',
      'smartresults',
      'tn-county-canvass',
      'tn-rutherford',
      'tn-sos-results',
      'tx-may-2026-districts',
      'tx-sos-results',
      'tx-sos-unopposed',
      'tx-tlc-results',
      'ut-ltgov-results',
      'va-results',
      'vt-sos-open-results',
      'vt-sos-results',
      'wa-results',
      'wi-county-canvass',
      'wi-dane-results',
      'wi-wec-results',
      'wv-sos-results',
      'wy-county-results',
      'wy-november-canvass',
      'wy-sos-results',
    ]);
  });
});

describe('data/training.yaml', () => {
  const fixtureRow = {
    name: 'Fixture Training',
    url: 'https://example.test/training',
    scope: 'Fixture scope',
    cost: 'Free',
  };

  it('the training list matches the rules package', async () => {
    const text = await readFile(join(dataDir(), 'training.yaml'), 'utf8');
    const rows = parseYamlWith(text, 'data/training.yaml', TrainingFileSchema);
    expect(rows).toEqual(TRAINING_LINKS);
    expect(await loadTraining()).toEqual(TRAINING_LINKS);
  });

  it('training rows are checked', () => {
    expect(TrainingFileSchema.safeParse([fixtureRow]).success).toBe(true);
    for (const rows of [
      [{ ...fixtureRow, url: 'http://example.test/x' }],
      [{ ...fixtureRow, email: 'fixture' }],
      [{ ...fixtureRow, name: '' }],
      Array.from({ length: 51 }, () => fixtureRow),
    ]) {
      expect(TrainingFileSchema.safeParse(rows).success).toBe(false);
    }
    expect(TrainingFileSchema.safeParse(Array.from({ length: 50 }, () => fixtureRow)).success).toBe(
      true,
    );
  });

  it('a training row is refused with its YAML path', () => {
    const problems = problemsOf(
      '- name: Fixture Training\n  url: http://example.test/x\n  scope: Fixture scope\n  cost: Free\n',
      TrainingFileSchema,
    );
    expect(problems.join('\n')).toContain('url');
  });
});

describe('SourcesFileSchema', () => {
  it('reuses only identical frozen registry data and fails closed on a bad replacement', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'source-register-'));
    const path = join(dir, 'sources.yaml');
    try {
      const first = sourceYaml({ id: 'first-source' });
      const second = sourceYaml({ id: 'other-source' });
      expect(first.length).toBe(second.length);
      await writeFile(path, first);
      const [original] = await loadSources(dir);
      expect(original?.id).toBe('first-source');
      expect(Object.isFrozen(original)).toBe(true);
      expect(Object.isFrozen(original?.schedule)).toBe(true);
      expect((await loadSources(dir))[0]).toBe(original);
      await writeFile(path, second);
      expect((await loadSources(dir))[0]?.id).toBe('other-source');
      await writeFile(path, sourceYaml({ kind: 'incorrect' }));
      await expect(loadSources(dir)).rejects.toThrow(DataFileError);
      await writeFile(path, first);
      expect((await loadSources(dir))[0]?.id).toBe('first-source');
      await rm(path);
      await expect(loadSources(dir)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('accepts the fixture entry', () => {
    expect(problemsOf(sourceYaml(), SourcesFileSchema)).toEqual([]);
  });

  it('an unknown key is refused with its YAML path and line', () => {
    const text = `${sourceYaml()}\n  notes2: something private`;
    const problems = problemsOf(text, SourcesFileSchema);
    expect(problems).toEqual([
      expect.stringMatching(/^data\/fixture\.yaml: \[0\]\.notes2 \(line 17\): /),
    ]);
    expect(problems[0]).not.toContain('something private');
  });

  it('a duplicate source id is refused', () => {
    const problems = problemsOf(`${sourceYaml()}\n${sourceYaml()}`, SourcesFileSchema);
    expect(problems).toEqual([
      expect.stringMatching(/\[1\]\.id \(line 17\): duplicate source id$/),
    ]);
  });

  it('a non-forbidden dataset without terms is refused', () => {
    const problems = problemsOf(
      sourceYaml({ terms_url: 'null', terms_read_on: 'null' }),
      SourcesFileSchema,
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/\[0\]\.terms_url \(line 6\): /);
    expect(problems[1]).toMatch(/\[0\]\.terms_read_on \(line 7\): /);
    // The same entry marked forbidden needs no terms.
    expect(
      problemsOf(
        `${sourceYaml({ terms_url: 'null', terms_read_on: 'null', robots_checked_on: 'null' })}\n  forbidden: true`,
        SourcesFileSchema,
      ),
    ).toEqual([]);
  });

  it('a challenged adapter may leave its terms null', () => {
    const challenged = {
      kind: 'adapter',
      terms_url: 'null',
      terms_read_on: 'null',
      robots_checked_on: '2026-11-20',
      notes: 'Host challenged the check on 2026-11-20. Its terms were not read.',
    };
    expect(problemsOf(sourceYaml(challenged), SourcesFileSchema)).toEqual([]);
    const other = problemsOf(
      sourceYaml({ ...challenged, notes: 'The host was slow on 2026-11-20.' }),
      SourcesFileSchema,
    );
    expect(other).toHaveLength(2);
    // The robots date must be the day the notes give.
    expect(
      problemsOf(sourceYaml({ ...challenged, robots_checked_on: '2026-11-21' }), SourcesFileSchema),
    ).toEqual([expect.stringMatching(/\[0\]\.robots_checked_on \(line 11\): /)]);
    // A dataset cannot use the challenged form.
    expect(
      problemsOf(sourceYaml({ ...challenged, kind: 'dataset' }), SourcesFileSchema),
    ).toHaveLength(2);
  });

  it('a source entry accepts cadence, fetch_class, fields and credit false', () => {
    const text = [
      sourceYaml({ cadence: 'monthly', fetch_class: 'adapter' }),
      '  fields: [congress, chamber, "opencivicdata_bill: id, identifier"]',
      '  credit: false',
    ].join('\n');
    expect(problemsOf(text, SourcesFileSchema)).toEqual([]);
    const [entry] = parseYamlWith(text, 'data/fixture.yaml', SourcesFileSchema);
    expect(entry?.cadence).toBe('monthly');
    expect(entry?.fetch_class).toBe('adapter');
    expect(entry?.fields).toEqual(['congress', 'chamber', 'opencivicdata_bill: id, identifier']);
    expect(entry?.credit).toBe(false);
    // Without the keys the entry is credited as before.
    const [plain] = parseYamlWith(sourceYaml(), 'data/fixture.yaml', SourcesFileSchema);
    expect(plain?.credit).toBeUndefined();
    expect(plain?.fields).toBeUndefined();
  });

  it('credit true is refused', () => {
    expect(problemsOf(`${sourceYaml()}\n  credit: true`, SourcesFileSchema)).toEqual([
      expect.stringMatching(/\[0\]\.credit \(line 17\): /),
    ]);
  });

  it('credit false is refused on an entry that is not a dataset', () => {
    expect(
      problemsOf(`${sourceYaml({ kind: 'photo_source' })}\n  credit: false`, SourcesFileSchema),
    ).toEqual([expect.stringMatching(/\[0\]\.credit \(line 17\): .*kind dataset/)]);
  });

  it('a forbidden entry with fields is refused', () => {
    const forbidden = `${sourceYaml()}\n  forbidden: true\n  fields: [a, b]`;
    expect(problemsOf(forbidden, SourcesFileSchema)).toEqual([
      expect.stringMatching(/\[0\]\.fields \(line 18\): .*forbidden/),
    ]);
  });

  it('fields, cadence and fetch_class are checked', () => {
    expect(problemsOf(`${sourceYaml()}\n  fields: []`, SourcesFileSchema)).toHaveLength(1);
    expect(problemsOf(`${sourceYaml()}\n  fields: ['']`, SourcesFileSchema)).toHaveLength(1);
    expect(problemsOf(sourceYaml({ cadence: 'hourly' }), SourcesFileSchema)).toHaveLength(1);
    expect(problemsOf(sourceYaml({ fetch_class: 'browser' }), SourcesFileSchema)).toHaveLength(1);
    const many = Array.from({ length: 401 }, (_, i) => `c${String(i)}`).join(', ');
    expect(problemsOf(`${sourceYaml()}\n  fields: [${many}]`, SourcesFileSchema)).toHaveLength(1);
  });

  it('every read source has a cadence and a schedule', async () => {
    const sources = await loadSources();
    const read = sources.filter(
      (entry) => !entry.forbidden && entry.link_only !== true && entry.adapter !== 'none',
    );
    expect(read.length).toBeGreaterThan(100);
    for (const entry of read) {
      expect(entry.cadence, entry.id).toBeDefined();
      expect(entry.schedule, entry.id).toBeDefined();
    }
    // A forbidden source carries none of the three keys.
    for (const entry of sources.filter((row) => row.forbidden)) {
      expect([entry.cadence, entry.schedule, entry.publication], entry.id).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    }
    // In the fixture: a read entry without either key is refused, a forbidden one is not.
    for (const key of ['cadence', 'schedule']) {
      expect(problemsOf(sourceYaml({ [key]: OMIT }), SourcesFileSchema)).toEqual([
        expect.stringMatching(new RegExp(`\\[0\\]\\.${key} .*needs ${key}$`)),
      ]);
    }
    expect(
      problemsOf(
        `${sourceYaml({ cadence: OMIT, schedule: OMIT })}\n  forbidden: true`,
        SourcesFileSchema,
      ),
    ).toEqual([]);
    expect(
      problemsOf(
        sourceYaml({
          kind: 'adapter',
          adapter: 'none',
          reason: 'no_list',
          cadence: OMIT,
          schedule: OMIT,
        }),
        SourcesFileSchema,
      ),
    ).toEqual([]);
    // Counts shown only as a page's table, with no file to read.
    expect(
      problemsOf(
        sourceYaml({
          kind: 'adapter',
          adapter: 'none',
          reason: 'rendered_table',
          cadence: OMIT,
          schedule: OMIT,
        }),
        SourcesFileSchema,
      ),
    ).toEqual([]);
    expect(
      problemsOf(
        sourceYaml({
          kind: 'adapter',
          adapter: 'none',
          reason: 'html_only',
          cadence: OMIT,
          schedule: OMIT,
        }),
        SourcesFileSchema,
      ),
    ).not.toEqual([]);
  });

  it('publication goes with on_publication', () => {
    const publication = "{ name: 'Fixture release', every_days: 400 }";
    expect(
      problemsOf(sourceYaml({ cadence: 'on_publication', publication }), SourcesFileSchema),
    ).toEqual([]);
    expect(problemsOf(sourceYaml({ cadence: 'on_publication' }), SourcesFileSchema)).toEqual([
      expect.stringMatching(/\[0\]\.publication .*on_publication$/),
    ]);
    expect(problemsOf(sourceYaml({ publication }), SourcesFileSchema)).toEqual([
      expect.stringMatching(/\[0\]\.publication .*on_publication$/),
    ]);
    // A gap of more than 3,700 days is refused (D-975: the decennial census needs about 3,680).
    expect(
      problemsOf(
        sourceYaml({
          cadence: 'on_publication',
          publication: "{ name: 'Fixture release', every_days: 3701 }",
        }),
        SourcesFileSchema,
      ),
    ).toHaveLength(1);
  });

  it('a withdrawn cadence value is refused', () => {
    for (const cadence of ['quarterly', 'per_filing', 'per_run']) {
      expect(problemsOf(sourceYaml({ cadence }), SourcesFileSchema), cadence).toHaveLength(1);
    }
    for (const cadence of [
      'intraday',
      'nightly',
      'hourly_in_filing_window',
      'daily',
      'weekly',
      'monthly',
    ]) {
      expect(problemsOf(sourceYaml({ cadence }), SourcesFileSchema), cadence).toEqual([]);
    }
  });

  it('a schedule is a job, a hand seed or nothing yet, and nothing else', () => {
    const job = "{ workflow: pipeline-base.yml, job: known, cron: '41 5 * * *' }";
    expect(problemsOf(sourceYaml({ schedule: job }), SourcesFileSchema)).toEqual([]);
    expect(
      problemsOf(sourceYaml({ schedule: "{ by_hand: 'Seeded by hand.' }" }), SourcesFileSchema),
    ).toEqual([]);
    for (const schedule of [
      "{ workflow: ci.yml, job: known, cron: '41 5 * * *' }",
      "{ workflow: pipeline-base.yml, job: Known, cron: '41 5 * * *' }",
      "{ workflow: pipeline-base.yml, job: known, cron: '* *' }",
      "{ none: 'Nothing yet.', by_hand: 'Seeded by hand.' }",
      "{ weekly: 'Mondays.' }",
    ]) {
      expect(problemsOf(sourceYaml({ schedule }), SourcesFileSchema), schedule).not.toEqual([]);
    }
  });

  it('election night reads need a poll-closing hour', () => {
    const reader = (extra: string): string =>
      `${sourceYaml({ kind: 'adapter', fetch_class: 'adapter' })}\n  results_host: true${extra}`;
    expect(
      problemsOf(
        reader("\n  election_night_reads: true\n  polls_close_local: '20:00'"),
        SourcesFileSchema,
      ),
    ).toEqual([]);
    expect(problemsOf(reader('\n  election_night_reads: true'), SourcesFileSchema)).toEqual([
      expect.stringMatching(
        /\[0\]\.polls_close_local \(line 1\): election_night_reads needs polls_close_local$/,
      ),
    ]);
    // A reader is a results host.
    expect(
      problemsOf(
        `${sourceYaml()}\n  election_night_reads: true\n  polls_close_local: '19:30'`,
        SourcesFileSchema,
      ),
    ).toEqual([expect.stringMatching(/results_host.*election_night_reads needs results_host$/)]);
    // The hour is HH:MM on a 24-hour clock.
    for (const hour of ['8:00', '24:00', '19:60', '7 pm']) {
      expect(
        problemsOf(
          reader(`\n  election_night_reads: true\n  polls_close_local: '${hour}'`),
          SourcesFileSchema,
        ),
        hour,
      ).toHaveLength(1);
    }
  });

  it('the three fields are optional', () => {
    const [plain] = parseYamlWith(sourceYaml(), 'data/fixture.yaml', SourcesFileSchema);
    expect(plain?.election_night_reads).toBe(false);
    expect(plain?.certified_label).toBeUndefined();
    expect(plain?.polls_close_local).toBeUndefined();
    const text = `${sourceYaml()}\n  results_host: true\n  certified_label: Official Results\n  polls_close_local: '20:00'`;
    expect(problemsOf(text, SourcesFileSchema)).toEqual([]);
    const [labelled] = parseYamlWith(text, 'data/fixture.yaml', SourcesFileSchema);
    expect(labelled?.certified_label).toBe('Official Results');
    expect(labelled?.election_night_reads).toBe(false);
    expect(
      problemsOf(`${sourceYaml()}\n  certified_label: '${'x'.repeat(201)}'`, SourcesFileSchema),
    ).toHaveLength(1);
  });

  it('refuses a host name that is not lower-case', () => {
    const problems = problemsOf(`${sourceYaml()}\n  hosts: [Example.com]`, SourcesFileSchema);
    expect(problems).toEqual([expect.stringMatching(/\[0\]\.hosts\[0\] \(line 17\): /)]);
  });

  it('refuses an http url', () => {
    const problems = problemsOf(
      sourceYaml({ url: 'http://example.com/fixture.csv' }),
      SourcesFileSchema,
    );
    expect(problems.length).toBeGreaterThan(0);
    for (const problem of problems) {
      expect(problem).toMatch(/^data\/fixture\.yaml: \[0\]\.url \(line 5\): /);
    }
  });
});

describe('sourceHostRules', () => {
  it('sourceHostRules lists the forbidden hosts', async () => {
    const rules = sourceHostRules(await loadSources());
    expect(rules.forbiddenHosts).toContain('efdsearch.senate.gov');
    expect(rules.forbiddenHosts).toContain('go.boarddocs.com');
    expect(rules.forbiddenHosts).toContain('ballotpedia.org');
    expect(rules.forbiddenHosts).toContain('www.ballotready.org');
    expect(rules.forbiddenHosts).toContain('www.cicerodata.com');
    expect(rules.forbiddenHosts).toContain('legiscan.com');
    expect(rules.forbiddenHosts).toContain('littlesis.org');
    expect(rules.forbiddenHosts).toContain('www.trackaipac.com');
    expect(rules.forbiddenHosts).toContain('www.ncsl.org');
    expect(rules.forbiddenHosts).toContain('www.csg.org');
    expect(rules.forbiddenHosts).not.toContain('elections.il.gov');
    expect(rules.forbiddenHosts).not.toContain('www2.census.gov');
    // The hosts of the state results exports, refused on election night (7.1 rule 6).
    expect([...rules.resultsHosts].sort()).toEqual([
      'accessliberty.com',
      'acvote.alamedacountyca.gov',
      'alamedacountyca.gov',
      'alconacountymi.com',
      'algercounty.gov',
      'api.danecounty.gov',
      'api.github.com',
      'api.resultsnd.sos.nd.gov',
      'app.box.com',
      'app.enhancedvoting.com',
      'archive.sos.idaho.gov',
      'arkansas.tally-enr.com',
      'boe.clermontcountyohio.gov',
      'boe.guernseycounty.gov',
      'boe.ottawa.oh.gov',
      'bondcountyil.gov',
      'brookshiremwd1.org',
      'candidate.texas-election.com',
      'centrecountypa.gov',
      'citizenparticipation.westchestercountyny.gov',
      'clearfieldcountypa.gov',
      'clintonco.illinois.gov',
      'cms1files.revize.com',
      'cms2.revize.com',
      'cms3.revize.com',
      'co.taylor.wi.us',
      'co.trempealeau.wi.us',
      'co.washburn.wi.us',
      'coloradosprings.gov',
      'columbiana.boe.ohio.gov',
      'county.milwaukee.gov',
      'countyelectionresults.nebraska.gov',
      'countyofelkpa.gov',
      'crawfordcounty.illinois.gov',
      'crawfordcountyohioboe.gov',
      'crawfordcountypa.net',
      'ct.elstats.civera.com',
      'ct.elstats3.civera.com',
      'ctemspublic.tgstg.net',
      'data.capitol.texas.gov',
      'data.delaware.gov',
      'detroitmi.gov',
      'drive.google.com',
      'dunncountywi.govoffice2.com',
      'elecciones2024.ceepur.org',
      'elect.ky.gov',
      'electionarchive.mqtco.org',
      'electionarchive.vermont.gov',
      'electionarchive.washtenaw.org',
      'electionhistory.ct.gov',
      'electionhistory.gloucestercountynj.gov',
      'electionhistory.madisoncountyil.gov',
      'electionresults.dcboe.org',
      'electionresults.iowa.gov',
      'electionresults.kanecountyil.gov',
      'electionresults.mt.gov',
      'electionresults.nebraska.gov',
      'electionresults.ri.gov',
      'electionresults.sd.gov',
      'electionresults.sos.mn.gov',
      'electionresults.sos.nm.gov',
      'electionresults.utah.gov',
      'elections.calhouncountymi.gov',
      'elections.cdn.sos.ca.gov',
      'elections.clarkcountynv.gov',
      'elections.countyofdane.com',
      'elections.delaware.gov',
      'elections.dutchessny.gov',
      'elections.hawaii.gov',
      'elections.il.gov',
      'elections.maryland.gov',
      'elections.mctx.org',
      'elections.ny.gov',
      'electionstats.elections.yolocounty.gov',
      'electionstats.hancockcounty-il.gov',
      'electionstats.sjgov.org',
      'electionstats.sos.nm.gov',
      'electionstats.state.ma.us',
      'enr-results-api.totalresults.com',
      'enr.indianavoters.in.gov',
      'extcontent.stlouisco.com',
      'files.hawaii.gov',
      'fultoncountyilelections.gov',
      'galvestonvotes.org',
      'gcinternetwebsite.co.grant.wi.gov',
      'gec.guam.gov',
      'greenecountyny.gov',
      'hillsdalecounty.gov',
      'historical.elections.virginia.gov',
      'humboldtca.elstats.civera.com',
      'iroquoiscountyil.gov',
      'jacksoncounty-il.gov',
      'jaspercountyillinois.gov',
      'lfweb.franklincountypa.gov',
      'liveresults.boe.ohio.gov',
      'livevoterturnout.com',
      'lycomingcountypa.gov',
      'matsugov.us',
      'mcleancountyil.gov',
      'menardcountyil.gov',
      'miboecfr.nictusa.com',
      'monroecounty.gov',
      'montgomerycountyil.gov',
      'niobraracounty.org',
      'nm.elstats.civera.com',
      'nm.elstats3.civera.com',
      'oceana.mi.us',
      'ontonagoncounty.org',
      'parkcounty-wy.gov',
      'pastelections.marincounty.gov',
      'pastresults.contracostavote.gov',
      'platinumelectionresults.com',
      'pollresults.net',
      'presqueislecounty.org',
      'raw.githubusercontent.com',
      'records.ccpa.net',
      'records.sos.state.or.us',
      'results.elections.myflorida.com',
      'results.enr.clarityelections.com',
      'results.gbsvote.com',
      'results.okelections.gov',
      'results.okelections.us',
      'results.saccounty.gov',
      'results.sos.ga.gov',
      'results.sos.nd.gov',
      'results.tally-enr.com',
      'results.texas-election.com',
      'results.vote.wa.gov',
      'results.voteidaho.gov',
      'results.votewa.gov',
      'resultsnd.sos.nd.gov',
      'richlandcounty.illinois.gov',
      'rigov.s3.amazonaws.com',
      's3-us-west-2.amazonaws.com',
      's3.amazonaws.com',
      'salemcountyclerk.org',
      'scvotes.gov',
      'secured.rutherfordcountytn.gov',
      'services1.arcgis.com',
      'silverstateelection.nv.gov',
      'sos-prod.tnsosgovfiles.com',
      'sos-tn-gov-files.s3.amazonaws.com',
      'sos-tn-gov-files.tnsosfiles.com',
      'sos.iowa.gov',
      'sos.ks.gov',
      'sos.nebraska.gov',
      'sos.nh.gov',
      'sos.tn.gov',
      'sos.wyo.gov',
      'static.electionresults.vermont.gov',
      'sussexcountyclerk.org',
      'va2.elstats.civera.com',
      'vote.delawarecountyohio.gov',
      'vote.franklincountyohio.gov',
      'vote.nyc',
      'vote.utah.gov',
      'voteidaho.gov',
      'votemadera.com',
      'voterportal.sos.la.gov',
      'votescount.santacruzcountyca.gov',
      'vt2.elstats.civera.com',
      'vt2.elstats3.civera.com',
      'warrencountypa.gov',
      'waynecountyil.gov',
      'wexfordcounty.org',
      'woodfordcountyil.gov',
      'ww2.ceepur.org',
      'www.albanycountywy.gov',
      'www.alpenacounty.org',
      'www.alpinecountyca.gov',
      'www.antrimcountymi.gov',
      'www.aselectionoffice.gov',
      'www.bighorncountywy.gov',
      'www.boe.ohio.gov',
      'www.buckscounty.gov',
      'www.buffalocountywi.gov',
      'www.burnettcountywi.gov',
      'www.butlercountypa.gov',
      'www.buttevotes.ca.gov',
      'www.camdencounty.com',
      'www.cheboygancounty.net',
      'www.chesco.org',
      'www.chippewacountywi.gov',
      'www.cityofcordova.net',
      'www.co.armstrong.pa.us',
      'www.co.hunterdon.nj.us',
      'www.co.lincoln.wi.us',
      'www.co.marion.or.us',
      'www.co.menominee.wi.us',
      'www.co.pepin.wi.us',
      'www.co.portage.wi.gov',
      'www.co.sauk.wi.us',
      'www.co.shawano.wi.us',
      'www.collincountytx.gov',
      'www.coloradosprings.gov',
      'www.contracostavote.gov',
      'www.cortlandcountyny.gov',
      'www.countyofcolusaca.gov',
      'www.countyofmodoc.gov',
      'www.douglascountywi.gov',
      'www.dupageresults.gov',
      'www.egovlink.com',
      'www.elections.alaska.gov',
      'www.elections.il.gov',
      'www.enr-scvotes.org',
      'www.fnsb.gov',
      'www.fremontcountywy.gov',
      'www.gogebic.gov',
      'www.ike-lab.com',
      'www.indianacountypa.gov',
      'www.iowacountywi.gov',
      'www.jeffersoncountypa.gov',
      'www.jerseycountyclerk-il.com',
      'www.johnsoncowy.gov',
      'www.juniatacountypa.gov',
      'www.kewauneeco.org',
      'www.kodiakak.us',
      'www.livevoterturnout.com',
      'www.logancountyil.gov',
      'www.maine.gov',
      'www.marquettecountywi.gov',
      'www.menardcountyil.gov',
      'www.menomineecountymi.gov',
      'www.mercercountypa.gov',
      'www.michigan.gov',
      'www.mijackson.org',
      'www.monocounty.ca.gov',
      'www.monroecounty.gov',
      'www.nj.gov',
      'www.northumberlandcountypa.gov',
      'www.nvsos.gov',
      'www.ohiosos.gov',
      'www.oscodacountymi.com',
      'www.oswegocountyny.gov',
      'www.otsegocountyny.gov',
      'www.pa.gov',
      'www.polkcountywi.gov',
      'www.ri.gov',
      'www.sawyercounty.gov',
      'www.schohariecounty-ny.gov',
      'www.schuylercountyny.gov',
      'www.sdvote.com',
      'www.sec.state.ma.us',
      'www.senecacountyny.gov',
      'www.snydercounty.org',
      'www.sos.alabama.gov',
      'www.sos.arkansas.gov',
      'www.sos.ca.gov',
      'www.sos.mo.gov',
      'www.sos.ms.gov',
      'www.sos.nd.gov',
      'www.sos.nh.gov',
      'www.stanvote.gov',
      'www.starkco.illinois.gov',
      'www.stclaircountyil.gov',
      'www.sussex.nj.us',
      'www.tarrantcountytx.gov',
      'www.tehama.gov',
      'www.tillamookcounty.gov',
      'www.unioncountyohio.gov',
      'www.venangocountypa.gov',
      'www.votecnmi.gov.mp',
      'www.washakiecountywy.gov',
      'www.waupacacounty-wi.gov',
      'www.waynecountyny.gov',
      'www.waynecountypa.gov',
      'www.wbapc.com',
      'www.wheelercountyoregon.com',
      'www.whitesidecountyil.gov',
      'www.williamscountyoh.gov',
      'www.wkyt.com',
      'www.wrangell.com',
    ]);
  });

  it('reads the Tennessee code mirror, a public domain release, and names its release', async () => {
    const entry = (await loadSources()).find((source) => source.id === 'tn-cic-code');
    expect(entry).toMatchObject({
      kind: 'crawl_host',
      url: 'https://unicourt.github.io/cic-code-tn/',
      licence_spdx: 'CC0-1.0',
    });
    expect(entry !== undefined && isReadSource(entry)).toBe(true);
    expect(entry?.notes).toContain('release is 76 of 2021-05-21');
    expect(sourceHostRules(entry === undefined ? [] : [entry]).forbiddenHosts).toEqual([]);
  });

  it('takes the host of the url when an entry gives no hosts', () => {
    const entries = parseYamlWith(
      `${sourceYaml()}\n  forbidden: true\n  results_host: true`,
      'data/fixture.yaml',
      SourcesFileSchema,
    );
    expect(sourceHostRules(entries)).toEqual({
      forbiddenHosts: ['example.com'],
      resultsHosts: ['example.com'],
      keyedApis: [],
    });
  });

  it('the crawl policy lists every keyed API host', async () => {
    const policy = await readFile(join(repoRoot(), 'docs/crawl-policy.md'), 'utf8');
    for (const keyed of sourceHostRules(await loadSources()).keyedApis) {
      expect(policy).toContain(`\`https://${keyed.host}/\``);
    }
  });

  it('lists the OpenFEC host as a keyed API with its key and hourly limit (D-981)', async () => {
    const rules = sourceHostRules(await loadSources());
    expect(rules.keyedApis).toEqual([
      {
        host: 'api.open.fec.gov',
        keyVariable: 'FEC_API_KEY',
        keyHeader: 'X-Api-Key',
        limitPerHour: 1000,
      },
    ]);
  });
});

describe('keyed_api (D-981)', () => {
  const KEYED = '{ key_variable: FEC_API_KEY, key_header: X-Api-Key, limit_per_hour: 1000 }';

  function expectInvalid(text: string, message: string): void {
    expect(problemsOf(text, SourcesFileSchema)).toContainEqual(expect.stringContaining(message));
  }

  it('an api entry with keyed_api gives its hosts to the fetcher', () => {
    const entries = parseYamlWith(
      sourceYaml({ fetch_class: 'api', keyed_api: KEYED }),
      'data/fixture.yaml',
      SourcesFileSchema,
    );
    expect(entries[0]?.keyed_api).toEqual({
      key_variable: 'FEC_API_KEY',
      key_header: 'X-Api-Key',
      limit_per_hour: 1000,
    });
    expect(sourceHostRules(entries).keyedApis).toEqual([
      {
        host: 'example.com',
        keyVariable: 'FEC_API_KEY',
        keyHeader: 'X-Api-Key',
        limitPerHour: 1000,
      },
    ]);
  });

  it('keyed_api needs fetch_class api', () => {
    expectInvalid(
      sourceYaml({ fetch_class: 'dataset', keyed_api: KEYED }),
      'a keyed_api entry is read and has fetch_class api',
    );
  });

  it('a forbidden or link-only entry has no keyed_api', () => {
    expectInvalid(
      `${sourceYaml({ fetch_class: 'api', keyed_api: KEYED })}\n  forbidden: true`,
      'a keyed_api entry is read and has fetch_class api',
    );
    expectInvalid(
      `${sourceYaml({ fetch_class: 'api', keyed_api: KEYED })}\n  link_only: true`,
      'a keyed_api entry is read and has fetch_class api',
    );
  });

  it('a host has at most one keyed_api entry', () => {
    const one = sourceYaml({ fetch_class: 'api', keyed_api: KEYED });
    const two = sourceYaml({ id: 'fixture-two', fetch_class: 'api', keyed_api: KEYED });
    expectInvalid(`${one}\n${two}`, 'a host has at most one keyed_api entry');
  });

  it('a keyed_api entry has one host, and a key serves one entry', () => {
    expectInvalid(
      sourceYaml({ fetch_class: 'api', keyed_api: KEYED, hosts: '[example.com, api.example.com]' }),
      'a keyed_api entry has one host',
    );
    const one = sourceYaml({ fetch_class: 'api', keyed_api: KEYED });
    const two = sourceYaml({
      id: 'fixture-two',
      url: 'https://api.example.org/',
      fetch_class: 'api',
      keyed_api: KEYED,
    });
    expectInvalid(`${one}\n${two}`, 'a key variable serves one keyed_api entry');
  });

  it('an unknown key variable, a Cookie or Authorization header, a zero limit and an unknown key fail', () => {
    for (const keyed of [
      '{ key_variable: OTHER_KEY, key_header: X-Api-Key, limit_per_hour: 1000 }',
      // The GitHub token goes to GitHub's two hosts only; no entry registers another.
      '{ key_variable: GITHUB_TOKEN, key_header: X-Api-Key, limit_per_hour: 1000 }',
      '{ key_variable: GITHUB_TOKEN, key_header: Authorization, limit_per_hour: 1000 }',
      '{ key_variable: FEC_API_KEY, key_header: Cookie, limit_per_hour: 1000 }',
      '{ key_variable: FEC_API_KEY, key_header: authorization, limit_per_hour: 1000 }',
      "{ key_variable: FEC_API_KEY, key_header: 'X Api Key', limit_per_hour: 1000 }",
      '{ key_variable: FEC_API_KEY, key_header: X-Api-Key, limit_per_hour: 0 }',
      '{ key_variable: FEC_API_KEY, key_header: X-Api-Key, limit_per_hour: 1000, key: abc }',
    ]) {
      expect(() =>
        parseYamlWith(
          sourceYaml({ fetch_class: 'api', keyed_api: keyed }),
          'data/fixture.yaml',
          SourcesFileSchema,
        ),
      ).toThrow(DataFileError);
    }
  });
});

describe('SnapshotSourcesFileSchema', () => {
  it('a marker is accepted in a snapshot recipe and hasMarker sees it', () => {
    const marked = parseYamlWith(
      snapshotYaml("    kind: get\n    url: '<recorded at build>'\n"),
      'data/fixture.yaml',
      SnapshotSourcesFileSchema,
    );
    expect(marked[0] !== undefined && hasMarker(marked[0])).toBe(true);
    const plain = parseYamlWith(
      snapshotYaml('    kind: get\n    url: https://example.com/list.csv\n'),
      'data/fixture.yaml',
      SnapshotSourcesFileSchema,
    );
    expect(plain[0] !== undefined && hasMarker(plain[0])).toBe(false);
  });

  it('a playwright_export recipe may give election_select', () => {
    const recipe = (select: string) =>
      snapshotYaml(
        `    kind: playwright_export\n    url: https://example.com/list?e={election_id}\n    election_ids_from: https://example.com/list\n    election_select: '${select}'\n    export_button_text: Export to CSV\n`,
      );
    const parsed = parseYamlWith(
      recipe('#ddlElections'),
      'data/fixture.yaml',
      SnapshotSourcesFileSchema,
    );
    expect(parsed[0]?.recipe).toMatchObject({
      kind: 'playwright_export',
      election_select: '#ddlElections',
    });
    const problems = problemsOf(recipe('x'.repeat(201)), SnapshotSourcesFileSchema);
    expect(problems.length).toBeGreaterThan(0);
    for (const problem of problems) {
      expect(problem).toMatch(/^data\/fixture\.yaml: \[0\]\.recipe\.election_select \(line 8\): /);
      expect(problem).not.toContain('xxxx');
    }
  });

  it('a recipe URL that is http is refused', () => {
    const problems = problemsOf(
      snapshotYaml('    kind: get\n    url: http://example.com/list.csv\n'),
      SnapshotSourcesFileSchema,
    );
    expect(problems).toEqual([expect.stringMatching(/\[0\]\.recipe\.url \(line 6\): /)]);
  });

  it('a link pattern must compile', () => {
    const problems = problemsOf(
      snapshotYaml(
        "    kind: discover_get\n    page: https://example.com/\n    link_pattern: 'List_(\\d{4}.csv'\n",
      ),
      SnapshotSourcesFileSchema,
    );
    expect(problems).toEqual([expect.stringMatching(/\[0\]\.recipe\.link_pattern \(line 7\): /)]);
  });

  it('always false needs a window', () => {
    const text =
      '- source: zz-fixture\n  state: ZZ\n  always: false\n  recipe:\n    kind: get\n    url: https://example.com/a.csv\n';
    expect(problemsOf(text, SnapshotSourcesFileSchema)).toEqual([
      expect.stringMatching(
        /\[0\]\.windows \(line 1\): an entry that is not always needs a window$/,
      ),
    ]);
    const windowed = text.replace(
      '  recipe:',
      '  windows: [{ from: 2027-01-13, to: 2027-02-12 }]\n  recipe:',
    );
    expect(problemsOf(windowed, SnapshotSourcesFileSchema)).toEqual([]);
    const backwards = text.replace(
      '  recipe:',
      '  windows: [{ from: 2027-02-12, to: 2027-01-13 }]\n  recipe:',
    );
    expect(problemsOf(backwards, SnapshotSourcesFileSchema)).toEqual([
      expect.stringMatching(/\[0\]\.windows\[0\] \(line 4\): a window ends before it starts$/),
    ]);
  });
});

describe('TimezonesFileSchema', () => {
  const entry = (state: string, overrides: string, zone = 'America/Chicago') =>
    `- state: ${state}\n  default: ${zone}\n  county_overrides: ${overrides}\n  source_url: https://example.com/cfr\n  quote: Fixture quote.\n  citation: Fixture citation\n`;

  it('accepts an entry with an override in its state', () => {
    expect(
      problemsOf(
        entry('TX', "[{ county_geoid: '48141', zone: America/Denver }]"),
        TimezonesFileSchema,
      ),
    ).toEqual([]);
  });

  it('an override county outside its state is refused', () => {
    expect(
      problemsOf(
        entry('TX', "[{ county_geoid: '37183', zone: America/Denver }]"),
        TimezonesFileSchema,
      ),
    ).toEqual([
      expect.stringMatching(
        /\[0\]\.county_overrides\[0\]\.county_geoid \(line 3\): the county is outside the entry state$/,
      ),
    ]);
  });

  it('an invalid IANA zone is refused', () => {
    expect(problemsOf(entry('TX', '[]', 'America/Nowhere'), TimezonesFileSchema)).toEqual([
      expect.stringMatching(/\[0\]\.default \(line 2\): not an IANA time zone$/),
    ]);
  });

  it('a zone outside US_ZONE_NAMES is refused', () => {
    expect(problemsOf(entry('TX', '[]', 'Europe/Paris'), TimezonesFileSchema)).toEqual([
      expect.stringMatching(/\[0\]\.default \(line 2\): not a zone of US_ZONE_NAMES$/),
    ]);
  });

  it('an override that repeats the default is refused', () => {
    expect(
      problemsOf(
        entry('TX', "[{ county_geoid: '48201', zone: America/Chicago }]"),
        TimezonesFileSchema,
      ),
    ).toEqual([expect.stringMatching(/\[0\]\.county_overrides\[0\]\.zone \(line 3\): /)]);
  });
});

describe('UnitOverrideSchema', () => {
  it('accepts a five-digit fips_place alone and refuses any other form', () => {
    const base = { pid6: '990001', reason: 'TIGER 2026 has the unit under another place code.' };
    expect(UnitOverrideSchema.safeParse({ ...base, fips_place: '71550' }).success).toBe(true);
    expect(UnitOverrideSchema.safeParse({ ...base, fips_place: '1571550' }).success).toBe(false);
    expect(UnitOverrideSchema.safeParse({ ...base, fips_place: '7155' }).success).toBe(false);
    expect(UnitOverrideSchema.safeParse(base).success).toBe(false);
  });

  it('accepts active: true alone and refuses active combined with exclude', () => {
    const base = {
      pid6: '170934',
      reason: 'Official state and local records show an active town.',
    };
    expect(UnitOverrideSchema.safeParse({ ...base, active: true }).success).toBe(true);
    expect(UnitOverrideSchema.safeParse({ ...base, active: false }).success).toBe(false);
    expect(UnitOverrideSchema.safeParse({ ...base, active: true, exclude: true }).success).toBe(
      false,
    );
  });

  it('accepts fips_state reassignments and added units while refusing malformed combinations', () => {
    expect(
      UnitOverrideSchema.safeParse({
        pid6: '185785',
        fips_state: '23',
        reason: 'Unit is in Maine.',
      }).success,
    ).toBe(true);
    expect(
      UnitOverrideSchema.safeParse({
        pid6: '994527',
        add: true,
        tab: 'School District',
        name: 'Clarendon County School District',
        fips_state: '45',
        fips_county: '027',
        reason: 'Consolidated school district.',
      }).success,
    ).toBe(true);
    // Added units require name, fips_state, and tab; cannot combine add and exclude.
    expect(
      UnitOverrideSchema.safeParse({
        pid6: '994527',
        add: true,
        reason: 'Missing required fields.',
      }).success,
    ).toBe(false);
    expect(
      UnitOverrideSchema.safeParse({
        pid6: '994527',
        add: true,
        exclude: true,
        tab: 'School District',
        name: 'Clarendon County School District',
        fips_state: '45',
        reason: 'Contradictory flags.',
      }).success,
    ).toBe(false);
  });

  it('accepts dated dissolution and merger overrides and rejects inverted date ranges', () => {
    const base = {
      pid6: '164024',
      reason: 'Dissolved into reorganized Town of Ellettsville effective January 1, 2027.',
    };
    expect(
      UnitOverrideSchema.safeParse({
        ...base,
        ended_on: '2027-01-01',
        successor_pid6: '163619',
        source_url: 'https://ellettsville.in.us/egov/apps/document/center.egov?view=item&id=1788',
      }).success,
    ).toBe(true);
    expect(
      UnitOverrideSchema.safeParse({
        ...base,
        name: 'Tri-Township',
        effective_on: '2026-01-01',
      }).success,
    ).toBe(true);
    expect(
      UnitOverrideSchema.safeParse({
        ...base,
        effective_on: '2027-02-01',
        ended_on: '2027-01-01',
      }).success,
    ).toBe(false);
    expect(
      UnitOverrideSchema.safeParse({
        ...base,
        ended_on: '2027-01-01',
        successor_pid6: '16361',
      }).success,
    ).toBe(false);
  });

  it('closes the five dissolved SC school units, keeps Barnwell (182724) open, moves 185785 to Maine, and adds Clarendon', async () => {
    const overrides = await loadUnitOverrides();
    const byPid6 = new Map(overrides.map((row) => [row.pid6, row]));
    for (const closedPid6 of ['182731', '187473', '118586', '112947', '182725']) {
      expect(byPid6.get(closedPid6)?.exclude, closedPid6).toBe(true);
    }
    // Barnwell County School District (census:182724) MUST remain open.
    expect(byPid6.get('182724')?.exclude).toBeUndefined();
    expect(byPid6.get('185785')?.fips_state).toBe('23');
    expect(byPid6.get('994527')).toMatchObject({
      add: true,
      tab: 'School District',
      name: 'Clarendon County School District',
      fips_state: '45',
      fips_county: '027',
    });
    // Tanana City School District (census:100232) closed July 1, 2024 and merged into Yukon-Koyukuk.
    expect(byPid6.get('100232')?.exclude).toBe(true);
  });
});

describe('data/registries.yaml and its boundary blocks', () => {
  /** A made-up registry row of the fixture state with a boundary block. */
  const row = (boundary: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
    state: 'NC',
    name: 'Fixture Special Districts',
    url: 'https://gis.example.gov/districts',
    publisher: 'Fixture State Agency',
    licence_text: 'Published by the Fixture State Agency.',
    retrieved_on: '2026-11-26',
    provides: ['boundaries'],
    boundary: {
      url: 'https://gis.example.gov/arcgis/rest/services/Districts/FeatureServer/0',
      format: 'geojson',
      name_field: 'NAME',
      id_field: 'ID',
      type_field: 'KIND',
      type_values: ['6', '7'],
      licence_text: 'Published by the Fixture State Agency.',
      retrieved_on: '2026-11-26',
      ...boundary,
    },
    ...extra,
  });

  it('accepts a boundary block and a row without one', () => {
    expect(RegistryEntrySchema.safeParse(row()).success).toBe(true);
    expect(
      RegistryEntrySchema.safeParse(
        row({ format: 'shapefile', type_field: null, type_values: null }),
      ).success,
    ).toBe(true);
    const listOnly = Object.fromEntries(
      Object.entries(row()).filter(([key]) => key !== 'boundary'),
    );
    expect(
      RegistryEntrySchema.safeParse({ ...listOnly, provides: ['district_list'] }).success,
    ).toBe(true);
  });

  it('refuses a boundary block on a row that does not provide boundaries', () => {
    const result = RegistryEntrySchema.safeParse(row({}, { provides: ['district_list'] }));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      'a row with a boundary block provides boundaries',
    );
  });

  it('refuses a type field without type values, an unknown format, an http layer and an unknown key', () => {
    expect(RegistryEntrySchema.safeParse(row({ type_values: null })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(row({ type_field: null })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(row({ type_values: [] })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(row({ format: 'kml' })).success).toBe(false);
    expect(
      RegistryEntrySchema.safeParse(row({ url: 'http://gis.example.gov/layer/FeatureServer/0' }))
        .success,
    ).toBe(false);
    expect(RegistryEntrySchema.safeParse(row({ label_field: 'NAME' })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(row({ retrieved_on: '26 November 2026' })).success).toBe(
      false,
    );
  });

  it('credits every boundary layer to its publisher through a source entry of its host', async () => {
    const [registries, sources] = await Promise.all([loadRegistries(), loadSources()]);
    const layers = registries.filter((entry) => entry.boundary !== undefined);
    expect(layers.map((entry) => entry.state)).toEqual(
      expect.arrayContaining(['AR', 'CO', 'MT', 'OR']),
    );
    const uncredited = layers.flatMap((entry) => {
      const host = new URL(entry.boundary?.url ?? entry.url).hostname;
      const credited = sources.some(
        (source) =>
          (source.kind === 'dataset' || source.kind === 'crawl_host') &&
          new URL(source.url).hostname === host &&
          source.attribution !== null &&
          source.attribution.includes(entry.publisher),
      );
      return credited ? [] : [`${entry.state} ${entry.name}`];
    });
    expect(uncredited).toEqual([]);
  });

  it('names each boundary layer once', async () => {
    const urls = (await loadRegistries()).flatMap((entry) =>
      entry.boundary === undefined ? [] : [entry.boundary.url],
    );
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe('the adapter and reason fields of a source', () => {
  const noAdapter = { kind: 'adapter', adapter: 'none', reason: 'no_list' };

  it('accepts adapter none with a reason, and needs no terms then', () => {
    expect(problemsOf(sourceYaml(noAdapter), SourcesFileSchema)).toEqual([]);
    expect(
      problemsOf(
        sourceYaml({
          ...noAdapter,
          terms_url: 'null',
          terms_read_on: 'null',
          robots_checked_on: 'null',
        }),
        SourcesFileSchema,
      ),
    ).toEqual([]);
  });

  it('requires a reason with adapter none', () => {
    const problems = problemsOf(
      sourceYaml({ kind: 'adapter', adapter: 'none' }),
      SourcesFileSchema,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/\[0\]\.reason .*reason/);
  });

  it('refuses a reason without adapter none', () => {
    const problems = problemsOf(
      sourceYaml({ kind: 'crawl_host', reason: 'robots' }),
      SourcesFileSchema,
    );
    expect(problems).toEqual([expect.stringMatching(/\[0\]\.reason /)]);
  });

  it('refuses adapter none on a row that is not an adapter', () => {
    const problems = problemsOf(
      sourceYaml({ kind: 'crawl_host', adapter: 'none', reason: 'no_list' }),
      SourcesFileSchema,
    );
    expect(problems).toEqual([expect.stringMatching(/\[0\]\.adapter .*kind adapter$/)]);
  });

  it('refuses a reason outside the list', () => {
    expect(
      problemsOf(sourceYaml({ ...noAdapter, reason: 'no_copy' }), SourcesFileSchema),
    ).not.toEqual([]);
  });
});

describe('the optional fields of a source row', () => {
  const county = {
    kind: 'adapter',
    adapter: 'none',
    reason: 'pdf_only',
    state: 'TX',
    county_geoid: "'48201'",
  };
  const normalAdapter = {
    kind: 'adapter',
    state: 'TX',
    list_format: 'html_table',
    export_control: 'Export to CSV',
  };

  it('accepts a source recorded as not read', () => {
    expect(problemsOf(sourceYaml(county), SourcesFileSchema)).toEqual([]);
    const [entry] = parseYamlWith(sourceYaml(county), 'data/fixture.yaml', SourcesFileSchema);
    expect(entry).toMatchObject({
      adapter: 'none',
      reason: 'pdf_only',
      state: 'TX',
      county_geoid: '48201',
    });
  });

  it('requires a reason with adapter none', () => {
    const withoutReason: Record<string, string> = { ...county };
    delete withoutReason.reason;
    const problems = problemsOf(sourceYaml(withoutReason), SourcesFileSchema);
    expect(problems).toEqual([expect.stringMatching(/\[0\]\.reason .*reason/)]);
  });

  it('refuses a reason without adapter none', () => {
    expect(problemsOf(sourceYaml(normalAdapter), SourcesFileSchema)).toEqual([]);
    expect(
      problemsOf(sourceYaml({ ...normalAdapter, reason: 'robots' }), SourcesFileSchema),
    ).toEqual([expect.stringMatching(/\[0\]\.reason /)]);
  });

  it('a none row with nothing read parses', () => {
    const nothingRead = {
      ...county,
      reason: 'not_reachable',
      terms_url: 'null',
      terms_read_on: 'null',
      robots_checked_on: 'null',
      licence_spdx: 'null',
      attribution: 'null',
    };
    expect(problemsOf(sourceYaml(nothingRead), SourcesFileSchema)).toEqual([]);
    // The same row read as a normal adapter needs its terms.
    const read: Record<string, string> = { ...nothingRead };
    delete read.adapter;
    delete read.reason;
    expect(problemsOf(sourceYaml(read), SourcesFileSchema)).toHaveLength(3);
  });

  it('refuses an http robots url', () => {
    const decision = (url: string): string =>
      `\n  robots_decisions: [{ url: '${url}', decision: allowed, rule: null, checked_on: '2027-01-04' }]`;
    expect(
      problemsOf(
        `${sourceYaml(normalAdapter)}${decision('https://example.test/x')}`,
        SourcesFileSchema,
      ),
    ).toEqual([]);
    const http = problemsOf(
      `${sourceYaml(normalAdapter)}${decision('http://example.test/x')}`,
      SourcesFileSchema,
    );
    expect(http.length).toBeGreaterThan(0);
    for (const problem of http) {
      expect(problem).toMatch(/\[0\]\.robots_decisions\[0\]\.url /);
    }
    // A decision outside the three, and a missing date, are refused too.
    expect(
      problemsOf(
        `${sourceYaml(normalAdapter)}\n  robots_decisions: [{ url: 'https://example.test/x', decision: maybe, rule: null, checked_on: '2027-01-04' }]`,
        SourcesFileSchema,
      ),
    ).toHaveLength(1);
  });

  it('refuses an unknown key', () => {
    expect(problemsOf(`${sourceYaml(normalAdapter)}\n  foo: 1`, SourcesFileSchema)).toEqual([
      expect.stringMatching(/\[0\]\.foo /),
    ]);
  });

  it('refuses a url template placeholder it does not know', () => {
    const template = (value: string): string => `${sourceYaml()}\n  url_template: '${value}'`;
    expect(
      problemsOf(template('https://example.test/{yyyy}/weball{yy}.zip'), SourcesFileSchema),
    ).toEqual([]);
    expect(
      problemsOf(template('https://example.test/{yyyy_mm_dd}/r_{yyyymmdd}.zip'), SourcesFileSchema),
    ).toEqual([]);
    expect(problemsOf(template('https://example.test/{month}.zip'), SourcesFileSchema)).toEqual([
      expect.stringMatching(/\[0\]\.url_template .*placeholders/),
    ]);
    expect(problemsOf(template('https://example.test/{yyyy.zip'), SourcesFileSchema)).toHaveLength(
      1,
    );
    expect(problemsOf(template('http://example.test/{yyyy}.zip'), SourcesFileSchema)).toHaveLength(
      1,
    );
  });

  it('checks the list format, the validators and the files of a zip', () => {
    const extra = [
      '  list_format: zip_csv',
      "  validators: { etag: true, last_modified: false, checked_on: '2027-01-04' }",
      '  files: [{ name: filers.csv, columns: [filerIdent, filerName] }, { name: readme.txt, columns: [] }]',
    ].join('\n');
    expect(problemsOf(`${sourceYaml()}\n${extra}`, SourcesFileSchema)).toEqual([]);
    expect(problemsOf(`${sourceYaml()}\n  list_format: pdf`, SourcesFileSchema)).toHaveLength(1);
    expect(
      problemsOf(
        `${sourceYaml()}\n  validators: { etag: true, checked_on: '2027-01-04' }`,
        SourcesFileSchema,
      ),
    ).toHaveLength(1);
    expect(problemsOf(`${sourceYaml()}\n  county_geoid: '4820'`, SourcesFileSchema)).toHaveLength(
      1,
    );
    expect(problemsOf(`${sourceYaml()}\n  state: Texas`, SourcesFileSchema)).toHaveLength(1);
    expect(problemsOf(`${sourceYaml()}\n  state: US`, SourcesFileSchema)).toEqual([]);
  });

  it('the repository file parses', async () => {
    const sources = await loadSources();
    const ids = sources.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of sources) {
      // A host that challenged the terms check keeps the schema's challenged form (its notes say so).
      const challenged = (entry.notes ?? '').startsWith('Host challenged the check on ');
      if (
        entry.kind === 'adapter' &&
        entry.adapter === undefined &&
        !entry.forbidden &&
        !challenged
      ) {
        expect(entry.terms_url, entry.id).not.toBeNull();
        expect(entry.terms_read_on, entry.id).not.toBeNull();
      }
    }
    // Every county of a county-level list is in the state the row names.
    for (const entry of sources.filter((row) => row.county_geoid !== undefined)) {
      const state = PIPELINE_STATES.find((row) => row.code === entry.state);
      expect(state, entry.id).toBeDefined();
      expect(entry.county_geoid?.slice(0, 2), entry.id).toBe(state?.fips);
    }
  });
});

/** The hosts of a URL that a forbidden or never-requested host covers: the host or a subdomain of it. */
function coveredBy(url: string, hosts: readonly string[]): boolean {
  const host = new URL(url).hostname.toLowerCase();
  return hosts.some((banned) => host === banned || host.endsWith(`.${banned}`));
}

/** The hosts no source may point at: every forbidden row's. */
function forbiddenHosts(sources: readonly SourceEntry[]): string[] {
  return sources
    .filter((entry) => entry.forbidden)
    .map((entry) => new URL(entry.url).hostname.toLowerCase());
}

/** The URLs a snapshot entry's recipe requests, markers left out. */
function recipeUrls(entry: SnapshotSource): string[] {
  const { recipe } = entry;
  // A collect recipe names its URLs in its register row, not in the snapshot entry.
  const urls =
    recipe.kind === 'discover_get'
      ? [recipe.page]
      : recipe.kind === 'playwright_export'
        ? [recipe.url, recipe.election_ids_from ?? recipe.url]
        : recipe.kind === 'collect'
          ? []
          : [recipe.url];
  return urls
    .filter((value) => !value.startsWith('<'))
    .map((value) => value.replaceAll('{election_id}', '0'));
}

describe('WaveDateRowSchema', () => {
  const row = {
    state: 'KS',
    first_2028_window_opens: '2028-06-01',
    source_url: 'https://example.test/fixture',
    quote: 'Fixture quote',
    basis: 'published',
  };
  const messages = (value: unknown): string[] => {
    const result = WaveDateRowSchema.safeParse(value);
    return result.success ? [] : result.error.issues.map((issue) => issue.message);
  };

  it('accepts a wave-date row', () => {
    expect(WaveDateRowSchema.safeParse(row).success).toBe(true);
  });

  it('accepts Texas and the District of Columbia', () => {
    expect(WaveDateRowSchema.safeParse({ ...row, state: 'TX' }).success).toBe(true);
    expect(WaveDateRowSchema.safeParse({ ...row, state: 'DC' }).success).toBe(true);
  });

  it('refuses a wave-date row for a pilot state or a territory', () => {
    expect(messages({ ...row, state: 'NC' })).toEqual(['not a wave jurisdiction']);
    expect(messages({ ...row, state: 'PR' })).toEqual(['not a wave jurisdiction']);
  });

  it('refuses a date that is not on the calendar', () => {
    expect(messages({ ...row, first_2028_window_opens: '2028-02-30' })).toContain(
      'not a calendar date',
    );
    expect(messages({ ...row, first_2028_window_opens: '2028-13-01' })).toContain(
      'not a calendar date',
    );
    expect(messages({ ...row, first_2028_window_opens: '2028-02-29' })).toEqual([]);
  });

  it('refuses a date after 2028', () => {
    expect(messages({ ...row, first_2028_window_opens: '2029-01-02' })).toEqual([
      'later than 2028',
    ]);
  });

  it('refuses an http source, an empty quote and an unknown basis', () => {
    expect(messages({ ...row, source_url: 'http://example.test/x' })).not.toEqual([]);
    expect(messages({ ...row, quote: '' })).not.toEqual([]);
    expect(messages({ ...row, basis: 'estimated' })).not.toEqual([]);
  });

  it('refuses an unknown key on a wave-date row', () => {
    expect(WaveDateRowSchema.safeParse({ ...row, citation: 'x' }).success).toBe(false);
  });

  it('refuses two rows for one state', () => {
    const result = WaveDatesSchema.safeParse([
      row,
      { ...row, first_2028_window_opens: '2028-07-01' },
    ]);
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: [1, 'state'], message: 'duplicate state' }),
    ]);
  });

  it('reads a single-quoted date as text and refuses an empty file', () => {
    const yaml =
      '- state: KS\n  first_2028_window_opens: \'2028-06-01\'\n  source_url: https://example.test/fixture\n  quote: "Fixture quote"\n  basis: published\n';
    expect(parseYamlWith(yaml, 'data/fixture.yaml', WaveDatesSchema)).toEqual([row]);
    expect(parseYamlWith('[]\n', 'data/fixture.yaml', WaveDatesSchema)).toEqual([]);
    expect(problemsOf('', WaveDatesSchema)).not.toEqual([]);
  });

  it('the wave-dates file parses', async () => {
    const rows = await loadWaveDates();
    const order = rows.map((entry) => entry.state);
    expect(order).toEqual([...order].sort());
    const banned = forbiddenHosts(await loadSources());
    for (const entry of rows) {
      expect(coveredBy(entry.source_url, banned)).toBe(false);
    }
  });
});

describe('the snapshot register and the never-requested hosts', () => {
  it('no snapshot entry lists Illinois', async () => {
    const snapshots = await loadSnapshotSources();
    expect(snapshots.some((entry) => entry.state === 'IL')).toBe(false);
    for (const entry of snapshots) {
      for (const url of recipeUrls(entry)) {
        expect(coveredBy(url, ['elections.il.gov'])).toBe(false);
      }
    }
  });

  it('no snapshot entry points at a forbidden host', async () => {
    const sources = await loadSources();
    const banned = sources
      .filter((entry) => entry.forbidden)
      .map((entry) => new URL(entry.url).hostname.toLowerCase());
    expect(banned.length).toBeGreaterThan(0);
    for (const entry of await loadSnapshotSources()) {
      for (const url of recipeUrls(entry)) {
        expect(coveredBy(url, banned)).toBe(false);
      }
    }
  });

  it('the host check sees a subdomain of a banned host', () => {
    expect(coveredBy('https://www.elections.il.gov/x', ['elections.il.gov'])).toBe(true);
    expect(coveredBy('https://elections.il.gov.example.test/x', ['elections.il.gov'])).toBe(false);
  });
});

/** A copy of data/ in a temporary folder, with `files` written over it; removed by `done`. */
async function dataCopy(files: Readonly<Record<string, string>>) {
  const dir = await mkdtemp(join(tmpdir(), 'pipeline-data-'));
  for (const file of Object.keys(DATA_FILE_LOADERS_FILES)) {
    await copyFile(join(dataDir(), file), join(dir, file));
  }
  for (const [file, text] of Object.entries(files)) {
    await writeFile(join(dir, file), text);
  }
  return { dir, done: () => rm(dir, { recursive: true, force: true }) };
}

/** The data files the start-of-command validation reads, by file name. */
const DATA_FILE_LOADERS_FILES: Readonly<Record<string, true>> = Object.fromEntries(
  [
    ...Object.values(REGISTER_FILES).map((entry) => entry.file),
    'powers.yaml',
    'issues.yaml',
    'power-phrases.yaml',
    'search-synonyms.yaml',
    'medsl-office-map.yaml',
    'office-types.yaml',
    'bundle-withholds.yaml',
    'precinct-maps.yaml',
  ].map((file) => [file, true]),
);

/** The problems loadPowerPhrases reports for these rows, written as YAML. */
async function phraseProblems(rows: readonly PowerPhrasesRow[]): Promise<readonly string[]> {
  const copy = await dataCopy({ 'power-phrases.yaml': stringify(rows) });
  try {
    await loadPowerPhrases(copy.dir);
  } catch (error) {
    if (error instanceof DataFileError) {
      return error.problems;
    }
    throw error;
  } finally {
    await copy.done();
  }
  return [];
}

/** The problems loadSearchSynonyms reports for this file text. */
async function synonymProblems(text: string): Promise<readonly string[]> {
  const copy = await dataCopy({ 'search-synonyms.yaml': text });
  try {
    await loadSearchSynonyms(copy.dir);
  } catch (error) {
    if (error instanceof DataFileError) {
      return error.problems;
    }
    throw error;
  } finally {
    await copy.done();
  }
  return [];
}

/** A mutable copy of the committed phrase file. */
async function committedPhrases(): Promise<PowerPhrasesRow[]> {
  return structuredClone((await loadPowerPhrases()) as PowerPhrasesRow[]);
}

function rowOf(rows: PowerPhrasesRow[], powerId: string): PowerPhrasesRow {
  const row = rows.find((entry) => entry.power_id === powerId);
  if (row === undefined) {
    throw new Error(`no row ${powerId}`);
  }
  return row;
}

describe('data/powers.yaml and data/issues.yaml', () => {
  it('load with their row shapes', async () => {
    const [powers, issues] = await Promise.all([loadPowers(), loadIssues()]);
    expect(powers).toHaveLength(41);
    expect(issues).toHaveLength(19);
    const issueIds = new Set(issues.map((issue) => issue.id));
    for (const power of powers) {
      for (const issue of power.issues) {
        expect(issueIds.has(issue), `${power.id} ${issue}`).toBe(true);
      }
    }
  });
});

describe('data/power-phrases.yaml', () => {
  it('power-phrases.yaml is valid', async () => {
    const rows = await loadPowerPhrases();
    expect(rows).toHaveLength(41);
    expect(Object.isFrozen(rows[0])).toBe(true);
    const powers = await loadPowers();
    expect(rows.map((row) => row.power_id)).toEqual(powers.map((power) => power.id));
  });

  it('every power has 20 to 40 phrases starting with its seeds', async () => {
    for (const row of await loadPowerPhrases()) {
      expect(row.phrases.length, row.power_id).toBeGreaterThanOrEqual(20);
      expect(row.phrases.length, row.power_id).toBeLessThanOrEqual(40);
      expect(row.phrases.slice(0, 3), row.power_id).toEqual(SEED_PHRASES[row.power_id]);
    }
  });

  it('holds 30 to 40 phrases per power in the drafter format', async () => {
    const rows = await loadPowerPhrases();
    for (const row of rows) {
      expect(row.phrases.length, row.power_id).toBeGreaterThanOrEqual(30);
      expect(row.phrases.length, row.power_id).toBeLessThanOrEqual(40);
    }
    expect(await readFile(join(dataDir(), 'power-phrases.yaml'), 'utf8')).toBe(
      renderPhrasesYaml(rows),
    );
  });

  it('covers cannabis, firearms, reproductive health, and immigration phrases under existing powers', async () => {
    const byId = new Map((await loadPowerPhrases()).map((row) => [row.power_id, row.phrases]));
    expect(byId.get('state-legislation')).toEqual(
      expect.arrayContaining([
        'who decides marijuana legalization in my state',
        'who passes gun laws in my state',
        'who votes on abortion bans or protections in my state',
        'who passes state laws on immigration enforcement',
      ]),
    );
    expect(byId.get('state-health-law')).toEqual(
      expect.arrayContaining([
        'who decides abortion laws in my state',
        'who sets reproductive health care rules in my state',
      ]),
    );
    expect(byId.get('federal-legislation')).toEqual(
      expect.arrayContaining([
        'who votes on federal gun laws',
        'who decides federal immigration and border policy',
      ]),
    );
  });

  it('no phrase appears twice in the file', async () => {
    const all = (await loadPowerPhrases()).flatMap((row) => row.phrases);
    expect(new Set(all.map(phraseKey)).size).toBe(all.length);
  });

  it('accepts the committed file through the loader of a copied folder', async () => {
    expect(await phraseProblems(await committedPhrases())).toEqual([]);
  });

  it('a list of 19 phrases is refused', async () => {
    const rows = await committedPhrases();
    rowOf(rows, 'housing-court').phrases.splice(19);
    expect(await phraseProblems(rows)).toEqual([
      expect.stringMatching(/(^|\/)power-phrases\.yaml: \[2\]\.phrases \(line \d+\): /),
    ]);
  });

  it('a list of 41 phrases is refused', async () => {
    const rows = await committedPhrases();
    const phrases = rowOf(rows, 'housing-court').phrases;
    for (let i = 0; phrases.length < 41; i += 1) {
      phrases.push(`who hears fixture housing case number ${String(i)}`);
    }
    expect(await phraseProblems(rows)).toEqual([
      expect.stringMatching(/(^|\/)power-phrases\.yaml: \[2\]\.phrases \(line \d+\): /),
    ]);
  });

  it('a missing power is refused', async () => {
    const rows = (await committedPhrases()).filter((row) => row.power_id !== 'bail-and-sentencing');
    expect(await phraseProblems(rows)).toEqual([
      'data/power-phrases.yaml: bail-and-sentencing: missing',
    ]);
  });

  it('powers out of order are refused', async () => {
    const rows = await committedPhrases();
    const [first, second] = rows.splice(0, 2);
    if (first === undefined || second === undefined) {
      throw new Error('fewer than two rows');
    }
    rows.unshift(second, first);
    expect(await phraseProblems(rows)).toEqual([
      'data/power-phrases.yaml: rent-tenant-rules: out of order, row 1 should be zoning-land-use',
    ]);
  });

  it('a power listed twice or not in powers.yaml is refused', () => {
    const rows: PowerPhrasesRow[] = [
      { power_id: 'zoning-land-use', phrases: [] },
      { power_id: 'zoning-land-use', phrases: [] },
      { power_id: 'fixture-power', phrases: [] },
    ];
    expect(checkPowerPhrases(rows, ['zoning-land-use', 'housing-court'])).toEqual([
      'zoning-land-use: listed twice',
      'fixture-power: not a power of data/powers.yaml',
      'housing-court: missing',
      'zoning-land-use: the first three phrases are not its seed phrases',
      'zoning-land-use: the first three phrases are not its seed phrases',
    ]);
  });

  it('a changed seed is refused', async () => {
    const rows = await committedPhrases();
    rowOf(rows, 'jail-and-patrol').phrases[2] = 'who is in charge of the sheriffs office';
    expect(await phraseProblems(rows)).toEqual([
      'data/power-phrases.yaml: jail-and-patrol: the first three phrases are not its seed phrases',
    ]);
  });

  it('a phrase repeated under a second power is refused', async () => {
    const rows = await committedPhrases();
    const repeated = rowOf(rows, 'zoning-land-use').phrases[5] ?? '';
    rowOf(rows, 'housing-court').phrases[10] = repeated.toUpperCase().replace(/^WHO/, 'Who');
    expect(await phraseProblems(rows)).toEqual([
      'data/power-phrases.yaml: housing-court: phrase 11: repeats zoning-land-use: phrase 6',
    ]);
  });

  it('a phrase that breaks the phrase rule is refused, naming the rule and not the text', async () => {
    const rows = await committedPhrases();
    rowOf(rows, 'utility-rates').phrases[4] = 'who decides';
    rowOf(rows, 'utility-rates').phrases[5] = 'who decides my electric rates?';
    const problems = await phraseProblems(rows);
    expect(problems).toEqual([
      'data/power-phrases.yaml: utility-rates: phrase 5: too_short',
      'data/power-phrases.yaml: utility-rates: phrase 6: pattern',
    ]);
  });
});

/** The 36 starting rows of L-search-synonyms, in the table's order. */
const STARTING_SYNONYMS: readonly SearchSynonymRow[] = [
  { term: 'light', expands_to: ['electric', 'electricity'] },
  { term: 'power', expands_to: ['electric', 'electricity'] },
  { term: 'energy', expands_to: ['electric', 'power'] },
  { term: 'electricity', expands_to: ['electric'] },
  { term: 'cops', expands_to: ['police'] },
  { term: 'cop', expands_to: ['police'] },
  { term: 'da', expands_to: ['district attorney', 'prosecutor'] },
  { term: 'prosecutor', expands_to: ['district attorney'] },
  { term: 'landlord', expands_to: ['rent', 'tenant'] },
  { term: 'landlords', expands_to: ['rent', 'tenant'] },
  { term: 'eviction', expands_to: ['evict', 'housing court'] },
  { term: 'evictions', expands_to: ['evict', 'housing court'] },
  { term: 'taxes', expands_to: ['tax', 'tax rate'] },
  { term: 'tax break', expands_to: ['abatement', 'incentive'] },
  { term: 'tax breaks', expands_to: ['abatement', 'incentive'] },
  { term: 'subsidies', expands_to: ['abatement', 'incentive'] },
  { term: 'bus', expands_to: ['transit'] },
  { term: 'buses', expands_to: ['transit'] },
  { term: 'train', expands_to: ['transit'] },
  { term: 'subway', expands_to: ['transit'] },
  { term: 'teacher', expands_to: ['school'] },
  { term: 'teachers', expands_to: ['school'] },
  { term: 'water bill', expands_to: ['water rate'] },
  { term: 'minimum wage', expands_to: ['wage'] },
  { term: 'ballot', expands_to: ['election', 'voting'] },
  { term: 'polling place', expands_to: ['election', 'poll'] },
  { term: 'hospitals', expands_to: ['hospital'] },
  { term: 'insurance', expands_to: ['insurer'] },
  { term: 'weapons', expands_to: ['military', 'defense'] },
  { term: 'war', expands_to: ['military'] },
  { term: 'fracking', expands_to: ['oil', 'gas', 'drilling'] },
  { term: 'pipeline', expands_to: ['oil', 'gas'] },
  { term: 'data center', expands_to: ['data center', 'large load'] },
  { term: 'datacenter', expands_to: ['data center', 'large load'] },
  { term: 'bike lanes', expands_to: ['street', 'transportation'] },
  { term: 'potholes', expands_to: ['street', 'transportation'] },
  { term: 'marijuana', expands_to: ['cannabis', 'drug'] },
  { term: 'weed', expands_to: ['marijuana', 'cannabis'] },
  { term: 'cannabis', expands_to: ['marijuana', 'dispensary'] },
  { term: 'guns', expands_to: ['gun', 'firearm'] },
  { term: 'gun control', expands_to: ['gun', 'firearm'] },
  { term: 'firearms', expands_to: ['gun', 'firearm'] },
  { term: 'abortion', expands_to: ['reproductive', 'health care'] },
  { term: 'reproductive rights', expands_to: ['abortion', 'reproductive'] },
  { term: 'birth control', expands_to: ['reproductive', 'health care'] },
  { term: 'ice', expands_to: ['immigration', 'jail'] },
  { term: 'border', expands_to: ['immigration'] },
  { term: 'deportation', expands_to: ['immigration', 'jail'] },
  { term: 'immigrants', expands_to: ['immigration'] },
];

describe('data/search-synonyms.yaml', () => {
  it('search-synonyms.yaml holds all curated synonym terms', async () => {
    expect(STARTING_SYNONYMS).toHaveLength(49);
    expect(await loadSearchSynonyms()).toEqual(STARTING_SYNONYMS);
  });

  it('every synonym row is a valid bundle row', async () => {
    for (const row of await loadSearchSynonyms()) {
      expect(() =>
        BSearchSynonymSchema.parse({
          source_key: row.term,
          term: row.term,
          expands_to: row.expands_to,
        }),
      ).not.toThrow();
    }
  });

  it('a term may expand to itself', () => {
    expect(checkSearchSynonyms([{ term: 'data center', expands_to: ['data center'] }])).toEqual([]);
  });

  it('an upper-case term is refused', async () => {
    const problems = await synonymProblems('- { term: Light, expands_to: [electric] }\n');
    expect(problems).toEqual([
      expect.stringMatching(/(^|\/)search-synonyms\.yaml: \[0\]\.term \(line 1\): /),
    ]);
  });

  it('a duplicate term is refused', async () => {
    const problems = await synonymProblems(
      '- { term: light, expands_to: [electric] }\n- { term: light, expands_to: [electricity] }\n',
    );
    expect(problems).toEqual([
      'data/search-synonyms.yaml: row 2 (light): the term is listed twice',
    ]);
  });

  it('an empty expands_to is refused', async () => {
    const problems = await synonymProblems('- { term: light, expands_to: [] }\n');
    expect(problems).toEqual([
      expect.stringMatching(/(^|\/)search-synonyms\.yaml: \[0\]\.expands_to \(line 1\): /),
    ]);
  });

  it('a value repeated inside one expands_to is refused', () => {
    expect(checkSearchSynonyms([{ term: 'light', expands_to: ['electric', 'electric'] }])).toEqual([
      'row 1 (light): expands_to repeats a value',
    ]);
  });
});

describe('data/medsl-office-map.yaml', () => {
  const TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house', 'governor']);

  /** The problems loadMedslOfficeMap reports for this file text. */
  async function mapProblems(text: string): Promise<readonly string[]> {
    const copy = await dataCopy({ 'medsl-office-map.yaml': text });
    try {
      await loadMedslOfficeMap(copy.dir);
    } catch (error) {
      if (error instanceof DataFileError) {
        return error.problems;
      }
      throw error;
    } finally {
      await copy.done();
    }
    return [];
  }

  it('medsl-office-map.yaml is valid', async () => {
    const rows = await loadMedslOfficeMap();
    expect(Object.isFrozen(rows)).toBe(true);
    expect(Object.keys(DATA_FILE_LOADERS)).toContain('medslOfficeMap');
  });

  it('every entry meets the matching rule, none mapped by judgement', async () => {
    const types = parse(await readFile(join(dataDir(), 'office-types.yaml'), 'utf8')) as {
      id: string;
      name: string;
      aliases?: string[];
    }[];
    /** The one office type whose upper-cased name or alias the string equals, else null. */
    function ruleType(state: string, office: string): string | null {
      const key = office
        .replace(/[^A-Z ]/g, '')
        .replace(/ +/g, ' ')
        .trim();
      if (key === 'STATE HOUSE') return 'state-house';
      if (state === 'NE' && key === 'STATE LEGISLATURE') return 'state-senate';
      const hits = types.filter(
        (type) =>
          type.name.toUpperCase() === key ||
          (type.aliases ?? []).some((alias) => alias.toUpperCase() === key),
      );
      return hits.length === 1 ? (hits[0]?.id ?? null) : null;
    }
    const wrong = (await loadMedslOfficeMap()).filter(
      (row) => ruleType(row.state, row.office) !== row.office_type_id,
    );
    expect(wrong).toEqual([]);
  });

  it('maps the legislature of every state whose MEDSL returns hold one', async () => {
    const legislative = new Set(
      (await loadMedslOfficeMap())
        .filter(
          (row) => row.office_type_id === 'state-house' || row.office_type_id === 'state-senate',
        )
        .map((row) => row.state),
    );
    // DC has no legislature; LA, MS and VA elect theirs in odd years; the one MEDSL year read for
    // MD (2024) has no legislative race; and WA's 2024 legislative rows are LOCAL rows, never read.
    const without = new Set(['DC', 'LA', 'MD', 'MS', 'VA', 'WA']);
    const states = PIPELINE_STATES.map((state) => state.code).filter((code) => !without.has(code));
    expect(states.filter((code) => !legislative.has(code))).toEqual([]);
  });

  it('a duplicate state and office pair is refused', async () => {
    expect(
      await mapProblems(
        [
          '- { state: NC, office: STATE SENATE, office_type_id: state-senate }',
          '- { state: NC, office: STATE SENATE, office_type_id: state-senate }',
        ].join('\n'),
      ),
    ).toEqual([
      'data/medsl-office-map.yaml: row 2 (NC): the state and office pair is listed twice',
    ]);
  });

  it('an unknown office type is refused', async () => {
    expect(
      await mapProblems('- { state: NC, office: STATE SENATE, office_type_id: fixture-type }\n'),
    ).toEqual([
      'data/medsl-office-map.yaml: row 1 (NC): fixture-type is not an office type of data/office-types.yaml',
    ]);
  });

  it('a lower-case office string is refused', async () => {
    expect(
      await mapProblems('- { state: NC, office: State Senate, office_type_id: state-senate }\n'),
    ).toEqual([
      'data/medsl-office-map.yaml: row 1 (NC): the office is not upper-case with single spaces',
    ]);
  });

  it('double spaces, an untrimmed string, a state outside the 51 and rows out of order are refused', () => {
    expect(
      checkMedslOfficeMap(
        [
          { state: 'WA', office: 'STATE  SENATE', office_type_id: 'state-senate' },
          { state: 'NC', office: ' GOVERNOR', office_type_id: 'governor' },
          { state: 'ZZ', office: 'STATE HOUSE', office_type_id: 'state-house' },
        ],
        TYPES,
      ),
    ).toEqual([
      'row 1 (WA): the office is not upper-case with single spaces',
      'row 2 (NC): the office is not upper-case with single spaces',
      'row 2 (NC): out of order; rows are sorted by state, then office',
      'row 3 (ZZ): not one of the 50 states or DC',
    ]);
  });

  it('sorted rows with known types pass', () => {
    expect(
      checkMedslOfficeMap(
        [
          { state: 'NC', office: 'GOVERNOR', office_type_id: 'governor' },
          { state: 'NC', office: 'STATE HOUSE', office_type_id: 'state-house' },
          { state: 'WA', office: 'STATE SENATE', office_type_id: 'state-senate' },
        ],
        TYPES,
      ),
    ).toEqual([]);
  });
});

describe('the start-of-command validation', () => {
  it('validates every data file of the repository', async () => {
    await expect(validateDataFiles()).resolves.toBeUndefined();
    expect(Object.keys(DATA_FILE_LOADERS)).toEqual(
      expect.arrayContaining(['sources', 'powers', 'issues', 'powerPhrases', 'searchSynonyms']),
    );
  });

  it('validates every register file, the wave dates included', () => {
    expect(Object.keys(DATA_FILE_LOADERS)).toEqual(
      expect.arrayContaining([...Object.keys(REGISTER_FILES), 'waveDates']),
    );
  });

  it('collects the problems of every broken file', async () => {
    const rows = await committedPhrases();
    rowOf(rows, 'state-legislation').phrases[0] = 'who can override city laws';
    const copy = await dataCopy({
      'power-phrases.yaml': renderPhrasesYaml(rows),
      'search-synonyms.yaml': '- { term: light, expands_to: [] }\n',
    });
    try {
      const failure = await validateDataFiles(copy.dir).then(
        () => null,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(DataFileError);
      expect((failure as DataFileError).problems).toEqual([
        'data/power-phrases.yaml: state-legislation: the first three phrases are not its seed phrases',
        expect.stringMatching(/(^|\/)search-synonyms\.yaml: \[0\]\.expands_to /),
      ]);
    } finally {
      await copy.done();
    }
  });
});

describe('data/office-types.yaml and data/relevance-defaults.yaml', () => {
  it('the relevance file names only existing office types and powers', async () => {
    const [relevance, { officeTypeIds, powerIds }] = await Promise.all([
      loadRelevanceDefaults(repoRoot()),
      loadReferenceIds(repoRoot()),
    ]);
    for (const [typeId, powers] of relevance) {
      expect(officeTypeIds.has(typeId), typeId).toBe(true);
      for (const powerId of powers.keys()) {
        expect(powerIds.has(powerId), `${typeId} ${powerId}`).toBe(true);
      }
    }
  });

  it('the President and Vice President are federal office types with low national defaults', async () => {
    const rows = parse(await readFile(join(dataDir(), 'office-types.yaml'), 'utf8')) as {
      id: string;
      level: string;
      illustration: string;
      electorate: string;
    }[];
    const national = rows
      .filter((row) => row.id === 'us-president' || row.id === 'us-vice-president')
      .map(({ id, level, illustration, electorate }) => ({ id, level, illustration, electorate }));
    expect(national).toEqual([
      { id: 'us-president', level: 'federal', illustration: 'us-president', electorate: 'public' },
      {
        id: 'us-vice-president',
        level: 'federal',
        illustration: 'us-vice-president',
        electorate: 'public',
      },
    ]);
    const relevance = await loadRelevanceDefaults(repoRoot());
    expect(Object.fromEntries(relevance.get('us-president') ?? [])).toEqual({
      'federal-legislation': 2,
    });
    expect(Object.fromEntries(relevance.get('us-vice-president') ?? [])).toEqual({
      'federal-legislation': 1,
    });
    expect(Object.fromEntries(relevance.get('governor') ?? [])).toEqual({
      'state-legislation': 3,
    });
    expect(Object.fromEntries(relevance.get('state-senate') ?? [])).toEqual({
      'state-legislation': 3,
      'state-health-law': 2,
    });
    expect(Object.fromEntries(relevance.get('state-house') ?? [])).toEqual({
      'state-legislation': 3,
      'state-health-law': 2,
    });
  });
});

describe('the parties register', () => {
  const FEC_TABLE = 'https://www.fec.gov/campaign-finance-data/party-code-descriptions/';
  const named = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    source_url: FEC_TABLE,
    quote: `XXX ${name}`,
    retrieved_on: '2026-12-05',
    ...extra,
  });
  const file = (names: Record<string, unknown>, aliases: Record<string, string[]> = {}) => ({
    aliases: { independent: ['ind', 'independent'], ...aliases },
    nonpartisan: ['nonpartisan'],
    names,
  });

  it('names parses, each with its name, source, quote and date', async () => {
    const parsed = PartiesFileSchema.parse(file({ green: named('Green Party') }));
    expect(parsed.names).toEqual({ green: named('Green Party') });
    const parties = await loadParties();
    expect(parties.names.democratic).toEqual({
      name: 'Democratic Party',
      source_url: FEC_TABLE,
      quote: 'DEM Democratic Party',
      retrieved_on: '2026-12-05',
    });
    expect(Object.keys(parties.names).length).toBeGreaterThan(50);
  });

  it('refuses a name that does not normalise to its key', () => {
    const result = PartiesFileSchema.safeParse(file({ democratic: named('Republican Party') }));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual([
      'names.democratic.name',
    ]);
  });

  it('accepts a name whose label is an alias of its key', () => {
    expect(PartiesFileSchema.safeParse(file({ democratic: named('Democrats') })).success).toBe(
      false,
    );
    expect(
      PartiesFileSchema.safeParse(
        file({ democratic: named('Democrats') }, { democratic: ['democrats'] }),
      ).success,
    ).toBe(true);
  });

  it('refuses a name for independent, which is never a party', () => {
    const result = PartiesFileSchema.safeParse(file({ independent: named('Independent') }));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('independent is not a party and has no name');
  });

  it.each([
    ['a key that is not a party key', { 'Green-Party': named('Green Party') }],
    [
      'a source that is not https',
      { green: named('Green Party', { source_url: 'http://example.org/' }) },
    ],
    [
      'a date that is not a date',
      { green: named('Green Party', { retrieved_on: '5 December 2026' }) },
    ],
    ['an empty quote', { green: named('Green Party', { quote: '' }) }],
    ['a name over 120 characters', { green: named(`Green ${'x'.repeat(120)}`) }],
    ['an unknown field', { green: named('Green Party', { note: 'x' }) }],
  ])('refuses %s', (_, names) => {
    expect(PartiesFileSchema.safeParse(file(names)).success).toBe(false);
  });

  it('every register name normalises to its key and no label is listed twice', async () => {
    const parties = await loadParties();
    for (const [key, entry] of Object.entries(parties.names)) {
      expect(normaliseParty(entry.name, parties)).toBe(key);
    }
    const labels = [...Object.values(parties.aliases).flat(), ...parties.nonpartisan];
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('source modes (D-1005)', () => {
  const CHECKED = '2026-12-09';

  function expectInvalid(text: string, message: string): void {
    expect(problemsOf(text, SourcesFileSchema)).toContainEqual(expect.stringContaining(message));
  }

  function modeRow(overrides: Record<string, string>): string {
    return sourceYaml({ mode_checked_on: CHECKED, ...overrides });
  }

  it('a row without a mode is http, and the real register still parses', async () => {
    const entries = parseYamlWith(sourceYaml(), 'data/fixture.yaml', SourcesFileSchema);
    expect(entries[0]?.mode).toBe('http');
    const real = await loadSources();
    expect(real.length).toBeGreaterThan(400);
    for (const entry of real) {
      expect(['http', 'browser', 'browser-local', 'manual']).toContain(entry.mode);
    }
  });

  it('accepts a browser row with its reason, date, recipe and refused paths', () => {
    const text = modeRow({
      mode: 'browser',
      mode_reason: 'postback_export',
      recipe: 'zz-fixture-export',
      refuse_paths: "['^/voters/', 'VoterFile']",
      mirror: 'wayback',
    });
    expect(problemsOf(text, SourcesFileSchema)).toEqual([]);
  });

  it('accepts a browser-local and a manual row with an owner item', () => {
    expect(
      problemsOf(
        modeRow({
          mode: 'browser-local',
          mode_reason: 'challenge_honest_browser',
          owner_item: 'zz-fixture-item',
        }),
        SourcesFileSchema,
      ),
    ).toEqual([]);
    expect(
      problemsOf(
        modeRow({ mode: 'manual', mode_reason: 'terms_forbid', owner_item: 'zz-fixture-item' }),
        SourcesFileSchema,
      ),
    ).toEqual([]);
  });

  it('browser-local without owner_item is refused', () => {
    expectInvalid(
      modeRow({ mode: 'browser-local', mode_reason: 'challenge_honest_browser' }),
      'a browser-local or manual row needs owner_item and mode_reason',
    );
    expectInvalid(
      modeRow({ mode: 'manual', owner_item: 'zz-fixture-item' }),
      'a browser-local or manual row needs owner_item and mode_reason',
    );
    expectInvalid(modeRow({ mode: 'browser' }), 'a browser row needs mode_reason');
  });

  it('terms_forbid with mode browser is refused', () => {
    expectInvalid(
      modeRow({ mode: 'browser', mode_reason: 'terms_forbid' }),
      'terms_forbid and login_or_captcha are manual only',
    );
    expectInvalid(
      modeRow({
        mode: 'browser-local',
        mode_reason: 'login_or_captcha',
        owner_item: 'zz-fixture-item',
      }),
      'terms_forbid and login_or_captcha are manual only',
    );
    expectInvalid(
      modeRow({ mode: 'browser', mode_reason: 'challenge_honest_browser' }),
      'challenge_honest_browser is browser-local or manual only',
    );
  });

  it('an http row carries only a gap reason', () => {
    expect(problemsOf(sourceYaml({ mode_reason: 'page_missing' }), SourcesFileSchema)).toEqual([]);
    expect(problemsOf(sourceYaml({ mode_reason: 'unreachable' }), SourcesFileSchema)).toEqual([]);
    expectInvalid(
      sourceYaml({ mode_reason: 'script_rendered' }),
      'an http row carries only a gap reason',
    );
  });

  it('mirror wayback with terms_forbid is refused', () => {
    expectInvalid(
      modeRow({
        mode: 'manual',
        mode_reason: 'terms_forbid',
        owner_item: 'zz-fixture-item',
        mirror: 'wayback',
      }),
      'mirror wayback is refused when mode_reason is terms_forbid',
    );
    expect(
      problemsOf(
        modeRow({
          mode: 'manual',
          mode_reason: 'terms_forbid',
          owner_item: 'zz-fixture-item',
          mirror: 'corpus_law',
        }),
        SourcesFileSchema,
      ),
    ).toEqual([]);
  });

  it('a link_only row with mode browser is refused', () => {
    expectInvalid(
      `${modeRow({ mode: 'browser', mode_reason: 'script_rendered' })}\n  link_only: true`,
      'a forbidden or link_only row is http or manual',
    );
    expectInvalid(
      `${modeRow({ mode: 'browser', mode_reason: 'script_rendered' })}\n  forbidden: true`,
      'a forbidden or link_only row is http or manual',
    );
    expect(
      problemsOf(
        `${modeRow({ mode: 'manual', mode_reason: 'terms_forbid', owner_item: 'zz-fixture-item' })}\n  link_only: true`,
        SourcesFileSchema,
      ),
    ).toEqual([]);
  });

  it('a mode other than http needs mode_checked_on', () => {
    expectInvalid(
      sourceYaml({ mode: 'browser', mode_reason: 'script_rendered' }),
      'mode_checked_on is present when mode is not http',
    );
  });

  it('an unknown mode, reason or mirror, a bad owner item, recipe or refused path fail', () => {
    for (const overrides of [
      { mode: 'headless', mode_reason: 'script_rendered' },
      { mode: 'browser', mode_reason: 'rendered' },
      { mode: 'browser', mode_reason: 'script_rendered', mirror: 'archive_today' },
      { mode: 'browser', mode_reason: 'script_rendered', recipe: 'ZZ' },
      { mode: 'browser', mode_reason: 'script_rendered', refuse_paths: "['(unclosed']" },
      { mode: 'browser', mode_reason: 'script_rendered', refuse_paths: '[]' },
      {
        mode: 'browser-local',
        mode_reason: 'challenge_honest_browser',
        owner_item: 'Not An Id',
      },
    ]) {
      expect(problemsOf(modeRow(overrides), SourcesFileSchema).length).toBeGreaterThan(0);
    }
  });

  it('an Authorization key header is accepted only for CORPUS_LAW_KEY', () => {
    const corpus = sourceYaml({
      url: 'https://corpuslaw.us/',
      fetch_class: 'api',
      keyed_api: '{ key_variable: CORPUS_LAW_KEY, key_header: Authorization, limit_per_hour: 960 }',
    });
    expect(problemsOf(corpus, SourcesFileSchema)).toEqual([]);
    const entries = parseYamlWith(corpus, 'data/fixture.yaml', SourcesFileSchema);
    expect(sourceHostRules(entries).keyedApis).toEqual([
      {
        host: 'corpuslaw.us',
        keyVariable: 'CORPUS_LAW_KEY',
        keyHeader: 'Authorization',
        limitPerHour: 960,
      },
    ]);
    expectInvalid(
      sourceYaml({
        fetch_class: 'api',
        keyed_api: '{ key_variable: FEC_API_KEY, key_header: Authorization, limit_per_hour: 1000 }',
      }),
      'a key header is Authorization only for CORPUS_LAW_KEY',
    );
    expectInvalid(
      sourceYaml({
        fetch_class: 'api',
        keyed_api: '{ key_variable: CORPUS_LAW_KEY, key_header: Cookie, limit_per_hour: 960 }',
      }),
      'a key header is never Cookie',
    );
  });

  it('sourceHostRules gives the mode rules of the rows that set a mode, and none otherwise', () => {
    const plain = parseYamlWith(sourceYaml(), 'data/fixture.yaml', SourcesFileSchema);
    expect(sourceHostRules(plain).modeRules).toBeUndefined();
    const host = sourceYaml({
      id: 'zz-host',
      kind: 'crawl_host',
      url: 'https://www.example.gov/',
      hosts: '[www.example.gov, files.example.gov]',
      mode: 'browser',
      mode_reason: 'script_rendered',
      mode_checked_on: CHECKED,
    });
    const page = sourceYaml({
      id: 'zz-page',
      url: 'https://www.example.gov/terms-gated.html',
      mode: 'manual',
      mode_reason: 'terms_forbid',
      mode_checked_on: CHECKED,
      owner_item: 'zz-fixture-item',
    });
    const dataset = sourceYaml({
      id: 'zz-dataset',
      url: 'https://data.example.gov/',
      url_template: 'https://data.example.gov/{yyyy}/list.csv',
      mode: 'browser',
      mode_reason: 'form_export',
      mode_checked_on: CHECKED,
    });
    const entries = parseYamlWith(
      `${host}\n${page}\n${dataset}`,
      'data/fixture.yaml',
      SourcesFileSchema,
    );
    const rules = sourceHostRules(entries).modeRules;
    expect(rules).toBeDefined();
    if (rules === undefined) {
      return;
    }
    expect(effectiveMode('https://files.example.gov/a.pdf', rules, {})).toEqual({
      mode: 'browser',
      sourceId: 'zz-host',
      reason: 'script_rendered',
    });
    expect(effectiveMode('https://www.example.gov/terms-gated.html', rules, {}).mode).toBe(
      'manual',
    );
    expect(effectiveMode('https://data.example.gov/2028/list.csv', rules, {}).sourceId).toBe(
      'zz-dataset',
    );
    // A dataset row's mode covers its url and template, not its whole host.
    expect(effectiveMode('https://data.example.gov/other.csv', rules, {}).mode).toBe('http');
  });
});

describe('the collect snapshot recipe (D-1005)', () => {
  it('a collect recipe names a recipe id', () => {
    const parsed = parseYamlWith(
      snapshotYaml('    kind: collect\n    recipe: zz-fixture-list\n'),
      'data/fixture.yaml',
      SnapshotSourcesFileSchema,
    );
    expect(parsed[0]?.recipe).toEqual({ kind: 'collect', recipe: 'zz-fixture-list' });
    expect(parsed[0] !== undefined && hasMarker(parsed[0])).toBe(false);
    for (const recipe of ['ZZ-LIST', 'zz', 'zz_list']) {
      expect(
        problemsOf(
          snapshotYaml(`    kind: collect\n    recipe: ${recipe}\n`),
          SnapshotSourcesFileSchema,
        ).length,
      ).toBeGreaterThan(0);
    }
  });
});

// --- the state, local and lobbying reference files ---

const REFERENCE_FIXTURES = join(repoRoot(), 'pipeline', 'lib', '__fixtures__', 'data-files');

function fixturePath(name: string): string {
  return join(REFERENCE_FIXTURES, `zz-${name}.yaml`);
}

/** A fixture file parsed with a schema; throws DataFileError on a refusal. */
async function parseFixture<T>(name: string, schema: z.ZodType<T>): Promise<T> {
  const path = fixturePath(name);
  return parseDataFile(await readFile(path, 'utf8'), path, schema);
}

/** The problems a fixture gives under a schema; [] when it parses. */
async function fixtureProblems<T>(name: string, schema: z.ZodType<T>): Promise<readonly string[]> {
  try {
    await parseFixture(name, schema);
  } catch (error) {
    if (error instanceof DataFileError) return error.problems;
    throw error;
  }
  return [];
}

const RUBRIC = loadRubricFilesSync(dataDir());

/** A records file set with nothing but what a case gives. */
function recordsFiles(partial: Partial<RecordsFiles>): RecordsFiles {
  return {
    bodies: null,
    motionRules: new Map(),
    screenKeywords: null,
    labelOverrides: null,
    corrections: null,
    audits: new Map(),
    fairness: null,
    ownWordsSources: null,
    ...partial,
  };
}

function messagesOf(findings: readonly DataFileFinding[]): string[] {
  return findings.map((finding) => `${finding.file}: ${finding.path}: ${finding.message}`);
}

/** A scratch repository root holding `files` (repository-relative path to text). */
async function withTree<T>(
  files: Readonly<Record<string, string>>,
  run: (root: string) => T | Promise<T>,
): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'reference-files-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('the state, local and lobbying reference files', () => {
  it('the committed reference files validate', () => {
    const funding = loadFundingFiles(repoRoot());
    const records = loadRecordsFiles(repoRoot());
    expect(funding.ldaRegistrants).toEqual([]);
    expect(funding.form3lThresholds.length).toBeGreaterThan(0);
    expect([...funding.stateDonors.keys()].sort()).toEqual([
      'AR',
      'AZ',
      'CA',
      'CA-LAC',
      'CA-OAK',
      'CA-SF',
      'CO',
      'CO-AUR',
      'CT',
      'DC',
      'FL',
      'GA',
      'HI',
      'IA',
      'ID',
      'IL',
      'KS',
      'KY',
      'LA',
      'MA',
      'MD',
      'ME',
      'MI',
      'MN',
      'MN-MSP',
      'MT',
      'NC',
      'ND',
      'NE',
      'NJ',
      'NM',
      'NM-ABQ',
      'NY',
      'NY-NYC',
      'OK-LOCAL',
      'PA',
      'PR',
      'SC',
      'SD',
      'TN',
      'TX',
      'TX-AUS',
      'TX-DAL',
      'UT',
      'VA',
      'VT',
      'WA',
      'WI',
      'WV',
      'WY',
    ]);
    for (const donors of funding.stateDonors.values()) {
      expect(donors.reviewed_on).not.toBeNull();
    }
    expect(records.legistarClients?.map((c) => c.client)).toEqual([
      'socrata-austin',
      'socrata-dallas',
      'seattle',
      'phoenix',
      'oakland',
      'sanantonio',
      'chicago-elms',
      'columbus',
      'nashville',
      'montgomery-md-votes',
    ]);
    expect(records.priorOffice).toEqual([]);
    expect(records.localSalience?.length).toBe(4);
    expect([...records.aliases.keys()].sort()).toEqual(
      'AZ CA CO CT DE FL GA HI ID IL IN KS KY MA MD ME MI MN MS ND NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VT WV WY'.split(
        ' ',
      ),
    );
    // Every committed cross-file rule holds but the one the pilot chambers' rule files settle.
    const findings = checkRecordsFiles(records, { rubric: RUBRIC });
    expect(findings.filter((finding) => finding.message !== RULE_FILE_MISSING)).toEqual([]);
  });

  it('the committed state scopes carry 12a keys, false topic lines and their own hosts', () => {
    const { scopes } = loadFundingFiles(repoRoot());
    const states = scopes.filter((scope) => scope.scope !== 'federal');
    expect(states.map((scope) => scope.scope)).toEqual([
      'WA',
      'TX',
      'VA',
      'NC',
      'LA',
      'AR',
      'AZ',
      'CA',
      'CO',
      'CT',
      'DC',
      'FL',
      'GA',
      'HI',
      'IA',
      'ID',
      'IL',
      'KS',
      'KY',
      'MA',
      'MD',
      'ME',
      'MI',
      'MN',
      'MT',
      'ND',
      'NE',
      'NJ',
      'NM',
      'NY',
      'PA',
      'PR',
      'SC',
      'SD',
      'TN',
      'UT',
      'VT',
      'WI',
      'WV',
      'WY',
      'CA-LAC',
      'CA-OAK',
      'CA-SF',
      'CO-AUR',
      'MN-MSP',
      'NM-ABQ',
      'NY-NYC',
      'OK-LOCAL',
      'TX-AUS',
      'TX-DAL',
    ]);
    for (const scope of states) {
      expect(scope.topic_lines_live).toBe(false);
      expect('cycles' in scope).toBe(false);
    }
  });

  it('form3l thresholds: one entry per year, 2026 is 2400000', async () => {
    const { form3lThresholds } = loadFundingFiles(repoRoot());
    const years = form3lThresholds.map((entry) => entry.year);
    expect(new Set(years).size).toBe(years.length);
    expect(form3lThresholdFor(form3lThresholds, 2026)).toBe(2_400_000);
    const repeated = await fixtureProblems(
      'form3l-thresholds-repeated-year',
      Form3lThresholdsFileSchema,
    );
    expect(repeated.join('\n')).toContain('one entry per year');
    const zero = await fixtureProblems('form3l-thresholds-zero', Form3lThresholdsFileSchema);
    expect(zero.join('\n')).toContain('[0].threshold_cents');
  });

  it('form3lThresholdFor returns null for a missing year', () => {
    const { form3lThresholds } = loadFundingFiles(repoRoot());
    expect(form3lThresholdFor(form3lThresholds, 2016)).toBeNull();
  });

  it('lda registrants: digits only and no name key', async () => {
    expect(await fixtureProblems('lda-registrants', LdaRegistrantsFileSchema)).toEqual([]);
    const letter = await fixtureProblems('lda-registrants-letter', LdaRegistrantsFileSchema);
    expect(letter.join('\n')).toContain('[0].registrant_ids[0]');
    expect(letter.join('\n')).not.toContain('3157a');
    const named = await fixtureProblems('lda-registrants-name', LdaRegistrantsFileSchema);
    expect(named.join('\n')).toContain('[0].name');
    const twice = await fixtureProblems('lda-registrants-two-entries', LdaRegistrantsFileSchema);
    expect(twice.join('\n')).toContain('one entry per entity');
  });

  it('state donors: key state must match the file', async () => {
    expect(await fixtureProblems('state-donors-draft', StateDonorsFileSchema)).toEqual([]);
    const other = await fixtureProblems('state-donors-other-state', StateDonorsFileSchema);
    expect(other.join('\n')).toContain('donors[0].key (line');
    expect(other.join('\n')).toContain("the key's state is not the file's state");
    const shared = await fixtureProblems('state-donors-shared-spelling', StateDonorsFileSchema);
    expect(shared.join('\n')).toContain('a spelling is under one donor');
    const address = await fixtureProblems('state-donors-address', StateDonorsFileSchema);
    expect(address.join('\n')).toContain('donors[1].spellings[0]');
    expect(address.join('\n')).toContain('looks personal');
    expect(address.join('\n')).not.toContain('Fixture St');
  });

  it('state donors are read from their state folder', async () => {
    const draft = await readFile(fixturePath('state-donors-draft'), 'utf8');
    const funding = join(repoRoot(), 'data', 'funding');
    const committed = Object.fromEntries(
      await Promise.all(
        [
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
        ].map(async (file) => [
          `data/funding/${file}`,
          await readFile(join(funding, file), 'utf8'),
        ]),
      ),
    ) as Record<string, string>;
    await withTree({ ...committed, 'data/funding/states/ZZ/donors.yaml': draft }, (root) => {
      expect(loadFundingFiles(root).stateDonors.get('ZZ')?.donors.length).toBe(2);
    });
    await withTree({ ...committed, 'data/funding/states/YY/donors.yaml': draft }, (root) => {
      expect(() => loadFundingFiles(root)).toThrow(DataFileError);
    });
  });

  it("state scope entry: exactly 12a's keys", async () => {
    expect(await fixtureProblems('scopes-state', FundingScopesFileSchema)).toEqual([]);
    for (const name of [
      'scopes-state-cycles',
      'scopes-state-host',
      'scopes-state-unmatched',
      'scopes-state-federal-off',
      'scopes-state-fec-period',
    ]) {
      expect(await fixtureProblems(name, FundingScopesFileSchema), name).not.toEqual([]);
    }
    const cycles = await fixtureProblems('scopes-state-cycles', FundingScopesFileSchema);
    expect(cycles.join('\n')).toContain('[1].cycles');
    const host = await fixtureProblems('scopes-state-host', FundingScopesFileSchema);
    expect(host.join('\n')).toContain('[1].state_site_url');
    const unmatched = await fixtureProblems('scopes-state-unmatched', FundingScopesFileSchema);
    expect(unmatched.join('\n')).toContain('topics_matched_on');
    const federalOff = await fixtureProblems('scopes-state-federal-off', FundingScopesFileSchema);
    expect(federalOff.join('\n')).toContain('[1].topic_lines_live');
  });

  it('links: state entries', async () => {
    expect(await fixtureProblems('links-state', LinksFileSchema)).toEqual([]);
    const fecId = await fixtureProblems('links-state-fec-id', LinksFileSchema);
    expect(fecId.join('\n')).toContain('[0].fec_candidate_id');
    const unregistered = await fixtureProblems('links-state-unregistered', LinksFileSchema);
    expect(unregistered.join('\n')).toContain('unregistered is federal only');
  });

  it('aliases: unique names and people keys', async () => {
    expect(await fixtureProblems('aliases', RecordsAliasesFileSchema)).toEqual([]);
    const duplicate = await fixtureProblems('aliases-duplicate', RecordsAliasesFileSchema);
    expect(duplicate.join('\n')).toContain('one entry per source name');
    const spacing = await fixtureProblems('aliases-spacing', RecordsAliasesFileSchema);
    expect(spacing.join('\n')).toContain('[1].source_name');
    const filing = await fixtureProblems('aliases-filing', RecordsAliasesFileSchema);
    expect(filing.join('\n')).toContain('[0].person');
    const aliases = await readFile(fixturePath('aliases'), 'utf8');
    await withTree(
      { 'data/records/aliases/zz.yaml': aliases, 'data/records/aliases/ZZ.yaml': aliases },
      (root) => {
        const files = loadRecordsDir(join(root, 'data'));
        expect(messagesOf(checkRecordsFiles(files, { rubric: RUBRIC }))).toEqual([
          'data/records/aliases/zz.yaml: stem: the file is not named after an upper-case state code',
        ]);
      },
    );
  });

  it('local salience: patterns compile', async () => {
    const valid = await parseFixture('local-salience', LocalSalienceFileSchema);
    expect(checkRecordsFiles(recordsFiles({ localSalience: valid }), { rubric: RUBRIC })).toEqual(
      [],
    );
    const unclosed = await fixtureProblems('local-salience-unclosed', LocalSalienceFileSchema);
    expect(unclosed.join('\n')).toContain('[0].patterns[0]');
    const unknown = await parseFixture('local-salience-unknown-family', LocalSalienceFileSchema);
    expect(
      messagesOf(checkRecordsFiles(recordsFiles({ localSalience: unknown }), { rubric: RUBRIC })),
    ).toEqual([
      'data/records/local-salience.yaml: [0].family: not a family of a file in data/rubric/',
    ]);
  });

  it('local salience: the committed patterns match their titles', () => {
    const salience = loadRecordsFiles(repoRoot()).localSalience ?? [];
    const familiesOf = (title: string): string[] =>
      salience
        .filter((entry) => entry.patterns.some((pattern) => new RegExp(pattern, 'iu').test(title)))
        .map((entry) => entry.family);
    expect(familiesOf('Approve a tax abatement agreement with Fixture Corp')).toContain(
      'corporate-subsidies.company-incentives',
    );
    expect(familiesOf('Rezoning for a hyperscale data center')).toContain(
      'data-centers-ai.data-center-incentives',
    );
    expect(familiesOf('Ordinance adjusting water rates')).toContain('utility-bills.rate-increases');
    expect(
      familiesOf(
        "Approve the collective bargaining agreement with the Police Officers' Association",
      ),
    ).toContain('policing-justice.police-jail-funding');
    expect(familiesOf('Approve minutes of the previous meeting')).toEqual([]);
    expect(familiesOf('Approve a pilot program for electric scooters')).toEqual([]);
    // Word boundaries: a near miss inside a longer word matches nothing.
    expect(familiesOf('Proclaim Tiffany Fixture Day')).toEqual([]);
    expect(familiesOf('Accept the police foundation donation of a dog')).toEqual([]);
  });

  it('legistar clients: body follows the client', async () => {
    expect(await fixtureProblems('legistar-clients', LegistarClientsFileSchema)).toEqual([]);
    const other = await fixtureProblems('legistar-clients-other-body', LegistarClientsFileSchema);
    expect(other.join('\n')).toContain('[0].body');
    const notFinal = await fixtureProblems('legistar-clients-not-final', LegistarClientsFileSchema);
    expect(notFinal.join('\n')).toContain('[0].action_rules[0].final');
    const bad = await fixtureProblems('legistar-clients-bad-client', LegistarClientsFileSchema);
    expect(bad.join('\n')).toContain('[0].client');
  });

  describe('legistar clients: the executive_actions key', () => {
    const client = {
      client: 'fixtureville',
      jurisdiction: 'census:990003',
      body: 'legistar:fixtureville',
      office_type_ids: ['city-council'],
      action_rules: [{ action_name: 'Passed', final: true }],
      from: '2023-01-01',
    };
    const verified = {
      veto_status_names: ['Vetoed'],
      veto_action_names: ['Vetoed by the Mayor'],
      verified_on: '2026-12-13',
    };
    function problems(entry: Record<string, unknown>): string[] {
      const parsed = LegistarClientsFileSchema.safeParse([entry]);
      return parsed.success
        ? []
        : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    }

    it('is optional, and a verified entry passes', () => {
      expect(problems(client)).toEqual([]);
      expect(problems({ ...client, executive_actions: verified })).toEqual([]);
      const [parsed] = LegistarClientsFileSchema.parse([
        { ...client, executive_actions: verified },
      ]);
      expect(parsed?.executive_actions).toEqual(verified);
    });

    it('an entry missing verified_on fails', () => {
      const unverified = {
        veto_status_names: verified.veto_status_names,
        veto_action_names: verified.veto_action_names,
      };
      expect(problems({ ...client, executive_actions: unverified })).toEqual([
        expect.stringContaining('0.executive_actions.verified_on'),
      ]);
    });

    it('an entry with no veto status or action name, a repeated name or another key fails', () => {
      expect(
        problems({ ...client, executive_actions: { ...verified, veto_status_names: [] } }).join(),
      ).toContain('0.executive_actions.veto_status_names');
      expect(
        problems({ ...client, executive_actions: { ...verified, veto_action_names: [] } }).join(),
      ).toContain('0.executive_actions.veto_action_names');
      expect(
        problems({
          ...client,
          executive_actions: { ...verified, veto_action_names: ['Vetoed', 'Vetoed'] },
        }).join(),
      ).toContain('0.executive_actions.veto_action_names.1: names are distinct');
      expect(
        problems({
          ...client,
          executive_actions: { ...verified, veto_status_names: [' Vetoed'] },
        }).join(),
      ).toContain('0.executive_actions.veto_status_names.0');
      expect(
        problems({ ...client, executive_actions: { ...verified, signed: ['Signed'] } }).join(),
      ).toContain('executive_actions');
      expect(
        problems({
          ...client,
          executive_actions: { ...verified, verified_on: '13 December 2026' },
        }).join(),
      ).toContain('0.executive_actions.verified_on');
    });
  });

  it('prior office: dates in order', async () => {
    const dates = await fixtureProblems('prior-office-dates', PriorOfficeFileSchema);
    expect(dates.join('\n')).toContain('from is on or before to');
    const bodies = await parseFixture('bodies-state', RecordsBodiesFileSchema);
    const known = await parseFixture('prior-office', PriorOfficeFileSchema);
    const unknown = await parseFixture('prior-office-unknown-body', PriorOfficeFileSchema);
    const rules = new Map([['zz-legislature', null as never]]);
    expect(
      checkRecordsFiles(recordsFiles({ bodies, motionRules: rules, priorOffice: known }), {
        rubric: RUBRIC,
      }),
    ).toEqual([]);
    expect(
      messagesOf(
        checkRecordsFiles(recordsFiles({ bodies, motionRules: rules, priorOffice: unknown }), {
          rubric: RUBRIC,
        }),
      ),
    ).toEqual(['data/records/prior-office.yaml: [0].body: not a key of data/records/bodies.yaml']);
  });

  it('bodies: local and state entries', async () => {
    expect(await fixtureProblems('bodies-local', RecordsBodiesFileSchema)).toEqual([]);
    const directed = await fixtureProblems('bodies-local-directed', RecordsBodiesFileSchema);
    expect(directed.join('\n')).toContain('record_bodies_local_check');
    const otherKey = await fixtureProblems('bodies-local-other-key', RecordsBodiesFileSchema);
    expect(otherKey.join('\n')).toContain('record_bodies_scope_check');
    expect(await fixtureProblems('bodies-state', RecordsBodiesFileSchema)).toEqual([]);
    const council = await fixtureProblems('bodies-state-council', RecordsBodiesFileSchema);
    expect(council.join('\n')).toContain('[0].key');
  });

  it('bodies: rule files follow coverage', async () => {
    const check = (partial: Partial<RecordsFiles>) =>
      messagesOf(checkRecordsFiles(recordsFiles(partial), { rubric: RUBRIC }));
    const state = await parseFixture('bodies-state', RecordsBodiesFileSchema);
    expect(check({ bodies: state })).toEqual([
      `data/records/bodies.yaml: [0].coverage: ${RULE_FILE_MISSING}`,
    ]);
    const noVoteData = await parseFixture('bodies-state-no-vote-data', RecordsBodiesFileSchema);
    expect(check({ bodies: noVoteData })).toEqual([]);
    const ruleFile = new Map([['zz-legislature', null as never]]);
    expect(check({ bodies: noVoteData, motionRules: ruleFile })).toEqual([
      'data/records/bodies.yaml: [0].coverage: only a votes body has a motion-rule file',
    ]);
    const local = await parseFixture('bodies-local', RecordsBodiesFileSchema);
    const clients = await parseFixture('legistar-clients', LegistarClientsFileSchema);
    expect(check({ bodies: local, legistarClients: clients })).toEqual([]);
    expect(
      check({
        bodies: local,
        legistarClients: clients,
        motionRules: new Map([['legistar:fixture-city', null as never]]),
      }),
    ).toEqual(['data/records/bodies.yaml: [0].key: a local body has no motion-rule file']);
    expect(check({ bodies: local, legistarClients: [] })).toEqual([
      'data/records/bodies.yaml: [0].coverage: a local votes body needs its data/records/legistar-clients.yaml entry',
    ]);
    // A clients entry whose body is listed as another tier, and an office type the list lacks.
    expect(
      messagesOf(
        checkRecordsFiles(recordsFiles({ bodies: local, legistarClients: clients }), {
          rubric: RUBRIC,
          officeTypeIds: new Set(['county-commission']),
        }),
      ),
    ).toEqual([
      'data/records/legistar-clients.yaml: [0].office_type_ids[0]: not an office type of data/office-types.yaml',
    ]);
  });

  it('one local body seats an office type of a jurisdiction, a city set before a Legistar client', async () => {
    const check = (partial: Partial<RecordsFiles>) =>
      messagesOf(checkRecordsFiles(recordsFiles(partial), { rubric: RUBRIC }));
    const [legistar] = await parseFixture('bodies-local', RecordsBodiesFileSchema);
    const [client] = await parseFixture('legistar-clients', LegistarClientsFileSchema);
    if (legistar === undefined || client === undefined) throw new Error('fixture missing');
    const socrata = {
      ...legistar,
      key: 'legistar:socrata-fixture-city',
      legistar_client: 'socrata-fixture-city',
      source: 'socrata' as const,
      sort: 9951,
    };
    const socrataClient = {
      ...client,
      client: 'socrata-fixture-city',
      body: 'legistar:socrata-fixture-city',
    };
    // The Socrata set's body is kept wherever it stands; the Legistar client's is the finding.
    for (const bodies of [
      [legistar, socrata],
      [socrata, legistar],
    ]) {
      const legistarAt = bodies.indexOf(legistar);
      const clients = legistarAt === 0 ? [client, socrataClient] : [socrataClient, client];
      expect(check({ bodies, legistarClients: clients })).toEqual([
        `data/records/bodies.yaml: [${String(legistarAt)}].jurisdiction: another local body seats the same office type of this jurisdiction`,
        `data/records/legistar-clients.yaml: [${String(legistarAt)}].jurisdiction: another client seats the same office type of this jurisdiction`,
      ]);
    }
    // Two Legistar clients of one council: the later is the finding.
    const second = {
      ...legistar,
      key: 'legistar:fixture-city-two',
      legistar_client: 'fixture-city-two',
    };
    const secondClient = {
      ...client,
      client: 'fixture-city-two',
      body: 'legistar:fixture-city-two',
    };
    expect(check({ bodies: [legistar, second], legistarClients: [client, secondClient] })).toEqual([
      'data/records/bodies.yaml: [1].jurisdiction: another local body seats the same office type of this jurisdiction',
      'data/records/legistar-clients.yaml: [1].jurisdiction: another client seats the same office type of this jurisdiction',
    ]);
    // Another jurisdiction, or another office type of the same one, is no repeat.
    const elsewhere = { ...second, jurisdiction: 'census:999998' };
    const elsewhereClient = { ...secondClient, jurisdiction: 'census:999998' };
    expect(
      check({ bodies: [legistar, elsewhere], legistarClients: [client, elsewhereClient] }),
    ).toEqual([]);
    const county = { ...second, office_type_ids: ['county-commission'] };
    const countyClient = { ...secondClient, office_type_ids: ['county-commission'] };
    expect(check({ bodies: [legistar, county], legistarClients: [client, countyClient] })).toEqual(
      [],
    );
  });

  it('every invalid file stops a command at start', async () => {
    const unclosed = await readFile(fixturePath('local-salience-unclosed'), 'utf8');
    await withTree({ 'data/records/local-salience.yaml': unclosed }, async (root) => {
      // The records entry of the start-of-command list; the tree holds no other register.
      const records = DATA_FILE_LOADERS['records'];
      expect(records).toBeDefined();
      const recordsFailure = await records?.(join(root, 'data')).then(
        () => null,
        (error: unknown) => error,
      );
      expect(recordsFailure).toBeInstanceOf(DataFileError);
      const problems = (recordsFailure as DataFileError).problems.join('\n');
      expect(problems).toContain('local-salience.yaml');
      expect(problems).toContain('[0].patterns[0]');
      expect(problems).not.toContain('(unclosed');
    });
  });
});

describe('the audits file name of a local body', () => {
  it('a local audits file is named with _ for :', async () => {
    const audits = (body: string) => `body: ${body}\nruns: []\n`;
    await withTree(
      { 'data/records/audits/legistar_fixture-city.yaml': audits('legistar:fixture-city') },
      (root) => {
        const files = loadRecordsFiles(root);
        expect([...files.audits.keys()]).toEqual(['legistar:fixture-city']);
        expect(files.audits.get('legistar:fixture-city')?.body).toBe('legistar:fixture-city');
      },
    );
    await withTree(
      { 'data/records/audits/legistar_fixture-city.yaml': audits('legistar:other') },
      (root) => {
        let failure: unknown = null;
        try {
          loadRecordsFiles(root);
        } catch (error) {
          failure = error;
        }
        expect(failure).toBeInstanceOf(DataFileError);
        expect((failure as DataFileError).problems.join('\n')).toContain(
          'the file is not named after its body',
        );
      },
    );
  });
});

describe('data/precinct-rollout.yaml', () => {
  /** A fixture template file holding only the two party committee fields the rollout reads. */
  const template = (state: string, selection: string, unit: string): string =>
    `schema_version: 1\nstate: '${state}'\nparty_committee:\n  selection:\n    value: '${selection}'\n  unit: '${unit}'\n`;

  /** The problems loadPrecinctRollout reports for this rollout text over fixture templates. */
  async function rolloutProblems(text: string): Promise<readonly string[]> {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-rollout-'));
    try {
      await mkdir(join(dir, 'templates'));
      await writeFile(
        join(dir, 'templates', 'zz.yaml'),
        template('ZZ', 'primary_ballot', 'precinct'),
      );
      await writeFile(join(dir, 'templates', 'zy.yaml'), template('ZY', 'caucus', 'precinct'));
      await writeFile(
        join(dir, 'templates', 'zx.yaml'),
        template('ZX', 'primary_ballot', 'county'),
      );
      // A template folder: party_committee is read from its party fragment.
      await mkdir(join(dir, 'templates', 'zv'));
      await writeFile(
        join(dir, 'templates', 'zv', 'state.yaml'),
        "schema_version: 1\nstate: 'ZV'\n",
      );
      await writeFile(
        join(dir, 'templates', 'zv', 'party.yaml'),
        template('ZV', 'primary_ballot', 'precinct'),
      );
      // A template folder with no party fragment, and a template file with no party committee.
      await mkdir(join(dir, 'templates', 'zu'));
      await writeFile(
        join(dir, 'templates', 'zu', 'state.yaml'),
        "schema_version: 1\nstate: 'ZU'\n",
      );
      await writeFile(
        join(dir, 'templates', 'zt.yaml'),
        "schema_version: 1\nstate: 'ZT'\nparty_committee: null\n",
      );
      await writeFile(join(dir, 'precinct-rollout.yaml'), text);
      await loadPrecinctRollout(dir);
    } catch (error) {
      if (error instanceof DataFileError) {
        return error.problems;
      }
      throw error;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    return [];
  }

  it('the rollout parses', async () => {
    const rows = await loadPrecinctRollout();
    expect(rows.length).toBeGreaterThan(0);
    const states = rows.map((row) => row.state);
    expect(new Set(states).size).toBe(states.length);
    // Every listed state elects precinct committee seats on the primary ballot in its template.
    const precinct = await precinctSeatStates(join(dataDir(), 'templates'), states);
    expect([...precinct].sort()).toEqual([...states].sort());
    expect(await rolloutProblems('- state: ZZ\n- state: ZV\n')).toEqual([]);
  });

  it('a duplicate state fails', async () => {
    expect(() =>
      parseYamlWith('- state: WA\n- state: WA\n', 'data/fixture.yaml', PrecinctRolloutSchema),
    ).toThrow(DataFileError);
    const problems = await rolloutProblems('- state: ZZ\n- state: ZZ\n');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('[1].state');
    expect(problems[0]).toContain('the state is listed twice');
    expect(await rolloutProblems('- state: zz\n')).not.toEqual([]);
    expect(await rolloutProblems('- state: ZZ\n  order: 1\n')).not.toEqual([]);
  });

  it('a state without primary-ballot precinct seats fails', async () => {
    const problems = await rolloutProblems(
      '- state: ZZ\n- state: ZY\n- state: ZX\n- state: ZW\n- state: ZU\n- state: ZT\n',
    );
    // ZY elects by caucus, ZX by county, ZW has no template, ZU's folder has no party fragment and
    // ZT no party committee; ZZ is a precinct state.
    expect(problems).toEqual(
      ['ZY', 'ZX', 'ZW', 'ZU', 'ZT'].map(
        (state, i) =>
          `data/precinct-rollout.yaml: [${String(i + 1)}] (${state}): the state's template does not elect precinct committee seats on the primary ballot`,
      ),
    );
    // The committed templates: Colorado elects its precinct committeepersons at caucuses and
    // Alabama its committees by county, so neither is a precinct state; Washington is one.
    expect([
      ...(await precinctSeatStates(join(dataDir(), 'templates'), ['CO', 'AL', 'WA'])),
    ]).toEqual(['WA']);
  });
});

describe('data/precinct-maps.yaml', () => {
  it('validates the committed precinct map register and verifies every dataset exists in sources.yaml', async () => {
    const [maps, sources] = await Promise.all([loadPrecinctMaps(), loadSources()]);
    expect(maps.length).toBeGreaterThan(0);
    const sourceIds = new Set(sources.map((s) => s.id));
    expect(checkPrecinctMaps(maps, sourceIds)).toEqual([]);
    const mi = precinctMapForState(maps, 'MI');
    expect(mi).not.toBeNull();
    expect(mi?.state_fips).toBe('26');
    expect(mi?.dataset).toBe('mi-sos-precincts');
    expect(mi?.expected_count).toBe(3895);
    expect(mi?.expected_counties).toBe(83);
    expect(mi?.replaces_2020_vtd).toBe(true);
    const indiana = precinctMapForState(maps, 'IN');
    expect(indiana).not.toBeNull();
    expect(indiana?.state_fips).toBe('18');
    expect(indiana?.dataset).toBe('in-gio-precincts');
    expect(indiana?.object_id_field).toBe('objectid');
    expect(indiana?.expected_count).toBe(5121);
    expect(indiana?.expected_counties).toBe(92);
    expect(indiana?.replaces_2020_vtd).toBe(true);
    const florida = precinctMapForState(maps, 'FL');
    expect(florida).not.toBeNull();
    expect(florida?.state_fips).toBe('12');
    expect(florida?.dataset).toBe('fl-broward-precincts');
    expect(florida?.county_fips_mode).toBe('fixed');
    expect(florida?.counties).toEqual(['12011']);
    expect(florida?.expected_count).toBe(358);
    expect(florida?.expected_counties).toBe(1);
    expect(florida?.replaces_2020_vtd).toBe(true);
    const idaho = precinctMapForState(maps, 'ID');
    expect(idaho).not.toBeNull();
    expect(idaho?.state_fips).toBe('16');
    expect(idaho?.dataset).toBe('id-nyt-2024-precincts');
    expect(idaho?.format).toBe('geojson_gz');
    expect(idaho?.geoid_label_delimiter).toBe('-');
    expect(idaho?.expected_count).toBe(971);
    expect(idaho?.expected_counties).toBe(44);
    expect(idaho?.replaces_2020_vtd).toBe(true);
    const ohio = precinctMapForState(maps, 'OH');
    expect(ohio).not.toBeNull();
    expect(ohio?.state_fips).toBe('39');
    expect(ohio?.dataset).toBe('oh-nyt-2024-precincts');
    expect(ohio?.format).toBe('geojson_gz');
    expect(ohio?.geoid_label_delimiter).toBe('-');
    expect(ohio?.allow_null_geometries).toBe(1);
    expect(ohio?.expected_count).toBe(8876);
    expect(ohio?.expected_counties).toBe(88);
    expect(ohio?.replaces_2020_vtd).toBe(true);
    const montana = precinctMapForState(maps, 'MT');
    expect(montana).not.toBeNull();
    expect(montana?.state_fips).toBe('30');
    expect(montana?.dataset).toBe('mt-msl-precincts');
    expect(montana?.format).toBe('arcgis_geojson');
    expect(montana?.key_field).toBe('NUMBER');
    expect(montana?.county_field).toBe('COUNTYFP20');
    expect(montana?.strip_leading_zeros).toBe(true);
    expect(montana?.expected_count).toBe(728);
    expect(montana?.expected_counties).toBe(56);
    expect(montana?.replaces_2020_vtd).toBe(true);
    const arizona = precinctMapForState(maps, 'AZ');
    expect(arizona).not.toBeNull();
    expect(arizona?.state_fips).toBe('04');
    expect(arizona?.dataset).toBe('az-nyt-2024-precincts');
    expect(arizona?.format).toBe('geojson_gz');
    expect(arizona?.geoid_label_delimiter).toBe('-');
    expect(arizona?.expected_count).toBe(1694);
    expect(arizona?.expected_counties).toBe(15);
    expect(arizona?.replaces_2020_vtd).toBe(true);
    const newJersey = precinctMapForState(maps, 'NJ');
    expect(newJersey).not.toBeNull();
    expect(newJersey?.state_fips).toBe('34');
    expect(newJersey?.dataset).toBe('nj-nyt-2024-precincts');
    expect(newJersey?.format).toBe('geojson_gz');
    expect(newJersey?.geoid_label_delimiter).toBe('-');
    expect(newJersey?.expected_count).toBe(6266);
    expect(newJersey?.expected_counties).toBe(20);
    expect(newJersey?.counties).not.toContain('34037');
    expect(newJersey?.replaces_2020_vtd).toBe(true);
    expect(DATA_FILE_LOADERS['precinctMaps']).toBe(loadPrecinctMaps);
  });

  it('rejects mismatched state_fips, duplicate states, invalid counties, and missing pagination bounds', () => {
    const base = {
      state: 'IN',
      state_fips: '18',
      dataset: 'in-precincts',
      edition: '2026-09-11',
      map_year: 2026,
      format: 'arcgis_geojson',
      url: 'https://gisdata.in.gov/server/rest/services/Hosted/Voting_District_Boundaries_2026/FeatureServer/0',
      source_url: 'https://gisdata.in.gov/',
      key_field: 'p26_stfid',
      county_field: 'p26county',
      county_fips_mode: '3digit',
      label_field: 'p26',
      expected_count: 5121,
      expected_counties: 92,
      replaces_2020_vtd: true,
      max_record_count: 2000,
      checked_on: '2026-12-27',
    };
    expect(() =>
      parseYamlWith(stringify([base]), 'data/precinct-maps.yaml', PrecinctMapsSchema),
    ).not.toThrow();

    // Wrong state_fips
    expect(() =>
      parseYamlWith(
        stringify([{ ...base, state_fips: '26' }]),
        'data/precinct-maps.yaml',
        PrecinctMapsSchema,
      ),
    ).toThrow(DataFileError);

    // Duplicate state
    expect(() =>
      parseYamlWith(
        stringify([base, { ...base, dataset: 'in-precincts-2' }]),
        'data/precinct-maps.yaml',
        PrecinctMapsSchema,
      ),
    ).toThrow(DataFileError);

    // County not belonging to state_fips
    expect(() =>
      parseYamlWith(
        stringify([{ ...base, expected_counties: 1, counties: ['26125'] }]),
        'data/precinct-maps.yaml',
        PrecinctMapsSchema,
      ),
    ).toThrow(DataFileError);

    // Fixed single-county mode accepts omitted county_field with one county and rejects multiple counties.
    const fixedEntry = {
      state: 'FL',
      state_fips: '12',
      dataset: 'fl-broward-precincts',
      edition: '2026-08-14',
      map_year: 2024,
      format: 'arcgis_geojson',
      url: 'https://bcgishub.broward.org/hbm/rest/services/OpenData2/BrowardCountyVoterPrecincts_2024/FeatureServer/12',
      source_url: 'https://www.arcgis.com/home/item.html?id=f39bdcc5156049948571772350760a3c',
      key_field: 'NAME',
      county_fips_mode: 'fixed',
      label_field: 'NAME',
      expected_count: 358,
      expected_counties: 1,
      counties: ['12011'],
      replaces_2020_vtd: true,
      max_record_count: 2000,
      checked_on: '2026-12-27',
    };
    expect(() =>
      parseYamlWith(stringify([fixedEntry]), 'data/precinct-maps.yaml', PrecinctMapsSchema),
    ).not.toThrow();
    expect(() =>
      parseYamlWith(
        stringify([{ ...fixedEntry, expected_counties: 2, counties: ['12011', '12086'] }]),
        'data/precinct-maps.yaml',
        PrecinctMapsSchema,
      ),
    ).toThrow(DataFileError);
    const missingCountyField: Record<string, unknown> = { ...base };
    delete missingCountyField['county_field'];
    expect(() =>
      parseYamlWith(stringify([missingCountyField]), 'data/precinct-maps.yaml', PrecinctMapsSchema),
    ).toThrow(DataFileError);

    // Missing max_record_count for arcgis_geojson
    const noPage = { ...base } as Record<string, unknown>;
    delete noPage['max_record_count'];
    expect(() =>
      parseYamlWith(stringify([noPage]), 'data/precinct-maps.yaml', PrecinctMapsSchema),
    ).toThrow(DataFileError);

    // Unregistered dataset id reported by checkPrecinctMaps
    expect(checkPrecinctMaps([base as never], new Set(['mi-sos-precincts']))).toEqual([
      '[0] (IN): dataset in-precincts is not registered in data/sources.yaml',
    ]);
  });
});

describe("state donors' category keys (D-946)", () => {
  const LABEL = 'data/funding/states/ZZ/donors.yaml';
  const DONOR = {
    key: 'state:ZZ:fixture-builders-guild',
    name: 'Fixture Builders Guild',
    spellings: ['FIXTURE BUILDERS GUILD PAC'],
    decided_on: '2026-02-01',
  };

  function donorsText(extra: Record<string, unknown>): string {
    return stringify({ state: 'ZZ', reviewed_on: '2026-02-10', donors: [{ ...DONOR, ...extra }] });
  }

  function problems(text: string): readonly string[] {
    try {
      parseDataFile(text, LABEL, StateDonorsFileSchema);
      return [];
    } catch (error) {
      if (error instanceof DataFileError) return error.problems;
      throw error;
    }
  }

  it('a category with the words of the name that show it validates; an entry without one is not classified', () => {
    expect(problems(donorsText({}))).toEqual([]);
    expect(problems(donorsText({ category: 'naics-23', category_quote: 'Builders' }))).toEqual([]);
    expect(
      problems(donorsText({ category: 'naics-23', category_quote: 'builders guild pac' })),
    ).toEqual([]);
  });

  it('a category without its quote, a quote that is not words of the name, or a status fails', () => {
    expect(problems(donorsText({ category: 'naics-23' })).join('\n')).toContain(
      'category and category_quote come together',
    );
    expect(
      problems(donorsText({ category: 'naics-23', category_quote: 'Plumbers' })).join('\n'),
    ).toContain('the quote is not words of the name or a spelling');
    expect(
      problems(donorsText({ category: 'st-retired', category_quote: 'Builders' })).join('\n'),
    ).toContain('not an industry or interest group code');
  });

  it('a donor category outside the scheme fails', async () => {
    const funding = join(repoRoot(), 'data', 'funding');
    const committed = Object.fromEntries(
      await Promise.all(
        [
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
          'donor-categories.yaml',
        ].map(async (file) => [
          `data/funding/${file}`,
          await readFile(join(funding, file), 'utf8'),
        ]),
      ),
    ) as Record<string, string>;
    const scheme = (
      parse(committed['data/funding/donor-categories.yaml'] ?? '') as {
        categories: { code: string; kind: string }[];
      }
    ).categories;
    const industry = scheme.find((category) => category.kind === 'industry')?.code;
    if (industry === undefined) throw new Error('the scheme holds no industry');
    // naics-99 is a well-formed code that the scheme does not publish.
    const outside = donorsText({ category: 'naics-99', category_quote: 'Builders' });
    const inside = donorsText({ category: industry, category_quote: 'Builders' });
    await withTree(
      { ...committed, 'data/funding/states/ZZ/donors.yaml': outside },
      async (root) => {
        const stateDonors = loadFundingFiles(root).stateDonors;
        expect(stateDonorCategoryProblems(stateDonors, scheme)).toEqual([
          'data/funding/states/ZZ/donors.yaml: donors.0.category: not an industry or interest group of the donor scheme',
        ]);
        await expect(checkStateDonorCategories(join(root, 'data'))).rejects.toBeInstanceOf(
          DataFileError,
        );
      },
    );
    await withTree({ ...committed, 'data/funding/states/ZZ/donors.yaml': inside }, async (root) => {
      await expect(checkStateDonorCategories(join(root, 'data'))).resolves.toBeUndefined();
    });
    expect(DATA_FILE_LOADERS['stateDonorCategories']).toBe(checkStateDonorCategories);
  });
});

describe('data/records/executive-action-issues.yaml (DATA-records-executive-action-issues)', () => {
  it('the committed rule file passes and ties 287(g) agreements to policing-justice', async () => {
    const rules = await loadExecutiveActionIssues();
    expect(rules).not.toBeNull();
    expect(rules?.map((rule) => [rule.id, rule.kind, rule.issue])).toEqual([
      ['287g-policing', 'agreement_287g', 'policing-justice'],
    ]);
    expect(rules?.[0]?.basis).toContain('8 U.S.C. 1357(g)');
    expect(Object.keys(DATA_FILE_LOADERS)).toContain('executiveActionIssues');
  });

  it('a fixture with a placeholder parses under __fixtures__/', async () => {
    expect(
      await fixtureProblems('executive-action-issues', ExecutiveActionIssuesFileSchema),
    ).toEqual([]);
  });

  it('a placeholder outside __fixtures__/ fails', async () => {
    const text = await readFile(fixturePath('executive-action-issues'), 'utf8');
    expect(() =>
      parseDataFile(
        text,
        'data/records/executive-action-issues.yaml',
        ExecutiveActionIssuesFileSchema,
      ),
    ).toThrow(DataFileError);
  });

  it('a rule entry with an unknown issue fails, by path and never by value', async () => {
    const problems = await fixtureProblems(
      'executive-action-issues-unknown-issue',
      ExecutiveActionIssuesFileSchema,
    );
    expect(problems.join('\n')).toContain('[0].issue');
    expect(problems.join('\n')).not.toContain('fixture-issue');
  });

  it('a kind with no fixed subject fails', async () => {
    const problems = await fixtureProblems(
      'executive-action-issues-order',
      ExecutiveActionIssuesFileSchema,
    );
    expect(problems.join('\n')).toContain('[0].kind');
  });

  it('a basis under 20 or over 300 characters, or of two lines, fails; a duplicate id fails', () => {
    const entry = (basis: string, id = 'fixture-287g') =>
      `- { id: ${id}, kind: agreement_287g, issue: policing-justice, basis: ${JSON.stringify(basis)}, written_on: 2026-12-01 }`;
    const ok = 'A fixture statute that fixes the subject.';
    expect(problemsOf(entry(ok), ExecutiveActionIssuesFileSchema)).toEqual([]);
    expect(problemsOf(entry('Too short.'), ExecutiveActionIssuesFileSchema).join('\n')).toContain(
      'a basis is 20 to 300 characters',
    );
    expect(problemsOf(entry(`${'A'.repeat(300)}.`), ExecutiveActionIssuesFileSchema)).not.toEqual(
      [],
    );
    expect(
      problemsOf(
        entry('A fixture statute.\nA second line of it.'),
        ExecutiveActionIssuesFileSchema,
      ).join('\n'),
    ).toContain('one sentence');
    expect(
      problemsOf(`${entry(ok)}\n${entry(ok)}`, ExecutiveActionIssuesFileSchema).join('\n'),
    ).toContain('duplicate id');
    expect(
      problemsOf(
        `- { id: fixture-287g, kind: agreement_287g, issue: policing-justice, basis: ${JSON.stringify(ok)}, written_on: 2026-12-01, notes: x }`,
        ExecutiveActionIssuesFileSchema,
      ),
    ).not.toEqual([]);
  });
});

describe('DATA-funding-topics with state donor keys', () => {
  it('a state donor decision on its name parses', async () => {
    expect(await fixtureProblems('topics-state', FundingTopicsFileSchema)).toEqual([]);
  });

  it('a state-key topic decision with connected_org_statement fails', async () => {
    const problems = await fixtureProblems('topics-state-connected-org', FundingTopicsFileSchema);
    expect(problems.join('\n')).toContain(
      'decisions[0].basis (line 5): a state donor has no connected_org_statement basis',
    );
    // The same decision on a committee key parses.
    const text = (await readFile(fixturePath('topics-state-connected-org'), 'utf8')).replace(
      'state:ZZ:fixture-teachers-association',
      'fec:C00000001',
    );
    expect(problemsOf(text, FundingTopicsFileSchema)).toEqual([]);
  });

  it('an org key or a malformed state key fails', async () => {
    const text = await readFile(fixturePath('topics-state'), 'utf8');
    for (const key of ['org:fixture-org', 'state:zz:fixture', 'state:ZZ:Fixture']) {
      const problems = problemsOf(
        text.replace('state:ZZ:fixture-teachers-association', key),
        FundingTopicsFileSchema,
      );
      expect(problems.join('\n'), key).toContain('decisions[0].entity');
    }
  });
});

describe('the finance calendars', () => {
  const calendar = {
    state: 'WA',
    source_id: 'wa-pdc',
    due_dates: ['2026-01-12', '2026-02-10'],
    source_url: 'https://example.test/fixture-calendar',
    quote: 'Fixture quote',
    retrieved_on: '2026-12-20',
  };

  it('finance calendars parse', async () => {
    const rows = await loadFinanceCalendars();
    expect(rows.length).toBeGreaterThan(0);
    expect(Object.isFrozen(rows)).toBe(true);
    expect(DATA_FILE_LOADERS['financeCalendars']).toBe(loadFinanceCalendars);
    const sources = new Map((await loadSources()).map((entry) => [entry.id, entry]));
    const banned = forbiddenHosts([...sources.values()]);
    for (const row of rows) {
      const source = sources.get(row.source_id);
      expect(source && isReadSource(source), row.source_id).toBe(true);
      expect(source?.state, row.source_id).toBe(row.state);
      expect(source?.cadence, row.source_id).toBe('daily');
      expect(coveredBy(row.source_url, banned), row.source_url).toBe(false);
      for (const date of row.due_dates) {
        expect(typeof date, row.source_url).toBe('string');
      }
    }
  });

  it('a due date that is not a date fails', () => {
    expect(FinanceCalendarRowSchema.safeParse(calendar).success).toBe(true);
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-5', 'soon', '']) {
      const result = FinanceCalendarRowSchema.safeParse({ ...calendar, due_dates: [bad] });
      expect(result.success, bad).toBe(false);
    }
    // An unquoted date in the file stays text and is checked as a date.
    const yaml = `- state: WA\n  source_id: wa-pdc\n  due_dates: [2026-02-31]\n  source_url: https://example.test/fixture-calendar\n  quote: Fixture quote\n  retrieved_on: 2026-12-20\n`;
    expect(problemsOf(yaml, FinanceCalendarsFileSchema)).not.toEqual([]);
    expect(
      problemsOf(yaml.replace('2026-02-31', '2026-02-28'), FinanceCalendarsFileSchema),
    ).toEqual([]);
  });

  it('refuses unordered or repeated dates, an unknown key and an empty list', () => {
    const parse = (row: object) => FinanceCalendarRowSchema.safeParse(row).success;
    expect(parse({ ...calendar, due_dates: ['2026-02-10', '2026-01-12'] })).toBe(false);
    expect(parse({ ...calendar, due_dates: ['2026-01-12', '2026-01-12'] })).toBe(false);
    expect(parse({ ...calendar, due_dates: [] })).toBe(false);
    expect(parse({ ...calendar, citation: 'x' })).toBe(false);
    expect(parse({ ...calendar, quote: 'line one\nline two' })).toBe(false);
  });

  it('refuses a repeated page and two sources for one state', () => {
    const repeated = FinanceCalendarsFileSchema.safeParse([calendar, calendar]);
    expect(repeated.error?.issues).toEqual([
      expect.objectContaining({ path: [1, 'source_url'], message: 'duplicate calendar page' }),
    ]);
    const two = FinanceCalendarsFileSchema.safeParse([
      calendar,
      { ...calendar, source_id: 'wa-finance', source_url: 'https://example.test/other' },
    ]);
    expect(two.error?.issues).toEqual([
      expect.objectContaining({
        path: [1, 'source_id'],
        message: "a state's calendars name one source",
      }),
    ]);
  });

  it('a data folder without the file has no calendar', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-calendars-'));
    try {
      await expect(loadFinanceCalendars(dir)).resolves.toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses a source that is not a read source of the state', async () => {
    const sources = await loadSources();
    const rows = [
      calendar,
      { ...calendar, source_id: 'zz-missing' },
      { ...calendar, state: 'TX' },
      { ...calendar, state: 'MI', source_id: 'mi-sos-finance' },
    ];
    expect(financeCalendarProblems(rows, sources)).toEqual([
      `${FINANCE_CALENDARS_FILE} [1].source_id: not a read source of sources.yaml`,
      `${FINANCE_CALENDARS_FILE} [2].source_id: a source of another state`,
      `${FINANCE_CALENDARS_FILE} [3].source_id: not a read source of sources.yaml`,
    ]);
  });
});

describe('crawl_host adapter primary URL uniqueness', () => {
  it('committed data/sources.yaml has no unallowlisted duplicate crawl_host adapter primary URLs', async () => {
    const sources = await loadSources();
    expect(findDuplicateAdapterUrls(sources)).toEqual([]);
  });
});

describe('data/bundle-withholds.yaml', () => {
  it('validates the committed bundle withholds file with no active withholds', async () => {
    const entries = await loadBundleWithholds();
    expect(entries).toEqual([]);
    expect(activeBundleWithholds(entries, '2027-01-07')).toEqual([]);
  });

  it('rejects non-withholdable files, invalid calendar dates, extra fields and duplicate entries', () => {
    const valid = [
      '- file: results',
      '  reason: Hold out results until upstream state recovery finishes.',
      "  expires_on: '2027-01-07'",
    ].join('\n');
    expect(problemsOf(valid, BundleWithholdsFileSchema)).toEqual([]);
    expect(problemsOf('[]\n', BundleWithholdsFileSchema)).toEqual([]);

    for (const disallowed of ['people', 'forms', 'offices', 'jurisdictions', 'elections']) {
      const yaml = [
        `- file: ${disallowed}`,
        '  reason: Should be refused.',
        "  expires_on: '2027-01-07'",
      ].join('\n');
      expect(problemsOf(yaml, BundleWithholdsFileSchema), disallowed).not.toEqual([]);
    }

    // Invalid calendar date and unexpected field are refused.
    expect(
      problemsOf(
        "- file: results\n  reason: Bad date.\n  expires_on: '2027-02-30'\n",
        BundleWithholdsFileSchema,
      ),
    ).not.toEqual([]);
    expect(problemsOf(`${valid}\n  extra: nope\n`, BundleWithholdsFileSchema)).not.toEqual([]);

    // Duplicate file entries are refused.
    expect(problemsOf(`${valid}\n${valid}\n`, BundleWithholdsFileSchema)).not.toEqual([]);
  });

  it('returns an empty list when bundle-withholds.yaml is absent and loads custom files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-withholds-'));
    try {
      await expect(loadBundleWithholds(dir)).resolves.toEqual([]);
      await writeFile(
        join(dir, BUNDLE_WITHHOLDS_FILE),
        "- file: results\n  reason: Temporary hold.\n  expires_on: '2027-01-07'\n",
      );
      const loaded = await loadBundleWithholds(dir);
      expect(loaded).toEqual([
        { file: 'results', reason: 'Temporary hold.', expires_on: '2027-01-07' },
      ]);
      expect(Object.isFrozen(loaded)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('data/special-elections.yaml', () => {
  it('validates the committed special elections file and returns frozen entries', async () => {
    const entries = await loadSpecialElections();
    expect(entries).toHaveLength(215);
    expect(Object.isFrozen(entries)).toBe(true);
    expect(Object.isFrozen(entries[0])).toBe(true);
    expect(entries.filter((entry) => entry.kind === 'special')).toHaveLength(93);
    expect(entries.filter((entry) => entry.kind === 'general')).toHaveLength(104);
    expect(entries.filter((entry) => entry.kind === 'primary')).toHaveLength(18);
  });

  it('rejects duplicate ids, invalid kind, filing closes after election, http urls, and missing target keys', () => {
    const valid = [
      '- id: zz-2027-sample-special',
      '  state: ZZ',
      "  election_date: '2027-04-06'",
      '  target:',
      '    office_type_id: state-senate',
      "    district_key: 'tiger:sldu:99001'",
      '  filing:',
      '    - track: nonpartisan',
      "      opens_on: '2027-01-05'",
      "      closes_on: '2027-01-12'",
      "      closes_time: '17:00'",
      '  source_url: https://elections.example.gov/special-2027',
      "  quote: 'Sample District 1 special election on April 6, 2027.'",
      "  verified_on: '2026-12-24'",
    ].join('\n');
    expect(problemsOf(valid, SpecialElectionsFileSchema)).toEqual([]);
    expect(
      problemsOf(
        valid.replace('  state: ZZ\n', '  state: ZZ\n  kind: general\n'),
        SpecialElectionsFileSchema,
      ),
    ).toEqual([]);
    expect(
      problemsOf(
        valid.replace('  state: ZZ\n', '  state: ZZ\n  kind: primary\n'),
        SpecialElectionsFileSchema,
      ),
    ).toEqual([]);
    expect(
      problemsOf(
        valid.replace('  state: ZZ\n', '  state: ZZ\n  kind: recall\n'),
        SpecialElectionsFileSchema,
      ),
    ).not.toEqual([]);
    expect(problemsOf(`${valid}\n${valid}`, SpecialElectionsFileSchema)).not.toEqual([]);
    expect(
      problemsOf(valid.replace('2027-01-12', '2027-04-10'), SpecialElectionsFileSchema),
    ).not.toEqual([]);
    expect(
      problemsOf(valid.replace('https://', 'http://'), SpecialElectionsFileSchema),
    ).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace("    district_key: 'tiger:sldu:99001'\n", ''),
        SpecialElectionsFileSchema,
      ),
    ).not.toEqual([]);
  });

  it('returns an empty list when special-elections.yaml is absent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-specials-'));
    try {
      await expect(loadSpecialElections(dir)).resolves.toEqual([]);
      expect(SPECIAL_ELECTIONS_FILE).toBe('special-elections.yaml');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('campaign finance source register entries', () => {
  it('records WA PDC contributor employer, occupation, and position fields', async () => {
    const sources = await loadSources();
    const byId = new Map(sources.map((entry) => [entry.id, entry]));

    const wa = byId.get('wa-pdc-contributions');
    expect(wa?.fields).toEqual(
      expect.arrayContaining(['contributor_employer_name', 'contributor_occupation', 'position']),
    );
  });
});

describe('data/winner-holds.yaml', () => {
  it('validates the committed winner holds file and returns frozen entries', async () => {
    const entries = await loadWinnerHolds();
    expect(entries.length).toBeGreaterThanOrEqual(34);
    expect(entries.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([
        'ar-2026-boone-county-assessor',
        'tx-2026-house-93',
        'or-2025-prairie-city-mayor-recall',
        'or-2026-lake-county-sd7-pos2-recall',
        'in-2026-richland-township-monroe-trustee',
        'in-2026-richland-township-monroe-board-thrasher',
        'in-2026-richland-township-monroe-board-thomsen',
        'in-2026-richland-township-monroe-board-willibey',
        'nv-2026-assembly-3',
        'nv-2026-assembly-37',
        'nv-2024-senate-6',
        'nv-2026-district-court-8-dept-6',
        'nm-2023-moriarty-mayor',
        'pa-2025-franklin-tax-collector',
      ]),
    );
    expect(Object.isFrozen(entries)).toBe(true);
    expect(Object.isFrozen(entries[0])).toBe(true);
  });

  it('rejects duplicate ids, unknown reasons, http urls, and missing office identifiers', () => {
    const valid = [
      '- id: zz-2026-sample-hold',
      '  state: ZZ',
      '  office_slug: zz-sample-coroner',
      "  winner_name: 'Sample Winner'",
      "  election_date: '2026-11-03'",
      '  reason: resigned',
      '  source_url: https://elections.example.gov/order-2026',
      "  quote: 'Winner resigned before taking office.'",
      "  verified_on: '2026-12-26'",
      "  next_look: '2027-01-15'",
    ].join('\n');
    expect(problemsOf(valid, WinnerHoldsFileSchema)).toEqual([]);
    expect(problemsOf(`${valid}\n${valid}`, WinnerHoldsFileSchema)).not.toEqual([]);
    expect(problemsOf(valid.replace('resigned', 'rumor'), WinnerHoldsFileSchema)).not.toEqual([]);
    expect(problemsOf(valid.replace('https://', 'http://'), WinnerHoldsFileSchema)).not.toEqual([]);
    expect(
      problemsOf(valid.replace('  office_slug: zz-sample-coroner\n', ''), WinnerHoldsFileSchema),
    ).not.toEqual([]);
  });

  it('returns an empty list when winner-holds.yaml is absent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-winner-holds-'));
    try {
      await expect(loadWinnerHolds(dir)).resolves.toEqual([]);
      expect(WINNER_HOLDS_FILE).toBe('winner-holds.yaml');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('data/unopposed-rules.csv', () => {
  it('validates the committed unopposed rules table covering all 50 states and DC', async () => {
    const rules = await loadUnopposedRules();
    expect(rules.length).toBeGreaterThanOrEqual(70);
    const states = new Set(rules.map((r) => r.state));
    expect(states.size).toBe(51);
    expect(Object.isFrozen(rules)).toBe(true);
    expect(Object.isFrozen(rules[0])).toBe(true);

    // California school boards are seated without a board of supervisors appointment resolution.
    const caSchools = rules.find((r) => r.state === 'CA' && r.office_levels.includes('school'));
    expect(caSchools).toMatchObject({
      rule_class: 'A',
      policy: 'off_ballot_declared',
      on_ballot: 'no',
    });
    // Mississippi requires every race on the ballot to be unopposed (off_ballot_if_local_vote).
    const ms = rules.find((r) => r.state === 'MS');
    expect(ms).toMatchObject({
      rule_class: 'A',
      policy: 'off_ballot_if_local_vote',
    });
    // Class C town rows never allow off-ballot seating.
    const ncTowns = rules.find((r) => r.state === 'NC' && r.office_levels.includes('municipal'));
    expect(ncTowns).toMatchObject({ rule_class: 'C', policy: 'writein_can_beat' });
    const nyLocal = rules.find((r) => r.state === 'NY' && r.office_levels.includes('municipal'));
    expect(nyLocal).toMatchObject({ rule_class: 'C', policy: 'writein_can_beat' });
  });

  it('rejects Class C/D rows that permit off-ballot seating and returns empty when absent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-unopposed-rules-'));
    try {
      await expect(loadUnopposedRules(dir)).resolves.toEqual([]);
      expect(UNOPPOSED_RULES_FILE).toBe('unopposed-rules.csv');

      const badCsv = [
        'state,scope,office_levels,rule_class,policy,on_ballot,write_in_rule,winner_is_certain_from,minimum_votes,exceptions,statute,statute_url,verification_status,evidence_paper,publisher',
        'NC,municipal,municipal,C,off_ballot_declared,yes,any write-in,canvass,one_vote,,G.S. 163-123,https://www.ncleg.gov/,verified_statute,results,SBE',
      ].join('\n');
      await writeFile(join(dir, UNOPPOSED_RULES_FILE), badCsv);
      await expect(loadUnopposedRules(dir)).rejects.toThrow(/Class C\/D/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('data/county-local-directories.yaml', () => {
  it('validates the committed county local directories register across all 515 county lists and voter-system reports', async () => {
    const entries = await loadCountyLocalDirectories();
    const byState = (st: string) => entries.filter((entry) => entry.state === st);
    const ca = byState('CA');
    const wi = byState('WI');
    const ny = byState('NY');
    const wa = byState('WA');
    const tx = byState('TX');
    const mi = byState('MI');
    const il = byState('IL');
    const mn = byState('MN');
    const nd = byState('ND');
    const sd = byState('SD');
    const ks = byState('KS');
    const pa = byState('PA');
    const nj = byState('NJ');
    const oh = byState('OH');
    const mo = byState('MO');
    expect(entries).toHaveLength(596);
    expect(ca).toHaveLength(18);
    expect(wi).toHaveLength(62);
    expect(ny).toHaveLength(33);
    expect(mi).toHaveLength(31);
    expect(il).toHaveLength(64);
    expect(mn).toHaveLength(55);
    expect(nd).toHaveLength(25);
    expect(sd).toHaveLength(18);
    expect(ks).toHaveLength(41);
    expect(pa).toHaveLength(29);
    expect(nj).toHaveLength(9);
    expect(oh).toHaveLength(35);
    expect(mo).toHaveLength(21);
    expect(wa).toHaveLength(6);
    expect(tx).toHaveLength(11);
    expect(byState('OR')).toHaveLength(4);
    expect(byState('GA')).toHaveLength(17);
    expect(byState('MT')).toHaveLength(8);
    expect(byState('SC')).toHaveLength(5);
    expect(byState('VA')).toHaveLength(4);
    expect(byState('WY')).toHaveLength(13);
    expect(byState('AZ')).toHaveLength(1);
    expect(byState('ID')).toHaveLength(5);
    expect(byState('FL')).toHaveLength(31);
    expect(byState('DE')).toHaveLength(1);
    expect(byState('MD')).toHaveLength(2);
    expect(byState('WV')).toHaveLength(11);
    expect(byState('AL')).toHaveLength(3);
    expect(byState('AR')).toHaveLength(3);
    expect(byState('KY')).toHaveLength(5);
    expect(byState('LA')).toHaveLength(1);
    expect(byState('MS')).toHaveLength(1);
    expect(byState('TN')).toHaveLength(23);
    expect(byState('PA')).toHaveLength(29);
    expect(byState('NJ')).toHaveLength(9);
    expect(new Set(entries.map((entry) => entry.directory)).size).toBe(596);
    expect(entries.filter((entry) => entry.shape === 'county_town_pages')).toHaveLength(9);
    expect(entries.filter((entry) => entry.shape === 'wi_green_directory_pdf')).toHaveLength(1);
    expect(entries.filter((entry) => entry.shape === 'plains_county_book')).toHaveLength(84);
    expect(entries.filter((entry) => entry.shape === 'oh_county_book')).toHaveLength(35);
    expect(entries.filter((entry) => entry.shape === 'midwest_local_book')).toHaveLength(2);
    expect(entries.filter((entry) => entry.shape === 'mo_local_book')).toHaveLength(20);
    expect(entries.filter((entry) => entry.shape === 'ca_voter_feed')).toHaveLength(2);
    expect(entries.filter((entry) => entry.shape === 'ca_registrar_directory')).toHaveLength(5);
    expect(entries.filter((entry) => entry.shape === 'fl_soe_directory')).toHaveLength(31);
    expect(entries.filter((entry) => entry.shape === 'midatlantic_local_directory')).toHaveLength(
      18,
    );
    expect(entries.filter((entry) => entry.shape === 'south_local_directory')).toHaveLength(51);
    expect(entries.filter((entry) => entry.shape === 'pa_county_directory')).toHaveLength(5);
    expect(entries.filter((entry) => entry.shape === 'tx_county_tax_directory')).toHaveLength(5);
    expect(entries.filter((entry) => entry.shape === 'id_or_local_directory')).toHaveLength(6);
    expect(entries.filter((entry) => entry.shape === 'wy_budget_forms')).toHaveLength(1);
    expect(entries.filter((entry) => entry.shape === 'wy_county_directory')).toHaveLength(10);
    expect(entries.map((entry) => entry.directory)).toContain('wy-audit-special-district-budgets');
    expect(entries.map((entry) => entry.directory)).toContain('wy-carbon-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wy-park-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('or-clatsop-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('or-hood-river-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('id-bingham-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('id-cassia-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('id-idaho-county-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('id-power-county-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('oh-belmont-townships-directory');
    expect(entries.map((entry) => entry.directory)).toContain('oh-knox-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('oh-warren-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('oh-washington-townships-directory');
    expect(entries.map((entry) => entry.directory)).toContain('pa-lycoming-constables');
    expect(entries.map((entry) => entry.directory)).toContain('pa-erie-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('nj-ocean-school-directory');
    expect(entries.map((entry) => entry.directory)).toContain('nd-williams-townships-directory');
    expect(entries.map((entry) => entry.directory)).toContain('nd-divide-townships-directory');
    expect(entries.map((entry) => entry.directory)).toContain('nd-ransom-townships-directory');
    expect(entries.map((entry) => entry.directory)).toContain('sd-yankton-townships-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ks-cowley-townships-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ks-chase-townships-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wi-langlade-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wi-price-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wi-trempealeau-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wi-eau-claire-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wi-iowa-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wi-oconto-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wi-adams-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wi-barron-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('mi-antrim-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('mi-chippewa-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('mi-wayne-school-boards');
    expect(entries.map((entry) => entry.directory)).toContain('mi-maresa-school-boards');
    expect(entries.map((entry) => entry.directory)).toContain('mi-menominee-directory');
    expect(entries.filter((entry) => entry.shape === 'mi_wi_county_book')).toHaveLength(37);
    expect(entries.map((entry) => entry.directory)).toContain('mi-tuscola-directory');
    expect(entries.map((entry) => entry.directory)).toContain('mi-wexford-townships');
    expect(entries.map((entry) => entry.directory)).toContain('mi-lenawee-directory');
    expect(entries.map((entry) => entry.directory)).toContain('il-peoria-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('il-tazewell-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('il-henry-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('il-livingston-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('il-macon-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('il-lasalle-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('il-quad-cities-regional-directory');
    expect(il.filter((entry) => entry.shape === 'il_county_book')).toHaveLength(49);
    expect(
      entries
        .filter((entry) => entry.shape === 'cell_book')
        .map((entry) => entry.directory)
        .sort(),
    ).toEqual([
      'il-effingham-local-directory',
      'il-grundy-local-directory',
      'il-tazewell-local-directory',
      'il-vermilion-local-directory',
      'mi-oakland-county-directory',
      'mi-oceana-directory',
      'mi-shiawassee-directory',
      'sc-cherokee-local-directory',
      'wi-jefferson-local-directory',
      'wi-pepin-local-directory',
    ]);
    expect(
      il
        .filter(
          (entry) =>
            entry.shape === 'il_county_book' &&
            entry.expected_kinds.some((k) => k === 'village' || k === 'city'),
        )
        .every((entry) => entry.turnover_hold_on === '2027-05-01'),
    ).toBe(true);
    expect(entries.map((entry) => entry.directory)).toContain('mn-martin-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('mn-pennington-local-directory');
    expect(il.find((entry) => entry.county === 'Tazewell')).toMatchObject({
      column_split: true,
      max_bytes: 40000000,
    });
    expect(mn.find((entry) => entry.county === 'Martin')?.edition_date).toBe('2027');
    expect(
      mn.filter((entry) => entry.effective_from === '2027-01-05').map((e) => e.directory),
    ).toEqual([
      'mn-cottonwood-local-directory',
      'mn-swift-local-directory',
      'mn-itasca-cities-directory',
      'mn-chippewa-cities-directory',
      'mn-rock-cities-directory',
      'mn-crow-wing-cities-directory',
      'mn-freeborn-cities-directory',
      'mn-clay-cities-directory',
      'mn-mower-cities-directory',
      'mn-morrison-cities-directory',
      'mn-stevens-cities-directory',
      'mn-fillmore-cities-directory',
      'mn-polk-cities-directory',
      'mn-kandiyohi-cities-directory',
    ]);
    expect(
      mn
        .filter((entry) => entry.expected_kinds.includes('township'))
        .every((entry) => entry.turnover_hold_on === '2027-03-09'),
    ).toBe(true);
    expect(mn.filter((entry) => entry.shape === 'town_pages').map((e) => e.county)).toEqual([
      'Otter Tail',
      'Cottonwood',
      'Aitkin',
      'McLeod',
      'Grant',
      'Todd',
      'Stearns',
      'Wadena',
    ]);
    expect(mi.filter((entry) => entry.column_split).map((e) => e.county)).toEqual([
      'Alcona',
      'Cass',
      'Eaton',
      'Lenawee',
      'Oakland',
      'Shiawassee',
      'Wayne',
    ]);
    expect(entries.map((entry) => entry.directory)).toContain('ca-stanislaus-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ca-ventura-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('or-umatilla-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('wa-skagit-dike-drainage-directory');
    expect(entries.map((entry) => entry.directory)).toContain('tx-brazoria-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-monroe-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-niagara-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-tioga-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-warren-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-cortland-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-seneca-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-otsego-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-franklin-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-fulton-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-wayne-local-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-jefferson-councils-directory');
    expect(entries.map((entry) => entry.directory)).toContain('ny-cattaraugus-local-directory');
    const wiMunicipalBooks = wi.filter((entry) => !entry.directory.endsWith('-county-board'));
    expect(wiMunicipalBooks).toHaveLength(45);
    expect(wiMunicipalBooks.every((entry) => entry.turnover_hold_on === '2027-04-20')).toBe(true);
    expect(wiMunicipalBooks.every((entry) => entry.expected_refresh_by === '2027-07-31')).toBe(
      true,
    );
    expect(wi.filter((entry) => entry.county_board !== null)).toHaveLength(48);
    expect(
      ny.filter((entry) => entry.effective_from === '2027-01-01').map((e) => e.county),
    ).toEqual(['Clinton', 'Warren', 'Wayne']);
    expect(ny.filter((entry) => entry.column_split).map((e) => e.county)).toEqual([
      'Broome',
      'Delaware',
      'Essex',
      'Oswego',
    ]);
    expect(ny.find((entry) => entry.county === 'Cayuga')?.edition_date).toBe('2026-04-15');
    expect(ny.find((entry) => entry.county === 'Erie')?.format).toBe('xlsx');
    expect(ny.find((entry) => entry.directory === 'ny-cattaraugus-local-directory')).toMatchObject({
      edition_date: '2026-04-15',
      format: 'pdf',
      landing_url:
        'https://www.cattco.gov/sites/default/files/downloads/county-directory-20260415.pdf',
      column_split: false,
    });
    expect(
      ny.find((entry) => entry.directory === 'ny-jefferson-local-directory')?.expected_kinds,
    ).toEqual(['town']);
    expect(
      ny.find((entry) => entry.directory === 'ny-jefferson-councils-directory')?.expected_kinds,
    ).toEqual(['city', 'village']);
    expect(
      entries.find((e) => e.directory === 'or-umatilla-local-directory')?.voter_report_kind,
    ).toBe('or_dp012a');
    expect(
      entries.find((e) => e.directory === 'ca-ventura-local-directory')?.voter_report_kind,
    ).toBe('ca_oimr011');
    expect(entries.find((e) => e.directory === 'tx-brazoria-local-directory')?.name_order).toBe(
      'last_first',
    );
    expect(entries.find((e) => e.directory === 'tx-ellis-local-directory')?.term_end_day).toEqual({
      city: '05-31',
      school_district: '05-31',
      special_district: '05-31',
    });
    expect(Object.isFrozen(entries)).toBe(true);
    expect(Object.isFrozen(entries[0])).toBe(true);
    expect(loadCountyLocalDirectoriesSync()).toEqual(entries);
    expect(DATA_FILE_LOADERS['countyLocalDirectories']).toBe(loadCountyLocalDirectories);
    expect(COUNTY_LOCAL_DIRECTORIES_FILE).toBe('county-local-directories.yaml');
  });

  it('rejects duplicate directory keys, wrong state prefix, bad URLs, invalid shapes, mismatched voter_report_kind, and missing link rules', () => {
    const valid = [
      '- directory: ca-fixture-local-directory',
      '  state: CA',
      '  county: Fixture',
      "  county_geoid: '06099'",
      '  publisher: Fixture County Registrar',
      '  landing_url: https://example.gov/elections',
      '  edition_link:',
      "    href_pattern: 'elected.*\\\\.pdf'",
      '    text_pattern: null',
      '    direct_url: https://example.gov/elected.pdf',
      '    pick: newest_year',
      '  format: pdf',
      '  shape: block',
      '  term_date_order: after_name',
      '  skip_words: [appointed]',
      "  expected_refresh_by: '2027-01-31'",
      '  expected_kinds: [city, school_district]',
    ].join('\n');

    expect(problemsOf(valid, CountyLocalDirectoriesFileSchema)).toEqual([]);
    expect(problemsOf(`${valid}\n${valid}`, CountyLocalDirectoriesFileSchema)).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace('ca-fixture-local-directory', 'tx-fixture-local-directory'),
        CountyLocalDirectoriesFileSchema,
      ),
    ).not.toEqual([]);
    expect(
      problemsOf(valid.replace('https://', 'http://'), CountyLocalDirectoriesFileSchema),
    ).not.toEqual([]);
    expect(
      problemsOf(valid.replace('shape: block', 'shape: unknown'), CountyLocalDirectoriesFileSchema),
    ).not.toEqual([]);
    expect(
      problemsOf(`${valid}\n  voter_report_kind: or_dp012a`, CountyLocalDirectoriesFileSchema),
    ).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace("href_pattern: 'elected.*\\\\.pdf'", 'href_pattern: null'),
        CountyLocalDirectoriesFileSchema,
      ),
    ).not.toEqual([]);
  });

  it('returns an empty list when county-local-directories.yaml is absent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-county-local-dirs-'));
    try {
      await expect(loadCountyLocalDirectories(dir)).resolves.toEqual([]);
      expect(loadCountyLocalDirectoriesSync(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('data/county-directory-unit-aliases.yaml', () => {
  it('validates the committed county-scoped alias table and enforces county + kind isolation', async () => {
    const aliases = await loadCountyDirectoryUnitAliases();
    expect(aliases.length).toBeGreaterThanOrEqual(45);
    expect(Object.isFrozen(aliases)).toBe(true);
    expect(Object.isFrozen(aliases[0])).toBe(true);
    expect(loadCountyDirectoryUnitAliasesSync()).toEqual(aliases);
    expect(DATA_FILE_LOADERS['countyDirectoryUnitAliases']).toBe(loadCountyDirectoryUnitAliases);
    expect(COUNTY_DIRECTORY_UNIT_ALIASES_FILE).toBe('county-directory-unit-aliases.yaml');
    expect(
      aliases.find((a) => a.county_geoid === '41059' && a.printed_name === 'Echo Fire District')
        ?.census_unit_key,
    ).toBe('census:111770');
    expect(
      aliases.find((a) => a.county_geoid === '48139' && a.printed_name === 'MIDLOTHIAN ISD')
        ?.unit_kind,
    ).toBe('school_district');
  });

  it('rejects duplicate county-scoped aliases, invalid census keys, and school/water districts tagged as towns', () => {
    const valid = [
      '- state: OR',
      "  county_geoid: '41059'",
      '  printed_name: Echo Fire District',
      '  unit_kind: special_district',
      '  census_unit_key: census:111770',
      '  census_name: Echo Rural Fire Protection District',
    ].join('\n');

    expect(problemsOf(valid, CountyDirectoryUnitAliasesFileSchema)).toEqual([]);
    expect(problemsOf(`${valid}\n${valid}`, CountyDirectoryUnitAliasesFileSchema)).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace('census:111770', 'bad:111770'),
        CountyDirectoryUnitAliasesFileSchema,
      ),
    ).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace('unit_kind: special_district', 'unit_kind: town'),
        CountyDirectoryUnitAliasesFileSchema,
      ),
    ).not.toEqual([]);
    expect(
      problemsOf(
        [
          '- state: TX',
          "  county_geoid: '48139'",
          '  printed_name: MIDLOTHIAN ISD',
          '  unit_kind: city',
          '  census_unit_key: census:182930',
          '  census_name: Midlothian Independent School District',
        ].join('\n'),
        CountyDirectoryUnitAliasesFileSchema,
      ),
    ).not.toEqual([]);
  });

  it('returns an empty list when county-directory-unit-aliases.yaml is absent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-county-unit-aliases-'));
    try {
      await expect(loadCountyDirectoryUnitAliases(dir)).resolves.toEqual([]);
      expect(loadCountyDirectoryUnitAliasesSync(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('data/expected-directory-losses.yaml', () => {
  it('validates the committed expected directory losses table and rejects duplicates', async () => {
    const rows = await loadExpectedDirectoryLosses();
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(Object.isFrozen(rows)).toBe(true);
    expect(loadExpectedDirectoryLossesSync()).toEqual(rows);
    expect(DATA_FILE_LOADERS['expectedDirectoryLosses']).toBe(loadExpectedDirectoryLosses);
    expect(EXPECTED_DIRECTORY_LOSSES_FILE).toBe('expected-directory-losses.yaml');
    expect(
      rows.some(
        (r) =>
          r.list === 'ca-roster' && r.title === 'City Manager' && r.reason === 'office_not_body',
      ),
    ).toBe(true);

    const dup = [
      '- list: ca-roster',
      '  title: City Manager',
      '  reason: office_not_body',
      "  reviewed_on: '2026-12-29'",
      '- list: ca-roster',
      '  title: City Manager',
      '  reason: office_not_body',
      "  reviewed_on: '2026-12-29'",
    ].join('\n');
    expect(problemsOf(dup, ExpectedDirectoryLossesFileSchema)).not.toEqual([]);
  });
});

describe('data/county-combined-offices.csv', () => {
  it('validates the committed California county ballot-title table and exact coverage counts', async () => {
    const rows = await loadCountyCombinedOffices();
    expect(Object.isFrozen(rows)).toBe(true);
    expect(Object.isFrozen(rows[0])).toBe(true);
    expect(Object.isFrozen(rows[0]?.offices)).toBe(true);

    const active = rows.filter(
      (row) =>
        row.state === 'CA' &&
        row.from <= '2026-12-26' &&
        (row.to === null || '2026-12-26' <= row.to),
    );
    const counties = new Set(active.map((row) => row.county));
    expect(counties.size).toBe(57);

    const sheriffCoroner = new Set(
      active
        .filter((row) => row.offices.includes('sheriff') && row.offices.includes('coroner'))
        .map((row) => row.county),
    );
    expect(sheriffCoroner.size).toBe(43);

    const withTreasurer = new Set(
      active.filter((row) => row.offices.includes('treasurer')).map((row) => row.county),
    );
    expect(withTreasurer.size).toBe(47);
    for (const appointed of [
      'Alpine',
      'Glenn',
      'Kings',
      'Los Angeles',
      'Marin',
      'Mono',
      'Sacramento',
      'Santa Clara',
      'Tulare',
      'Yolo',
    ]) {
      expect(withTreasurer.has(appointed), appointed).toBe(false);
    }

    const withRecorder = new Set(
      active.filter((row) => row.offices.includes('register_of_deeds')).map((row) => row.county),
    );
    const withClerk = new Set(
      active.filter((row) => row.offices.includes('county_clerk')).map((row) => row.county),
    );
    expect(withRecorder.size).toBe(52);
    expect(withClerk.size).toBe(51);

    // Mendocino split Auditor-Controller from Treasurer-Tax Collector on 2026-07-05.
    const index = buildCountyCombinedOfficeIndex(rows);
    const mendocino = index.byStateCounty.get('CA|mendocino') ?? [];
    expect(
      mendocino.find(
        (row) =>
          row.from === '2023-01-02' && row.to === '2026-07-04' && row.offices.includes('treasurer'),
      )?.offices,
    ).toEqual(['auditor', 'treasurer', 'tax_collector']);
    expect(
      mendocino.find(
        (row) => row.from === '2026-07-05' && row.to === null && row.offices.includes('treasurer'),
      )?.offices,
    ).toEqual(['treasurer', 'tax_collector']);
    expect(
      mendocino.find(
        (row) => row.from === '2026-07-05' && row.to === null && row.offices.includes('auditor'),
      )?.offices,
    ).toEqual(['auditor']);
  });

  it('rejects bad headers, unknown families, reversed dates, http urls, duplicates, and overlapping office ranges', () => {
    const header = 'state,county,title,offices,from,to,source';
    const valid = `${header}\nCA,Mendocino,Sheriff-Coroner,sheriff|coroner,2023-01-02,,https://elections.cdn.sos.ca.gov/2022/county.pdf\n`;
    expect(parseCountyCombinedOfficesCsv(valid)).toHaveLength(1);

    expect(() => parseCountyCombinedOfficesCsv(valid.replace('state,county', 'st,county'))).toThrow(
      DataFileError,
    );
    expect(() =>
      parseCountyCombinedOfficesCsv(valid.replace('sheriff|coroner', 'sheriff|wizard')),
    ).toThrow(DataFileError);
    expect(() =>
      parseCountyCombinedOfficesCsv(valid.replace('sheriff|coroner', 'sheriff|sheriff')),
    ).toThrow(DataFileError);
    expect(() =>
      parseCountyCombinedOfficesCsv(valid.replace('2023-01-02,,', '2026-07-05,2026-07-04,')),
    ).toThrow(DataFileError);
    expect(() => parseCountyCombinedOfficesCsv(valid.replace('https://', 'http://'))).toThrow(
      DataFileError,
    );
    expect(() =>
      parseCountyCombinedOfficesCsv(
        `${valid}CA,Mendocino,Sheriff-Coroner,sheriff|coroner,2023-01-02,,https://elections.cdn.sos.ca.gov/2022/county.pdf\n`,
      ),
    ).toThrow(DataFileError);
    expect(() =>
      parseCountyCombinedOfficesCsv(
        `${valid}CA,Mendocino,Coroner,coroner,2024-01-01,,https://elections.cdn.sos.ca.gov/2022/county.pdf\n`,
      ),
    ).toThrow(DataFileError);
  });

  it('returns an empty list when county-combined-offices.csv is absent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-combined-offices-'));
    try {
      await expect(loadCountyCombinedOffices(dir)).resolves.toEqual([]);
      expect(COUNTY_COMBINED_OFFICES_FILE).toBe('county-combined-offices.csv');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('data/vote-desk.yaml', () => {
  it('validates the committed vote-desk tables and registers voteDesk in DATA_FILE_LOADERS', async () => {
    const file = await loadVoteDesk();
    expect(file).not.toBeNull();
    expect(file?.calendars).toHaveLength(117);
    expect(file?.calendars.filter((entry) => entry.scope === 'body_kind')).toHaveLength(40);
    expect(file?.calendars.filter((entry) => entry.scope === 'place')).toHaveLength(77);
    expect(file?.papers).toHaveLength(118);
    expect(file?.seats_up).toHaveLength(70);
    expect(file?.seats_up.filter((entry) => entry.in_spring_queue)).toHaveLength(60);
    expect(file?.seats_up.filter((entry) => !entry.in_spring_queue)).toHaveLength(10);
    expect(Object.isFrozen(file)).toBe(true);
    expect(loadVoteDeskSync()).toEqual(file);
    expect(DATA_FILE_LOADERS['voteDesk']).toBe(loadVoteDesk);
    expect(VOTE_DESK_FILE).toBe('vote-desk.yaml');
  });
});

describe('data/filings/season-2027.yaml', () => {
  it('validates the committed 2027 season table, early-January ME/MA/MO watches, repaired DC watch address, KY party filing window, PA municipal primary, Honolulu neighborhood boards, and April-November 2027 statewide watches', async () => {
    const entries = await loadSeasonFilings();
    expect(entries).toHaveLength(24);
    expect(Object.isFrozen(entries)).toBe(true);
    expect(Object.isFrozen(entries[0])).toBe(true);
    expect(DATA_FILE_LOADERS['seasonFilings']).toBe(loadSeasonFilings);
    expect(SEASON_FILINGS_FILE).toBe(join('filings', 'season-2027.yaml'));

    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(byId.get('me-2027-penobscot-town')).toMatchObject({
      state: 'ME',
      jurisdiction_key: 'census:166223',
      election_date: null,
      opens_on: '2026-12-10',
      closes_on: '2027-01-02',
      closes_time: null,
      readers: ['me-penobscot-2027'],
    });
    expect(byId.get('me-2027-limington-town')).toMatchObject({
      state: 'ME',
      jurisdiction_key: 'census:105928',
      election_date: null,
      opens_on: '2026-12-24',
      closes_on: '2027-01-04',
      closes_time: null,
      readers: ['me-limington-2027'],
    });
    expect(byId.get('ma-2027-03-30-natick-townwide')).toMatchObject({
      state: 'MA',
      jurisdiction_key: 'census:166526',
      election_date: '2027-03-30',
      opens_on: '2026-11-30',
      closes_on: '2027-01-05',
      closes_time: '17:00',
    });
    expect(byId.get('ma-2027-04-13-lynnfield-town')).toMatchObject({
      state: 'MA',
      jurisdiction_key: 'census:166509',
      election_date: '2027-04-13',
      opens_on: '2027-01-07',
      closes_on: '2027-02-23',
      closes_time: '17:00',
    });
    expect(byId.get('ma-2027-05-01-chester-town')).toMatchObject({
      state: 'MA',
      jurisdiction_key: 'census:166418',
      election_date: '2027-05-01',
      opens_on: null,
      closes_on: '2027-03-12',
      closes_time: null,
    });

    const dc = byId.get('dc-2027-04-06-council-special');
    expect(dc).toMatchObject({
      state: 'DC',
      election_date: '2027-04-06',
      election_kind: 'special',
      office_count: 2,
      opens_on: '2026-11-16',
      closes_on: '2027-01-06',
      closes_time: '17:00',
      hourly_watch_from: '2027-01-04',
      hourly_watch_to: '2027-01-07',
      list_url: 'https://www.dcboe.org/elections/at-large_member_of_the_council_special_election',
      readers: ['dc-boe-special-2027'],
    });

    const ky = byId.get('ky-2027-05-18-statewide-party');
    expect(ky).toMatchObject({
      state: 'KY',
      election_date: '2027-05-18',
      general_date: '2027-11-02',
      election_kind: 'primary',
      office_count: 7,
      opens_on: '2026-11-04',
      closes_on: '2027-01-08',
      closes_time: '16:00',
      hourly_watch_from: '2027-01-07',
      hourly_watch_to: '2027-01-08',
      follow_up_dates: ['2027-01-11'],
      list_url: 'https://web.sos.ky.gov/CandidateFilings/Default.aspx',
      readers: ['ky-sos', 'ky-sos-statewide'],
    });

    const hi = byId.get('hi-2027-honolulu-neighborhood-boards');
    expect(hi).toMatchObject({
      state: 'HI',
      place: 'Honolulu, Hawaii',
      jurisdiction_key: 'tiger:county:15003',
      election_date: '2027-05-21',
      election_kind: 'general',
      office_count: 33,
      opens_on: '2026-12-18',
      closes_on: '2027-02-19',
      follow_up_dates: ['2027-03-08'],
      list_url: 'https://www.honolulu.gov/nco/neighborhood-board-elections/run/',
      readers: ['hi-honolulu-2027'],
    });
    expect(hi?.notes).toContain('web5.hnl.info/nbe');

    expect(byId.get('mo-2027-04-06-wildwood-city-council')).toMatchObject({
      state: 'MO',
      place: 'Wildwood, Missouri',
      jurisdiction_key: 'census:190688',
      election_date: '2027-04-06',
      closes_on: '2027-01-05',
      closes_time: '17:00',
      office_count: 8,
      list_url: 'https://cityofwildwood.com/2245/Municipal-Elections-and-Voting',
    });

    expect(byId.get('mo-2027-04-06-springfield-city-council')).toMatchObject({
      state: 'MO',
      place: 'Springfield, Missouri',
      jurisdiction_key: 'census:168896',
      election_date: '2027-04-06',
      closes_on: '2027-01-19',
      closes_time: '17:00',
      list_url: 'https://www.springfieldmo.gov',
    });

    const sourceIds = new Set((await loadSources()).map((entry) => entry.id));
    for (const entry of entries) {
      for (const reader of entry.readers) {
        expect(sourceIds.has(reader), `${entry.id}:${reader}`).toBe(true);
      }
    }

    // DC snapshot entry follows the List of Candidates PDF link and ignores calendar/signature PDFs.
    const snapshots = await loadSnapshotSources();
    const dcSnap = snapshots.find((entry) => entry.source === 'dc-boe-special-2027');
    expect(dcSnap?.state).toBe('DC');
    expect(dcSnap?.recipe.kind).toBe('discover_get');
    if (dcSnap?.recipe.kind === 'discover_get') {
      expect(dcSnap.recipe.page).toBe(
        'https://www.dcboe.org/elections/at-large_member_of_the_council_special_election',
      );
      const sampleHtml = [
        '<a href="/getContentAsset/9159d5c1-1703-4bb4-a278-1f4efbff9969/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2027-APR-6-AL-CM-Special-Election-Calendar-11092026.pdf?language=en">Election Calendar</a>',
        '<a href="/getContentAsset/08776fc6-332e-4d36-9b26-69b783d9ec2d/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2027-At-Large-Ward-4-Special-Election-CANDIDATE-LIST_12142026.pdf?language=en">List of Candidates</a>',
        '<a href="/getContentAsset/bf4cd560-03aa-4036-8a5a-67890affa4f2/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2027-ALCM_W4CM-Special-Election-Signature-Requirement.pdf?language=en">SIGNATURE REQUIREMENTS</a>',
      ].join('');
      expect(chooseListLink(sampleHtml, dcSnap.recipe.page, dcSnap.recipe.link_pattern)).toBe(
        'https://www.dcboe.org/getContentAsset/08776fc6-332e-4d36-9b26-69b783d9ec2d/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2027-At-Large-Ward-4-Special-Election-CANDIDATE-LIST_12142026.pdf?language=en',
      );
    }

    // DC state election office crawl registry watches the repaired special-election page.
    const { entries: crawlEntries } = await loadCrawlRegistries();
    const dcOffice = crawlEntries.find(({ entry }) => entry.key === 'dc-state-election-office');
    expect(dcOffice?.entry.pages).toContainEqual({
      url: 'https://www.dcboe.org/elections/at-large_member_of_the_council_special_election',
      page_kind: 'candidate_list_page',
    });
  });

  it('rejects duplicate ids, reversed dates, http URLs, and returns empty when absent', async () => {
    const valid = [
      '- id: zz-2027-04-06-sample',
      '  state: ZZ',
      "  place: 'Fixture City'",
      "  election_date: '2027-04-06'",
      '  election_kind: special',
      "  offices_summary: 'Fixture Council'",
      "  opens_on: '2026-12-01'",
      "  closes_on: '2027-01-06'",
      "  closes_time: '17:00'",
      "  hourly_watch_from: '2027-01-04'",
      "  hourly_watch_to: '2027-01-07'",
      '  list_url: https://elections.example.gov/special',
      "  watch_signal: 'Candidate list changes'",
      "  verified_on: '2026-12-27'",
    ].join('\n');

    expect(problemsOf(valid, SeasonFilingsFileSchema)).toEqual([]);
    expect(problemsOf(`${valid}\n${valid}`, SeasonFilingsFileSchema)).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace("opens_on: '2026-12-01'", "opens_on: '2027-02-01'"),
        SeasonFilingsFileSchema,
      ),
    ).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace("closes_on: '2027-01-06'", "closes_on: '2027-05-01'"),
        SeasonFilingsFileSchema,
      ),
    ).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace("hourly_watch_from: '2027-01-04'", "hourly_watch_from: '2027-01-10'"),
        SeasonFilingsFileSchema,
      ),
    ).not.toEqual([]);
    expect(problemsOf(valid.replace('https://', 'http://'), SeasonFilingsFileSchema)).not.toEqual(
      [],
    );

    const dir = await mkdtemp(join(tmpdir(), 'pipeline-season-filings-'));
    try {
      await expect(loadSeasonFilings(dir)).resolves.toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('data/filings/special-watch-list.yaml', () => {
  it('validates the 17 pre-proclamation watched seats across 10 states and DC without duplicating called specials', async () => {
    const entries = await loadSpecialWatchList();
    expect(entries).toHaveLength(17);
    expect(Object.isFrozen(entries)).toBe(true);
    expect(Object.isFrozen(entries[0])).toBe(true);
    expect(DATA_FILE_LOADERS['specialWatchList']).toBe(loadSpecialWatchList);
    expect(SPECIAL_WATCH_LIST_FILE).toBe(join('filings', 'special-watch-list.yaml'));

    const states = [...new Set(entries.map((entry) => entry.state))].sort();
    expect(states).toEqual(['CA', 'DC', 'FL', 'IA', 'MN', 'MS', 'NY', 'RI', 'TN', 'TX', 'WI']);
    expect(
      entries
        .filter((entry) => entry.contingent)
        .map((entry) => entry.id)
        .sort(),
    ).toEqual(['ca-assembly-17', 'dc-council-ward-5', 'mn-us-house-3', 'ny-assembly-92']);
    expect(
      entries.filter((entry) => entry.order_source_access === 'blocked').map((e) => e.id),
    ).toEqual(['tn-senate-31']);
    expect(entries.every((entry) => entry.status === 'awaiting_order')).toBe(true);
    const centralFalls = entries.find((entry) => entry.id === 'ri-central-falls-mayor');
    expect(centralFalls).toMatchObject({
      state: 'RI',
      office_type_id: 'mayor',
      order_source_access: 'reachable',
      watch_from: '2026-12-30',
      watch_to: '2027-02-23',
    });
    const nonRi = entries.filter((entry) => entry.id !== 'ri-central-falls-mayor');
    expect(nonRi.every((entry) => entry.watch_from === '2027-01-02')).toBe(true);
    expect(nonRi.every((entry) => entry.watch_to === '2027-02-15')).toBe(true);

    // No awaiting_order watched seat is prematurely entered in data/special-elections.yaml.
    const specials = await loadSpecialElections();
    const calledSeats = new Set(
      specials.map(
        (entry) =>
          `${entry.state}:${entry.target.office_type_id}:${entry.target.district_key ?? ''}`,
      ),
    );
    for (const watched of entries) {
      if (watched.status === 'awaiting_order') {
        const key = `${watched.state}:${watched.office_type_id}:${watched.district_key ?? ''}`;
        expect(calledSeats.has(key), watched.id).toBe(false);
      }
    }
  });

  it('rejects duplicate ids, mismatched contingency fields, reversed watch window, http URLs, and returns empty when absent', async () => {
    const valid = [
      '- id: zz-senate-1',
      '  state: ZZ',
      "  seat: 'Senate 1'",
      '  office_type_id: state-senate',
      "  district_key: 'tiger:sldu:99001'",
      "  reason: 'Seat expected to open January 3, 2027'",
      '  contingent: false',
      '  contingent_on: null',
      '  order_source_url: https://governor.example.gov/news',
      '  order_source_access: reachable',
      "  watch_from: '2027-01-02'",
      "  watch_to: '2027-02-15'",
      '  status: awaiting_order',
      "  verified_on: '2026-12-27'",
    ].join('\n');

    expect(problemsOf(valid, SpecialWatchListFileSchema)).toEqual([]);
    expect(problemsOf(`${valid}\n${valid}`, SpecialWatchListFileSchema)).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace('contingent: false', 'contingent: true'),
        SpecialWatchListFileSchema,
      ),
    ).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace('contingent_on: null', "contingent_on: 'zz-other-seat'"),
        SpecialWatchListFileSchema,
      ),
    ).not.toEqual([]);
    expect(
      problemsOf(
        valid.replace("watch_from: '2027-01-02'", "watch_from: '2027-03-01'"),
        SpecialWatchListFileSchema,
      ),
    ).not.toEqual([]);
    expect(
      problemsOf(valid.replace('https://', 'http://'), SpecialWatchListFileSchema),
    ).not.toEqual([]);

    const dir = await mkdtemp(join(tmpdir(), 'pipeline-special-watch-'));
    try {
      await expect(loadSpecialWatchList(dir)).resolves.toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('sources.yaml terms_forbid alignment with terms-decisions.yaml', () => {
  // Minnesota Secretary of State hosts refuse our automated reader technically and remain manual
  // owner-save items even though the host appears in terms-decisions.yaml.
  const ALLOWED_MANUAL_TERMS_FORBID_IDS = new Set([
    'mn-sos-federal-state-county',
    'mn-sos-local',
    'mn-sos-site',
    'mn-registration-stats',
  ]);

  it('refuses any source marked terms_forbid in data/sources.yaml when its host is allowed in terms-decisions.yaml', async () => {
    const [sources, crawlRegistries] = await Promise.all([loadSources(), loadCrawlRegistries()]);
    const allowedHosts = new Set(
      crawlRegistries.termsDecisions
        .filter((row) => row.decision === 'allow')
        .map((row) => row.host.toLowerCase()),
    );

    const conflicts: string[] = [];
    for (const source of sources) {
      if (source.mode_reason !== 'terms_forbid') continue;
      if (ALLOWED_MANUAL_TERMS_FORBID_IDS.has(source.id)) continue;
      const hosts = source.hosts ?? [new URL(source.url).hostname.toLowerCase()];
      for (const host of hosts) {
        if (allowedHosts.has(host.toLowerCase())) {
          conflicts.push(`${source.id} (${host})`);
        }
      }
    }
    expect(conflicts).toEqual([]);

    // Confirm the 9 official county/clerk hosts resolve to plain HTTP and Lafayette FL carries state FL.
    const rules = sourceHostRules(sources);
    const unblocked = [
      ['il-marshallcountyillinois-gov', 'https://marshallcountyillinois.gov/', 'IL'],
      ['il-calhouncountyil-gov', 'https://www.calhouncountyil.gov/', 'IL'],
      ['il-colesco-illinois-gov', 'https://www.colesco.illinois.gov/', 'IL'],
      ['fl-holmeselectionsfl-gov', 'https://holmeselectionsfl.gov/', 'FL'],
      ['fl-libertycountyflsoe-gov', 'https://libertycountyflsoe.gov/', 'FL'],
      ['fl-votejacksonfl-gov', 'https://votejacksonfl.gov/', 'FL'],
      ['fl-wcsoe-gov', 'https://wcsoe.gov/', 'FL'],
      ['la-jpclerkofcourt-us', 'https://jpclerkofcourt.us/', 'LA'],
      ['la-lafayettevotes-net', 'https://lafayettevotes.net/', 'FL'],
    ] as const;
    for (const [id, url, state] of unblocked) {
      const row = sources.find((s) => s.id === id);
      expect(row, id).toBeDefined();
      expect(row?.state, id).toBe(state);
      expect(row?.mode, id).toBe('http');
      expect(row?.mode_reason, id).toBeUndefined();
      expect(row?.owner_item, id).toBeUndefined();
      expect(rules.modeRules, id).toBeDefined();
      if (rules.modeRules !== undefined) {
        expect(effectiveMode(url, rules.modeRules, {}).mode, id).toBe('http');
      }
    }
  });
});

describe('data/municipal-partisan.yaml', () => {
  it('validates the committed Illinois per-place municipal partisan file and registers it in DATA_FILE_LOADERS', async () => {
    const file = await loadMunicipalPartisan();
    expect(file).not.toBeNull();
    expect(file?.entries.length).toBe(315);
    expect(Object.isFrozen(file)).toBe(true);
    expect(DATA_FILE_LOADERS['municipalPartisan']).toBe(loadMunicipalPartisan);
    expect(MUNICIPAL_PARTISAN_FILE).toBe('municipal-partisan.yaml');

    const byKey = new Map(file?.entries.map((entry) => [entry.unit_key, entry]) ?? []);
    // Princeton, Charleston, and Decatur are nonpartisan; the 11 Kankakee/McHenry/Winnebago
    // towns are nonpartisan; duplicate keys are rejected by the schema.
    expect(byKey.get('census:162192')?.partisan).toBe(false);
    expect(byKey.get('census:162228')?.partisan).toBe(false);
    expect(byKey.get('census:194713')?.partisan).toBe(false);
    expect(byKey.get('census:162474')?.partisan).toBe(false);
    expect(byKey.get('census:125095')?.partisan).toBe(false);

    const dup = [
      'schema_version: 1',
      'entries:',
      "  - unit_key: 'census:999001'",
      "    state: 'ZZ'",
      "    name: 'Fixture City'",
      '    partisan: false',
      "    confidence: 'high'",
      "    citation: 'Fixture County April 2025 election results'",
      "    source_url: 'https://example.invalid/elections'",
      "    quote: 'Nonpartisan municipal ballot.'",
      "  - unit_key: 'census:999001'",
      "    state: 'ZZ'",
      "    name: 'Fixture City'",
      '    partisan: true',
      "    confidence: 'high'",
      "    citation: 'Fixture County April 2025 election results'",
      "    source_url: 'https://example.invalid/elections'",
      "    quote: 'Partisan municipal ballot.'",
    ].join('\n');
    expect(problemsOf(dup, MunicipalPartisanFileSchema)).not.toEqual([]);
  });
});

describe('data/non-census-units.yaml', () => {
  it('loads data/non-census-units.yaml cleanly and is registered in DATA_FILE_LOADERS', async () => {
    expect(NON_CENSUS_UNITS_FILE).toBe('non-census-units.yaml');
    expect(DATA_FILE_LOADERS.nonCensusUnits).toBe(loadNonCensusUnits);
    const units = await loadNonCensusUnits();
    expect(Array.isArray(units)).toBe(true);
    expect(Object.isFrozen(units)).toBe(true);
  });

  it('validates coop and special_district units and rejects duplicate keys, invalid kinds, non-HTTPS URLs, bare names, self-parenting, and missing fields', async () => {
    const valid = [
      "- key: 'bia-tribe:252'",
      "  name: 'Passamaquoddy Tribe - Indian Township'",
      '  kind: special_district',
      '  state: ME',
      "  parent: 'bia-tribe:251'",
      '  source_url: https://services1.arcgis.com/UxqqIfhng71wUT9x/arcgis/rest/services/TribalLeadership_Directory/FeatureServer/0',
      '  class: tribal-affiliate',
      "  verified_on: '2026-12-27'",
      "  notes: 'Federally recognized affiliate band linked to Passamaquoddy Tribe.'",
      "- key: 'coop-ein:123456789'",
      "  name: 'Example Rural Telephone Cooperative'",
      '  kind: coop',
      '  state: SD',
      "  parent: 'state:SD'",
      '  source_url: https://www.irs.gov/pub/irs-soi/eo3.csv',
      '  class: telephone-coop',
    ].join('\n');

    expect(problemsOf(valid, NonCensusUnitsFileSchema)).toEqual([]);
    const parsed = parseYamlWith(valid, 'data/non-census-units.yaml', NonCensusUnitsFileSchema);
    expect(parsed).toHaveLength(2);
    expect(NonCensusUnitEntrySchema.safeParse(parsed[0]).success).toBe(true);

    // Reject duplicate keys.
    expect(problemsOf(`${valid}\n${valid}`, NonCensusUnitsFileSchema).join('\n')).toMatch(
      /duplicate non-census unit key/u,
    );

    // Reject invalid jurisdiction kinds (must only use existing kinds coop or special_district).
    for (const badKind of ['tribe', 'city', 'county', 'neighborhood_council']) {
      expect(
        problemsOf(
          valid.replace('kind: special_district', `kind: ${badKind}`),
          NonCensusUnitsFileSchema,
        ),
        badKind,
      ).not.toEqual([]);
    }

    // Reject non-HTTPS source_url.
    expect(
      problemsOf(
        valid.replace('https://www.irs.gov', 'http://www.irs.gov'),
        NonCensusUnitsFileSchema,
      ),
    ).not.toEqual([]);

    // Reject bare body names as keys (must be namespaced stable source ID).
    expect(
      problemsOf(
        valid.replace("key: 'bia-tribe:252'", "key: 'Passamaquoddy Tribe'"),
        NonCensusUnitsFileSchema,
      ),
    ).not.toEqual([]);

    // Reject self-parenting.
    expect(
      problemsOf(
        valid.replace("parent: 'bia-tribe:251'", "parent: 'bia-tribe:252'"),
        NonCensusUnitsFileSchema,
      ).join('\n'),
    ).toMatch(/parent must differ from key/u);

    // Reject missing required fields (source_url, parent, state, name, kind, key).
    expect(
      problemsOf(
        valid
          .split('\n')
          .filter((line) => !line.includes('source_url: https://www.irs.gov'))
          .join('\n'),
        NonCensusUnitsFileSchema,
      ),
    ).not.toEqual([]);

    // Returns empty frozen list when absent; loads populated YAML from temp dir.
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-added-units-'));
    try {
      await expect(loadNonCensusUnits(dir)).resolves.toEqual([]);
      await writeFile(join(dir, NON_CENSUS_UNITS_FILE), valid, 'utf8');
      const loaded = await loadNonCensusUnits(dir);
      expect(loaded).toHaveLength(2);
      expect(loaded[0]?.key).toBe('bia-tribe:252');
      expect(loaded[1]?.kind).toBe('coop');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('supports 2-digit state_geoid, 10-digit cousub targets, and verified multi-state boundary entries', async () => {
    const stateEntry = BoundarySourceSchema.parse({
      key: 'zz-state-board-districts',
      state_geoid: '99',
      voters: 'district',
      office_types: ['state-education-board'],
      url: 'https://gis.example.gov/state-board/FeatureServer/0/query?where=1%3D1&outFields=DISTRICT&returnGeometry=true&outSR=4326&f=geojson',
      publisher: 'Fixture State GIS',
      licence_text: 'Public domain.',
      retrieved_on: '2027-01-01',
      label_field: 'DISTRICT',
      label_prefix: 'District ',
      format: 'geojson',
    });
    expect(boundaryUnitGeoid(stateEntry)).toBe('99');
    expect(boundaryStateFips(stateEntry)).toBe('99');

    const cousubEntry = BoundarySourceSchema.parse({
      key: 'zz-town-wards',
      cousub_geoid: '4400318640',
      url: 'https://gis.example.gov/town-wards/FeatureServer/0/query?where=1%3D1&outFields=WARD&returnGeometry=true&outSR=4326&f=geojson',
      publisher: 'Fixture Town GIS',
      licence_text: 'Public domain.',
      retrieved_on: '2027-01-01',
      label_field: 'WARD',
      label_prefix: 'District ',
      format: 'geojson',
    });
    expect(boundaryUnitGeoid(cousubEntry)).toBe('4400318640');
    expect(boundaryStateFips(cousubEntry)).toBe('44');

    expect(
      BoundarySourceSchema.safeParse({
        ...stateEntry,
        place_geoid: '9900001',
      }).success,
    ).toBe(false);

    const sources = await loadBoundarySources();
    const byKey = new Map(sources.map((entry) => [entry.key, entry]));

    expect(byKey.get('ca-san-diego-county-cities-council-districts')?.label_prefix).toBe(
      'District ',
    );
    expect(byKey.get('tx-houston-council-districts')?.url).toContain(
      'mycity2.houstontx.gov/gisweb02/rest/services/HoustonMap/Administrative_Boundary/MapServer/2',
    );
    expect(byKey.get('tx-austin-council-districts')?.max_population_deviation_pct).toBe(25);
    expect(byKey.get('tx-hgac-regional-council-districts')?.url).toContain(
      'outFields=CITY%2CDISTRICT',
    );
    expect(byKey.get('tx-hgac-regional-council-districts')?.url).not.toMatch(/MEMBER/i);
    expect(Object.keys(byKey.get('mn-county-commissioner-districts')?.unit_map ?? {})).toHaveLength(
      87,
    );
    expect(byKey.get('mn-county-commissioner-districts')?.paginate).toBe(true);
    expect(Object.keys(byKey.get('ok-county-commissioner-districts')?.unit_map ?? {})).toHaveLength(
      77,
    );
    expect(Object.keys(byKey.get('dc-washington-anc-smds')?.label_map ?? {})).toHaveLength(12);
    expect(Object.keys(byKey.get('ma-warded-cities-party-wards')?.unit_map ?? {})).toHaveLength(39);
    expect(byKey.get('ma-warded-cities-party-wards')?.max_population_deviation_pct).toBe(100);
    expect(byKey.get('nh-municipal-wards')?.url).toContain('Ward');
    expect(byKey.get('ga-butts-county-commission-districts')?.skip_invalid_features).toBe(true);
    expect(byKey.get('ga-putnam-county-commission-districts')?.label_field).toBe('NAME');
    expect(byKey.get('ri-district-municipalities-council-districts')?.unit_map?.['Coventry']).toBe(
      '4400318640',
    );
    expect(sources.filter((entry) => entry.state_geoid !== undefined)).toHaveLength(12);

    const wholeUnits = await loadWholeUnitDistricts();
    expect(wholeUnits.filter((row) => row.state === 'KY')).toHaveLength(13);
  });
});
