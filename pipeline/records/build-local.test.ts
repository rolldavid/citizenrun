// The local bodies inside `records-build` (PIPE-records-legistar steps 3 to 5): the fixture city's
// local output written by the local stage over made-up Legistar replies on a memory bucket, then
// `buildLocalBodies` (and once `runRecordsBuild`) over it, with the fixture data tree and the
// fixture city's action-table cases. Fixture names, keys and hosts only; no request is made.
import { describe, expect, it } from 'vitest';
import type { LoadedRecordsFiles } from '../lib/data-files.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { runRecordsBuild } from './build.ts';
import {
  LOCAL_OUTPUT_MAX_AGE_DAYS,
  buildLocalBodies,
  filterKnownRecordRows,
  knownPerson,
} from './build-local.ts';
import type { LocalBuild } from './build-local.ts';
import { omitUnknownPeopleRows } from './bundle-assemble.ts';
import { separateByVoteBasis, voteBasisOf } from './build-rows.ts';
import { readScopeOutput } from './bundle-rows.ts';
import { readLabelQueue, writeLabelQueue } from './label-queue.ts';
import type { LocalOutput } from './local.ts';
import { LOCAL_STAGE, localTagJobs } from './local.ts';
import { readPeopleFacts } from './own-words-people.ts';
import { reviewedPriorOffice } from './prior-office.ts';
import { buildContext } from './build-testing.ts';
import { buildMinutesBodies } from './build-minutes.ts';
import { MINUTES_FILES, MINUTES_STAGE, readMinutesOutput } from './minutes.ts';
import { buildMinutesBodyRows } from './minutes-rows.ts';
import { RECORDS_INGEST_FILES } from './rows.ts';
import { publishLocalPeople, person } from './__fixtures__/local/zz-local-stage.ts';
import {
  MINUTES_BODY,
  MINUTES_HOST,
  MINUTES_NOW,
  TAG_QUOTE,
  VOTES_QUOTE,
  meetingItem,
  meetingSha,
  minutesAudits,
  statusRow,
  writeMinutesBodies,
  writeMinutesOutput,
} from './__fixtures__/minutes-bundle/zz-minutes-bundle.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CITY,
  cityBuildInputs,
  cityLocalRun,
  cityRoot,
  putTagFindings,
} from './__fixtures__/local-bundle/zz-local-bundle.ts';

const RENT_QUOTE = 'Fixture text of matter 500.';

/** `buildLocalBodies` of scope ZZ over the bucket's local output, read with `files` and `root`. */
async function build(
  ctx: RunContext,
  root: string,
  files: LoadedRecordsFiles,
  opts?: { readonly includeTallyDerived?: boolean },
): Promise<LocalBuild> {
  return buildLocalBodies(ctx, 'ZZ', {
    bodies: files.bodies ?? [],
    legistarClients: files.legistarClients ?? null,
    audits: new Map(),
    people: await readPeopleFacts(ctx),
    repoRoot: root,
    links: reviewedPriorOffice(files.priorOffice ?? null),
    families: [],
    fairnessSigned: false,
    ...(opts?.includeTallyDerived === undefined
      ? {}
      : { includeTallyDerived: opts.includeTallyDerived }),
  });
}

function check(out: LocalBuild, name: string) {
  return out.checks.find((line) => line.name === name);
}

/** The selected version of matter 500, which the test expects to have a tag document. */
function job(output: LocalOutput) {
  const [first] = localTagJobs(output, CITY);
  if (first === undefined) throw new Error('the fixture city has no tag job');
  return first;
}

describe('buildLocalBodies', () => {
  it('a failed status gives no_vote_data with its reason and no row', async () => {
    const { root, files } = await cityRoot('pass');
    const { ctx } = await cityLocalRun(files, { failing: true });
    const out = await build(ctx, root, files);
    expect(out.rows.record_bodies).toHaveLength(1);
    expect(out.rows.record_bodies?.[0]).toMatchObject({
      source_key: CITY,
      tier: 'local',
      coverage: 'no_vote_data',
      coverage_reason: 'adapter_error',
      stage: 'off',
    });
    for (const name of [
      'roll_calls',
      'member_votes',
      'measures',
      'measure_versions',
      'measure_labels',
      'record_body_members',
      'position_claims',
    ] as const) {
      expect(out.rows[name], name).toEqual([]);
    }
    expect(out.tagJobs).toEqual([]);
    expect(out.recallPool).toEqual([]);
    expect(out.personMatches).toEqual([{ body_key: CITY, proposals: [] }]);
    expect(check(out, `motion_rules:${CITY}`)).toEqual({
      name: `motion_rules:${CITY}`,
      passed: true,
      detail: 'stage=off; reason=coverage',
    });
    expect(check(out, `recall:${CITY}`)?.passed).toBe(true);
    expect(check(out, `people_missing:${CITY}`)?.detail).toBe('0');
  });

  it('a missing output gives adapter_output_missing while a stale output marks stale and preserves votes', async () => {
    const { root, files } = await cityRoot('pass');
    const { ctx, output } = await cityLocalRun(files);
    const fresh = await build(ctx, root, files);
    expect(fresh.output).toBe('read');
    // The age counts from the output's own finish time.
    const finished = Date.parse(output.finishedAt);
    const within = new Date(finished + (LOCAL_OUTPUT_MAX_AGE_DAYS - 1) * 86_400_000);
    expect((await build({ ...ctx, now: within }, root, files)).output).toBe('read');
    const later = new Date(finished + (LOCAL_OUTPUT_MAX_AGE_DAYS + 1) * 86_400_000);
    const stale = await build(
      { ...ctx, now: later, today: later.toISOString().slice(0, 10) },
      root,
      files,
    );
    expect(stale.output).toBe('stale');
    expect(stale.rows.record_bodies?.[0]?.coverage).toBe(fresh.rows.record_bodies?.[0]?.coverage);
    expect(stale.rows.roll_calls).toEqual(fresh.rows.roll_calls);
    expect(stale.rows.member_votes).toEqual(fresh.rows.member_votes);
    // MI has a local body and no local output on this bucket.
    const missing = await buildLocalBodies(ctx, 'MI', {
      bodies: files.bodies ?? [],
      legistarClients: files.legistarClients ?? null,
      audits: new Map(),
      people: await readPeopleFacts(ctx),
      repoRoot: root,
      links: [],
      families: [],
      fairnessSigned: false,
    });
    expect(missing.output).toBe('missing');
    expect(missing.rows.record_bodies?.[0]).toMatchObject({
      source_key: 'legistar:a2gov',
      coverage: 'no_vote_data',
      coverage_reason: 'adapter_output_missing',
      stage: 'off',
    });
  });

  it('failing action fixtures hold the body off and queue nothing', async () => {
    for (const [fixtures, reason] of [
      ['wrong', 'fixtures_failed'],
      ['none', 'no_rule_file'],
    ] as const) {
      const { root, files } = await cityRoot(fixtures);
      const { ctx, output } = await cityLocalRun(files);
      await putTagFindings(ctx.bucket, {
        versionKey: job(output).versionKey,
        textSha256: job(output).textSha256,
        tags: [{ issue: 'rent-housing', quote: RENT_QUOTE }],
      });
      const out = await build(ctx, root, files);
      expect(out.rows.record_bodies?.[0], fixtures).toMatchObject({
        source_key: CITY,
        coverage: 'votes',
        stage: 'off',
      });
      expect(check(out, `motion_rules:${CITY}`)?.detail, fixtures).toBe(
        `stage=off; reason=${reason}`,
      );
      expect(out.tagJobs, fixtures).toEqual([]);
      expect(out.recallPool, fixtures).toEqual([]);
      expect(out.rows.roll_calls, fixtures).toEqual([]);
      expect(out.rows.measure_labels, fixtures).toEqual([]);
    }
  });

  it('tag jobs are enqueued after own_words and deduped by T findings', async () => {
    const { root, files } = await cityRoot('pass');
    const { ctx, output } = await cityLocalRun(files);
    const tag = job(output);
    const ownWords = {
      kind: 'own_words' as const,
      text_sha256: 'a'.repeat(64),
      body: null,
      version_key: null,
      items: null,
      page_url: 'https://fixture-city.example.test/statement',
      last_vote_on: null,
      est_input_tokens: 100,
      attempt: 1 as const,
      enqueued_at: '2025-12-19T00:00:00.000Z',
    };
    await writeLabelQueue(ctx.bucket, [ownWords]);
    const inputs = await cityBuildInputs(root, files);
    const localFiles = { legistarClients: files.legistarClients, priorOffice: files.priorOffice };
    await runRecordsBuild(ctx, 'ZZ', { inputs, localFiles });
    const queue = await readLabelQueue(ctx.bucket);
    expect(queue.map((entry) => entry.kind)).toEqual(['own_words', 'tag_only']);
    expect(queue[1]).toMatchObject({
      kind: 'tag_only',
      body: CITY,
      version_key: tag.versionKey,
      text_sha256: tag.textSha256,
      last_vote_on: tag.lastVoteOn,
    });
    // A second build adds no second entry.
    await runRecordsBuild(ctx, 'ZZ', { inputs, localFiles });
    expect((await readLabelQueue(ctx.bucket)).filter((e) => e.kind === 'tag_only')).toHaveLength(1);
    // Once the tag document has T findings (collect took the entry), it is not queued again.
    await writeLabelQueue(ctx.bucket, [ownWords]);
    await putTagFindings(ctx.bucket, {
      versionKey: tag.versionKey,
      textSha256: tag.textSha256,
      tags: [{ issue: 'rent-housing', quote: RENT_QUOTE }],
    });
    await runRecordsBuild(ctx, 'ZZ', { inputs, localFiles });
    expect((await readLabelQueue(ctx.bucket)).map((entry) => entry.kind)).toEqual(['own_words']);
    // The scope output carries the body's person-match queue and the earlier-office queue.
    const scope = await readScopeOutput(ctx, 'ZZ');
    expect(scope?.reports.queues?.personMatches.map((q) => q.body_key)).toEqual([CITY]);
    expect(scope?.reports.queues?.priorOffice?.scope).toBe('ZZ');
  });

  it('a matter with findings and no kept tag is in the recall pool; one with no findings is not', async () => {
    const { root, files } = await cityRoot('pass');
    const { ctx, output } = await cityLocalRun(files);
    const tag = job(output);
    // No findings yet: still queued, not in the pool.
    expect((await build(ctx, root, files)).recallPool).toEqual([]);
    await putTagFindings(ctx.bucket, {
      versionKey: tag.versionKey,
      textSha256: tag.textSha256,
      tags: [],
    });
    const pool = (await build(ctx, root, files)).recallPool;
    expect(pool).toHaveLength(1);
    expect(pool[0]).toMatchObject({
      body_key: CITY,
      measure_key: 'legistar:fixture-city:500',
      version_key: tag.versionKey,
      reason: 'no_label',
    });
    // A refusal kept no tag but is not a finished reading: not in the pool.
    await putTagFindings(ctx.bucket, {
      versionKey: tag.versionKey,
      textSha256: tag.textSha256,
      tags: [],
      stop: 'refusal',
    });
    expect((await build(ctx, root, files)).recallPool).toEqual([]);
  });

  it('sends topicless local votes with readable titles across the full window without selecting them for labelling', async () => {
    const { root, files } = await cityRoot('pass');
    const { ctx, output } = await cityLocalRun(files);
    const tag = job(output);
    // Before any tag findings exist, readable-title votes still go out across the body's whole window.
    const untagged = await build(ctx, root, files);
    expect(untagged.rows.roll_calls?.length).toBeGreaterThan(0);
    expect(untagged.rows.member_votes?.length).toBeGreaterThan(0);
    expect(untagged.rows.measures?.length).toBeGreaterThan(0);
    expect(untagged.rows.measure_labels).toEqual([]);
    expect(untagged.rows.record_body_members?.length).toBeGreaterThan(0);
    // Cost guard: unselected votes stay selected=false and trigger zero extra tag_only label jobs.
    expect(output.selection.some((row) => !row.selected)).toBe(true);
    expect(untagged.tagJobs).toHaveLength(1);
    expect(untagged.tagJobs[0]?.versionKey).toBe(tag.versionKey);
    // Once tag findings exist for matter 500, its label attaches while untagged readable votes still appear.
    await putTagFindings(ctx.bucket, {
      versionKey: tag.versionKey,
      textSha256: tag.textSha256,
      tags: [{ issue: 'rent-housing', quote: RENT_QUOTE }],
    });
    const tagged = await build(ctx, root, files);
    expect(tagged.rows.measures?.map((row) => row.source_key)).toContain(
      'legistar:fixture-city:500',
    );
    expect(tagged.rows.roll_calls?.length).toBeGreaterThan(0);
    expect(tagged.rows.measure_labels).toHaveLength(1);
    expect(tagged.rows.measure_labels?.[0]).toMatchObject({
      method: 'tag_only',
      issue_id: 'rent-housing',
      yes_means: null,
      family_id: null,
      clean: null,
      country: null,
    });
    const sent = new Set(tagged.rows.roll_calls?.map((row) => row.source_key));
    for (const vote of tagged.rows.member_votes ?? [])
      expect(sent.has(vote.roll_call_key)).toBe(true);
    expect(tagged.rows.measure_versions?.map((row) => row.source_key)).toEqual([tag.versionKey]);
  });

  it('holds and counts local votes with bare-number, file-name, or consent-agenda titles and keeps named vs tally-derived votes separate', async () => {
    const { root, files } = await cityRoot('pass');
    const { ctx, output } = await cityLocalRun(files);
    const baseMeasure = output.measures[0];
    const baseRoll = output.rollCalls[0];
    if (baseMeasure === undefined || baseRoll === undefined) {
      throw new Error('missing fixture local rows');
    }
    // Rewrite the local output with:
    //  - 1 readable older-than-30-days topicless named vote (must publish across full window!)
    //  - 1 readable tally-derived vote (must stay distinct from named votes)
    //  - 3 unreadable-title votes: bare number, file name, consent agenda (must be held & counted!)
    const extraMeasures = [
      {
        ...baseMeasure,
        source_key: `${CITY}:701`,
        identifier: 'Ord. 2024-11',
        title: 'Park trail resurfacing contract for Oak Ridge Park',
      },
      {
        ...baseMeasure,
        source_key: `${CITY}:702`,
        identifier: 'Res. 2025-02',
        title: 'Water main replacement bond authorization',
      },
      {
        ...baseMeasure,
        source_key: `${CITY}:703`,
        identifier: '2025-03',
        title: '2025-03',
      },
      {
        ...baseMeasure,
        source_key: `${CITY}:704`,
        identifier: 'Attach 4',
        title: 'council_agenda_2025_04.pdf',
      },
      {
        ...baseMeasure,
        source_key: `${CITY}:705`,
        identifier: 'Consent',
        title: 'Consent Agenda',
      },
    ];
    const extraRolls = [
      {
        ...baseRoll,
        source_key: `${CITY}:9701`,
        measure_key: `${CITY}:701`,
        measure_title: extraMeasures[0]?.title ?? null,
        vote_date: '2025-01-15',
        version_key: null,
        not_counted_reason: 'not_contested' as const,
        yes_count: 4,
        no_count: 0,
        contest: 'unanimous' as const,
      },
      {
        ...baseRoll,
        source_key: `${CITY}:9702`,
        measure_key: `${CITY}:702`,
        measure_title: extraMeasures[1]?.title ?? null,
        vote_date: '2025-03-10',
        version_key: null,
        not_counted_reason: 'not_contested' as const,
        yes_count: 4,
        no_count: 0,
        contest: 'unanimous' as const,
        vote_basis: 'tally_derived' as const,
      },
      {
        ...baseRoll,
        source_key: `${CITY}:9703`,
        measure_key: `${CITY}:703`,
        measure_title: '2025-03',
        vote_date: '2025-04-01',
        version_key: null,
        not_counted_reason: 'not_contested' as const,
        yes_count: 4,
        no_count: 0,
        contest: 'unanimous' as const,
      },
      {
        ...baseRoll,
        source_key: `${CITY}:9704`,
        measure_key: `${CITY}:704`,
        measure_title: 'council_agenda_2025_04.pdf',
        vote_date: '2025-04-02',
        version_key: null,
        not_counted_reason: 'not_contested' as const,
        yes_count: 4,
        no_count: 0,
        contest: 'unanimous' as const,
      },
      {
        ...baseRoll,
        source_key: `${CITY}:9705`,
        measure_key: `${CITY}:705`,
        measure_title: 'Consent Agenda',
        vote_date: '2025-04-03',
        version_key: null,
        not_counted_reason: 'not_contested' as const,
        yes_count: 4,
        no_count: 0,
        contest: 'unanimous' as const,
      },
    ];
    const extraVotes = extraRolls.map((rc) => ({
      source_key: `${rc.source_key}|${person(1)}`,
      roll_call_key: rc.source_key,
      person_key: person(1),
      option: 'yes' as const,
    }));
    const extraSelection = extraMeasures.map((m) => ({
      body_key: CITY,
      measure_key: m.source_key,
      selected: false,
      basis: null,
      lopsided_only: false,
      screen: null,
    }));
    const f = RECORDS_INGEST_FILES;
    await runStage(
      {
        id: LOCAL_STAGE,
        milestone: 15,
        blockingChecks: [],
        states: () => Promise.resolve(['ZZ']),
        async run(_ctx, _state, out) {
          const filesToWrite: [string, readonly unknown[]][] = [
            [f.rollCalls, extraRolls],
            [f.memberVotes, extraVotes],
            [f.members, output.service],
            [f.measures, extraMeasures],
            [f.versions, []],
            [f.selection, extraSelection],
            [f.bodyStatus, output.bodyStatus],
            [f.personMatches, output.personMatches],
          ];
          const written = [];
          for (const [name, list] of filesToWrite) {
            written.push(
              await out.out.writeRows(name, list as readonly Readonly<Record<string, unknown>>[]),
            );
          }
          return { files: written, checks: [], datasets: {} };
        },
      },
      ctx,
      ['ZZ'],
      { dryRun: false },
    );
    // Default build holds tally-derived rows back until the target loader accepts vote_basis.
    const heldDefault = await build(ctx, root, files);
    expect(heldDefault.bodies[0]).toMatchObject({
      unreadable_title_held: 3,
      roll_calls_out: 1,
      named_roll_calls_out: 1,
      tally_derived_roll_calls_out: 0,
      tally_derived_roll_calls_held: 1,
      selected: 0,
    });
    expect(heldDefault.rows.roll_calls?.map((rc) => rc.source_key)).toEqual([`${CITY}:9701`]);
    expect(heldDefault.rows.member_votes?.every((v) => v.roll_call_key === `${CITY}:9701`)).toBe(
      true,
    );

    const out = await build(ctx, root, files, { includeTallyDerived: true });
    const bodyCount = out.bodies[0];
    expect(bodyCount?.unreadable_title_held).toBe(3);
    expect(bodyCount?.roll_calls_out).toBe(2);
    expect(bodyCount?.named_roll_calls_out).toBe(1);
    expect(bodyCount?.tally_derived_roll_calls_out).toBe(1);
    expect(bodyCount?.tally_derived_roll_calls_held).toBe(0);
    expect(bodyCount?.selected).toBe(0);
    expect(out.tagJobs).toEqual([]);
    // Only the two readable-title measures go out (including the 2024 vote far older than 30 days).
    expect(out.rows.roll_calls?.map((rc) => rc.source_key).sort()).toEqual([
      `${CITY}:9701`,
      `${CITY}:9702`,
    ]);
    const separated = separateByVoteBasis(out.rows.roll_calls ?? []);
    expect(separated.named.map((rc) => rc.source_key)).toEqual([`${CITY}:9701`]);
    expect(separated.tallyDerived.map((rc) => rc.source_key)).toEqual([`${CITY}:9702`]);
    // Member votes inherit tally_derived separation strictly from their roll call.
    const votes = out.rows.member_votes ?? [];
    const namedVote = votes.find((v) => v.roll_call_key === `${CITY}:9701`);
    const derivedVote = votes.find((v) => v.roll_call_key === `${CITY}:9702`);
    expect(voteBasisOf(namedVote ?? {})).toBe('named');
    expect(voteBasisOf(derivedVote ?? {})).toBe('tally_derived');
  });

  it('local claims are always empty', async () => {
    const { root, files } = await cityRoot('pass');
    const { ctx, output } = await cityLocalRun(files);
    const tag = job(output);
    await putTagFindings(ctx.bucket, {
      versionKey: tag.versionKey,
      textSha256: tag.textSha256,
      tags: [{ issue: 'rent-housing', quote: RENT_QUOTE }],
    });
    const out = await buildLocalBodies(ctx, 'ZZ', {
      bodies: files.bodies ?? [],
      legistarClients: files.legistarClients ?? null,
      audits: new Map(),
      people: await readPeopleFacts(ctx),
      repoRoot: root,
      links: reviewedPriorOffice(files.priorOffice ?? null),
      families: [],
      fairnessSigned: true,
    });
    expect(out.rows.roll_calls?.length).toBeGreaterThan(0);
    expect(out.rows.position_claims).toEqual([]);
    expect(out.checks.some((line) => line.name.startsWith('local_claim'))).toBe(false);
    expect(out.rows.record_bodies?.[0]?.stage).not.toBe('directed');
  });
});

describe('buildMinutesBodies', () => {
  /** A memory bucket with the fixture people, the minutes body and its output of two meetings. */
  async function minutesWorld(opts: { readonly failed?: boolean } = {}) {
    const bucket = createMemoryBucket();
    const ctx = buildContext(bucket, { now: MINUTES_NOW });
    await publishLocalPeople(bucket);
    await writeMinutesBodies(bucket);
    const rows = await writeMinutesOutput(ctx, { meetings: 2, ...opts });
    return { ctx, rows, people: await readPeopleFacts(ctx) };
  }

  it("a minutes output older than 15 days turns the state's minutes bodies no_vote_data", async () => {
    const { ctx, rows, people } = await minutesWorld();
    for (const version of rows.versions) {
      await putTagFindings(ctx.bucket, {
        versionKey: version.source_key,
        textSha256: version.text_sha256 ?? '',
        tags: [{ issue: 'public-money', quote: TAG_QUOTE }],
      });
    }
    const audits = new Map([['ZZ', minutesAudits('2025-12-10')]]);
    const fresh = await buildMinutesBodies(ctx, 'ZZ', { people, minutesAudits: audits });
    expect(fresh.output).toBe('read');
    expect(fresh.rows.record_bodies?.[0]).toMatchObject({
      source_key: MINUTES_BODY,
      coverage: 'votes',
      stage: 'listed',
    });
    expect(fresh.rows.roll_calls?.length).toBe(2);
    for (const rollCall of fresh.rows.roll_calls ?? []) {
      expect(rollCall).toMatchObject({ read_from: 'minutes' });
      expect(rollCall.source_quote?.length).toBeGreaterThanOrEqual(20);
    }
    // Within the 15 days the same output is read; a day past them it is not.
    // The age counts from the output's own finish time.
    const output = await readMinutesOutput(ctx, 'ZZ');
    if (output === null) throw new Error('no minutes output');
    const finished = Date.parse(output.finishedAt);
    const within = new Date(finished + (LOCAL_OUTPUT_MAX_AGE_DAYS - 1) * 86_400_000);
    const kept = await buildMinutesBodies(
      { ...ctx, now: within, today: within.toISOString().slice(0, 10) },
      'ZZ',
      { people, minutesAudits: audits },
    );
    expect(kept.output).toBe('read');
    const later = new Date(finished + (LOCAL_OUTPUT_MAX_AGE_DAYS + 1) * 86_400_000);
    const stale = await buildMinutesBodies(
      { ...ctx, now: later, today: later.toISOString().slice(0, 10) },
      'ZZ',
      { people, minutesAudits: audits },
    );
    expect(stale.output).toBe('stale');
    expect(stale.rows.record_bodies?.[0]).toMatchObject({
      source_key: MINUTES_BODY,
      coverage: 'no_vote_data',
      coverage_reason: 'stale_output',
      stage: 'off',
    });
    for (const name of ['roll_calls', 'member_votes', 'measures', 'measure_labels'] as const) {
      expect(stale.rows[name], name).toEqual([]);
    }
    expect(stale.checks.find((line) => line.name === `recall:${MINUTES_BODY}`)?.detail).toBe(
      'stage=off; reason=coverage',
    );
  });

  it('a failed minutes body is no_vote_data adapter_failed, while an untagged body still sends readable-title votes', async () => {
    const failed = await minutesWorld({ failed: true });
    const out = await buildMinutesBodies(failed.ctx, 'ZZ', {
      people: failed.people,
      minutesAudits: new Map(),
    });
    expect(out.rows.record_bodies?.[0]).toMatchObject({
      coverage: 'no_vote_data',
      coverage_reason: 'adapter_failed',
      stage: 'off',
    });
    expect(out.rows.roll_calls).toEqual([]);
    const untagged = await minutesWorld();
    const quiet = await buildMinutesBodies(untagged.ctx, 'ZZ', {
      people: untagged.people,
      minutesAudits: new Map(),
    });
    expect(quiet.rows.record_bodies?.[0]).toMatchObject({ coverage: 'votes', stage: 'off' });
    // Readable-title minutes roll calls go out even before tags arrive, with no measure labels.
    expect(quiet.rows.roll_calls).toHaveLength(2);
    expect(quiet.rows.measure_labels).toEqual([]);
    expect(quiet.bodies[0]?.unreadable_title_held).toBe(0);
    // Each selected item's tag document is still queued strictly by the selection rule.
    expect(quiet.tagJobs.map((entry) => entry.body)).toEqual([MINUTES_BODY, MINUTES_BODY]);
    expect(quiet.checks.find((line) => line.name === `motion_rules:${MINUTES_BODY}`)?.detail).toBe(
      'stage=off; reason=minutes_audit',
    );
    // A scope with no minutes bodies file has none.
    expect(
      (
        await buildMinutesBodies(untagged.ctx, 'MI', {
          people: untagged.people,
          minutesAudits: new Map(),
        })
      ).bodies,
    ).toEqual([]);
  });

  it('omits member and vote rows whose person is absent from the edition and counts omissions per body', async () => {
    const { people } = await minutesWorld();
    expect(knownPerson(people, 'filing:missing-candidate')).toBe(false);

    const knownKey = [...people.known][0];
    if (knownKey === undefined) throw new Error('expected at least one fixture person');

    const filtered = filterKnownRecordRows(people, {
      votes: [
        {
          source_key: 'rc:1|' + knownKey,
          roll_call_key: 'rc:1',
          person_key: knownKey,
          option: 'yes',
        },
        {
          source_key: 'rc:1|filing:missing-candidate',
          roll_call_key: 'rc:1',
          person_key: 'filing:missing-candidate',
          option: 'no',
        },
      ],
      members: [
        {
          source_key: `${MINUTES_BODY}|${knownKey}`,
          body_key: MINUTES_BODY,
          person_key: knownKey,
          office_key: null,
          first_day: '2025-01-01',
          last_day: null,
          is_current: true,
          roll_calls_in_service: 1,
          roll_calls_linked: 1,
          complete: true,
          votes_cast: 1,
        },
        {
          source_key: `${MINUTES_BODY}|filing:missing-candidate`,
          body_key: MINUTES_BODY,
          person_key: 'filing:missing-candidate',
          office_key: null,
          first_day: '2025-01-01',
          last_day: null,
          is_current: true,
          roll_calls_in_service: 1,
          roll_calls_linked: 1,
          complete: true,
          votes_cast: 1,
        },
      ],
    });
    expect(filtered.members.map((m) => m.person_key)).toEqual([knownKey]);
    expect(filtered.membersOmitted).toBe(1);
    expect(filtered.votes.map((v) => v.person_key)).toEqual([knownKey]);
    expect(filtered.votesOmitted).toBe(1);

    const omitted = omitUnknownPeopleRows(
      {
        rollCalls: [
          {
            source_key: 'rc:1',
            body_key: MINUTES_BODY,
            measure_key: `${MINUTES_BODY}:m1`,
            version_key: null,
            vote_date: '2025-11-01',
            session: '2025',
            roll_number: '1',
            motion_text: 'Adopt',
            kind: 'passage',
            yes_relation: 'for_measure',
            fast_track_statute: null,
            contest: 'contested',
            yes_count: 1,
            no_count: 1,
            present_count: 0,
            not_voting_count: 0,
            party_tallies: null,
            result: 'passed',
            passed: true,
            not_counted_reason: null,
            source_url: 'https://fixture.example.test/minutes',
            checked_at: '2025-12-01T00:00:00.000Z',
            read_from: 'minutes',
            source_quote: 'Adopted by a recorded roll call vote.',
          },
        ],
        memberVotes: [
          {
            source_key: 'rc:1|' + knownKey,
            roll_call_key: 'rc:1',
            person_key: knownKey,
            option: 'yes',
          },
        ],
        members: [
          {
            source_key: `${MINUTES_BODY}|${knownKey}`,
            body_key: MINUTES_BODY,
            person_key: knownKey,
            office_key: null,
            first_day: '2025-01-01',
            last_day: null,
            is_current: true,
            roll_calls_in_service: 1,
            roll_calls_linked: 1,
            complete: true,
            votes_cast: 1,
          },
          {
            source_key: `${MINUTES_BODY}|roster:absent-person`,
            body_key: MINUTES_BODY,
            person_key: 'roster:absent-person',
            office_key: null,
            first_day: '2025-01-01',
            last_day: null,
            is_current: true,
            roll_calls_in_service: 1,
            roll_calls_linked: 1,
            complete: true,
            votes_cast: 1,
          },
        ],
      },
      people.known,
    );
    expect(omitted.members.map((m) => m.person_key)).toEqual([knownKey]);
    expect(omitted.membersOmitted).toBe(1);
    expect(omitted.membersByBody).toEqual({ [MINUTES_BODY]: 1 });
    expect(omitted.byBody).toEqual({ [MINUTES_BODY]: 1 });
  });

  it('minutes bodies include unselected topicless votes across the window, hold unreadable titles, and separate tally-derived votes', async () => {
    const bucket = createMemoryBucket();
    const ctx = buildContext(bucket, { now: MINUTES_NOW });
    await publishLocalPeople(bucket);
    await writeMinutesBodies(bucket);
    const readableTopicless = {
      ...meetingItem(1),
      ordinal: 1,
      title: 'Authorize municipal playground fence replacement',
      titleWhole: 'Authorize municipal playground fence replacement',
      unanimous: true,
      voteBasis: 'tally_derived' as const,
      meetingDate: '2024-05-15',
      votes: [
        { name: 'Fixture Member 1', option: 'yes' as const, voteBasis: 'tally_derived' as const },
        { name: 'Fixture Member 2', option: 'yes' as const, voteBasis: 'tally_derived' as const },
        { name: 'Fixture Member 3', option: 'yes' as const, voteBasis: 'tally_derived' as const },
        { name: 'Fixture Member 4', option: 'abstain' as const, voteBasis: 'named' as const },
      ],
      sourceQuote: VOTES_QUOTE,
    };
    const unreadableConsent = {
      ...meetingItem(2),
      ordinal: 2,
      title: 'Consent Agenda',
      titleWhole: 'Consent Agenda',
      unanimous: true,
      voteBasis: 'named' as const,
      meetingDate: '2025-12-06',
      votes: [
        { name: 'Fixture Member 1', option: 'yes' as const, voteBasis: 'named' as const },
        { name: 'Fixture Member 2', option: 'yes' as const, voteBasis: 'named' as const },
      ],
    };
    const unreadableFile = {
      ...meetingItem(2),
      ordinal: 3,
      title: '2025_12_06_packet.pdf',
      titleWhole: '2025_12_06_packet.pdf',
      unanimous: true,
      voteBasis: 'named' as const,
      meetingDate: '2025-12-06',
      votes: [{ name: 'Fixture Member 1', option: 'yes' as const, voteBasis: 'named' as const }],
    };
    const rows = buildMinutesBodyRows({
      bodyKey: MINUTES_BODY,
      scope: 'ZZ',
      units: [
        {
          textSha256: meetingSha(10),
          documentUrl: `https://${MINUTES_HOST}/minutes/2024-05-15.html`,
          items: [readableTopicless, unreadableConsent, unreadableFile],
        },
      ],
      holders: [1, 2, 3, 4].map((n) => ({
        person: person(n),
        office: `fixture-city-council-${String(n)}`,
        name: `Fixture Member ${String(n)}`,
        lastName: 'Member',
        since: '2024-01-02',
      })),
      aliases: [1, 2, 3, 4].map((n) => ({
        source_name: `Fixture Member ${String(n)}`,
        person: person(n),
      })),
      salience: [],
      checkedAt: MINUTES_NOW,
      today: MINUTES_NOW.slice(0, 10),
    });
    // Cost guard: none of the unanimous non-salient items is selected for paid tagging.
    expect(rows.selection.every((s) => !s.selected)).toBe(true);
    expect(rows.versions).toEqual([]);
    const f = MINUTES_FILES;
    await runStage(
      {
        id: MINUTES_STAGE,
        milestone: 16,
        blockingChecks: [],
        states: () => Promise.resolve(['ZZ']),
        async run(_ctx, _state, out) {
          const filesToWrite: [string, readonly unknown[]][] = [
            [f.rollCalls, rows.rollCalls],
            [f.memberVotes, rows.memberVotes],
            [f.measures, rows.measures],
            [f.versions, rows.versions],
            [f.selection, rows.selection],
            [f.bodyStatus, [statusRow({ meetingsAgreed: 2 })]],
            [f.personLinks, rows.personLinks],
            [f.personMatches, rows.personMatches],
          ];
          const written = [];
          for (const [name, list] of filesToWrite) {
            written.push(
              await out.out.writeRows(name, list as readonly Readonly<Record<string, unknown>>[]),
            );
          }
          return { files: written, checks: [], datasets: {} };
        },
      },
      ctx,
      ['ZZ'],
      { dryRun: false },
    );
    const people = await readPeopleFacts(ctx);
    // Default build holds tally-derived minutes roll calls until the loader accepts vote_basis.
    const heldDefault = await buildMinutesBodies(ctx, 'ZZ', {
      people,
      minutesAudits: new Map([['ZZ', minutesAudits('2025-12-10')]]),
    });
    expect(heldDefault.bodies[0]).toMatchObject({
      selected: 0,
      roll_calls_out: 0,
      unreadable_title_held: 2,
      named_roll_calls_out: 0,
      tally_derived_roll_calls_out: 0,
      tally_derived_roll_calls_held: 1,
    });
    expect(heldDefault.rows.roll_calls).toEqual([]);
    expect(heldDefault.rows.member_votes).toEqual([]);

    const built = await buildMinutesBodies(ctx, 'ZZ', {
      people,
      minutesAudits: new Map([['ZZ', minutesAudits('2025-12-10')]]),
      includeTallyDerived: true,
    });
    expect(built.tagJobs).toEqual([]);
    expect(built.bodies[0]).toMatchObject({
      selected: 0,
      roll_calls_out: 1,
      unreadable_title_held: 2,
      named_roll_calls_out: 0,
      tally_derived_roll_calls_out: 1,
      tally_derived_roll_calls_held: 0,
    });
    expect(built.rows.roll_calls).toHaveLength(1);
    expect(built.rows.roll_calls?.[0]?.vote_basis).toBe('tally_derived');
    const abstainer = built.rows.member_votes?.find((v) => v.person_key === person(4));
    const derivedYes = built.rows.member_votes?.find((v) => v.person_key === person(1));
    expect(abstainer?.vote_basis).toBe('named');
    expect(derivedYes?.vote_basis).toBe('tally_derived');
  });

  it('excludes tally-derived votes from member votes_cast counts while counting named votes', async () => {
    const bucket = createMemoryBucket();
    const ctx = buildContext(bucket, { now: MINUTES_NOW });
    await publishLocalPeople(bucket);
    await writeMinutesBodies(bucket);
    const named1 = {
      ...meetingItem(1),
      ordinal: 1,
      title: 'Adopt municipal park lighting schedule',
      titleWhole: 'Adopt municipal park lighting schedule',
      unanimous: false,
      voteBasis: 'named' as const,
      meetingDate: '2025-11-10',
      votes: [{ name: 'Fixture Member 1', option: 'yes' as const, voteBasis: 'named' as const }],
      sourceQuote: VOTES_QUOTE,
    };
    const named2 = {
      ...meetingItem(1),
      ordinal: 2,
      title: 'Approve sidewalk repair contract',
      titleWhole: 'Approve sidewalk repair contract',
      unanimous: false,
      voteBasis: 'named' as const,
      meetingDate: '2025-11-11',
      votes: [{ name: 'Fixture Member 1', option: 'no' as const, voteBasis: 'named' as const }],
      sourceQuote: VOTES_QUOTE,
    };
    const derivedItems = [3, 4, 5].map((ordinal) => ({
      ...meetingItem(1),
      ordinal,
      title: `Authorize street resurfacing parcel ${String(ordinal)}`,
      titleWhole: `Authorize street resurfacing parcel ${String(ordinal)}`,
      unanimous: true,
      voteBasis: 'tally_derived' as const,
      meetingDate: `2025-11-1${String(ordinal)}`,
      votes: [
        { name: 'Fixture Member 1', option: 'yes' as const, voteBasis: 'tally_derived' as const },
      ],
      sourceQuote: VOTES_QUOTE,
    }));
    const rows = buildMinutesBodyRows({
      bodyKey: MINUTES_BODY,
      scope: 'ZZ',
      units: [
        {
          textSha256: meetingSha(11),
          documentUrl: `https://${MINUTES_HOST}/minutes/2025-11-15.html`,
          items: [named1, named2, ...derivedItems],
        },
      ],
      holders: [
        {
          person: person(1),
          office: 'fixture-city-council-1',
          name: 'Fixture Member 1',
          lastName: 'Member',
          since: '2024-01-02',
        },
      ],
      aliases: [{ source_name: 'Fixture Member 1', person: person(1) }],
      salience: [],
      checkedAt: MINUTES_NOW,
      today: MINUTES_NOW.slice(0, 10),
    });
    const f = MINUTES_FILES;
    await runStage(
      {
        id: MINUTES_STAGE,
        milestone: 16,
        blockingChecks: [],
        states: () => Promise.resolve(['ZZ']),
        async run(_ctx, _state, out) {
          const filesToWrite: [string, readonly unknown[]][] = [
            [f.rollCalls, rows.rollCalls],
            [f.memberVotes, rows.memberVotes],
            [f.measures, rows.measures],
            [f.versions, rows.versions],
            [f.selection, rows.selection],
            [f.bodyStatus, [statusRow({ meetingsAgreed: 2 })]],
            [f.personLinks, rows.personLinks],
            [f.personMatches, rows.personMatches],
          ];
          const written = [];
          for (const [name, list] of filesToWrite) {
            written.push(
              await out.out.writeRows(name, list as readonly Readonly<Record<string, unknown>>[]),
            );
          }
          return { files: written, checks: [], datasets: {} };
        },
      },
      ctx,
      ['ZZ'],
      { dryRun: false },
    );
    const people = await readPeopleFacts(ctx);
    const heldDefault = await buildMinutesBodies(ctx, 'ZZ', {
      people,
      minutesAudits: new Map([['ZZ', minutesAudits('2025-12-10')]]),
    });
    const defaultMember = heldDefault.rows.record_body_members?.find(
      (m) => m.person_key === person(1),
    );
    expect(defaultMember?.votes_cast).toBe(2);

    const included = await buildMinutesBodies(ctx, 'ZZ', {
      people,
      minutesAudits: new Map([['ZZ', minutesAudits('2025-12-10')]]),
      includeTallyDerived: true,
    });
    const includedMember = included.rows.record_body_members?.find(
      (m) => m.person_key === person(1),
    );
    expect(includedMember?.votes_cast).toBe(2);
  });
});
