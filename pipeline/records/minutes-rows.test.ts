import { describe, expect, it } from 'vitest';
import {
  AGREED_TEXT,
  DOCUMENT_URL,
  OPTIONS,
  answer,
  item,
} from './__fixtures__/minutes/zz-minutes.ts';
import { assembleMinutes } from './minutes-assemble.ts';
import type { AssembledItem } from './minutes-assemble.ts';
import type { MinutesHolder } from './minutes-people.ts';
import { MinutesPersonLinkRowSchema, buildMinutesBodyRows } from './minutes-rows.ts';

function agreed(): AssembledItem {
  const pass = answer([item()]);
  const [kept] = assembleMinutes(AGREED_TEXT, pass, pass, OPTIONS).items;
  if (!kept) throw new Error('missing fixture item');
  return kept;
}

function rows(...items: AssembledItem[]) {
  return buildMinutesBodyRows({
    bodyKey: 'legistar:minutes-fixture-town-zz-city-council',
    scope: 'ZZ',
    units: [{ textSha256: '1'.repeat(64), documentUrl: DOCUMENT_URL, items }],
    holders: [],
    aliases: null,
    salience: [],
    checkedAt: '2026-03-01T12:00:00.000Z',
    today: OPTIONS.today,
  });
}

describe('the display fields of a minutes item', () => {
  it('cleans display labels without rewriting the vote sentence or the version evidence', () => {
    const original = agreed();
    const title = 'Fixture\r\nroad\tcontract\u007frenewal';
    const sourceQuote = original.sourceQuote.replace(' Nays:', '\nNays:');
    const paragraph = original.paragraph.replace(original.title, title);
    const out = rows({
      ...original,
      title,
      titleWhole: title,
      paragraph,
      sourceQuote,
      itemLabel: '5\tA',
      motionQuote: 'Motion to\napprove',
      outcomeQuote: 'Motion\rcarried 3-1.',
    });
    expect(out.counts['title_cleaned']).toBe(1);
    expect(out.measures[0]).toMatchObject({
      title: 'Fixture road contract renewal',
      identifier: '5 A',
    });
    expect(out.rollCalls[0]).toMatchObject({
      measure_title: 'Fixture road contract renewal',
      roll_number: '5 A',
      motion_text: 'Motion to approve',
      question: 'Motion to approve',
      result: 'Motion carried 3-1.',
      source_quote: sourceQuote,
      yes_count: 3,
      no_count: 1,
    });
    expect(out.texts).toContain(paragraph);
  });

  it('drops an unusable item before writing any of its rows and keeps other items intact', () => {
    const original = agreed();
    const intact = rows(original);
    const result = rows({ ...original, ordinal: 2, title: '\u0000\r\t\u007f' }, original);
    expect(result).toEqual({
      ...intact,
      counts: { ...intact.counts, dropped_empty_display_text: 1 },
    });
  });

  it('does not split surrogate pairs at the bundle title limit', () => {
    const title = 'a'.repeat(1999) + '\u{1f33f}';
    const out = rows({ ...agreed(), title });
    expect(out.measures[0]?.title).toBe('a'.repeat(1999));
    expect(out.rollCalls[0]?.measure_title).toBe(out.measures[0]?.title);
  });
});

describe('minutes links to local officeholders', () => {
  const holder: MinutesHolder = {
    person: 'legistar:fixture-town:42',
    office: 'fixture-city-council-1',
    name: 'Fixture Alpha',
    lastName: 'Alpha',
    since: '2024-01-01',
  };

  function linked(holders: readonly MinutesHolder[]) {
    const original = agreed();
    const row = {
      ...original,
      votes: original.votes.map((vote) =>
        vote.name === 'Fixture Member 1' ? { ...vote, name: 'Fixture Alpha' } : vote,
      ),
      sourceQuote: original.sourceQuote.replace('Fixture Member 1', 'Fixture Alpha'),
      paragraph: original.paragraph.replace('Fixture Member 1', 'Fixture Alpha'),
    };
    return buildMinutesBodyRows({
      bodyKey: 'legistar:minutes-fixture-town-zz-city-council',
      scope: 'ZZ',
      units: [{ textSha256: '1'.repeat(64), documentUrl: DOCUMENT_URL, items: [row] }],
      holders,
      aliases: null,
      salience: [],
      checkedAt: '2026-03-01T12:00:00.000Z',
      today: OPTIONS.today,
    });
  }

  it('keeps a matched Legistar holder key identical in the member vote and the link', () => {
    const out = linked([holder]);
    expect(out.memberVotes).toMatchObject([{ person_key: holder.person, option: 'yes' }]);
    expect(out.personLinks).toMatchObject([
      { person_key: holder.person, votes: 1, basis: 'minutes_unique_surname' },
    ]);
  });

  it('still queues names that are ambiguous or predate the holding', () => {
    for (const holders of [
      [holder, { ...holder, person: 'legistar:fixture-town:43' }],
      [{ ...holder, since: '2026-02-01' }],
    ]) {
      const out = linked(holders);
      expect(out.memberVotes).toEqual([]);
      expect(out.personLinks).toEqual([]);
      expect(out.personMatches).toContainEqual(
        expect.objectContaining({ source_name: 'Fixture Alpha' }),
      );
    }
  });

  it('rejects unsupported namespaces and malformed local keys', () => {
    for (const key of [
      'unknown:fixture-town:42',
      'legistar:fixture-town',
      'legistar::42',
      'legistar:bad/client:42',
      'legistar:fixture-town:-1',
      'legistar:fixture-town:42|1',
      'legistar:fixture-town:42a',
    ]) {
      expect(MinutesPersonLinkRowSchema.shape.person_key.safeParse(key).success).toBe(false);
    }
  });

  it('accepts result: holder keys and holds back an invalid person key without aborting other rows', () => {
    const resultHolder: MinutesHolder = {
      person: 'result:fixture-city-council-1:fixture-alpha',
      office: 'fixture-city-council-1',
      name: 'Fixture Alpha',
      lastName: 'Alpha',
      since: '2024-01-01',
    };
    const badHolder: MinutesHolder = {
      person: 'unknown:bad-key',
      office: 'fixture-city-council-2',
      name: 'Fixture Beta',
      lastName: 'Beta',
      since: '2024-01-01',
    };
    const original = agreed();
    const row = {
      ...original,
      votes: original.votes.map((vote, idx) =>
        idx === 0
          ? { ...vote, name: 'Fixture Alpha' }
          : idx === 1
            ? { ...vote, name: 'Fixture Beta' }
            : vote,
      ),
    };
    const badEvents: { kind: string; personKey: string; prefix: string }[] = [];
    const out = buildMinutesBodyRows({
      bodyKey: 'legistar:minutes-fixture-town-zz-city-council',
      scope: 'ZZ',
      units: [{ textSha256: '1'.repeat(64), documentUrl: DOCUMENT_URL, items: [row] }],
      holders: [resultHolder, badHolder],
      aliases: null,
      salience: [],
      checkedAt: '2026-03-01T12:00:00.000Z',
      today: OPTIONS.today,
      onBadRow(detail) {
        badEvents.push({ kind: detail.kind, personKey: detail.personKey, prefix: detail.prefix });
      },
    });
    expect(out.memberVotes).toMatchObject([{ person_key: resultHolder.person, option: 'yes' }]);
    expect(out.personLinks).toMatchObject([{ person_key: resultHolder.person, votes: 1 }]);
    expect(out.counts['held_back_bad_person_key']).toBe(1);
    expect(badEvents).toEqual([
      { kind: 'member_vote', personKey: 'unknown:bad-key', prefix: 'unknown:' },
    ]);
  });

  it('keeps tally-derived roll calls and member votes strictly distinct from named roll-call votes', () => {
    const original = agreed();
    const namedItem: AssembledItem = {
      ...original,
      ordinal: 1,
      voteBasis: 'named',
      votes: [{ name: 'Fixture Alpha', option: 'yes', voteBasis: 'named' }],
    };
    const derivedItem: AssembledItem = {
      ...original,
      ordinal: 2,
      unanimous: true,
      voteBasis: 'tally_derived',
      votes: [
        { name: 'Fixture Alpha', option: 'yes', voteBasis: 'tally_derived' },
        { name: 'Fixture Beta', option: 'abstain', voteBasis: 'named' },
      ],
    };
    const out = buildMinutesBodyRows({
      bodyKey: 'legistar:minutes-fixture-town-zz-city-council',
      scope: 'ZZ',
      units: [
        { textSha256: '1'.repeat(64), documentUrl: DOCUMENT_URL, items: [namedItem, derivedItem] },
      ],
      holders: [
        holder,
        {
          person: 'legistar:fixture-town:43',
          office: 'fixture-city-council-2',
          name: 'Fixture Beta',
          lastName: 'Beta',
          since: '2024-01-01',
        },
      ],
      aliases: null,
      salience: [],
      checkedAt: '2026-03-01T12:00:00.000Z',
      today: OPTIONS.today,
    });
    expect(out.counts['roll_calls_named']).toBe(1);
    expect(out.counts['roll_calls_tally_derived']).toBe(1);
    const derivedRoll = out.rollCalls.find((rc) => rc.vote_basis === 'tally_derived');
    const namedRoll = out.rollCalls.find((rc) => rc.vote_basis === undefined);
    expect(derivedRoll).toBeDefined();
    expect(namedRoll).toBeDefined();
    const derivedVotes = out.memberVotes.filter((v) => v.roll_call_key === derivedRoll?.source_key);
    expect(derivedVotes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          person_key: 'legistar:fixture-town:42',
          option: 'yes',
          vote_basis: 'tally_derived',
        }),
        expect.objectContaining({
          person_key: 'legistar:fixture-town:43',
          option: 'abstain',
          vote_basis: 'named',
        }),
      ]),
    );
    const namedVotes = out.memberVotes.filter((v) => v.roll_call_key === namedRoll?.source_key);
    expect(namedVotes).toHaveLength(1);
    expect(namedVotes[0]?.vote_basis).toBeUndefined();
    // Unanimous non-salient derived vote stays unselected so no paid topic request is created.
    const derivedSelection = out.selection.find((s) => s.measure_key === derivedRoll?.measure_key);
    expect(derivedSelection?.selected).toBe(false);
  });
});
