import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { loadSources, sourceHostRules } from '../lib/data-files.ts';
import { createFetcher } from '../lib/fetch/fetcher.ts';
import { isForbiddenHost } from '../lib/fetch/hosts.ts';
import {
  FakeTransport,
  TestClock,
  quietLogger,
  removeStateDirs,
  tempStateDir,
} from '../lib/fetch/test-fakes.ts';
import { userAgent } from '../lib/fetch/user-agent.ts';
import { repoRoot } from '../lib/paths.ts';
import { groundCited } from '../templates/ground.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  AOC_DIRECTORIES,
  combineJudges,
  directoriesFor,
  parseDirectoryPage,
  readAocDirectories,
} from './aoc-rosters.ts';
import type { AocDirectory, AocPageResult } from './aoc-rosters.ts';
import {
  bulkFileUrl,
  currentJudges,
  judgeHolderRows,
  parseCourts,
  parsePeople,
  parsePositions,
  placeJudges,
} from './courtlistener.ts';
import type { JudgeRecord, JudicialOffice } from './courtlistener.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'judges');
const TODAY = '2026-12-14';
const CHECKED_AT = '2026-12-14T15:00:00.000Z';
const POSITIONS_URL = bulkFileUrl('people-db-positions', '2026-09-30');

function directory(key: string): AocDirectory {
  const found = AOC_DIRECTORIES.find((dir) => dir.key === key);
  if (found === undefined) {
    throw new Error(`no directory ${key}`);
  }
  return found;
}

const SUPREME = directory('ca-supreme-court');
const FIRST_DISTRICT = directory('ca-court-of-appeal-1');

async function saved(rel: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(FIXTURES, rel))).bytes).toString('utf8');
}

let supremeHtml: string;
let firstHtml: string;
let courtListener: readonly JudgeRecord[];

beforeAll(async () => {
  supremeHtml = await saved('aoc/ca-supreme.html');
  firstHtml = await saved('aoc/ca-1dca.html');
  courtListener = currentJudges({
    tables: {
      courts: parseCourts(await saved('courtlistener/courts.csv')),
      people: parsePeople(await saved('courtlistener/people-db-people.csv')),
      positions: parsePositions(await saved('courtlistener/people-db-positions.csv')),
    },
    states: new Set(['CA']),
    today: TODAY,
    sourceUrl: POSITIONS_URL,
  }).judges;
});

/** Contact details of any form: an email address, a phone number, a street address. */
const CONTACT = /@|\(\d{3}\)|\d{3}-\d{4}|\bStreet\b|\bAvenue\b|\bRoom\b|mailto|tel:/;

describe('the directories', () => {
  it('lists verified https pages, each covering CourtListener courts', () => {
    expect(AOC_DIRECTORIES.map((dir) => dir.key)).toEqual([
      'ca-supreme-court',
      'ca-court-of-appeal-1',
      'ca-court-of-appeal-2',
      'ca-court-of-appeal-3',
      'ca-court-of-appeal-4',
      'ca-court-of-appeal-5',
      'ca-court-of-appeal-6',
    ]);
    for (const dir of AOC_DIRECTORIES) {
      expect(new URL(dir.url).protocol).toBe('https:');
      expect(dir.courtListenerCourts.length).toBeGreaterThan(0);
    }
    expect(directory('ca-court-of-appeal-6')).toMatchObject({
      url: 'https://appellate.courts.ca.gov/district-courts/6dca/justices',
      court: 'Court of Appeal, Sixth Appellate District',
      courtListenerCourts: ['calctapp6d'],
    });
  });

  it('scopes by state', () => {
    expect(directoriesFor(new Set(['NY']))).toEqual([]);
    expect(directoriesFor(new Set(['CA']))).toHaveLength(7);
    expect(directoriesFor('all')).toHaveLength(7);
  });
});

describe('the supreme court page', () => {
  it('reads each sitting justice from the submenu, with the title and member page', () => {
    const { judges, counts } = parseDirectoryPage(supremeHtml, SUPREME);
    expect(judges.map((j) => [j.role, j.name])).toEqual([
      ['Chief Justice', 'Patricia Guerrero'],
      ['Associate Justice', 'Carol A. Corrigan'],
      ['Associate Justice', 'Goodwin H. Liu'],
      ['Associate Justice', 'Leondra R. Kruger'],
      ['Associate Justice', 'Joshua P. Groban'],
      ['Associate Justice', 'Kelli Evans'],
    ]);
    expect(judges[2]).toEqual({
      source: 'aoc',
      courtRef: 'ca-supreme-court',
      personRef: '/about-court/justices-court/associate-justice-goodwin-h-liu',
      state: 'CA',
      court: 'Supreme Court of California',
      officeTypeId: 'state-appellate-judge',
      name: 'Goodwin H. Liu',
      first: 'Goodwin',
      middle: 'H.',
      last: 'Liu',
      suffix: null,
      role: 'Associate Justice',
      seatLabel: null,
      since: null,
      sinceYear: null,
      termEnd: null,
      seatedBy: null,
      memberUrl:
        'https://supreme.courts.ca.gov/about-court/justices-court/associate-justice-goodwin-h-liu',
      sourceUrl: 'https://supreme.courts.ca.gov/about-court/justices-court',
      quote: 'Associate Justice Goodwin H. Liu',
    });
    expect(counts).toEqual({ not_sitting: 0, unreadable: 0 });
  });

  it('never reads a contact detail, a mail link or a phone link (D-084)', () => {
    const { judges } = parseDirectoryPage(supremeHtml, SUPREME);
    expect(JSON.stringify(judges)).not.toMatch(CONTACT);
    expect(judges.some((j) => j.name.includes('Example'))).toBe(false);
  });
});

describe('the appellate district page', () => {
  it('reads every sitting justice with division, title and stated year', () => {
    const { judges, counts } = parseDirectoryPage(firstHtml, FIRST_DISTRICT);
    expect(judges).toHaveLength(19);
    expect(judges[0]).toMatchObject({
      name: 'Jim Humes',
      first: 'Jim',
      last: 'Humes',
      role: 'Administrative Presiding Justice',
      seatLabel: 'Division One',
      since: null,
      sinceYear: 2012,
      memberUrl: 'https://appellate.courts.ca.gov/district-courts/1dca/bio/jim-humes',
      quote: 'Jim Humes Administrative Presiding Justice Since 2012',
      court: 'Court of Appeal, First Appellate District',
    });
    expect(
      Object.fromEntries(
        ['Division One', 'Division Two', 'Division Three', 'Division Four', 'Division Five'].map(
          (label) => [label, judges.filter((j) => j.seatLabel === label).length],
        ),
      ),
    ).toEqual({
      'Division One': 4,
      'Division Two': 3,
      'Division Three': 4,
      'Division Four': 3,
      'Division Five': 4,
    });
    // The assigned and the former justice are left out.
    expect(counts).toEqual({ not_sitting: 2, unreadable: 0 });
    expect(judges.map((j) => j.name)).not.toContain('Fixture Former');
    expect(judges.map((j) => j.name)).not.toContain('Fixture Assigned');
  });

  it('keeps the name and year of a card that carries contact details, and nothing else (D-084)', () => {
    const { judges } = parseDirectoryPage(firstHtml, FIRST_DISTRICT);
    const card = judges.find((j) => j.name === 'Fixture Contact');
    expect(card).toMatchObject({
      sinceYear: 2026,
      quote: 'Fixture Contact Associate Justice Since 2026',
    });
    expect(JSON.stringify(judges)).not.toMatch(CONTACT);
  });

  it('counts a card whose name is not a person’s name', () => {
    const html =
      '<h2>Current Justices</h2><div class="section__header"><h3>Division One</h3></div>' +
      '<div class="profile-card"><a href="/x"><h4 class="profile-card__name">Call (555) 010-0102</h4>' +
      '<div class="profile-card__title">Associate Justice</div></a></div>';
    const { judges, counts } = parseDirectoryPage(html, FIRST_DISTRICT);
    expect(judges).toEqual([]);
    expect(counts.unreadable).toBe(1);
  });

  it('drops a member link to another host', () => {
    const html =
      '<h2>Current Justices</h2><div class="profile-card"><a href="https://elsewhere.example/bio">' +
      '<h4 class="profile-card__name">Zz Fixture</h4><div class="profile-card__title">Associate Justice</div></a></div>';
    expect(parseDirectoryPage(html, FIRST_DISTRICT).judges[0]?.memberUrl).toBeNull();
  });
});

describe('reading the directories', () => {
  it('fetches each page of the states in scope and records how each fared', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, (req) => {
      if (req.url === SUPREME.url) {
        return { body: supremeHtml, contentType: 'text/html; charset=UTF-8' };
      }
      if (req.url === FIRST_DISTRICT.url) {
        return { kind: 'challenge', status: 403 };
      }
      if (req.url === directory('ca-court-of-appeal-2').url) {
        return { kind: 'disallowed', reason: 'daily_cap' };
      }
      if (req.url === directory('ca-court-of-appeal-3').url) {
        return { body: '<html><body><p>Moved</p></body></html>', contentType: 'text/html' };
      }
      if (req.url === directory('ca-court-of-appeal-4').url) {
        return { kind: 'disallowed', reason: 'local_only' };
      }
      return undefined;
    });
    const ctx = s09Context(bucket, fetcher);
    const { judges, pages } = await readAocDirectories(ctx, new Set(['CA']));
    expect(judges).toHaveLength(6);
    expect(pages.map((page) => [page.key, page.status, page.reason, page.judges])).toEqual([
      ['ca-supreme-court', 'read', null, 6],
      ['ca-court-of-appeal-1', 'challenged', null, 0],
      ['ca-court-of-appeal-2', 'deferred', 'daily_cap', 0],
      ['ca-court-of-appeal-3', 'empty', null, 0],
      ['ca-court-of-appeal-4', 'challenged', 'local_only', 0],
      ['ca-court-of-appeal-5', 'failed', 'http_status', 0],
      ['ca-court-of-appeal-6', 'failed', 'http_status', 0],
    ]);
    expect(fetcher.requests.every((r) => r.req.class === 'crawl' && r.req.state === 'CA')).toBe(
      true,
    );
  });

  it('makes no request for a state with no directory', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => undefined);
    const result = await readAocDirectories(s09Context(bucket, fetcher), new Set(['NY']));
    expect(result).toEqual({ judges: [], pages: [] });
    expect(fetcher.requests).toEqual([]);
  });
});

describe('the cross-check with CourtListener', () => {
  const read = (keys: readonly string[]): AocPageResult[] =>
    keys.map((key) => ({ key, url: directory(key).url, status: 'read', reason: null, judges: 1 }));

  it('pairs roster and CourtListener judges and leaves out those the roster does not list', () => {
    const roster = [
      ...parseDirectoryPage(supremeHtml, SUPREME).judges,
      ...parseDirectoryPage(firstHtml, FIRST_DISTRICT).judges,
    ];
    const { entries, notOnRoster, counts } = combineJudges(
      courtListener,
      roster,
      read(['ca-supreme-court', 'ca-court-of-appeal-1']),
    );
    expect(counts).toEqual({
      roster_only: 19,
      both_sources: 6,
      courtlistener_only: 2,
      not_on_roster: 1,
    });
    const paired = entries
      .filter((entry) => entry.second !== null)
      .map((entry) => [entry.judge.name, entry.second?.name]);
    expect(paired).toEqual([
      ['Goodwin H. Liu', 'Goodwin Hon Liu'],
      ['Leondra R. Kruger', 'Leondra Reid Kruger'],
      ['Joshua P. Groban', 'Joshua Paul Groban'],
      ['Jim Humes', 'James Michael Humes'],
      ['Therese M. Stewart', 'Therese Marie Stewart'],
      ['Mark B. Simons', 'Mark Benedict Simons'],
    ]);
    expect(notOnRoster.map((j) => j.name)).toEqual(['Sandra Lynn Margulies']);
    // The trial court no directory covers keeps CourtListener's judges.
    expect(
      entries
        .filter((entry) => entry.judge.source === 'courtlistener')
        .map((entry) => entry.judge.courtRef),
    ).toEqual(['calsuppctala', 'calsuppctala']);
  });

  it('keeps CourtListener alone for a court whose directory was not read', () => {
    const { entries, notOnRoster, counts } = combineJudges(
      courtListener,
      [],
      [
        {
          key: 'ca-court-of-appeal-1',
          url: FIRST_DISTRICT.url,
          status: 'challenged',
          reason: null,
          judges: 0,
        },
      ],
    );
    expect(notOnRoster).toEqual([]);
    expect(entries).toHaveLength(9);
    expect(counts['courtlistener_only']).toBe(9);
  });

  it('places the combined judges and writes holders, high where both sources agree', () => {
    const roster = [
      ...parseDirectoryPage(supremeHtml, SUPREME).judges,
      ...parseDirectoryPage(firstHtml, FIRST_DISTRICT).judges,
    ];
    const { entries } = combineJudges(
      courtListener,
      roster,
      read(['ca-supreme-court', 'ca-court-of-appeal-1']),
    );
    const offices: JudicialOffice[] = [
      {
        slug: 'ca-supreme-court',
        officeTypeId: 'state-appellate-judge',
        title: 'Justice of the Supreme Court of California',
        label: null,
      },
      {
        slug: 'ca-court-of-appeal-district-1',
        officeTypeId: 'state-appellate-judge',
        title: 'Justice of the Court of Appeal, First Appellate District',
        label: null,
      },
      {
        slug: 'alameda-county-superior-court-judge',
        officeTypeId: 'trial-judge',
        title: 'Alameda County Superior Court Judge',
        label: null,
      },
    ];
    const { placed, skipped } = placeJudges(entries, new Map([['CA', offices]]));
    expect(skipped).toEqual([]);
    expect(placed).toHaveLength(27);
    const rows = judgeHolderRows(placed, CHECKED_AT);
    const humes = rows.officeholders.find((row) => row.person_key.endsWith(':jim humes'));
    expect(humes).toMatchObject({
      office_key: 'ca-court-of-appeal-district-1',
      person_key: 'roster:ca-court-of-appeal-district-1:jim humes',
      seat_label: 'Division One',
      since: '2018-06-19',
      term_end: null,
    });
    expect(humes?.field_meta['person']).toMatchObject({
      confidence: 'high',
      source_url: FIRST_DISTRICT.url,
      second_source_url: POSITIONS_URL,
    });
    const evans = rows.officeholders.find((row) => row.person_key.endsWith(':kelli evans'));
    expect(evans?.field_meta['person']?.confidence).toBe('medium');
    expect(evans?.since).toBeNull();
    expect(rows.people.find((p) => p.name === 'Jim Humes')?.website).toBe(
      'https://appellate.courts.ca.gov/district-courts/1dca/bio/jim-humes',
    );
    expect(JSON.stringify(rows)).not.toMatch(CONTACT);
  });
});

const MANUAL_TERMS_FORBID_IDS = [
  'va-democratic-steering-committee',
  'ca-courts',
  'aoc-rosters',
  'ca-appellate-judges',
  'ca-alameda-judges',
  'ca-fresno-judges',
  'ca-stanislaus-judges',
  'ca-marin-judges',
  'ca-oc-judges',
  'co-denver-county-court',
  'md-montgomery-school-board',
  'fl-15cir-judges',
  'ca-kern-judges',
  'ca-sonoma-judges',
  'ca-santacruz-judges',
  'ca-solano-judges',
  'ca-santabarbara-judges',
  'ca-ventura-judges',
  'ca-sanmateo-judges',
  'ca-monterey-judges',
] as const;

describe('manual terms compliance and California local safety', () => {
  afterEach(async () => {
    await removeStateDirs();
  });

  it('refuses automated fetches as local_only without adding courts.ca.gov to forbiddenHosts', async () => {
    const sources = await loadSources();
    const byId = new Map(sources.map((entry) => [entry.id, entry]));
    const rules = sourceHostRules(sources);

    for (const host of [
      'courts.ca.gov',
      'supreme.courts.ca.gov',
      'appellate.courts.ca.gov',
      'www.monterey.courts.ca.gov',
      'www.sacramento.courts.ca.gov',
    ]) {
      expect(isForbiddenHost(host, rules), host).toBe(false);
    }

    const bucket = createMemoryBucket();
    const clock = new TestClock('2026-12-24T12:00:00.000Z');
    const transport = new FakeTransport(clock, () => {
      throw new Error('must not make outbound HTTP requests for manual sources');
    });
    const fetcher = createFetcher({
      transport,
      clock,
      bucket,
      log: quietLogger(),
      isCi: false,
      userAgent: userAgent('0.0.0'),
      repoRoot: repoRoot(),
      hostRules: rules,
      modeRules: rules.modeRules,
      apiKeys: {},
      zoneForState: () => null,
      electionDatesForState: () => [],
      stateDir: await tempStateDir(),
    });

    for (const id of MANUAL_TERMS_FORBID_IDS) {
      const entry = byId.get(id);
      expect(entry, id).toBeDefined();
      expect(entry?.mode, id).toBe('manual');
      expect(entry?.mode_reason, id).toBe('terms_forbid');
      expect(entry?.forbidden, id).toBe(false);
      expect(entry?.link_only, id).toBeUndefined();
      expect(entry?.owner_item, id).toBeDefined();
      expect(entry?.mode_checked_on, id).toBeDefined();
      expect(entry?.terms_url, id).not.toBeNull();

      const result = await fetcher.fetch({
        url: entry?.url ?? '',
        class: entry?.fetch_class ?? 'crawl',
        state: entry?.state ?? 'CA',
      });
      expect(result, id).toEqual({ kind: 'disallowed', reason: 'local_only' });
    }

    const aoc = await readAocDirectories(s09Context(bucket, fetcher), new Set(['CA']));
    expect(aoc.judges).toEqual([]);
    expect(aoc.pages).toHaveLength(7);
    expect(aoc.pages.every((p) => p.status === 'challenged' && p.reason === 'local_only')).toBe(
      true,
    );

    const combined = combineJudges(courtListener, aoc.judges, aoc.pages);
    expect(combined.notOnRoster).toEqual([]);
    expect(combined.entries).toHaveLength(courtListener.length);

    const caPdfUrl = 'https://courts.ca.gov/system/files/file/court_positions_map_2024_25.pdf';
    const quote = 'Alameda Oakland J 73';
    const path = 'government_types.0.offices.1.seats.count';
    const carried = await groundCited(
      s09Context(bucket, fetcher),
      [{ path, node: { source_url: caPdfUrl, quote, citation: 'Judicial Council of California' } }],
      {
        state: 'CA',
        previous: {
          [path]: {
            grounded: true,
            checked_at: '2026-12-05T00:00:00.000Z',
            text_sha256: 'a'.repeat(64),
            reason: 'grounded',
            source_url: caPdfUrl,
            quote,
          },
        },
      },
    );
    expect(carried[path]).toEqual({
      grounded: true,
      checked_at: '2026-12-05T00:00:00.000Z',
      text_sha256: 'a'.repeat(64),
      reason: 'carried',
    });

    const cold = await groundCited(
      s09Context(bucket, fetcher),
      [{ path, node: { source_url: caPdfUrl, quote, citation: 'Judicial Council of California' } }],
      { state: 'CA', previous: null },
    );
    expect(cold[path]).toEqual({
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'refused',
    });

    expect(transport.requests).toEqual([]);
  });
});
