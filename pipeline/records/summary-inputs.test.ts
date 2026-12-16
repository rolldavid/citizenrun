import { buildSummaryRequest } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import {
  MARKERS,
  P_A,
  P_B,
  P_EXEC,
  fixtureAction,
  fixtureActionLabel,
  fixtureBody,
  fixtureLabel,
  fixtureOutputs,
  fixtureQuote,
  fixtureTierOf,
} from './__fixtures__/summaries/zz-outputs.ts';
import { inputHash, summaryItems, summaryPairs, summaryTierOf } from './summary-inputs.ts';
import type { RecordsBuildOutputs } from './summary-inputs.ts';
import type { SummaryTiersFile, TierSettings } from './summary-tiers.ts';

function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value');
  return value;
}

const TIER_1: TierSettings = {
  tier: 1,
  on: true,
  max_items: 40,
  max_output_tokens: 400,
  max_sentences: 4,
  min_regen_days: 0,
};
const TIERS: Pick<SummaryTiersFile, 'version'> = { version: 'fixture-1' };

function pairs(outputs: RecordsBuildOutputs, holds: ReadonlySet<string> = new Set()) {
  return summaryPairs({ recordsOutputs: outputs, holds, tierOf: fixtureTierOf });
}

describe('summaryPairs', () => {
  it('an item carries no party, tally or money', () => {
    // The fixture's people carry a party and a money value beside the rows, the roll calls a party
    // tally and counts, the body a party composition: none of it may reach a request.
    const withPeople = {
      ...fixtureOutputs(),
      people: [{ source_key: P_A, party: MARKERS.partyName }],
      money: [{ person_key: P_A, amount_cents: MARKERS.moneyCents }],
    };
    const found = pairs(withPeople);
    expect(found.length).toBeGreaterThan(0);
    const requests = found.map((pair) =>
      JSON.stringify(
        buildSummaryRequest({
          topicName: 'Rent and housing costs',
          items: summaryItems(pair, TIER_1).items,
          tier: TIER_1,
        }),
      ),
    );
    for (const request of requests) {
      for (const marker of Object.values(MARKERS)) {
        expect(request).not.toContain(String(marker));
      }
    }
    // The fixture really holds the markers, so the test fails if a row were copied whole.
    expect(JSON.stringify(withPeople)).toContain(MARKERS.partyKey);
    expect(JSON.stringify(withPeople)).toContain(String(MARKERS.yesCount));
  });

  it('two items make a pair, one does not', () => {
    const found = pairs(fixtureOutputs());
    expect(found.map((pair) => [pair.personKey, pair.issueId])).toEqual([[P_A, 'rent-housing']]);
    // P_B has one vote on rent-housing; P_A one vote on transit; P_EXEC one executive order.
    expect(found.some((pair) => pair.personKey === P_B)).toBe(false);
    expect(found.some((pair) => pair.issueId === 'transit')).toBe(false);
    expect(found.some((pair) => pair.personKey === P_EXEC)).toBe(false);
    const second = fixtureAction(P_EXEC, '14002', '2026-02-20');
    const outputs = fixtureOutputs();
    const withTwo = {
      ...outputs,
      executiveActions: [...outputs.executiveActions, second],
      executiveLabels: [...outputs.executiveLabels, fixtureActionLabel(second.key, 'rent-housing')],
    };
    const exec = pairs(withTwo).find((pair) => pair.personKey === P_EXEC);
    expect(exec?.shown.map((item) => item.kind)).toEqual(['executive', 'executive']);
  });

  it('a pair holds its votes, sponsorship and quote, newest first', () => {
    const [pair] = pairs(fixtureOutputs());
    expect(pair?.tier).toBe(1);
    expect(pair?.shown.map((item) => [item.kind, item.date, item.option])).toEqual([
      ['vote', '2026-04-10', 'no'],
      ['vote', '2026-03-04', 'yes'],
      ['sponsored', '2026-02-02', null],
      ['own_words', '2026-02-01', null],
    ]);
    const { items, recordKeys } = summaryItems(defined(pair), TIER_1);
    expect(items.map((item) => item.id)).toEqual(['i1', 'i2', 'i3', 'i4']);
    expect(items[3]).toMatchObject({
      kind: 'own_words',
      text: 'Fixture homes should cost less for every family.',
      identifier: null,
      option: null,
    });
    expect(recordKeys.get('i4')).toBe(`${P_A}|rent-housing|0123456789abcdef`);
    expect(recordKeys.get('i1')).toBe(`us-house:119:12|${P_A}`);
    // The tier's max_items keeps the newest.
    expect(summaryItems(defined(pair), { max_items: 2 }).items.map((item) => item.date)).toEqual([
      '2026-04-10',
      '2026-03-04',
    ]);
  });

  it('a held item is not shown', () => {
    const outputs = fixtureOutputs();
    const held = new Set([`us-house:119:12|${P_A}`]);
    const [pair] = pairs(outputs, held);
    expect(pair?.shown.map((item) => item.recordKey)).not.toContain(`us-house:119:12|${P_A}`);
    expect(pair?.shown).toHaveLength(3);
    // A held label takes the votes and the sponsorship it ties away.
    const labelHeld = new Set([
      'congress:119:hr:101@ih|rent-housing|',
      'congress:119:hr:102@ih|rent-housing|',
      'congress:119:hr:104@ih|rent-housing|',
    ]);
    const [quoteOnly] = pairs(outputs, labelHeld);
    expect(quoteOnly).toBeUndefined();
  });

  it('a withdrawn label, a body that is off and a replaced quote show nothing', () => {
    const outputs = fixtureOutputs();
    const withdrawn = {
      ...outputs,
      measureLabels: outputs.measureLabels.map((label) =>
        label.issue_id === 'rent-housing'
          ? fixtureLabel(Number(label.measure_key.split(':')[3]), 'rent-housing', 'withdrawn')
          : label,
      ),
    };
    expect(pairs(withdrawn)).toEqual([]);
    const off = { ...outputs, recordBodies: [fixtureBody('us-house', { stage: 'off' })] };
    expect(pairs(off)).toEqual([]);
    const replaced = {
      ...outputs,
      personQuotes: [
        {
          ...fixtureQuote(P_A, 'transit', 'Fixture buses should run late.', '2026-01-01'),
          replaced_by_key: 'x',
        },
      ],
    };
    expect(pairs(replaced).some((pair) => pair.issueId === 'transit')).toBe(false);
  });

  it('a person with no current office has no pair', () => {
    expect(
      summaryPairs({ recordsOutputs: fixtureOutputs(), holds: new Set(), tierOf: () => null }),
    ).toEqual([]);
  });
});

describe('inputHash', () => {
  it('the hash changes with an item and not with item order', () => {
    const outputs = fixtureOutputs();
    const [pair] = pairs(outputs);
    const { items } = summaryItems(defined(pair), TIER_1);
    const hash = inputHash(defined(pair), items, TIERS);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    const reordered: RecordsBuildOutputs = {
      ...outputs,
      memberVotes: [...outputs.memberVotes].reverse(),
      rollCalls: [...outputs.rollCalls].reverse(),
      measures: [...outputs.measures].reverse(),
      personQuotes: [...outputs.personQuotes].reverse(),
    };
    const [same] = pairs(reordered);
    expect(inputHash(defined(same), summaryItems(defined(same), TIER_1).items, TIERS)).toBe(hash);

    const changed: RecordsBuildOutputs = {
      ...outputs,
      measures: outputs.measures.map((m) =>
        m.source_key === 'congress:119:hr:101' ? { ...m, title: 'Fixture Housing Act of 2026' } : m,
      ),
    };
    const [other] = pairs(changed);
    expect(inputHash(defined(other), summaryItems(defined(other), TIER_1).items, TIERS)).not.toBe(
      hash,
    );
    // The tiers file's version and the tier are part of the input.
    expect(inputHash(defined(pair), items, { version: 'fixture-2' })).not.toBe(hash);
    expect(inputHash({ ...defined(pair), tier: 2 }, items, TIERS)).not.toBe(hash);
  });
});

describe('summaryTierOf', () => {
  it('the tier follows the office type', () => {
    expect(summaryTierOf('us-house', 'federal')).toBe(1);
    expect(summaryTierOf('us-president', 'federal')).toBe(1);
    expect(summaryTierOf('governor', 'state')).toBe(1);
    expect(summaryTierOf('attorney-general', 'state')).toBe(1);
    expect(summaryTierOf('state-senate', 'state')).toBe(2);
    expect(summaryTierOf('state-house', 'state')).toBe(2);
    expect(summaryTierOf('sheriff', 'county')).toBe(3);
    expect(summaryTierOf('trial-judge', 'county')).toBe(3);
    expect(summaryTierOf('trial-judge', null)).toBe(3);
    expect(summaryTierOf('city-council', 'local')).toBe(4);
    expect(summaryTierOf('school-board', 'local')).toBe(4);
    expect(summaryTierOf('water-district-board', 'special')).toBe(4);
    expect(summaryTierOf('party-committee', 'special')).toBe(4);
  });
});
