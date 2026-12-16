import { beforeAll, describe, expect, it } from 'vitest';
import type { OwnWordsSourcesEntry, RecordsBodyEntry } from '../lib/data-files-records.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  AG_HOME,
  ATTORNEY_GENERAL,
  CLERK,
  CLERK_CAMPAIGN,
  COMMISSIONER,
  COMMISSIONER_HOME,
  FORMER_SHERIFF,
  LEGISLATOR,
  LEGISLATOR_HOME,
  PRESIDENT,
  REPRESENTATIVE,
  SHERIFF,
  SHERIFF_HOME,
  TWO_SEATS,
  fixtureOwnWordsHolders,
  holderFacts,
  holderSite,
  publishHoldersFullBundle,
} from './__fixtures__/own-words/holders/zz-holders.ts';
import { readLabelQueue } from './label-queue.ts';
import { FakePageFetcher, fixtureInputs, testContext } from './own-words.fixtures.ts';
import type { PageRecord } from './own-words-pages.ts';
import type { PeopleFacts } from './own-words-people.ts';
import { OwnWordsReportSchema } from './own-words-report.ts';
import {
  OWN_WORDS_REPORT_FILE,
  OWN_WORDS_STAGE,
  TIER_RANK,
  loadOwnWordsOfficeLevels,
  outOfScopeEntries,
  pageTiers,
  runOwnWords,
  scopePeople,
} from './own-words.ts';
import type { OwnWordsHolders } from './own-words.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';

const NOW = '2026-12-14T15:00:00.000Z';

let bodies: readonly RecordsBodyEntry[];
let officeLevels: ReadonlyMap<string, string>;
let facts: PeopleFacts;
let holders: OwnWordsHolders;

beforeAll(async () => {
  bodies = (await fixtureInputs(false)).bodies;
  officeLevels = await loadOwnWordsOfficeLevels();
  facts = holderFacts();
  holders = fixtureOwnWordsHolders(facts, bodies, officeLevels);
});

function reviewedEntry(person: string, url: string): OwnWordsSourcesEntry {
  return { person, urls: [url], source_kind: 'campaign_site', reviewed_on: '2026-12-01' };
}

function peopleOf(scope: string, reviewed: readonly OwnWordsSourcesEntry[] = []) {
  return scopePeople(scope, {
    facts,
    holders,
    bodies,
    congressUrls: new Map(),
    openstatesLinks: new Map(),
    reviewed,
  });
}

function keysOf(scope: string, reviewed: readonly OwnWordsSourcesEntry[] = []): string[] {
  return peopleOf(scope, reviewed).map((person) => person.personKey);
}

describe('own-words scopes', () => {
  it("a sheriff with an official site is in his state's scope", () => {
    expect(holders.scopeOf(SHERIFF)).toBe('NC');
    expect(holders.tierOf(SHERIFF)).toBe('county');
    expect(holders.officeOf(SHERIFF)).toBe('nc-zz-county-sheriff');
    const sheriff = peopleOf('NC').find((person) => person.personKey === SHERIFF);
    expect(sheriff?.sources).toEqual([
      { url: SHERIFF_HOME, sourceKind: 'official_site', reviewed: false },
    ]);
    expect(sheriff?.officialDomains).toHaveLength(1);
    expect(keysOf('US')).not.toContain(SHERIFF);
  });

  it('a President is in US at the top tier, with the House members', () => {
    expect(holders.scopeOf(PRESIDENT)).toBe('US');
    expect(holders.tierOf(PRESIDENT)).toBe('congress');
    expect(keysOf('US')).toEqual([REPRESENTATIVE, PRESIDENT]);
    expect(keysOf('NC')).not.toContain(PRESIDENT);
  });

  it('a person with two current seats in two states is in one scope, the first by tier', () => {
    // A county commission seat (tier 3) in VA comes before a school board seat (tier 4) in NC.
    expect(holders.seats.get(TWO_SEATS)?.map((seat) => [seat.state, seat.tier])).toEqual([
      ['VA', 'county'],
      ['NC', 'local'],
    ]);
    expect(holders.scopeOf(TWO_SEATS)).toBe('VA');
    expect(holders.officeOf(TWO_SEATS)).toBe('va-zz-county-commission');
    const scopes = ['US', 'NC', 'VA'].filter((scope) => keysOf(scope).includes(TWO_SEATS));
    expect(scopes).toEqual(['VA']);
  });

  it('every other holder of the state is in its scope, each once', () => {
    expect(keysOf('NC')).toEqual([ATTORNEY_GENERAL, COMMISSIONER, SHERIFF, LEGISLATOR]);
    const all = ['US', 'NC', 'VA'].flatMap((scope) => keysOf(scope));
    expect(new Set(all).size).toBe(all.length);
  });

  it('a body member keeps its body and the state tier; a statewide officer is tier 1', () => {
    expect(holders.hasBodySeat(LEGISLATOR)).toBe(true);
    expect(holders.scopeOf(LEGISLATOR)).toBe('NC');
    expect(holders.tierOf(LEGISLATOR)).toBe('state');
    expect(holders.hasBodySeat(ATTORNEY_GENERAL)).toBe(false);
    expect(holders.tierOf(ATTORNEY_GENERAL)).toBe('statewide');
    expect(holders.tierOf(COMMISSIONER)).toBe('county');
  });

  it('a holder with no official site is covered only with a reviewed entry', () => {
    expect(holders.scopeOf(CLERK)).toBe('NC');
    expect(keysOf('NC')).not.toContain(CLERK);
    const entry = reviewedEntry(CLERK, CLERK_CAMPAIGN);
    const clerk = peopleOf('NC', [entry]).find((person) => person.personKey === CLERK);
    expect(clerk?.sources).toEqual([
      { url: CLERK_CAMPAIGN, sourceKind: 'campaign_site', reviewed: true },
    ]);
    expect(clerk?.officialDomains).toEqual([]);
    expect(outOfScopeEntries([entry], holders)).toBe(0);
    expect(outOfScopeEntries([entry, reviewedEntry('local:nobody', CLERK_CAMPAIGN)], holders)).toBe(
      1,
    );
  });

  it('a former holder is in no scope', () => {
    expect(holders.scopeOf(FORMER_SHERIFF)).toBeNull();
    expect(holders.tierOf(FORMER_SHERIFF)).toBeNull();
    expect(['US', 'NC', 'VA'].flatMap((scope) => keysOf(scope))).not.toContain(FORMER_SHERIFF);
  });
});

describe('the tier order', () => {
  it('TIER_RANK runs top down', () => {
    expect(TIER_RANK).toEqual({ congress: 0, statewide: 1, state: 2, county: 3, local: 4 });
  });

  it("a county holder's page ranks after a legislator's, and a shared page takes the top tier", () => {
    const record = (url: string, personKey: string): [string, PageRecord] => [
      `${url}|${personKey}`,
      {
        url,
        personKey,
        sourceKind: 'official_site',
        etag: null,
        lastModified: null,
        textSha256: null,
        pageDate: null,
        checkedAt: NOW,
        quotes: [],
      },
    ];
    const shared = 'https://shared.example.test/';
    const tiers = pageTiers(
      new Map([
        record(COMMISSIONER_HOME, COMMISSIONER),
        record(LEGISLATOR_HOME, LEGISLATOR),
        record(AG_HOME, ATTORNEY_GENERAL),
        record(shared, COMMISSIONER),
        record(shared, ATTORNEY_GENERAL),
        record('https://nobody.example.test/', 'filing:ZZ|fec|2026-11-03|x|Nobody'),
      ]),
      holders,
    );
    expect([...tiers].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))).toEqual([
      [AG_HOME, 1],
      [shared, 1],
      [LEGISLATOR_HOME, 2],
      [COMMISSIONER_HOME, 3],
    ]);
  });
});

async function runScope(
  bucket: DataBucket,
  scope: string,
  reviewed: readonly OwnWordsSourcesEntry[] = [],
) {
  const { log } = captureLogger();
  const fetcher = new FakePageFetcher(bucket, holderSite());
  const ctx = testContext({ bucket, fetcher, now: NOW, log });
  const inputs = await fixtureInputs(false);
  await runOwnWords(ctx, scope, { ...inputs, reviewed, officeLevels });
  const bytes = await bucket.getBytes(
    bucketKeys.stageOut(OWN_WORDS_STAGE, scope, OWN_WORDS_REPORT_FILE),
  );
  if (bytes === null) throw new Error('no report');
  return {
    fetcher,
    report: OwnWordsReportSchema.parse(JSON.parse(Buffer.from(bytes).toString('utf8'))),
    text: Buffer.from(bytes).toString('utf8'),
  };
}

describe('the run over every holder', () => {
  it("the run report counts the scope's people by tier", async () => {
    const bucket = createMemoryBucket();
    await publishHoldersFullBundle(bucket);
    const { report, text } = await runScope(bucket, 'NC');
    expect(report.people).toBe(4);
    expect(report.tiers).toEqual({
      congress: { people: 0, without_words: 0 },
      statewide: { people: 1, without_words: 1 },
      state: { people: 1, without_words: 1 },
      county: { people: 2, without_words: 2 },
      local: { people: 0, without_words: 0 },
      none: { people: 0, without_words: 0 },
    });
    expect(text).toMatch(/^\{\n {2}"scope": "NC",\n {2}"people": 4,\n {2}"tiers": \{/);
    expect(report.without_words.map((entry) => [entry.person_key, entry.office_key])).toEqual([
      [ATTORNEY_GENERAL, 'nc-attorney-general'],
      [COMMISSIONER, 'nc-zz-county-commission'],
      [SHERIFF, 'nc-zz-county-sheriff'],
      [LEGISLATOR, 'nc-house-district-11'],
    ]);

    const us = (await runScope(bucket, 'US')).report;
    expect(us.people).toBe(2);
    expect(us.tiers.congress).toEqual({ people: 2, without_words: 2 });
  });

  it('a reviewed entry brings a holder with no site in, and is not out of scope', async () => {
    const bucket = createMemoryBucket();
    await publishHoldersFullBundle(bucket);
    const { report } = await runScope(bucket, 'NC', [reviewedEntry(CLERK, CLERK_CAMPAIGN)]);
    expect(report.people).toBe(5);
    expect(report.tiers.county).toEqual({ people: 3, without_words: 3 });
    expect(report.sources.reviewed).toBe(1);
    expect(report.sources.out_of_scope).toBe(0);
    expect(report.without_words.find((entry) => entry.person_key === CLERK)).toEqual({
      person_key: CLERK,
      name: 'Fixture Clerk',
      office_key: 'nc-zz-county-clerk',
      official_site: false,
      reviewed: true,
    });
  });

  it('the widened holders are fetched and queued, and the entries name no person', async () => {
    const bucket = createMemoryBucket();
    await publishHoldersFullBundle(bucket);
    const { fetcher } = await runScope(bucket, 'NC');
    const urls = fetcher.requests.map((req) => req.url);
    expect(urls).toEqual(
      expect.arrayContaining([AG_HOME, COMMISSIONER_HOME, SHERIFF_HOME, LEGISLATOR_HOME]),
    );
    const queue = await readLabelQueue(bucket);
    expect(queue.map((entry) => entry.page_url)).toEqual(
      expect.arrayContaining([AG_HOME, COMMISSIONER_HOME, SHERIFF_HOME, LEGISLATOR_HOME]),
    );
    for (const entry of queue) {
      expect(entry.kind).toBe('own_words');
      expect(entry.body).toBeNull();
      const serialised = JSON.stringify(entry);
      for (const marker of [ATTORNEY_GENERAL, COMMISSIONER, SHERIFF, 'county', 'Fixture']) {
        expect(serialised).not.toContain(marker);
      }
    }
  });
});
