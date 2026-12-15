import { BEntityTopicLinkSchema, BLabelChangeSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  stateFixtureBlocks,
  stateFixtureDecisions,
  stateFixtureDonors,
} from '../__fixtures__/topics-state/zz-topics-state.ts';
import { captureCommitteePage } from '../topics-pages.ts';
import { ABOUT_QUOTE, ABOUT_SHA, ABOUT_URL, fixturePage } from '../topics-testing.ts';
import type { BEntityTopicLink, TopicDecision } from '../topics.ts';
import { StateTopicQueuesSchema, stateTopicStep, topicPages } from './topics.ts';
import type { StateTopicBuild, StateTopicDonor, StateTopicQueueFile } from './topics.ts';

const NOW = '2026-12-04T12:00:00.000Z';
const TODAY = '2026-12-04';
const HTML = 'text/html; charset=utf-8';
const MISSING_URL = 'https://fixture-own-words.example.org/missing';

const WEA = 'state:WA:washington-education-association-pac';
const EDUCATIONAL = 'state:WA:fixture-educational-services';
const AUTHORITY = 'state:WA:fixture-housing-authority-fund';
const COUNCIL = 'state:WA:fixture-jewish-community-council';
const OWN_WORDS = 'state:WA:fixture-own-words-fund';
const MISSING = 'state:WA:fixture-missing-copy-fund';

const { blocks: BLOCKS, identityTerms: IDENTITY } = stateFixtureBlocks();
const { state: STATE, donors: DONORS } = stateFixtureDonors();
const RUBRIC = { blocks: BLOCKS, issueIds: BLOCKS.map((b) => b.issueId) };

function context(answers: Readonly<Record<string, FakeAnswer>> = {}) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, answers);
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(NOW) });
  return { bucket, ctx, fetcher };
}

async function step(
  opts: {
    decisions?: Map<string, readonly TopicDecision[]>;
    donors?: readonly StateTopicDonor[];
    answers?: Readonly<Record<string, FakeAnswer>>;
    previousLinks?: readonly BEntityTopicLink[];
    previousQueues?: readonly StateTopicQueueFile[];
    prepare?: (ctx: ReturnType<typeof context>['ctx']) => Promise<void>;
  } = {},
): Promise<{ build: StateTopicBuild; requests: string[] }> {
  const { ctx, fetcher } = context(opts.answers);
  await opts.prepare?.(ctx);
  const build = await stateTopicStep(
    STATE,
    opts.donors ?? DONORS,
    RUBRIC,
    opts.decisions ?? new Map(),
    IDENTITY,
    topicPages(ctx),
    {
      now: NOW,
      previousLinks: opts.previousLinks ?? [],
      previousQueues: opts.previousQueues ?? [],
    },
  );
  return { build, requests: fetcher.requests.map((r) => r.url) };
}

const queueOf = (build: StateTopicBuild, issueId: string) => {
  const queue = build.queues.find((q) => q.issue_id === issueId);
  if (queue === undefined) throw new Error(`no queue for ${issueId}`);
  return queue;
};

/** Saves the fixture page as the owner's hand capture, so its copy exists before the step. */
async function saveAboutCopy(ctx: ReturnType<typeof context>['ctx']): Promise<void> {
  const saved = await captureCommitteePage(ctx, {
    entityKey: OWN_WORDS,
    url: ABOUT_URL,
    file: { bytes: fixturePage('zz-about.html'), capturedOn: '2026-11-18' },
  });
  if (saved.kind !== 'saved' || saved.meta.sha256 !== ABOUT_SHA) {
    throw new Error('the fixture copy was not saved under its hash');
  }
}

describe('stateTopicStep: the scan (step 2b)', () => {
  it('Washington Education Association PAC queues for schools on the whole word EDUCATION; EDUCATIONAL is no hit', async () => {
    const { build } = await step();
    const schools = queueOf(build, 'schools');
    expect(schools.state).toBe('WA');
    expect(schools.counts).toEqual({ queued: 1, listed: 0, rejected: 0 });
    expect(schools.entries).toEqual([
      {
        entity_key: WEA,
        name: 'Washington Education Association PAC',
        spellings: ['WASHINGTON EDUCATION ASSOCIATION PAC', 'WEA PAC'],
        matches: [{ term: 'EDUCATION', in: 'name' }],
        identity_name: false,
        method: 'term_scan',
        reason: 'new_hit',
        detail: null,
        since: TODAY,
      },
    ]);
    expect(build.queues.flatMap((q) => q.entries.map((e) => e.entity_key))).not.toContain(
      EDUCATIONAL,
    );
    expect(build.links).toEqual([]);
    expect(StateTopicQueuesSchema.parse(build.queues)).toEqual(build.queues);
  });

  it('a block whose terms are not whole words of the spellings queues nothing', async () => {
    const { build } = await step({
      donors: [{ key: WEA, name: 'Fixture Educators Fund', spellings: ['FIXTURE EDUCATORS FUND'] }],
    });
    expect(build.queues.every((q) => q.entries.length === 0)).toBe(true);
    expect(build.report.hits).toBe(0);
  });

  it('an exclusion drops a hit and is counted', async () => {
    const { build } = await step();
    const housing = queueOf(build, 'rent-housing');
    expect(housing.entries.map((e) => e.entity_key)).not.toContain(AUTHORITY);
    expect(build.report.droppedByExclusion).toBe(1);
  });

  it('a hit on an identity term is queued as an identity name', async () => {
    const { build } = await step();
    const entry = queueOf(build, 'defund-israel').entries.find((e) => e.entity_key === COUNCIL);
    expect(entry).toMatchObject({
      identity_name: true,
      matches: [{ term: 'JEWISH', in: 'name' }],
      reason: 'new_hit',
    });
  });

  it('a donor whose name or spelling looks personal is never scanned and is counted', async () => {
    const { build } = await step({
      donors: [
        ...DONORS,
        {
          key: 'state:WA:fixture-teachers-contact',
          name: 'Fixture Teachers Contact',
          spellings: ['FIXTURE TEACHERS 206-555-0100'],
        },
      ],
    });
    expect(build.report.skippedPersonal).toBe(1);
    expect(build.donors.find((d) => d.entityKey === 'state:WA:fixture-teachers-contact')).toEqual({
      entityKey: 'state:WA:fixture-teachers-contact',
      scanned: false,
    });
    expect(queueOf(build, 'schools').entries.map((e) => e.entity_key)).toEqual([WEA]);
    expect(build.donors.filter((d) => d.scanned)).toHaveLength(DONORS.length);
  });

  it('a queue entry keeps the date it was first queued', async () => {
    const first = await step();
    const previousQueues = first.build.queues.map((q) => ({
      ...q,
      entries: q.entries.map((e) => ({ ...e, since: '2026-11-01' })),
    }));
    const { build } = await step({ previousQueues });
    expect(queueOf(build, 'schools').entries[0]?.since).toBe('2026-11-01');
  });
});

describe('stateTopicStep: the owner decisions (steps 3, 4 and 9)', () => {
  it("a decision by name lists the donor with the matching term; another state's and a committee's decisions are left alone", async () => {
    const { build } = await step({ decisions: stateFixtureDecisions('zz-state-name.yaml') });
    expect(build.links).toEqual([
      BEntityTopicLinkSchema.parse({
        source_key: `${WEA}|schools`,
        entity_key: WEA,
        issue_id: 'schools',
        basis: 'name',
        term: 'EDUCATION',
        quote: null,
        quote_url: null,
        quote_read_on: null,
        saved_copy_sha256: null,
        connected_org_name: null,
        connected_org_source: null,
        status: 'listed',
        method: 'term_scan',
        reviewed_on: '2026-12-01',
      }),
    ]);
    expect(queueOf(build, 'schools').counts).toEqual({ queued: 0, listed: 1, rejected: 0 });
    expect(queueOf(build, 'schools').entries).toEqual([]);
    expect(build.changes).toHaveLength(1);
    expect(BLabelChangeSchema.parse(build.changes[0])).toMatchObject({
      subject_type: 'entity_topic_link',
      subject_key: `${WEA}|schools`,
      entity_key: WEA,
      old_value: null,
      new_value: { issue_id: 'schools', status: 'listed', basis: 'name' },
      reason: 'owner_review',
      changed_on: TODAY,
    });
  });

  it('an identity-term hit can never be listed by name', async () => {
    const { build } = await step({ decisions: stateFixtureDecisions('zz-state-identity.yaml') });
    expect(build.links).toEqual([]);
    expect(queueOf(build, 'defund-israel').entries).toEqual([
      expect.objectContaining({
        entity_key: COUNCIL,
        reason: 'identity_term',
        detail: 'JEWISH',
        identity_name: true,
      }),
    ]);
  });

  it('a decision with a saved copy grounds with no fetch; one whose copy is missing stays queued saved_copy_missing', async () => {
    const { build, requests } = await step({
      decisions: stateFixtureDecisions('zz-state-own-words.yaml'),
      prepare: saveAboutCopy,
    });
    expect(requests).toEqual([MISSING_URL]);
    expect(build.links.map((l) => [l.entity_key, l.basis, l.quote, l.method, l.status])).toEqual([
      [OWN_WORDS, 'own_statement', ABOUT_QUOTE, 'owner', 'listed'],
    ]);
    expect(build.links[0]?.saved_copy_sha256).toBe(ABOUT_SHA);
    const housing = queueOf(build, 'rent-housing');
    expect(housing.entries).toEqual([
      expect.objectContaining({
        entity_key: MISSING,
        reason: 'saved_copy_missing',
        detail: null,
        method: 'owner',
      }),
    ]);
    expect(build.report.groundings).toEqual({
      grounded: 1,
      ungrounded: 0,
      copy_missing: 1,
      copy_hash_differs: 0,
    });
  });

  it('a fresh copy with another hash keeps the donor queued with the new hash', async () => {
    const changed = fixturePage('zz-about-changed.html');
    const { build } = await step({
      decisions: stateFixtureDecisions('zz-state-own-words.yaml'),
      answers: { [MISSING_URL]: { body: changed, contentType: HTML } },
      prepare: saveAboutCopy,
    });
    const entry = queueOf(build, 'rent-housing').entries.find((e) => e.entity_key === MISSING);
    expect(entry?.reason).toBe('saved_copy_missing');
    expect(entry?.detail).toMatch(/^[0-9a-f]{64}$/);
    expect(entry?.detail).not.toBe(ABOUT_SHA);
    expect(build.links.map((l) => l.entity_key)).toEqual([OWN_WORDS]);
  });

  it('a quote that is not on its saved copy keeps the donor queued quote_ungrounded', async () => {
    const decisions = new Map(
      [...stateFixtureDecisions('zz-state-own-words.yaml')].map(([issue, list]) => [
        issue,
        list.map((d) => ({ ...d, quote: 'A fixture sentence that is on no saved page.' })),
      ]),
    );
    const { build } = await step({ decisions, prepare: saveAboutCopy });
    expect(build.links).toEqual([]);
    expect(
      queueOf(build, 'rent-housing').entries.find((e) => e.entity_key === OWN_WORDS)?.reason,
    ).toBe('quote_ungrounded');
  });

  it('a decision naming no donor of the table stays queued donor_unknown', async () => {
    const { build } = await step({
      decisions: stateFixtureDecisions('zz-state-name.yaml'),
      donors: DONORS.filter((d) => d.key !== WEA),
    });
    expect(build.links).toEqual([]);
    expect(queueOf(build, 'schools').entries).toEqual([
      expect.objectContaining({ entity_key: WEA, name: null, reason: 'donor_unknown' }),
    ]);
  });

  it('a withdrawal keeps the previous listing basis, and the change log records it', async () => {
    const listed = await step({ decisions: stateFixtureDecisions('zz-state-name.yaml') });
    const withdrawn = new Map(
      [...stateFixtureDecisions('zz-state-name.yaml')].map(([issue, list]) => [
        issue,
        list.map((d) =>
          d.entity === WEA ? { ...d, status: 'withdrawn' as const, decided_on: '2026-12-03' } : d,
        ),
      ]),
    );
    const { build } = await step({ decisions: withdrawn, previousLinks: listed.build.links });
    expect(build.links.map((l) => [l.entity_key, l.status, l.basis, l.term])).toEqual([
      [WEA, 'withdrawn', 'name', 'EDUCATION'],
    ]);
    expect(build.changes.map((c) => [c.old_value, c.new_value])).toEqual([
      [
        { issue_id: 'schools', status: 'listed', basis: 'name' },
        { issue_id: 'schools', status: 'withdrawn', basis: 'name' },
      ],
    ]);
  });

  it('a rejected donor is counted and never becomes a row', async () => {
    const rejected = new Map(
      [...stateFixtureDecisions('zz-state-name.yaml')].map(([issue, list]) => [
        issue,
        list.map((d) => (d.entity === WEA ? { ...d, status: 'rejected' as const } : d)),
      ]),
    );
    const { build } = await step({ decisions: rejected });
    expect(build.links).toEqual([]);
    expect(queueOf(build, 'schools').counts).toEqual({ queued: 0, listed: 0, rejected: 1 });
  });
});
