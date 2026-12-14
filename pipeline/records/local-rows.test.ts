import { createHash } from 'node:crypto';
import { splitTagDocument } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import type { LocalSalienceFile } from '../lib/data-files.ts';
import {
  CHECKED_AT,
  a2govReplies,
  clientInput,
  emeryvilleReplies,
  fixtureBody,
  fixtureClient,
  fromReplies,
  harness,
  itemFixture,
  legistarJson,
  localFiles,
  matterFixture,
  seattleReplies,
  snapshotOf,
  tally,
  votesFixture,
} from './__fixtures__/local/zz-local.ts';
import { runClientHead } from './local-client.ts';
import type { ClientRun, ClientSnapshot } from './local-client.ts';
import { buildLocalBodyRows, classifyLocal, cutAtSpace, localRollCalls } from './local-rows.ts';
import type { LocalBodyRows } from './local-rows.ts';

const SALIENCE: LocalSalienceFile = localFiles().localSalience ?? [];

function sha(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function fixtureRows(
  snapshot: ClientSnapshot,
  texts: ReadonlyMap<string, string> = new Map(),
): LocalBodyRows {
  return buildLocalBodyRows({
    body: fixtureBody('legistar:fixture-city'),
    client: fixtureClient('fixture-city'),
    snapshot,
    salience: SALIENCE,
    officeRecords: [],
    texts,
    checkedAt: CHECKED_AT,
  });
}

// The saved clients' replies and the main body id each one's head reads.
const SAVED_CITIES = {
  seattle: { replies: seattleReplies, mainBody: '138' },
  a2gov: { replies: a2govReplies, mainBody: '1' },
  emeryville: { replies: emeryvilleReplies, mainBody: '1' },
} as const;

async function savedCity(
  slug: 'seattle' | 'a2gov' | 'emeryville',
): Promise<{ run: ClientRun; rows: LocalBodyRows }> {
  const saved = SAVED_CITIES[slug];
  const replies = await saved.replies();
  const { ctx } = harness(fromReplies(replies));
  const mainBody = saved.mainBody;
  const input = clientInput(slug, {
    state: {
      main_body_id: mainBody,
      had_events: true,
      last_event_on: null,
      processed_on: null,
      backfill_before: null,
      backfill_done: false,
      head_marks: [],
    },
  });
  const run = await runClientHead(ctx, input);
  expect(run.status).toBe('ok');
  expect(run.headCompleted).toBe(true);
  const rows = buildLocalBodyRows({
    body: input.body,
    client: input.client,
    snapshot: run.snapshot,
    salience: SALIENCE,
    officeRecords: run.officeRecords,
    texts: new Map(),
    checkedAt: CHECKED_AT,
  });
  return { run, rows };
}

describe('local roll calls (TEST-records-local)', () => {
  it('a saved Seattle item with In Favor and Opposed becomes a passage roll call with its tallies', async () => {
    const saved = (await legistarJson('zz-seattle-votes-split.json')) as {
      VoteValueName: string;
    }[];
    const yes = saved.filter((vote) => vote.VoteValueName === 'In Favor').length;
    const no = saved.filter((vote) => vote.VoteValueName === 'Opposed').length;
    const { rows } = await savedCity('seattle');
    const split = rows.rollCalls.find((row) => row.source_key === 'legistar:seattle:81003');
    expect(split).toMatchObject({
      kind: 'passage',
      yes_relation: 'for_measure',
      rule_id: 'action:0',
      yes_count: yes,
      no_count: no,
      party_tallies: null,
      measure_key: 'legistar:seattle:17002',
      measure_type: 'local_matter',
      cross_check: 'legistar',
      tally_only: false,
      vote_date: '2025-12-02',
      session: '2025',
      fast_track_statute: null,
    });
    const least = Math.min(yes, no);
    const contest = least === 0 ? 'unanimous' : least * 10 >= yes + no ? 'contested' : 'lopsided';
    expect(split?.contest).toBe(contest);
    expect(split?.source_url.startsWith('https://seattle.legistar.com/MeetingDetail.aspx')).toBe(
      true,
    );
    // The unanimous ordinance's action is listed as final too; its absent member is not voting.
    const unanimous = rows.rollCalls.find((row) => row.source_key === 'legistar:seattle:81004');
    expect(unanimous).toMatchObject({ kind: 'passage', rule_id: 'action:1', no_count: 0 });
    expect(unanimous?.not_voting_count).toBeGreaterThan(0);
    // The item with no action and the two voice votes are not roll calls.
    expect(rows.rollCalls.map((row) => row.source_key)).toEqual([
      'legistar:seattle:81003',
      'legistar:seattle:81004',
    ]);
    expect(rows.counts['no_action']).toBe(1);
    expect(rows.counts['voice_vote']).toBe(2);
  });

  it('an Ann Arbor amendment vote and final vote: only the final is the action on the matter', async () => {
    const { rows } = await savedCity('a2gov');
    const byKey = new Map(rows.rollCalls.map((row) => [row.source_key, row]));
    expect(byKey.get('legistar:a2gov:92001')).toMatchObject({
      kind: 'unknown',
      yes_relation: 'none',
      rule_id: null,
      not_counted_reason: 'motion_kind',
      question: 'Amended',
    });
    expect(byKey.get('legistar:a2gov:92002')).toMatchObject({
      kind: 'unknown',
      not_counted_reason: 'motion_kind',
      question: 'Amendment Failed',
    });
    expect(byKey.get('legistar:a2gov:92003')).toMatchObject({
      kind: 'passage',
      yes_relation: 'for_measure',
      rule_id: 'action:0',
      question: 'Approved as Amended',
    });
    // All three are on one matter; the fourth item has no member vote (a voice vote).
    expect([...byKey.values()].map((row) => row.measure_key)).toEqual([
      'legistar:a2gov:44583',
      'legistar:a2gov:44583',
      'legistar:a2gov:44583',
    ]);
    expect(rows.measures.map((row) => row.source_key)).toEqual(['legistar:a2gov:44583']);
  });

  it('an unknown action is listed as written and never final', () => {
    const snapshot = snapshotOf(
      [
        itemFixture('701', { action_name: 'Referred to Fixture Committee' }),
        itemFixture('702', { passed: null, matter_id: '501' }),
        itemFixture('703', { action_name: '  passed  ', matter_id: '502' }),
      ],
      [...tally('701', 7, 2), ...tally('702', 7, 2), ...tally('703', 7, 2)],
    );
    const { rollCalls } = localRollCalls({
      body: fixtureBody('legistar:fixture-city'),
      client: fixtureClient('fixture-city'),
      snapshot,
      checkedAt: CHECKED_AT,
    });
    const classified = classifyLocal(fixtureClient('fixture-city'), rollCalls);
    expect(classified.map((row) => [row.question, row.kind, row.rule_id])).toEqual([
      ['Referred to Fixture Committee', 'unknown', null],
      ['Passed', 'unknown', null],
      ['  passed  ', 'passage', 'action:0'],
    ]);
  });

  it('voice votes, blank values and attendance are not roll calls', () => {
    const snapshot = snapshotOf(
      [itemFixture('711'), itemFixture('712'), itemFixture('713'), itemFixture('714')],
      [
        ...votesFixture('712', ['In Favor', '', 'Opposed']),
        ...votesFixture('713', ['Present', 'Absent', 'Present']),
        ...votesFixture('714', ['Aye', 'Aye', 'Fixture Value']),
      ],
    );
    const result = localRollCalls({
      body: fixtureBody('legistar:fixture-city'),
      client: fixtureClient('fixture-city'),
      snapshot,
      checkedAt: CHECKED_AT,
    });
    expect(result.rollCalls).toEqual([]);
    expect(result.counts).toMatchObject({
      voice_vote: 1,
      vote_value_unknown: 2,
      attendance_only: 1,
    });
    expect(result.unknownValues).toEqual(['', 'Fixture Value']);
  });

  it('an item before the window or with no matter is not a roll call', () => {
    const snapshot = snapshotOf(
      [itemFixture('721', { event_date: '2024-12-31' }), itemFixture('722', { matter_id: null })],
      [...tally('721', 7, 2), ...tally('722', 7, 2)],
    );
    const result = localRollCalls({
      body: fixtureBody('legistar:fixture-city'),
      client: fixtureClient('fixture-city'),
      snapshot,
      checkedAt: CHECKED_AT,
    });
    expect(result.rollCalls).toEqual([]);
    expect(result.counts).toMatchObject({ before_window: 1, no_matter: 1 });
  });
});

describe('selection rule 4', () => {
  it('a Seattle-style unanimous tax abatement matched by the salience list is selected', () => {
    const rows = fixtureRows(
      snapshotOf(
        [
          itemFixture('731', {
            matter_title: 'Approve a tax abatement agreement with Fixture Corp',
          }),
        ],
        tally('731', 9, 0),
      ),
    );
    expect(rows.selection).toEqual([
      {
        body_key: 'legistar:fixture-city',
        measure_key: 'legistar:fixture-city:500',
        selected: true,
        basis: 'local_salience',
        lopsided_only: false,
        screen: null,
      },
    ]);
    expect(rows.rollCalls[0]?.contest).toBe('unanimous');
  });

  it('a 7-2 vote is selected for its dissent', () => {
    const rows = fixtureRows(snapshotOf([itemFixture('732')], tally('732', 7, 2)));
    expect(rows.selection[0]).toMatchObject({ selected: true, basis: 'local_dissent' });
  });

  it('a 9-0 appointment is not selected', () => {
    const rows = fixtureRows(
      snapshotOf(
        [
          itemFixture('733', {
            matter_title: 'Appointment of Fixture Member 4 to the Fixture Board',
          }),
        ],
        tally('733', 9, 0),
      ),
    );
    expect(rows.selection[0]).toMatchObject({ selected: false, basis: null });
    expect(rows.versionMap[0]).toMatchObject({ version_key: null, reason: 'no_version' });
  });
});

describe('the text at the action', () => {
  const TITLE = 'Fixture ordinance on fixture matters';
  const TEXT_ONE = 'Fixture text, version one.';
  const TEXT_TWO = `${'\u{1D538}'.repeat(100)}${'a'.repeat(24_900)}`;

  function rowsOf(): LocalBodyRows {
    const one = sha(TEXT_ONE);
    const two = sha(TEXT_TWO);
    return fixtureRows(
      snapshotOf(
        [
          itemFixture('741', { matter_version: '1', matter_title: TITLE }),
          itemFixture('742', {
            matter_version: '2',
            matter_title: TITLE,
            event_date: '2025-12-09',
          }),
          itemFixture('743', { matter_id: '501', matter_version: '1' }),
        ],
        [...tally('741', 7, 2), ...tally('742', 6, 3), ...tally('743', 7, 2)],
        [
          matterFixture('500', '1', one, Array.from(TEXT_ONE).length),
          matterFixture('500', '2', two, 25_000),
          matterFixture('501', '1', null, null),
        ],
      ),
      new Map([
        [one, TEXT_ONE],
        [two, TEXT_TWO],
      ]),
    );
  }

  it('two items of one matter at versions 1 and 2 tie to two version keys', () => {
    const rows = rowsOf();
    const one = sha(TEXT_ONE);
    const two = sha(TEXT_TWO);
    expect(rows.versions.map((row) => row.source_key).sort()).toEqual(
      [
        `legistar:fixture-city:500@t${one.slice(0, 12)}`,
        `legistar:fixture-city:500@t${two.slice(0, 12)}`,
      ].sort(),
    );
    const map = new Map(rows.versionMap.map((row) => [row.roll_call_key, row]));
    expect(map.get('legistar:fixture-city:741')?.version_key).toBe(
      `legistar:fixture-city:500@t${one.slice(0, 12)}`,
    );
    expect(map.get('legistar:fixture-city:742')?.version_key).toBe(
      `legistar:fixture-city:500@t${two.slice(0, 12)}`,
    );
    const rollCall = rows.rollCalls.find((row) => row.source_key === 'legistar:fixture-city:742');
    expect(rollCall?.version_key).toBe(`legistar:fixture-city:500@t${two.slice(0, 12)}`);
  });

  it('a text of 25,000 code points is capped at 20,000 with its full-text hash kept', () => {
    const rows = rowsOf();
    const two = sha(TEXT_TWO);
    const version = rows.versions.find((row) => row.full_text_sha256 === two);
    expect(version).toMatchObject({
      version_code: `t${two.slice(0, 12)}`,
      text_basis: 'capped',
      full_text_chars: 25_000,
      version_date: null,
      division_text_sha256: [],
      code_half: null,
      source_url: 'https://fixture-city.example.test/matters/500',
    });
    const document = rows.tagDocuments.find((doc) => doc.sha256 === version?.text_sha256);
    expect(document).toBeDefined();
    const split = splitTagDocument(document?.text ?? '');
    expect(split.title).toBe(TITLE);
    expect(split.text).toBe(Array.from(TEXT_TWO).slice(0, 20_000).join(''));
    expect(version?.text_chars).toBe(Array.from(document?.text ?? '').length);
    expect(sha(document?.text ?? '')).toBe(version?.text_sha256);
    const whole = rows.versions.find((row) => row.full_text_sha256 === sha(TEXT_ONE));
    expect(whole?.text_basis).toBe('whole');
  });

  it('an empty text gives no_version and no tag document', () => {
    const rows = rowsOf();
    const map = new Map(rows.versionMap.map((row) => [row.roll_call_key, row]));
    expect(map.get('legistar:fixture-city:743')).toMatchObject({
      version_key: null,
      reason: 'no_version',
    });
    expect(rows.tagDocuments).toHaveLength(2);
    expect(
      rows.rollCalls.find((row) => row.source_key === 'legistar:fixture-city:743'),
    ).toMatchObject({ version_key: null });
  });
});

describe('titles over 2,000 characters', () => {
  it('a title of 3,000 characters is cut with an ellipsis and the document keeps it whole', () => {
    const title = Array.from({ length: 600 }, (_, i) => `w${String(i % 10)}rd`)
      .join(' ')
      .slice(0, 3000);
    expect(title).toHaveLength(2999);
    const text = 'Fixture text of the long-titled matter.';
    const rows = fixtureRows(
      snapshotOf([itemFixture('751', { matter_title: title })], tally('751', 7, 2), [
        matterFixture('500', '1', sha(text), Array.from(text).length),
      ]),
      new Map([[sha(text), text]]),
    );
    expect(rows.counts['title_cut']).toBe(1);
    const measure = rows.measures[0];
    expect(measure?.title.endsWith('…')).toBe(true);
    expect(Array.from(measure?.title ?? '').length).toBeLessThanOrEqual(2000);
    expect(title.startsWith((measure?.title ?? '').slice(0, -1))).toBe(true);
    expect(rows.rollCalls[0]?.measure_title).toBe(measure?.title);
    expect(splitTagDocument(rows.tagDocuments[0]?.text ?? '').title).toBe(title);
  });

  it('cuts at the last space at or before the limit, and an identifier at 79', () => {
    expect(cutAtSpace('aaaa bbbb', 9)).toEqual({ text: 'aaaa bbbb', cut: false });
    // The last space at or before code point 9 (the tenth is a space, past the limit).
    expect(cutAtSpace('aaaa bbbb cccc', 10)).toEqual({ text: 'aaaa…', cut: true });
    expect(cutAtSpace('aaa bbbb cccc', 10)).toEqual({ text: 'aaa bbbb…', cut: true });
    expect(cutAtSpace('x'.repeat(100), 80)).toEqual({ text: `${'x'.repeat(79)}…`, cut: true });
    const rows = fixtureRows(
      snapshotOf([itemFixture('752', { matter_file: `F ${'y'.repeat(100)}` })], tally('752', 7, 2)),
    );
    expect(rows.measures[0]?.identifier).toBe('F…');
    expect(rows.counts['title_cut']).toBe(1);
  });
});

describe('no direction, count or category', () => {
  it('no derived row carries a direction, a count or a category', async () => {
    for (const slug of ['seattle', 'a2gov', 'emeryville'] as const) {
      const { rows } = await savedCity(slug);
      expect(rows.rollCalls.length).toBeGreaterThan(0);
      for (const row of rows.rollCalls) {
        expect(row.fast_track_statute).toBeNull();
        expect(['passage', 'unknown']).toContain(row.kind);
      }
      const all = [
        ...rows.rollCalls,
        ...rows.measures,
        ...rows.versions,
        ...rows.versionMap,
        ...rows.selection,
        ...rows.service,
      ];
      for (const row of all) {
        for (const key of ['yes_means', 'category', 'advances', 'k_side']) {
          expect(Object.keys(row)).not.toContain(key);
        }
      }
    }
  });

  it('Legistar service is the office records; Emeryville has its members abstain and recuse', async () => {
    const seattle = await savedCity('seattle');
    expect(seattle.rows.service.length).toBeGreaterThan(0);
    expect(seattle.rows.service.every((row) => row.basis === 'office_records')).toBe(true);
    const emeryville = await savedCity('emeryville');
    const rollCall = emeryville.rows.rollCalls[0];
    expect(rollCall).toMatchObject({ kind: 'passage', source_key: 'legistar:emeryville:61001' });
    expect((rollCall?.present_count ?? 0) + (rollCall?.not_voting_count ?? 0)).toBeGreaterThan(0);
  });
});
