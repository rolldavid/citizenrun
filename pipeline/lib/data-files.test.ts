import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  REGISTER_FILES,
  SnapshotSourcesFileSchema,
  SourcesFileSchema,
  TimezonesFileSchema,
  UnitOverrideSchema,
  WaveDateRowSchema,
  WaveDatesSchema,
  hasMarker,
  loadBoundarySources,
  loadCoopEinOverrides,
  loadCountyNameOverrides,
  loadNicknameSupplement,
  loadParties,
  loadPhotoTerms,
  loadRegistries,
  loadSnapshotSources,
  loadSources,
  loadTimezones,
  loadUnitOverrides,
  loadWaveDates,
  sourceHostRules,
  validateDataFiles,
} from './data-files.ts';
import type { SnapshotSource, SourceEntry } from './data-files.ts';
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

/** One fixture source entry as YAML lines, with `overrides` replacing whole lines by key. */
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
    ...overrides,
  };
  return Object.entries(fields)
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
    ]);
    expect(loaded).toHaveLength(Object.keys(REGISTER_FILES).length);
    const [sources, , , , , , , nicknames, snapshots, timezones, parties] = loaded;
    expect(sources.length).toBeGreaterThan(30);
    expect(Object.isFrozen(sources)).toBe(true);
    expect(Object.isFrozen(sources[0])).toBe(true);
    expect(nicknames).toEqual([
      { canonical: 'jose', alias: 'pepe', note: 'Spanish hypocorism' },
      { canonical: 'francisco', alias: 'paco', note: 'Spanish hypocorism' },
    ]);
    expect(timezones.map((entry) => entry.state).sort()).toEqual(['LA', 'NC', 'TX', 'VA', 'WA']);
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

  it('records ci_status unknown everywhere and no results host', async () => {
    const sources = await loadSources();
    expect(sources.every((entry) => entry.ci_status === 'unknown')).toBe(true);
    expect(sources.filter((entry) => entry.forbidden)).toHaveLength(6);
    expect(sources.some((entry) => entry.results_host)).toBe(false);
  });
});

describe('SourcesFileSchema', () => {
  it('accepts the fixture entry', () => {
    expect(problemsOf(sourceYaml(), SourcesFileSchema)).toEqual([]);
  });

  it('an unknown key is refused with its YAML path and line', () => {
    const text = `${sourceYaml()}\n  notes2: something private`;
    const problems = problemsOf(text, SourcesFileSchema);
    expect(problems).toEqual([
      expect.stringMatching(/^data\/fixture\.yaml: \[0\]\.notes2 \(line 14\): /),
    ]);
    expect(problems[0]).not.toContain('something private');
  });

  it('a duplicate source id is refused', () => {
    const problems = problemsOf(`${sourceYaml()}\n${sourceYaml()}`, SourcesFileSchema);
    expect(problems).toEqual([
      expect.stringMatching(/\[1\]\.id \(line 14\): duplicate source id$/),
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

  it('refuses a host name that is not lower-case', () => {
    const problems = problemsOf(`${sourceYaml()}\n  hosts: [Example.com]`, SourcesFileSchema);
    expect(problems).toEqual([expect.stringMatching(/\[0\]\.hosts\[0\] \(line 14\): /)]);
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
    expect(rules.forbiddenHosts).toContain('ballotpedia.org');
    expect(rules.forbiddenHosts).toContain('www.ncsl.org');
    expect(rules.forbiddenHosts).toContain('elections.il.gov');
    expect(rules.forbiddenHosts).not.toContain('www2.census.gov');
    expect(rules.resultsHosts).toEqual([]);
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
    });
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

/** The hosts of a URL that a forbidden or never-requested host covers: the host or a subdomain of it. */
function coveredBy(url: string, hosts: readonly string[]): boolean {
  const host = new URL(url).hostname.toLowerCase();
  return hosts.some((banned) => host === banned || host.endsWith(`.${banned}`));
}

/** The hosts no source may point at: the State Board of Illinois's (D-325) and every forbidden row's. */
function forbiddenHosts(sources: readonly SourceEntry[]): string[] {
  return [
    'elections.il.gov',
    ...sources
      .filter((entry) => entry.forbidden)
      .map((entry) => new URL(entry.url).hostname.toLowerCase()),
  ];
}

/** The URLs a snapshot entry's recipe requests, markers left out. */
function recipeUrls(entry: SnapshotSource): string[] {
  const { recipe } = entry;
  const urls =
    recipe.kind === 'discover_get'
      ? [recipe.page]
      : recipe.kind === 'playwright_export'
        ? [recipe.url, recipe.election_ids_from ?? recipe.url]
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
