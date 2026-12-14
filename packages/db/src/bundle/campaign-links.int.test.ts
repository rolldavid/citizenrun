import { campaignLinkSourceKey, civicId, newId } from '@citizenrun/shared';
import type { BCampaignLink, CampaignLinkKind } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows } from '../testing/index.ts';
import { clearStaging } from './stage.ts';

// B-campaign_links through loadBundle (D-945): a person key attaches to its person, a matched
// `filing:` key to its candidacy and person, an unmatched one is skipped and counted, and no
// people column is ever written.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');

const MATCHED_FILING = 'ZZ|zz-fixture-list|2027-08-03|fixture county commission|Fixture Candidate';
const PENDING_FILING = 'ZZ|zz-fixture-list|2027-08-03|fixture county commission|Fixture Newcomer';
const OWNER_DONATE = 'https://owner.example.test/give';

function link(subject: string, kind: CampaignLinkKind, url: string): BCampaignLink {
  return {
    source_key: campaignLinkSourceKey(subject, kind, url),
    subject_key: subject,
    kind,
    url,
    source_kind: subject.startsWith('filing:') ? 'state_list' : 'campaign_site',
    source_url: 'https://example.test/fixture-candidate-list',
    reachable: null,
    checked_at: '2027-01-15T00:00:00.000Z',
    field_meta: {},
  };
}

function input(minute: number, links: readonly BCampaignLink[] | null) {
  const files: FixtureRows = zzBundle({ today: TODAY, offices: 2 });
  if (links !== null) {
    files.campaign_links = links.map((row) => ({ ...row }));
  }
  return {
    version: fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full'),
    files,
    geometry: zzGeometry(),
  };
}

type Person = { id: string; source_key: string };

async function holder(slug: string): Promise<Person> {
  const [row] = await getTestDb().execute<Person>(
    sql`select id, source_key from people where slug = ${slug}`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('No such fixture holder.');
  }
  return row;
}

/** A candidacy of `person` in the first loaded election, with its filing key in candidacy_filings. */
async function candidacyFor(person: Person, filingKey: string): Promise<string> {
  const db = getTestDb();
  const [election] = await db.execute<{ id: string }>(
    sql`select id from elections order by source_key limit 1`,
    'objects',
  );
  if (election === undefined) {
    throw new Error('No fixture election.');
  }
  const candidacyId = newId();
  await db.execute(
    sql`insert into candidacies (id, filing_key, source, person_id, election_id, status, raw_name)
        values (${candidacyId}::uuid, ${filingKey}, 'zz-fixture-list', ${person.id}::uuid,
                ${election.id}::uuid, 'filed', 'Fixture Candidate')`,
  );
  await db.execute(
    sql`insert into candidacy_filings (filing_key, candidacy_id, source, status)
        values (${filingKey}, ${candidacyId}::uuid, 'zz-fixture-list', 'filed')`,
  );
  return candidacyId;
}

type LiveLink = {
  id: string;
  person_id: string;
  candidacy_id: string | null;
  kind: string;
  retired: boolean;
};

async function liveLinks(): Promise<LiveLink[]> {
  return getTestDb().execute<LiveLink>(
    sql`select id, person_id, candidacy_id, kind, retired_at is not null as retired
        from campaign_links order by kind, id`,
    'objects',
  );
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

describe('campaign links in a full bundle', () => {
  it('attaches a person key and a matched filing key, and skips and counts an unmatched filing key', async () => {
    const db = getTestDb();
    expect((await loadFixture(db, input(0, null), { now: NOW })).result.status).toBe('loaded');
    const holderOne = await holder('fixture-holder-001');
    const holderTwo = await holder('fixture-holder-002');
    const candidacyId = await candidacyFor(holderTwo, MATCHED_FILING);

    const website = link(holderOne.source_key, 'website', 'https://holder-one.example.test/');
    const donate = link(
      `filing:${MATCHED_FILING}`,
      'donate',
      'https://candidate.example.test/donate',
    );
    const pending = link(
      `filing:${PENDING_FILING}`,
      'volunteer',
      'https://newcomer.example.test/help',
    );
    const { result } = await loadFixture(db, input(1, [website, donate, pending]), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.pending_links).toBe(1);
    expect(result.stats.counts.campaign_links).toEqual({
      rows: 3,
      inserted: 2,
      updated: 0,
      retired: 0,
    });
    expect(await liveLinks()).toEqual([
      {
        id: civicId('campaign_links', donate.source_key),
        person_id: holderTwo.id,
        candidacy_id: candidacyId,
        kind: 'donate',
        retired: false,
      },
      {
        id: civicId('campaign_links', website.source_key),
        person_id: holderOne.id,
        candidacy_id: null,
        kind: 'website',
        retired: false,
      },
    ]);
  });

  it('never writes an owner’s links on people', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, null), { now: NOW });
    const holderOne = await holder('fixture-holder-001');
    await db.execute(
      sql`update people set donate_url = ${OWNER_DONATE}, volunteer_url = null
          where id = ${holderOne.id}::uuid`,
    );
    const donate = link(holderOne.source_key, 'donate', 'https://holder-one.example.test/donate');
    const volunteer = link(
      holderOne.source_key,
      'volunteer',
      'https://holder-one.example.test/join',
    );
    const website = link(holderOne.source_key, 'website', 'https://holder-one.example.test/');
    const { result } = await loadFixture(db, input(1, [donate, volunteer, website]), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.pending_links).toBe(0);
    const [person] = await db.execute<{
      donate_url: string | null;
      volunteer_url: string | null;
      website: string | null;
    }>(
      sql`select donate_url, volunteer_url, website from people where id = ${holderOne.id}::uuid`,
      'objects',
    );
    expect(person).toEqual({ donate_url: OWNER_DONATE, volunteer_url: null, website: null });
    expect((await liveLinks()).map((row) => row.kind)).toEqual(['donate', 'volunteer', 'website']);
  });

  it('retires a link the next full bundle lacks', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, null), { now: NOW });
    const holderOne = await holder('fixture-holder-001');
    const website = link(holderOne.source_key, 'website', 'https://holder-one.example.test/');
    const donate = link(holderOne.source_key, 'donate', 'https://holder-one.example.test/donate');
    await loadFixture(db, input(1, [website, donate]), { now: LATER });
    const { result } = await loadFixture(db, input(2, [website]), { now: LATER });
    expect(result.stats.counts.campaign_links?.retired).toBe(1);
    expect((await liveLinks()).map((row) => [row.kind, row.retired])).toEqual([
      ['donate', true],
      ['website', false],
    ]);
  });

  it('a person key that is neither staged nor live fails references', async () => {
    const db = getTestDb();
    const stray = link('zz-fixture-no-such-person', 'website', 'https://stray.example.test/');
    const { result } = await loadFixture(db, input(0, [stray]), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => gate.name === 'references')).toEqual({
      name: 'references',
      passed: false,
      detail: 'campaign_links:1 subject_key',
    });
    expect(await liveLinks()).toEqual([]);
  });
});
