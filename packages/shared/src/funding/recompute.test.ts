import { describe, expect, it } from 'vitest';
import type { OverrideValue } from '../schemas/record.ts';
import {
  NO_CHANGES,
  applyMoneyChanges,
  buildMoneyChanges,
  factHidden,
  noneLineHeld,
  type RecomputeRow,
} from './recompute.ts';
import { shortList } from './row-order.ts';

function row(key: string, over: Partial<RecomputeRow> = {}): RecomputeRow {
  return {
    key,
    entityKey: 'fec:C99000501',
    financeLinkKey: 'fixture-link-a',
    channel: 'earmarked_through',
    cycle: 2026,
    countKind: 'contributions',
    smallGroup: false,
    amountNetCents: 5_000_000,
    count: 40,
    electionsInCycle: 2,
    ...over,
  };
}

const set = (amountNetCents: number, count: number | null): OverrideValue => ({
  targetType: 'money_row',
  action: 'set',
  amountNetCents,
  count,
});

const flags = (r: { held: boolean; hidden: boolean; corrected: boolean }) => ({
  held: r.held,
  hidden: r.hidden,
  corrected: r.corrected,
});

describe('buildMoneyChanges', () => {
  it('sorts holds and overrides by target type', () => {
    const c = buildMoneyChanges(
      [
        { targetType: 'money_row', targetKey: 'row-1' },
        { targetType: 'finance_link', targetKey: 'link-1' },
        { targetType: 'entity_link', targetKey: 'fact-1' },
        { targetType: 'funding_none', targetKey: 'none-1' },
        { targetType: 'member_vote', targetKey: 'vote-1' },
      ],
      [
        {
          targetType: 'money_row',
          targetKey: 'row-2',
          value: { targetType: 'money_row', action: 'withdraw' },
        },
        { targetType: 'money_row', targetKey: 'row-3', value: set(100, 9) },
        {
          targetType: 'finance_link',
          targetKey: 'link-2',
          value: { targetType: 'finance_link', action: 'withdraw' },
        },
        {
          targetType: 'entity_platform',
          targetKey: 'fec:C99000502',
          value: { targetType: 'entity_platform', action: 'set_platform' },
        },
        {
          targetType: 'entity_link',
          targetKey: 'fact-2',
          value: { targetType: 'entity_link', action: 'withdraw' },
        },
        {
          targetType: 'funding_none',
          targetKey: 'none-2',
          value: { targetType: 'funding_none', action: 'under_review' },
        },
        // A value whose target type differs from the override's is ignored.
        {
          targetType: 'finance_link',
          targetKey: 'link-3',
          value: { targetType: 'entity_link', action: 'withdraw' },
        },
      ],
    );
    expect([...c.heldRows]).toEqual(['row-1']);
    expect([...c.heldFinanceLinks]).toEqual(['link-1']);
    expect([...c.heldEntityLinks]).toEqual(['fact-1']);
    expect([...c.heldNoneLines]).toEqual(['none-1']);
    expect([...c.rowOverrides.keys()]).toEqual(['row-2', 'row-3']);
    expect([...c.financeLinkOverrides]).toEqual(['link-2']);
    expect([...c.platformOverrides]).toEqual(['fec:C99000502']);
    expect([...c.entityLinkOverrides]).toEqual(['fact-2']);
    expect([...c.noneLineOverrides]).toEqual(['none-2']);
  });

  it('no changes change nothing', () => {
    const rows = [row('a'), row('b', { channel: 'direct' })];
    expect(applyMoneyChanges(rows, NO_CHANGES)).toEqual(
      rows.map((r) => ({ ...r, held: false, hidden: false, corrected: false })),
    );
  });
});

describe('applyMoneyChanges, one case per row of the table', () => {
  it('a hold on a row reads under review', () => {
    const c = buildMoneyChanges([{ targetType: 'money_row', targetKey: 'b' }], []);
    const out = applyMoneyChanges([row('a'), row('b')], c);
    expect(out.map(flags)).toEqual([
      { held: false, hidden: false, corrected: false },
      { held: true, hidden: false, corrected: false },
    ]);
    // A held row keeps its stored figures; the line reads under review.
    expect(out[1]?.amountNetCents).toBe(5_000_000);
  });

  it('a held finance link holds every row it carries', () => {
    const c = buildMoneyChanges([{ targetType: 'finance_link', targetKey: 'fixture-link-b' }], []);
    const out = applyMoneyChanges(
      [
        row('a'),
        row('b', { financeLinkKey: 'fixture-link-b' }),
        row('c', { financeLinkKey: 'fixture-link-b' }),
      ],
      c,
    );
    expect(out.map((r) => r.held)).toEqual([false, true, true]);
  });

  it('a withdrawn row is hidden', () => {
    const c = buildMoneyChanges(
      [],
      [
        {
          targetType: 'money_row',
          targetKey: 'a',
          value: { targetType: 'money_row', action: 'withdraw' },
        },
      ],
    );
    expect(applyMoneyChanges([row('a'), row('b')], c).map((r) => r.hidden)).toEqual([true, false]);
  });

  it('a withdrawn link hides its rows', () => {
    const c = buildMoneyChanges(
      [],
      [
        {
          targetType: 'finance_link',
          targetKey: 'fixture-link-a',
          value: { targetType: 'finance_link', action: 'withdraw' },
        },
      ],
    );
    const out = applyMoneyChanges([row('a'), row('b', { financeLinkKey: 'fixture-link-b' })], c);
    expect(out.map((r) => r.hidden)).toEqual([true, false]);
  });

  it("a platform override hides the committee's rows", () => {
    const c = buildMoneyChanges(
      [],
      [
        {
          targetType: 'entity_platform',
          targetKey: 'fec:C99000501',
          value: { targetType: 'entity_platform', action: 'set_platform' },
        },
      ],
    );
    const out = applyMoneyChanges([row('a'), row('b', { entityKey: 'fec:C99000599' })], c);
    expect(out.map((r) => r.hidden)).toEqual([true, false]);
  });

  it('a platform dispute holds nothing', () => {
    const c = buildMoneyChanges(
      [{ targetType: 'entity_platform', targetKey: 'fec:C99000501' }],
      [],
    );
    expect(applyMoneyChanges([row('a')], c).map(flags)).toEqual([
      { held: false, hidden: false, corrected: false },
    ]);
  });

  it("a correction replaces the row's figures", () => {
    const c = buildMoneyChanges(
      [],
      [{ targetType: 'money_row', targetKey: 'a', value: set(4_000_000, 25) }],
    );
    expect(applyMoneyChanges([row('a')], c)).toEqual([
      {
        ...row('a'),
        amountNetCents: 4_000_000,
        count: 25,
        held: false,
        hidden: false,
        corrected: true,
      },
    ]);
  });

  it('a correction of an earmarked row to four contributions makes it a small group', () => {
    const c = buildMoneyChanges(
      [],
      [{ targetType: 'money_row', targetKey: 'a', value: set(4_000_000, 4) }],
    );
    const [out] = applyMoneyChanges([row('a')], c);
    expect(out).toMatchObject({
      smallGroup: true,
      amountNetCents: null,
      count: null,
      corrected: true,
      held: false,
      hidden: false,
    });
    const five = applyMoneyChanges(
      [row('a')],
      buildMoneyChanges(
        [],
        [{ targetType: 'money_row', targetKey: 'a', value: set(4_000_000, 5) }],
      ),
    )[0];
    expect(five).toMatchObject({
      smallGroup: false,
      amountNetCents: 4_000_000,
      count: 5,
      countKind: 'contributions',
    });
  });

  it('a correction with unknown elections makes a row with no count small', () => {
    const c = buildMoneyChanges(
      [],
      [{ targetType: 'money_row', targetKey: 'a', value: set(99_000_000, null) }],
    );
    const [unknown] = applyMoneyChanges([row('a', { electionsInCycle: null })], c);
    expect(unknown).toMatchObject({
      smallGroup: true,
      amountNetCents: null,
      count: null,
      countKind: 'none',
      corrected: true,
    });
    // With two known elections, $28,240 is more than four people could give ($28,000): not small.
    const norpac = buildMoneyChanges(
      [],
      [{ targetType: 'money_row', targetKey: 'a', value: set(2_824_000, null) }],
    );
    expect(applyMoneyChanges([row('a')], norpac)[0]).toMatchObject({
      smallGroup: false,
      amountNetCents: 2_824_000,
      count: null,
      countKind: 'none',
    });
    const atMaximum = buildMoneyChanges(
      [],
      [{ targetType: 'money_row', targetKey: 'a', value: set(2_800_000, null) }],
    );
    expect(applyMoneyChanges([row('a')], atMaximum)[0]).toMatchObject({
      smallGroup: true,
      amountNetCents: null,
    });
  });

  it('a correction of a direct row keeps its amount', () => {
    const c = buildMoneyChanges(
      [],
      [{ targetType: 'money_row', targetKey: 'a', value: set(500_000, 2) }],
    );
    const [out] = applyMoneyChanges([row('a', { channel: 'direct' })], c);
    expect(out).toMatchObject({
      smallGroup: false,
      amountNetCents: 500_000,
      count: 2,
      corrected: true,
    });
  });

  it('hidden wins over held, and held over corrected', () => {
    const c = buildMoneyChanges(
      [
        { targetType: 'money_row', targetKey: 'a' },
        { targetType: 'money_row', targetKey: 'b' },
      ],
      [
        {
          targetType: 'finance_link',
          targetKey: 'fixture-link-a',
          value: { targetType: 'finance_link', action: 'withdraw' },
        },
        { targetType: 'money_row', targetKey: 'b', value: set(1, 9) },
      ],
    );
    const out = applyMoneyChanges([row('a'), row('b', { financeLinkKey: 'fixture-link-b' })], c);
    expect(out.map(flags)).toEqual([
      { held: false, hidden: true, corrected: false },
      { held: true, hidden: false, corrected: false },
    ]);
    expect(out[1]?.amountNetCents).toBe(5_000_000);
  });

  it('input order is kept', () => {
    const c = buildMoneyChanges([{ targetType: 'money_row', targetKey: 'b' }], []);
    expect(applyMoneyChanges([row('c'), row('a'), row('b')], c).map((r) => r.key)).toEqual([
      'c',
      'a',
      'b',
    ]);
  });

  it('a held row keeps its place on the short list', () => {
    const c = buildMoneyChanges([{ targetType: 'money_row', targetKey: 'middle' }], []);
    // applyMoneyChanges keeps every extra field of the row, such as the giver's id.
    const shown = applyMoneyChanges(
      [
        { ...row('first'), committeeFecId: 'C99000510' },
        { ...row('middle'), committeeFecId: 'C99000511' },
        { ...row('last'), committeeFecId: 'C99000512' },
      ].reverse(),
      c,
    ).filter((r) => !r.hidden);
    const list = shortList(
      'earmarked',
      shown.map((r) => ({
        key: r.key,
        channel: r.channel,
        committeeFecId: r.committeeFecId,
        election: null,
        recipientKind: 'campaign' as const,
        amountNetCents: r.amountNetCents,
        smallGroup: r.smallGroup,
      })),
    );
    expect(list.map((r) => r.key)).toEqual(['first', 'middle', 'last']);
    expect(shown.find((r) => r.key === 'middle')?.held).toBe(true);
  });
});

describe('facts and none lines', () => {
  it('a held fact is hidden', () => {
    expect(
      factHidden(
        'fact-1',
        buildMoneyChanges([{ targetType: 'entity_link', targetKey: 'fact-1' }], []),
      ),
    ).toBe(true);
    expect(
      factHidden(
        'fact-1',
        buildMoneyChanges(
          [],
          [
            {
              targetType: 'entity_link',
              targetKey: 'fact-1',
              value: { targetType: 'entity_link', action: 'withdraw' },
            },
          ],
        ),
      ),
    ).toBe(true);
    expect(factHidden('fact-1', NO_CHANGES)).toBe(false);
  });

  it('a reported none line is held', () => {
    const key = 'fixture-person|federal|2026|ie_none';
    expect(
      noneLineHeld(key, buildMoneyChanges([{ targetType: 'funding_none', targetKey: key }], [])),
    ).toBe(true);
    expect(
      noneLineHeld(
        key,
        buildMoneyChanges(
          [],
          [
            {
              targetType: 'funding_none',
              targetKey: key,
              value: { targetType: 'funding_none', action: 'under_review' },
            },
          ],
        ),
      ),
    ).toBe(true);
    expect(noneLineHeld(key, NO_CHANGES)).toBe(false);
  });
});
