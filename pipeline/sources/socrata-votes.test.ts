import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { AUSTIN_VOTES } from './austin-votes.ts';
import { DALLAS_VOTES } from './dallas-votes.ts';
import { digitsId, localOption } from './legistar-model.ts';
import type { LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError } from './legistar.ts';
import {
  SOCRATA_FIRST_MONTHS,
  SOCRATA_PAGE,
  SOCRATA_SETS,
  SocrataRequestError,
  groupSocrataRows,
  passKey,
  socrataPassed,
  socrataFirstDay,
  socrataPageUrl,
  socrataVoteRows,
} from './socrata-votes.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'socrata-votes');
const JSON_TYPE = 'application/json;charset=utf-8';

async function savedRows(name: string): Promise<{ body: string; rows: Record<string, unknown>[] }> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  const body = Buffer.from(bytes).toString('utf8');
  return { body, rows: JSON.parse(body) as Record<string, unknown>[] }; // a saved SoQL reply is a list of rows
}

function harness(script: (url: URL, req: FetchRequest) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

function valueCounts(votes: readonly LocalVoteRow[], itemId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const vote of votes.filter((row) => row.itemId === itemId)) {
    out[vote.value] = (out[vote.value] ?? 0) + 1;
  }
  return out;
}

describe('Socrata vote sets', () => {
  it('the sets are found by slug', () => {
    expect(SOCRATA_SETS['socrata-austin']).toBe(AUSTIN_VOTES);
    expect(SOCRATA_SETS['socrata-dallas']).toBe(DALLAS_VOTES);
    expect(Object.keys(SOCRATA_SETS)).toEqual(['socrata-austin', 'socrata-dallas']);
  });

  it('the saved Austin rows group into items with their member rows', async () => {
    // Austin's 20 November 2025 council meeting, items 41 to 59 (item 44 drew the one "no").
    const { rows } = await savedRows('austin-2025-11-20.json');
    expect(rows).toHaveLength(200);
    const { items, votes, texts } = groupSocrataRows(AUSTIN_VOTES, rows);
    expect(items).toHaveLength(19);
    expect(votes).toHaveLength(200);
    const split = items.find((item) => item.agendaNumber === '251120_RG_044');
    expect(split).toMatchObject({
      itemId: digitsId('socrata', '251120_RG_044'),
      eventId: '20251120',
      eventDate: '2025-11-20',
      bodyId: null,
      actionName: 'Approved on Consent',
      passed: true,
      resultText: null,
      matterId: digitsId('socrata', '251120_RG_044'),
      matterFile: '251120_RG_044',
      matterVersion: null,
      eventUrl: null,
    });
    expect(split?.matterTitle).toMatch(
      /^Approve an ordinance designating Homestead Preservation District D/,
    );
    expect(valueCounts(votes, split?.itemId ?? '')).toEqual({ Yes: 10, No: 1 });
    const options = votes
      .filter((vote) => vote.itemId === split?.itemId)
      .map((vote) => localOption(vote.value));
    expect(options.filter((option) => option === 'no')).toHaveLength(1);
    // Withdrawn items map to not_voting and carry no pass flag.
    const withdrawn = items.find((item) => item.agendaNumber === '251120_RG_048');
    expect(withdrawn?.actionName).toBe('Withdrawn');
    expect(withdrawn?.passed).toBeNull();
    expect(valueCounts(votes, withdrawn?.itemId ?? '')).toEqual({ Withdrawn: 11 });
    expect(localOption('Withdrawn')).toBe('not_voting');
    for (const vote of votes) {
      expect(vote.personId).toBeNull();
      expect(vote.personName.length).toBeGreaterThan(0);
    }
    // The set has no text column: each item's title stands as its text.
    expect(texts).toHaveLength(19);
    expect(texts.find((text) => text.matterId === split?.matterId)?.text).toBe(split?.matterTitle);
    expect(texts[0]?.sourceUrl).toBe('https://datahub.austintexas.gov/resource/3c89-i35a.json');
  });

  it('the saved Dallas rows likewise', async () => {
    // Dallas's 12 November 2025 council meeting, agenda ids 60 onward (items 62 and 63 drew "no").
    const { rows } = await savedRows('dallas-2025-11-12.json');
    expect(rows).toHaveLength(200);
    const { items, votes, texts } = groupSocrataRows(DALLAS_VOTES, rows);
    expect(items).toHaveLength(14);
    expect(votes).toHaveLength(200);
    const amended = items.find((item) => item.agendaNumber === '111225_AG_63');
    expect(amended).toMatchObject({
      eventId: '20251112',
      eventDate: '2025-11-12',
      actionName: 'AMENDED',
      passed: null,
      matterFile: '111225_AG_63',
    });
    expect(
      items.filter((item) => item.actionName === 'APPROVED').every((item) => item.passed),
    ).toBe(true);
    expect(valueCounts(votes, amended?.itemId ?? '')).toEqual({ YES: 12, NO: 3 });
    expect(
      valueCounts(votes, items.find((item) => item.agendaNumber === '111225_AG_62')?.itemId ?? ''),
    ).toEqual({
      YES: 12,
      NO: 1,
      AWVT: 2,
    });
    expect(votes.filter((vote) => localOption(vote.value) === 'no')).toHaveLength(4);
    expect(items.map((item) => item.itemId).every((id) => /^[0-9]{1,15}$/.test(id))).toBe(true);
    expect(texts).toHaveLength(14);
    // The voter's title column is not the item's title.
    expect(amended?.matterTitle).toMatch(/^A resolution directing the City Manager/);
  });

  it('the pass flag comes from the action value the set lists, else null', () => {
    const row = (item: string, action: string | undefined) => ({
      meeting_date: '2025-01-06T00:00:00.000',
      item_id: item,
      voter_name: 'Fixture Member 1',
      vote_cast: 'Yes',
      ...(action === undefined ? {} : { action_taken: action }),
    });
    const { items } = groupSocrataRows(AUSTIN_VOTES, [
      row('A', 'Approved on all three readings.'),
      row('B', '  APPROVED   ON  CONSENT '),
      row('C', 'Failed'),
      row('D', 'Postponed to a later meeting'),
      row('E', 'Denied'),
      row('F', 'Withdrawn'),
      row('G', undefined),
    ]);
    expect(items.map((item) => [item.agendaNumber, item.passed])).toEqual([
      ['A', true],
      ['B', true],
      ['C', false],
      ['D', null],
      ['E', null],
      ['F', null],
      ['G', null],
    ]);
    expect(items.every((item) => item.resultText === null)).toBe(true);
  });

  it('a result column, where a set has one, is read before the action', () => {
    const set = {
      ...DALLAS_VOTES,
      columns: { ...DALLAS_VOTES.columns, result: 'fixture_result' },
      passFlags: { passed: ['carried'], failed: ['lost'] },
    };
    expect(socrataPassed(set, 'Carried', 'Lost')).toBe(false);
    expect(socrataPassed(set, 'Carried', 'Recorded')).toBe(true);
    expect(socrataPassed(set, null, null)).toBeNull();
    const { items } = groupSocrataRows(set, [
      {
        date: '2025-01-06T00:00:00.000',
        agenda_id: 'A',
        voter_name: 'Fixture Member 1',
        vote: 'YES',
        final_action_taken: 'Fixture action',
        fixture_result: 'Carried',
      },
    ]);
    expect(items[0]).toMatchObject({ passed: true, resultText: 'Carried' });
  });

  it('every listed pass value is written as passKey writes it, and no value is in both lists', () => {
    for (const set of Object.values(SOCRATA_SETS)) {
      const { passed, failed } = set.passFlags;
      for (const value of [...passed, ...failed]) {
        expect(passKey(value)).toBe(value);
      }
      expect(passed.filter((value) => failed.includes(value))).toEqual([]);
      expect(new Set(passed).size).toBe(passed.length);
    }
    expect(passKey(' Approved  on Consent. ')).toBe('approved on consent');
  });

  it('a row without its item, member or value is not kept', () => {
    const { items, votes } = groupSocrataRows(AUSTIN_VOTES, [
      {
        meeting_date: '2025-01-06T00:00:00.000',
        item_id: 'A',
        voter_name: 'Fixture Member 1',
        vote_cast: ' Yes ',
      },
      {
        meeting_date: '2025-01-06T00:00:00.000',
        item_id: 'A',
        voter_name: 'Fixture Member 2',
        vote_cast: '',
      },
      { meeting_date: '2025-01-06T00:00:00.000', voter_name: 'Fixture Member 3', vote_cast: 'Yes' },
      { meeting_date: 'soon', item_id: 'B', voter_name: 'Fixture Member 3', vote_cast: 'Yes' },
    ]);
    expect(items).toHaveLength(1);
    expect(votes).toEqual([
      {
        itemId: digitsId('socrata', 'A'),
        personId: null,
        personName: 'Fixture Member 1',
        value: 'Yes',
      },
    ]);
  });

  it("every set has its first month; Dallas's reaches 2018 and Austin's starts in 2023", () => {
    for (const set of Object.values(SOCRATA_SETS)) {
      expect(SOCRATA_FIRST_MONTHS[set.source]).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
    }
    expect(socrataFirstDay(DALLAS_VOTES)).toBe('2016-09-01');
    expect(socrataFirstDay(DALLAS_VOTES) <= '2018-01-01').toBe(true);
    expect(socrataFirstDay(AUSTIN_VOTES)).toBe('2023-01-01');
  });

  it('a Dallas month of 2018 is asked for by its own dates', async () => {
    const where = new URL(
      socrataPageUrl(DALLAS_VOTES, { from: '2018-01-01', before: '2018-02-01' }, 0),
    ).searchParams.get('$where');
    expect(where).toBe("date >= '2018-01-01T00:00:00' AND date < '2018-02-01T00:00:00'");
    const row = (day: string) => ({
      date: `${day}T00:00:00.000`,
      agenda_id: `${day}_AG_1`,
      voter_name: 'Fixture Member 1',
      vote: 'YES',
      final_action_taken: 'APPROVED',
      agenda_item_description: 'Fixture matter',
    });
    const { ctx } = harness(() => ({
      body: JSON.stringify([row('2017-12-31'), row('2018-01-17'), row('2018-02-01')]),
      contentType: JSON_TYPE,
    }));
    const { items } = await socrataVoteRows(ctx, DALLAS_VOTES, {
      from: '2018-01-01',
      before: '2018-02-01',
    });
    expect(items.map((item) => item.eventDate)).toEqual(['2018-01-17']);
  });

  it('paging steps $offset by 1,000', async () => {
    const row = (i: number) => ({
      meeting_date: '2025-01-06T00:00:00.000',
      item_id: `250106_RG_${String(Math.floor(i / 10)).padStart(3, '0')}`,
      voter_name: `Fixture Member ${String(i % 10)}`,
      vote_cast: 'Yes',
      action_taken: 'Approved',
      item_description: `Fixture matter ${String(Math.floor(i / 10))}`,
    });
    const { ctx, fetcher } = harness((url) => {
      const offset = Number(url.searchParams.get('$offset'));
      const count = offset === 0 ? SOCRATA_PAGE : 7;
      return {
        body: JSON.stringify(Array.from({ length: count }, (_, i) => row(offset + i))),
        contentType: JSON_TYPE,
      };
    });
    const { votes, items } = await socrataVoteRows(ctx, AUSTIN_VOTES, {
      from: '2025-01-01',
      before: '2025-02-01',
    });
    expect(votes).toHaveLength(1007);
    expect(items).toHaveLength(101);
    const asked = fetcher.requests.map(({ req }) => new URL(req.url));
    expect(asked.map((url) => url.searchParams.get('$offset'))).toEqual(['0', '1000']);
    expect(asked.map((url) => url.searchParams.get('$limit'))).toEqual(['1000', '1000']);
    expect(asked[0]?.searchParams.get('$where')).toBe(
      "meeting_date >= '2025-01-01T00:00:00' AND meeting_date < '2025-02-01T00:00:00'",
    );
    expect(asked[0]?.searchParams.get('$order')).toBe('meeting_date,item_id,voter_name');
    expect(`${asked[0]?.origin ?? ''}${asked[0]?.pathname ?? ''}`).toBe(
      'https://datahub.austintexas.gov/resource/3c89-i35a.json',
    );
  });

  it('a server that ignores $offset stops instead of looping', async () => {
    const page = Array.from({ length: SOCRATA_PAGE }, (_, i) => ({
      date: '2025-01-06T00:00:00.000',
      agenda_id: `A${String(i)}`,
      voter_name: 'Fixture Member 1',
      vote: 'YES',
      agenda_item_description: 'Fixture matter 1',
    }));
    const { ctx, fetcher } = harness(() => ({
      body: JSON.stringify(page),
      contentType: JSON_TYPE,
    }));
    await expect(
      socrataVoteRows(ctx, DALLAS_VOTES, { from: '2025-01-01', before: null }),
    ).rejects.toMatchObject({
      constructor: LocalSourceError,
      reason: 'paging_ignored',
    });
    expect(fetcher.requests).toHaveLength(2);
  });

  it('rows outside the asked dates are not kept', async () => {
    const { body } = await savedRows('dallas-2025-11-12.json');
    const { ctx } = harness(() => ({ body, contentType: JSON_TYPE }));
    const later = await socrataVoteRows(ctx, DALLAS_VOTES, { from: '2025-11-13', before: null });
    expect(later.items).toEqual([]);
    const same = await socrataVoteRows(ctx, DALLAS_VOTES, {
      from: '2025-11-12',
      before: '2025-11-13',
    });
    expect(same.items).toHaveLength(14);
  });

  it('no app token or key appears in any URL', async () => {
    const { body } = await savedRows('austin-2025-11-20.json');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    await socrataVoteRows(ctx, AUSTIN_VOTES, { from: '2025-11-20', before: '2025-11-21' });
    await socrataVoteRows(ctx, DALLAS_VOTES, { from: '2025-11-12', before: null });
    expect(fetcher.requests).toHaveLength(2);
    for (const { req } of fetcher.requests) {
      expect(req.class).toBe('api');
      expect(req.url).not.toMatch(/token|app_token|api_key|key=/i);
      expect(req.headers ?? {}).not.toHaveProperty('X-App-Token');
      expect(new URL(req.url).protocol).toBe('https:');
    }
    expect(new URL(fetcher.requests[1]?.req.url ?? '').host).toBe('www.dallasopendata.com');
  });

  it('a date or set that is not one is refused before any request', () => {
    expect(() =>
      socrataPageUrl(AUSTIN_VOTES, { from: "2025-01-01' OR 1=1", before: null }, 0),
    ).toThrow(SocrataRequestError);
    expect(() =>
      socrataPageUrl(
        { ...AUSTIN_VOTES, resourceUrl: 'http://datahub.austintexas.gov/resource/3c89-i35a.json' },
        { from: '2025-01-01', before: null },
        0,
      ),
    ).toThrow(SocrataRequestError);
    expect(() =>
      socrataPageUrl(
        { ...AUSTIN_VOTES, columns: { ...AUSTIN_VOTES.columns, date: 'meeting_date; drop' } },
        { from: '2025-01-01', before: null },
        0,
      ),
    ).toThrow(SocrataRequestError);
  });

  it('maps every vote word in Austin and Dallas council records without dropping items', async () => {
    const austinSaved = await savedRows('austin-2025-11-20.json');
    const dallasSaved = await savedRows('dallas-2025-11-12.json');
    for (const vote of groupSocrataRows(AUSTIN_VOTES, austinSaved.rows).votes) {
      expect(localOption(vote.value), `Austin vote value ${vote.value}`).not.toBeNull();
    }
    for (const vote of groupSocrataRows(DALLAS_VOTES, dallasSaved.rows).votes) {
      expect(localOption(vote.value), `Dallas vote value ${vote.value}`).not.toBeNull();
    }

    const austinMixed = groupSocrataRows(AUSTIN_VOTES, [
      {
        meeting_date: '2025-11-20T00:00:00.000',
        item_id: '251120_RG_099',
        voter_name: 'Kirk Watson',
        vote_cast: 'Yes',
        action_taken: 'Approved on Consent',
        item_description: 'Approve ordinance amending city code',
      },
      {
        meeting_date: '2025-11-20T00:00:00.000',
        item_id: '251120_RG_099',
        voter_name: 'Chito Vela',
        vote_cast: 'Off Dais',
        action_taken: 'Approved on Consent',
        item_description: 'Approve ordinance amending city code',
      },
      {
        meeting_date: '2025-11-20T00:00:00.000',
        item_id: '251120_RG_099',
        voter_name: 'Jose Velasquez',
        vote_cast: 'No Action',
        action_taken: 'Approved on Consent',
        item_description: 'Approve ordinance amending city code',
      },
    ]);
    expect(austinMixed.items[0]?.passed).toBe(true);
    expect(austinMixed.votes.map((v) => localOption(v.value))).toEqual([
      'yes',
      'absent',
      'not_voting',
    ]);

    const dallasMixed = groupSocrataRows(DALLAS_VOTES, [
      {
        date: '2025-11-12T00:00:00.000',
        agenda_id: '111225_AG_99',
        voter_name: 'Eric Johnson',
        vote: 'YES',
        final_action_taken: 'APPROVED',
        agenda_item_description: 'Authorize street improvement contract',
      },
      {
        date: '2025-11-12T00:00:00.000',
        agenda_id: '111225_AG_99',
        voter_name: 'Chad West',
        vote: 'ABSNT',
        final_action_taken: 'APPROVED',
        agenda_item_description: 'Authorize street improvement contract',
      },
      {
        date: '2025-11-12T00:00:00.000',
        agenda_id: '111225_AG_99',
        voter_name: 'Jesse Moreno',
        vote: 'ABSNT_CB',
        final_action_taken: 'APPROVED',
        agenda_item_description: 'Authorize street improvement contract',
      },
      {
        date: '2025-11-12T00:00:00.000',
        agenda_id: '111225_AG_99',
        voter_name: 'Paula Blackmon',
        vote: 'ABST',
        final_action_taken: 'APPROVED',
        agenda_item_description: 'Authorize street improvement contract',
      },
      {
        date: '2025-11-12T00:00:00.000',
        agenda_id: '111225_AG_99',
        voter_name: 'Gay Donnell Willis',
        vote: 'AWVT',
        final_action_taken: 'APPROVED',
        agenda_item_description: 'Authorize street improvement contract',
      },
      {
        date: '2025-11-12T00:00:00.000',
        agenda_id: '111225_AG_99',
        voter_name: 'Cara Mendelsohn',
        vote: 'N/A',
        final_action_taken: 'APPROVED',
        agenda_item_description: 'Authorize street improvement contract',
      },
    ]);
    expect(dallasMixed.items[0]?.passed).toBe(true);
    expect(dallasMixed.votes.map((v) => localOption(v.value))).toEqual([
      'yes',
      'absent',
      'absent',
      'abstain',
      'absent',
      'not_voting',
    ]);
  });
});
