import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DataFileError } from '../lib/yaml.ts';
import {
  CrawlRegistryEntrySchema,
  CrawlRegistryFileSchema,
  TermsDecisionSchema,
  TermsDecisionsFileSchema,
  loadCrawlRegistries,
} from './registry-schema.ts';

function entry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    key: 'fixture-board-of-elections',
    state: 'ZZ',
    name: 'Fixture Board of Elections',
    site: 'https://elections.fixture.example.gov/',
    pages: [
      { url: 'https://elections.fixture.example.gov/candidates', page_kind: 'candidate_list_page' },
      { url: 'https://elections.fixture.example.gov/calendar', page_kind: 'calendar' },
    ],
    listed_by: { source: 'fixture-list', page: 'https://www.example.gov/election-offices' },
    read_on: '2026-12-01',
    terms: {
      url: 'https://elections.fixture.example.gov/terms',
      read_on: '2026-12-01',
      decision: 'allow',
    },
    ...overrides,
  };
}

const dirs: string[] = [];

async function registryDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'crawl-registries-'));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) {
    await writeFile(join(dir, name), body);
  }
  return dir;
}

/** The DataFileError loading `dir` throws. */
async function loadError(dir: string): Promise<DataFileError> {
  try {
    await loadCrawlRegistries(dir);
  } catch (error) {
    if (error instanceof DataFileError) {
      return error;
    }
    throw error;
  }
  throw new Error('the registries loaded');
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('CrawlRegistryEntrySchema', () => {
  it('parses a valid entry', () => {
    expect(CrawlRegistryEntrySchema.parse(entry())).toMatchObject({
      key: 'fixture-board-of-elections',
      state: 'ZZ',
    });
  });

  it('takes US as the state of a national entry', () => {
    expect(CrawlRegistryEntrySchema.safeParse(entry({ state: 'US' })).success).toBe(true);
  });

  it('refuses an http site', () => {
    expect(
      CrawlRegistryEntrySchema.safeParse(entry({ site: 'http://elections.fixture.example.gov/' }))
        .success,
    ).toBe(false);
  });

  it('refuses a list of 13 pages and takes 12', () => {
    const pages = (n: number) =>
      Array.from({ length: n }, (_, index) => ({
        url: `https://elections.fixture.example.gov/page-${String(index)}`,
        page_kind: 'notice',
      }));
    expect(CrawlRegistryEntrySchema.safeParse(entry({ pages: pages(12) })).success).toBe(true);
    expect(CrawlRegistryEntrySchema.safeParse(entry({ pages: pages(13) })).success).toBe(false);
  });

  it('refuses an email address in notes', () => {
    const result = CrawlRegistryEntrySchema.safeParse(
      entry({ notes: 'Write to fixture@example.test for the list.' }),
    );
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('holds an email address');
  });

  it('refuses a phone number or a street address in a name or notes', () => {
    expect(
      CrawlRegistryEntrySchema.safeParse(entry({ notes: 'Call 919-555-0100 for the list.' }))
        .success,
    ).toBe(false);
    expect(
      CrawlRegistryEntrySchema.safeParse(entry({ name: 'Fixture Office, 123 Fixture Street' }))
        .success,
    ).toBe(false);
  });

  it('refuses a person field it does not define', () => {
    expect(CrawlRegistryEntrySchema.safeParse(entry({ director: 'Fixture Person' })).success).toBe(
      false,
    );
  });

  it('refuses a key outside the key grammar and a page kind it does not know', () => {
    expect(CrawlRegistryEntrySchema.safeParse(entry({ key: 'Fixture_Board' })).success).toBe(false);
    expect(CrawlRegistryEntrySchema.safeParse(entry({ key: 'x' })).success).toBe(false);
    expect(
      CrawlRegistryEntrySchema.safeParse(
        entry({ pages: [{ url: 'https://elections.fixture.example.gov/a', page_kind: 'news' }] }),
      ).success,
    ).toBe(false);
  });

  it('needs the terms url when the terms were read as allow, and none when none were found', () => {
    expect(
      CrawlRegistryEntrySchema.safeParse(
        entry({ terms: { url: null, read_on: '2026-12-01', decision: 'allow' } }),
      ).success,
    ).toBe(false);
    expect(
      CrawlRegistryEntrySchema.safeParse(
        entry({ terms: { url: null, read_on: '2026-12-01', decision: 'no_terms_found' } }),
      ).success,
    ).toBe(true);
  });
});

describe('CrawlRegistryFileSchema', () => {
  it('refuses a key listed twice in one file', () => {
    expect(
      CrawlRegistryFileSchema.safeParse([entry(), entry({ name: 'Fixture Other' })]).success,
    ).toBe(false);
  });
});

describe('TermsDecisionSchema', () => {
  it('parses a decision and refuses one host decided twice', () => {
    const row = {
      host: 'www.fixture.example.gov',
      decision: 'refuse',
      sentence: 'Automated collection of this site is prohibited.',
      read_on: '2026-12-01',
    };
    expect(TermsDecisionSchema.parse(row)).toEqual(row);
    expect(TermsDecisionsFileSchema.safeParse([row, { ...row, decision: 'allow' }]).success).toBe(
      false,
    );
  });
});

describe('loadCrawlRegistries', () => {
  const yamlEntry = (key: string) => `- key: ${key}
  state: ZZ
  name: Fixture Office ${key}
  site: https://${key}.fixture.example.gov/
  pages: []
  listed_by: { source: fixture-list, page: 'https://www.example.gov/offices' }
  read_on: '2026-12-01'
  terms: { url: null, read_on: '2026-12-01', decision: no_terms_found }
`;

  it('reads the files present, each entry with its category, and no file as an empty list', async () => {
    const dir = await registryDir({
      'courts.yaml': yamlEntry('fixture-court'),
      'parties.yaml': yamlEntry('fixture-party'),
    });
    const loaded = await loadCrawlRegistries(dir);
    expect(loaded.entries.map(({ category, entry: e }) => [category, e.key])).toEqual([
      ['court', 'fixture-court'],
      ['party', 'fixture-party'],
    ]);
    expect(loaded.termsDecisions).toEqual([]);
  });

  it('refuses a key listed in two files, naming both files', async () => {
    const dir = await registryDir({
      'courts.yaml': yamlEntry('fixture-office'),
      'legislatures.yaml': yamlEntry('fixture-office'),
    });
    expect((await loadError(dir)).problems).toEqual([
      'courts.yaml: the key fixture-office is already listed in legislatures.yaml',
    ]);
  });

  it('reports a bad entry by file, path and line', async () => {
    const dir = await registryDir({
      'courts.yaml': yamlEntry('fixture-court').replace(
        'https://fixture-court',
        'http://fixture-court',
      ),
    });
    expect((await loadError(dir)).problems.join('\n')).toMatch(
      /courts\.yaml: \[0\]\.site \(line 4\)/,
    );
  });
});
