// Every source module declares the outside sources it reads as `SOURCE_IDS`, and every declared id,
// and every snapshot source, has an entry in data/sources.yaml (D-331 rule 5).
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  isReadSource,
  loadSnapshotSources,
  loadSources,
  sourceHostRules,
  sourceHosts,
} from './data-files.ts';
import { RECORD_HOST_CLASSES, isForbiddenHost } from './fetch/hosts.ts';
import { repoRoot } from './paths.ts';

const DECLARATION = /export\s+const\s+SOURCE_IDS\s*=\s*\[([^\]]*)\]\s*as\s+const/g;
const ID = /['"]([^'"]+)['"]/g;

async function moduleFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await moduleFiles(path)));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      files.push(path);
    }
  }
  return files;
}

/** Every id the source modules under `dirs` declare in `SOURCE_IDS`. */
async function declaredIds(dirs: readonly string[]): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const dir of dirs) {
    for (const file of await moduleFiles(dir)) {
      const source = await readFile(file, 'utf8');
      for (const declaration of source.matchAll(DECLARATION)) {
        for (const id of (declaration[1] ?? '').matchAll(ID)) {
          ids.add(id[1] ?? '');
        }
      }
    }
  }
  return ids;
}

/** The ids of `dirs` and of the snapshot register that have no data/sources.yaml entry, sorted. */
async function unregistered(dirs: readonly string[]): Promise<string[]> {
  const registered = new Set((await loadSources()).map((entry) => entry.id));
  const wanted = await declaredIds(dirs);
  for (const entry of await loadSnapshotSources()) {
    wanted.add(entry.source);
  }
  return [...wanted].filter((id) => !registered.has(id)).sort();
}

const SOURCE_DIRS = [
  join(repoRoot(), 'pipeline', 'sources'),
  join(repoRoot(), 'pipeline', 'crawlers'),
];

let temp: string | null = null;

afterEach(async () => {
  if (temp !== null) {
    await rm(temp, { recursive: true, force: true });
    temp = null;
  }
});

describe('the source register', () => {
  it('every adapter has a terms entry', async () => {
    expect(await unregistered(SOURCE_DIRS)).toEqual([]);
  });

  it('a declared id with no entry fails', async () => {
    temp = await mkdtemp(join(tmpdir(), 'sources-registered-'));
    await mkdir(join(temp, 'nested'));
    await writeFile(
      join(temp, 'nested', 'fixture-source.ts'),
      "export const SOURCE_IDS = ['nowhere', 'nc-sbe'] as const;\n",
    );
    await writeFile(
      join(temp, 'ignored.test.ts'),
      "export const SOURCE_IDS = ['test-only'] as const;\n",
    );
    expect(await unregistered([temp])).toEqual(['nowhere']);
  });
});

/** The disclosure and ethics sources (D-942 O-M, D-945): id, fetch class, cadence and state. */
const DOCUMENT_SOURCES = [
  { id: 'house-fd', fetchClass: 'dataset', cadence: 'on_publication', state: 'US' },
  { id: 'house-ethics', fetchClass: 'crawl', cadence: 'daily', state: 'US' },
  { id: 'senate-ethics', fetchClass: 'crawl', cadence: 'daily', state: 'US' },
  { id: 'wa-pdc-f1', fetchClass: 'api', cadence: 'daily', state: 'WA' },
  { id: 'wa-pdc-enforcement', fetchClass: 'api', cadence: 'daily', state: 'WA' },
  { id: 'wa-pdc-enforcement-attachments', fetchClass: 'api', cadence: 'daily', state: 'WA' },
] as const;

describe('the disclosure and ethics sources', () => {
  it('each is registered with its class, cadence, terms and a schedule', async () => {
    const sources = await loadSources();
    for (const want of DOCUMENT_SOURCES) {
      const entry = sources.find((candidate) => candidate.id === want.id);
      expect(entry, want.id).toBeDefined();
      if (entry === undefined) {
        continue;
      }
      expect(entry.kind, want.id).toBe('dataset');
      expect(isReadSource(entry), want.id).toBe(true);
      expect(entry.fetch_class, want.id).toBe(want.fetchClass);
      expect(entry.cadence, want.id).toBe(want.cadence);
      expect(entry.state, want.id).toBe(want.state);
      expect(entry.schedule, want.id).toBeDefined();
      expect(entry.terms_url, want.id).not.toBeNull();
      expect(entry.terms_read_on, want.id).not.toBeNull();
      expect(entry.robots_checked_on, want.id).not.toBeNull();
      expect(entry.attribution, want.id).not.toBeNull();
      expect(entry.credit, want.id).toBeUndefined();
      expect(new URL(entry.url).protocol, want.id).toBe('https:');
      // A host the records host table lists carries the entry's class.
      for (const host of sourceHosts(entry)) {
        const listed = RECORD_HOST_CLASSES[host];
        if (listed !== undefined) {
          expect(listed, `${want.id} ${host}`).toBe(want.fetchClass);
        }
      }
    }
  });

  it('the House index is read on publication, and its fields are the XML element paths', async () => {
    const sources = await loadSources();
    const house = sources.find((entry) => entry.id === 'house-fd');
    expect(house?.publication?.every_days).toBe(1);
    expect(house?.url_template).toBe(
      'https://disclosures-clerk.house.gov/public_disc/financial-pdfs/{yyyy}FD.zip',
    );
    expect(house?.fields?.map((path) => path.split('/').pop())).toEqual([
      'Prefix',
      'Last',
      'First',
      'Suffix',
      'FilingType',
      'StateDst',
      'Year',
      'FilingDate',
      'DocID',
    ]);
    expect(house === undefined ? [] : sourceHosts(house)).toEqual(['disclosures-clerk.house.gov']);
  });

  it('the documents a reader links are on the hosts of their publisher', async () => {
    const sources = await loadSources();
    const hostsOf = (id: string): readonly string[] => {
      const entry = sources.find((candidate) => candidate.id === id);
      return entry === undefined ? [] : sourceHosts(entry);
    };
    expect(hostsOf('house-ethics')).toEqual(['ethics.house.gov', 'conduct.house.gov']);
    expect(hostsOf('senate-ethics')).toEqual(['www.ethics.senate.gov']);
    expect(hostsOf('wa-pdc-f1')).toContain('my.pdc.wa.gov');
    expect(hostsOf('wa-pdc-enforcement')).toContain('www.pdc.wa.gov');
    expect(hostsOf('wa-pdc-enforcement-attachments')).toContain(
      'wapdc-document-images-prod.s3.us-west-2.amazonaws.com',
    );
  });

  it('no Washington reader requests a column that holds contact details, contents or amounts', async () => {
    const sources = await loadSources();
    const never = [
      'json',
      'certification_name',
      'certification_email',
      'certification_phone',
      'complainant',
      'description',
      'penalties',
      'total_penalties',
      'total_paid',
      'balance_due',
      'document_data',
    ];
    for (const id of ['wa-pdc-f1', 'wa-pdc-enforcement', 'wa-pdc-enforcement-attachments']) {
      const fields = sources.find((entry) => entry.id === id)?.fields ?? [];
      expect(fields.length, id).toBeGreaterThan(0);
      expect(
        fields.filter((field) => never.includes(field)),
        id,
      ).toEqual([]);
    }
  });

  it('the Senate eFD search is forbidden and never read', async () => {
    const sources = await loadSources();
    const efd = sources.find((entry) => entry.id === 'senate-efd');
    expect(efd?.forbidden).toBe(true);
    expect(efd === undefined ? true : isReadSource(efd)).toBe(false);
    expect(efd?.fields).toBeUndefined();
    expect(efd === undefined ? [] : sourceHosts(efd)).toContain('efdsearch.senate.gov');
  });
});

/** Washington's lobbying datasets (D-942 O-P, D-945) and the report link column each lists. */
const WA_LOBBYING_SOURCES = [
  { id: 'wa-pdc-lobby-employers', dataset: 'biux-xiwe', reportLink: 'url' },
  { id: 'wa-pdc-lobby-sources', dataset: '9nnw-c693', reportLink: 'url' },
  { id: 'wa-pdc-lobby-l7', dataset: 'ef7g-tyg8', reportLink: 'pdc_report_url' },
] as const;

describe("Washington's lobbying datasets", () => {
  it('each is registered as a daily api source with its terms and verified fields', async () => {
    const sources = await loadSources();
    for (const want of WA_LOBBYING_SOURCES) {
      const entry = sources.find((candidate) => candidate.id === want.id);
      expect(entry, want.id).toBeDefined();
      if (entry === undefined) {
        continue;
      }
      expect(entry.kind, want.id).toBe('dataset');
      expect(isReadSource(entry), want.id).toBe(true);
      expect(entry.url, want.id).toBe(`https://data.wa.gov/resource/${want.dataset}.json`);
      expect(entry.fetch_class, want.id).toBe('api');
      expect(entry.cadence, want.id).toBe('daily');
      expect(entry.schedule, want.id).toBeDefined();
      expect(entry.state, want.id).toBe('WA');
      expect(entry.terms_url, want.id).not.toBeNull();
      expect(new URL(entry.terms_url ?? 'http://none').protocol, want.id).toBe('https:');
      expect(entry.terms_read_on, want.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.robots_checked_on, want.id).not.toBeNull();
      expect(entry.licence_spdx, want.id).toBe('LicenseRef-WA-PDC-terms');
      expect(entry.attribution, want.id).toBe('Washington State Public Disclosure Commission');
      expect(entry.basis, want.id).toContain('may not be used for commercial purposes');
      expect(entry.fields?.length ?? 0, want.id).toBeGreaterThan(0);
      expect(entry.fields, want.id).toContain(want.reportLink);
      expect(entry.fields?.at(0), want.id).toBe('id');
      expect(sourceHosts(entry), want.id).toEqual(['data.wa.gov']);
    }
  });

  it('the L7 entry lists the filer columns its reader drops, so a column change is caught', async () => {
    const sources = await loadSources();
    const l7 = sources.find((entry) => entry.id === 'wa-pdc-lobby-l7');
    expect(l7?.fields).toEqual([
      'id',
      'report_number',
      'amended_by',
      'amends',
      'receipt_date',
      'firm_id',
      'client_id',
      'lobbyist_type',
      'lobbyist_name',
      'lobbyist_address',
      'lobbyist_city',
      'lobbyist_state',
      'lobbyist_postcode',
      'employee_name',
      'lobbyist_employment_compensation',
      'lobbyist_employment_description',
      'public_employment_description',
      'user_data',
      'pdc_report_url',
    ]);
    for (const dropped of ['lobbyist_name', 'lobbyist_address', 'lobbyist_postcode', 'user_data']) {
      expect(l7?.notes ?? '', dropped).toMatch(
        new RegExp(`Dropped at parse: [^.]*\\b${dropped}\\b`),
      );
    }
  });
});

/** The local vote sources and the platforms that are never read (12b 1.8). */
const LOCAL_VOTE_SOURCES = [
  { id: 'socrata-vote-catalog', kind: 'dataset', fetchClass: 'api', cadence: 'monthly' },
  { id: 'minutes-sites', kind: 'crawl_host', fetchClass: 'crawl', cadence: 'daily' },
] as const;

const FORBIDDEN_PLATFORM_SOURCES = [
  { id: 'boarddocs', hosts: ['go.boarddocs.com', 'boarddocs.com'] },
  { id: 'civicclerk-portal', hosts: ['www.civicclerk.com', 'portal.civicclerk.com'] },
] as const;

/** The meeting platforms beyond Legistar whose terms allow reading, with a client host each serves. */
const MEETING_PLATFORM_SOURCES = [
  { id: 'primegov', fetchClass: 'api', clientHost: 'okc.primegov.com' },
  { id: 'escribe', fetchClass: 'crawl', clientHost: 'pub-arcata.escribemeetings.com' },
  { id: 'granicus-peak', fetchClass: 'crawl', clientHost: 'chanhassen.granicus.com' },
] as const;

describe('the local vote sources', () => {
  it('each is registered and read, with its class, cadence and a schedule', async () => {
    const sources = await loadSources();
    for (const want of LOCAL_VOTE_SOURCES) {
      const entry = sources.find((candidate) => candidate.id === want.id);
      expect(entry, want.id).toBeDefined();
      if (entry === undefined) {
        continue;
      }
      expect(entry.kind, want.id).toBe(want.kind);
      expect(isReadSource(entry), want.id).toBe(true);
      expect(entry.fetch_class, want.id).toBe(want.fetchClass);
      expect(entry.cadence, want.id).toBe(want.cadence);
      expect(entry.schedule, want.id).toBeDefined();
      expect(new URL(entry.url).protocol, want.id).toBe('https:');
    }
  });

  it('the catalog is read from api.us.socrata.com with its terms and robots reading', async () => {
    const sources = await loadSources();
    const catalog = sources.find((entry) => entry.id === 'socrata-vote-catalog');
    expect(catalog?.url).toBe('https://api.us.socrata.com/api/catalog/v1');
    expect(catalog === undefined ? [] : sourceHosts(catalog)).toEqual(['api.us.socrata.com']);
    expect(RECORD_HOST_CLASSES['api.us.socrata.com']).toBe('api');
    expect(catalog?.terms_url).not.toBeNull();
    expect(catalog?.terms_read_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(catalog?.robots_checked_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(catalog?.attribution).not.toBeNull();
    // It finds sets and shows none of its own data.
    expect(catalog?.credit).toBe(false);
    // The ward and district searches keep their own row on the same host.
    const wards = sources.find((entry) => entry.id === 'socrata-catalog');
    expect(wards === undefined ? [] : sourceHosts(wards)).toEqual(['api.us.socrata.com']);
  });

  it('the minutes sites read each host under its own robots and terms', async () => {
    const sources = await loadSources();
    const minutes = sources.find((entry) => entry.id === 'minutes-sites');
    expect(minutes?.basis).toContain('pipeline-state/records/minutes-index/');
    expect(minutes?.notes ?? '').toMatch(
      /^URL pattern: per unit, from the unit's validated website/,
    );
    expect(minutes?.hosts).toBeUndefined();
  });

  it('BoardDocs and the CivicClerk portals stay forbidden while CivicWeb and Municode Meetings are unblocked', async () => {
    const sources = await loadSources();
    const rules = sourceHostRules(sources);
    for (const want of FORBIDDEN_PLATFORM_SOURCES) {
      const entry = sources.find((candidate) => candidate.id === want.id);
      expect(entry?.forbidden, want.id).toBe(true);
      expect(entry === undefined ? true : isReadSource(entry), want.id).toBe(false);
      expect(entry?.fields, want.id).toBeUndefined();
      expect(entry?.schedule, want.id).toBeUndefined();
      expect(entry?.robots_checked_on, want.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry?.basis, want.id).toMatch(/^Never fetched\./);
      expect(entry === undefined ? [] : sourceHosts(entry), want.id).toEqual(want.hosts);
      for (const host of want.hosts) {
        expect(rules.forbiddenHosts, host).toContain(host);
      }
    }
    for (const unblockedId of ['civicweb', 'municode-meetings']) {
      const entry = sources.find((candidate) => candidate.id === unblockedId);
      expect(entry?.forbidden, unblockedId).toBe(false);
    }
  });

  it('the CivicClerk API tenants keep their own entry, which no forbidden host covers', async () => {
    const sources = await loadSources();
    const civic = sources.find((entry) => entry.id === 'civicclerk-votes');
    expect(civic?.forbidden).toBe(false);
    expect(civic === undefined ? false : isReadSource(civic)).toBe(true);
    const forbidden = sourceHostRules(sources).forbiddenHosts;
    for (const host of civic === undefined ? [] : sourceHosts(civic)) {
      expect(
        forbidden.filter((listed) => host === listed || host.endsWith(`.${listed}`)),
        host,
      ).toEqual([]);
    }
  });
});

describe('the meeting platforms beyond Legistar', () => {
  it('PrimeGov, eScribe and Granicus Peak are registered and read, with their terms and robots reading', async () => {
    const sources = await loadSources();
    for (const want of MEETING_PLATFORM_SOURCES) {
      const entry = sources.find((candidate) => candidate.id === want.id);
      expect(entry, want.id).toBeDefined();
      if (entry === undefined) {
        continue;
      }
      expect(entry.kind, want.id).toBe('dataset');
      expect(entry.forbidden, want.id).toBe(false);
      expect(isReadSource(entry), want.id).toBe(true);
      expect(entry.fetch_class, want.id).toBe(want.fetchClass);
      expect(entry.cadence, want.id).toBe('daily');
      expect(entry.schedule, want.id).toBeDefined();
      expect(entry.terms_url, want.id).not.toBeNull();
      expect(entry.terms_read_on, want.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.robots_checked_on, want.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.attribution, want.id).not.toBeNull();
      // No screen shows their records yet, so they are not credits.
      expect(entry.credit, want.id).toBe(false);
      expect(new URL(entry.url).hostname, want.id).toBe(want.clientHost);
      expect(entry.notes ?? '', want.id).toMatch(/^URL pattern: per client, https:\/\//);
    }
  });

  it('no forbidden host covers a client host of an allowed platform', async () => {
    const sources = await loadSources();
    const rules = sourceHostRules(sources);
    for (const want of MEETING_PLATFORM_SOURCES) {
      expect(isForbiddenHost(want.clientHost, rules), want.clientHost).toBe(false);
    }
  });

  it('CivicWeb and Municode Meetings client hosts are unblocked alongside the Municode library', async () => {
    const sources = await loadSources();
    const rules = sourceHostRules(sources);
    for (const host of [
      'tuscolacounty.civicweb.net',
      'sheboygan-wi.municodemeetings.com',
      'norman-ok.municodemeetings.com',
      'meetings.municode.com',
      'library.municode.com',
    ]) {
      expect(isForbiddenHost(host, rules), host).toBe(false);
    }
    const library = sources.find((entry) => entry.id === 'us-library-municode-com');
    expect(library?.forbidden).toBe(false);
  });
});

describe('the donor category sources', () => {
  it('each new source is registered with its terms, robots date and a publication cadence', async () => {
    const sources = await loadSources();
    for (const id of [
      'census-naics-2022',
      'census-naics-index-2022',
      'fec-committee-types',
      'fec-transaction-types',
    ]) {
      const entry = sources.find((candidate) => candidate.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.kind, id).toBe('dataset');
      expect(entry?.fetch_class, id).toBe('dataset');
      expect(entry?.cadence, id).toBe('on_publication');
      expect(entry?.publication?.every_days, id).toBeGreaterThan(0);
      expect(entry?.terms_url, id).toMatch(/^https:\/\//);
      expect(entry?.terms_read_on, id).not.toBeNull();
      expect(entry?.robots_checked_on, id).not.toBeNull();
      expect(entry !== undefined && isReadSource(entry), id).toBe(true);
    }
  });

  it('the FEC files the categories read carry the daily and on-publication cadences', async () => {
    const sources = await loadSources();
    const cadence = (id: string) => sources.find((entry) => entry.id === id)?.cadence;
    expect(cadence('fec-indiv')).toBe('on_publication');
    expect(sources.find((entry) => entry.id === 'fec-indiv')?.publication?.every_days).toBe(7);
    expect(cadence('fec-raw')).toBe('daily');
    expect(cadence('fec-rss')).toBe('daily');
  });

  it('keeps Georgia GMA and Nebraska LONM open for civic collection while keeping private databases forbidden', async () => {
    const sources = await loadSources();
    const rules = sourceHostRules(sources);
    for (const [id, hosts] of [
      ['ga-gma-cities', ['www.gacities.com', 'gacities.com', 'gmanet.com', 'www.gmanet.com']],
      ['ne-lonm-municipal-websites', ['www.lonm.org', 'lonm.org']],
    ] as const) {
      const entry = sources.find((candidate) => candidate.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.forbidden, id).toBe(false);
      expect(entry !== undefined && isReadSource(entry), id).toBe(true);
      for (const host of hosts) {
        expect(isForbiddenHost(host, rules), `${id} ${host}`).toBe(false);
      }
    }

    for (const id of [
      'ballotpedia',
      'ballotready',
      'cicero',
      'legiscan',
      'littlesis',
      'track-aipac',
      'ncsl',
      'csg',
    ]) {
      const entry = sources.find((candidate) => candidate.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.forbidden, id).toBe(true);
    }

    for (const id of [
      'ga-swga-rc-regional-directory',
      'ga-cancelled-election-notices',
      'ga-carroll-unopposed-2025',
    ]) {
      const entry = sources.find((candidate) => candidate.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.forbidden, id).toBe(false);
      expect(entry !== undefined && isReadSource(entry), id).toBe(true);
    }
  });
});
