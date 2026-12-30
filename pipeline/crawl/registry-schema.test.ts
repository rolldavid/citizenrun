import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DataFileError } from '../lib/yaml.ts';
import {
  CRAWL_CATEGORIES,
  CrawlRegistryEntrySchema,
  CrawlRegistryFileSchema,
  GOVERNING_BODIES_FILE,
  GoverningBodiesFileSchema,
  GoverningBodyEntrySchema,
  GoverningBodyRowSchema,
  StoredGoverningBodySchema,
  REGISTRY_FILES,
  TermsDecisionSchema,
  TermsDecisionsFileSchema,
  crawlRegistriesDir,
  forbiddenPlatformOf,
  loadCrawlRegistries,
  loadGoverningBodies,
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

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    unit_key: 'census:000101',
    office_type_ids: ['county-commission'],
    name: 'Board of Commissioners',
    site: 'https://www.fixture-county.example.gov/',
    platform: 'civicplus',
    pages: [
      {
        url: 'https://www.fixture-county.example.gov/170/Board-of-Commissioners',
        page_kind: 'site',
        role: 'home',
      },
      {
        url: 'https://www.fixture-county.example.gov/171/Commissioners',
        page_kind: 'roster',
        role: 'members',
      },
    ],
    found_via: 'unit_website',
    read_on: '2026-12-14',
    terms: { url: null, read_on: '2026-12-14', decision: 'no_terms_found' },
    ...overrides,
  };
}

/** The DataFileError loading the governing bodies of `dir` throws. */
async function bodiesError(dir: string): Promise<DataFileError> {
  try {
    await loadGoverningBodies(dir);
  } catch (error) {
    if (error instanceof DataFileError) {
      return error;
    }
    throw error;
  }
  throw new Error('the governing bodies loaded');
}

describe('the governing_body category', () => {
  it('is a crawl category with no registry file of the entry schema', () => {
    expect(CRAWL_CATEGORIES).toContain('governing_body');
    expect(Object.keys(REGISTRY_FILES)).not.toContain('governing_body');
    expect(Object.values(REGISTRY_FILES)).not.toContain(GOVERNING_BODIES_FILE);
  });

  it('knows the hosts of the platforms that are never crawled', () => {
    expect(forbiddenPlatformOf('go.boarddocs.com')).toBe('boarddocs');
    expect(forbiddenPlatformOf('fixture.portal.civicclerk.com')).toBeNull();
    expect(forbiddenPlatformOf('fixture.civicweb.net')).toBeNull();
    expect(forbiddenPlatformOf('fixture.municodemeetings.com')).toBeNull();
    expect(forbiddenPlatformOf('MEETINGS.municode.com.')).toBeNull();
    expect(forbiddenPlatformOf('library.municode.com')).toBeNull();
    expect(forbiddenPlatformOf('mccmeetingspublic.blob.core.usgovcloudapi.net')).toBeNull();
    expect(forbiddenPlatformOf('notboarddocs.com')).toBeNull();
    expect(forbiddenPlatformOf('fixture.legistar.com')).toBeNull();
  });
});

describe('GoverningBodyRowSchema', () => {
  it('parses a body row', () => {
    expect(GoverningBodyRowSchema.parse(body())).toMatchObject({ unit_key: 'census:000101' });
    expect(GoverningBodyRowSchema.parse(body({ found_via: 'exa_search' }))).toMatchObject({
      found_via: 'exa_search',
    });
  });

  it('refuses a person in the row: a name with no body word, an email, a phone or an address', () => {
    for (const name of [
      'Fixture Person',
      'Board of Commissioners, fixture@example.test',
      'Board of Commissioners 919-555-0100',
      'Board of Commissioners, 123 Fixture Street',
    ]) {
      expect(GoverningBodyRowSchema.safeParse(body({ name })).success).toBe(false);
    }
    const page = {
      url: 'https://www.fixture-county.example.gov/contact/fixture@example.test',
      page_kind: 'site',
      role: 'contact',
    };
    expect(GoverningBodyRowSchema.safeParse(body({ pages: [page] })).success).toBe(false);
    expect(
      GoverningBodyRowSchema.safeParse(body({ members: [{ name: 'Fixture Person' }] })).success,
    ).toBe(false);
  });

  it('accepts unblocked CivicClerk, CivicWeb and Municode meeting links in governing body rows', () => {
    const clean = GoverningBodyRowSchema.parse(body());
    const meetings = { role: 'meetings', page_kind: 'site' };
    const allowed = [
      { ...meetings, url: 'https://fixture.municodemeetings.com/agenda' },
      { ...meetings, url: 'https://meetings.municode.com/fixture' },
      { ...meetings, url: 'https://fixture.civicweb.net/Portal' },
      { ...meetings, url: 'https://fixture.portal.civicclerk.com/event/1/files' },
    ];
    const saved = {
      ...clean,
      pages: [allowed[0], ...clean.pages, allowed[1], allowed[2], allowed[3]],
    };
    expect(StoredGoverningBodySchema.parse(saved)).toEqual(saved);
    expect(GoverningBodyRowSchema.safeParse(saved).success).toBe(true);
    expect(GoverningBodyEntrySchema.safeParse({ ...saved, state: 'CA' }).success).toBe(true);
  });

  it('still checks forbidden platforms, duplicate URLs and malformed stored pages', () => {
    const clean = GoverningBodyRowSchema.parse(body());
    const link = {
      url: 'https://meetings.municode.com/fixture',
      role: 'meetings',
      page_kind: 'site',
    };
    for (const extra of [
      [link, link],
      [{ ...link, page_kind: 'roster' }],
      [{ ...link, url: 'https://go.boarddocs.com/fixture' }],
      [{ ...link, url: 'http://meetings.municode.com/fixture' }],
      [{ ...link, unknown: true }],
    ]) {
      const saved = { ...clean, pages: [...clean.pages, ...extra] };
      expect(StoredGoverningBodySchema.safeParse(saved).success).toBe(false);
    }
  });

  it('refuses a page or site on a platform that is not crawled, and an http page', () => {
    const boarddocs = {
      url: 'https://go.boarddocs.com/zz/fixture/Board.nsf/Public',
      page_kind: 'site',
      role: 'meetings',
    };
    expect(GoverningBodyRowSchema.safeParse(body({ pages: [boarddocs] })).success).toBe(false);
    expect(
      GoverningBodyRowSchema.safeParse(body({ site: 'https://go.boarddocs.com/zz/fixture/' }))
        .success,
    ).toBe(false);
    const http = {
      url: 'http://www.fixture-county.example.gov/a',
      page_kind: 'site',
      role: 'home',
    };
    expect(GoverningBodyRowSchema.safeParse(body({ pages: [http] })).success).toBe(false);
  });

  it('watches a members page as a roster and every other page as a site page', () => {
    const valid = (page_kind: string, role: string) =>
      GoverningBodyRowSchema.safeParse(
        body({ pages: [{ url: 'https://www.fixture-county.example.gov/a', page_kind, role }] }),
      ).success;
    expect(valid('roster', 'members')).toBe(true);
    expect(valid('site', 'members')).toBe(false);
    expect(valid('roster', 'meetings')).toBe(false);
    expect(valid('site', 'compensation')).toBe(true);
  });

  it('refuses 13 pages, no page, a page listed twice and an office type listed twice', () => {
    const pages = (n: number) =>
      Array.from({ length: n }, (_, index) => ({
        url: `https://www.fixture-county.example.gov/meetings-${String(index)}`,
        page_kind: 'site',
        role: 'meetings',
      }));
    expect(GoverningBodyRowSchema.safeParse(body({ pages: pages(12) })).success).toBe(true);
    expect(GoverningBodyRowSchema.safeParse(body({ pages: pages(13) })).success).toBe(false);
    expect(GoverningBodyRowSchema.safeParse(body({ pages: [] })).success).toBe(false);
    const [first] = pages(1);
    expect(GoverningBodyRowSchema.safeParse(body({ pages: [first, first] })).success).toBe(false);
    expect(
      GoverningBodyRowSchema.safeParse(
        body({ office_type_ids: ['county-commission', 'county-commission'] }),
      ).success,
    ).toBe(false);
  });

  it('refuses a unit key that is not a Census unit', () => {
    expect(GoverningBodyRowSchema.safeParse(body({ unit_key: 'state:ZZ' })).success).toBe(false);
  });
});

describe('governing-bodies.yaml', () => {
  it('takes an entry with its state, and refuses one without and a unit listed twice', () => {
    const entry = { state: 'ZZ', ...body(), notes: 'Corrects the members page.' };
    expect(GoverningBodyEntrySchema.safeParse(entry).success).toBe(true);
    expect(GoverningBodyEntrySchema.safeParse(body()).success).toBe(false);
    expect(GoverningBodiesFileSchema.safeParse([entry, entry]).success).toBe(false);
  });

  it('reads as an empty list when absent, and the committed file is valid', async () => {
    expect(await loadGoverningBodies(await registryDir({}))).toEqual([]);
    await expect(loadGoverningBodies(crawlRegistriesDir())).resolves.toBeInstanceOf(Array);
  });

  it('is not read as a registry file of the entry schema, and reports its own problems', async () => {
    const dir = await registryDir({
      [GOVERNING_BODIES_FILE]: '- state: ZZ\n  unit_key: census:000101\n',
    });
    expect((await loadCrawlRegistries(dir)).entries).toEqual([]);
    expect((await bodiesError(dir)).problems.join('\n')).toMatch(/governing-bodies\.yaml/);
  });
});
