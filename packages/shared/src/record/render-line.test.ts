import { createInstance } from 'i18next';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { giftFigures, giftLines, giftsCoveredLine } from '../funding/gift-figures.ts';
import { WORKED_EXAMPLES } from '../funding/__fixtures__/worked-examples.ts';
import type { WorkedExample } from '../funding/__fixtures__/worked-examples.ts';
import { hasRowLine, rowLines } from '../funding/lines.ts';
import { NAMESPACES, RESOURCES, createI18n } from '../i18n/index.ts';
import { namespaceOf, renderLine } from './render-line.ts';
import type { RenderedLine } from './templates.ts';

const { t } = createI18n();

function render(template: RenderedLine['template'], values: RenderedLine['values']): string | null {
  return renderLine({ template, values }, t);
}

type FundingFixture = { money: Record<string, string> };

/**
 * An English `t` over a copy of the catalogs with the funding catalog changed. The copy keeps the
 * shared catalog objects, which every instance reads, untouched.
 */
function fixtureT(change: (funding: FundingFixture) => void): TFunction {
  const en = structuredClone(RESOURCES.en) as unknown as { funding: FundingFixture };
  change(en.funding);
  const instance = createInstance();
  void instance.init({
    resources: { en },
    lng: 'en',
    ns: NAMESPACES,
    defaultNS: 'common',
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance.t;
}

/** A line as the wire may carry it from a newer server: a template this build may not know. */
function wireLine(template: string, values: RenderedLine['values']): RenderedLine {
  return { template, values } as RenderedLine;
}

describe('namespaceOf', () => {
  it('namespace of an id', () => {
    expect(namespaceOf('money.direct')).toBe('funding');
    expect(namespaceOf('record.label_changed')).toBe('record');
    expect(namespaceOf('ui.section.title')).toBeNull();
  });
});

describe('renderLine', () => {
  it('renders a direct row', () => {
    expect(
      render('money.direct', {
        committee: 'Fixture Committee A PAC',
        amountCents: 1_000_000,
        recipientCommittee: 'Fixture for Congress',
        cycle: 2026,
      }),
    ).toBe(
      'Fixture Committee A PAC gave $10,000 to Fixture for Congress in 2025-26, net of refunds and voided contributions.',
    );
  });

  it('never says which campaigns of a person a total holds', () => {
    const values = { name: 'Fixture Holder', totalCents: 650_000_000, cycle: 2026 };
    expect(render('money.raised_campaigns', values)).toBe(
      'Fixture Holder reported raising $6,500,000 in 2025-26.',
    );
    // A person's own money may have gone into several campaigns.
    const { name } = values;
    expect(render('money.own_money', { name })).toBe(
      "Fixture Holder's own money, as reported. A loan may be paid back later.",
    );
    expect(render('money.own_money_none', { name })).toBe(
      'Fixture Holder reported putting in no money of their own.',
    );
  });

  it('plural forms', () => {
    expect(render('money.not_shown', { count: 1 })).toBe(
      "1 committee's rows are not shown: our reading of its filings did not match the total it reported.",
    );
    expect(render('money.not_shown', { count: 3 })).toBe(
      "3 committees' rows are not shown: our reading of their filings did not match the totals they reported.",
    );
    const values = {
      committee: 'Fixture Committee C PAC',
      totalCents: 1_000_000,
      cycle: 2026,
      through: '2026-10-14',
    };
    expect(render('money.ie_context', { ...values, count: 1 })).toBe(
      'Fixture Committee C PAC reported $10,000 of independent spending in 2025-26 through Wednesday, October 14, 2026, for or against 1 federal candidate.',
    );
    expect(render('money.ie_context', { ...values, count: 2 })).toContain(
      'for or against 2 federal candidates.',
    );
  });

  it('nested fec kind', () => {
    const values = {
      committee: 'Fixture Committee D PAC',
      amountCents: 250_000,
      name: 'Dana Fixture',
      election: 'general',
      year: 2026,
    };
    const superPac = render('money.ie_support', { ...values, fecKind: 'O' });
    expect(superPac).toBe(
      'Fixture Committee D PAC, a super PAC, reported spending $2,500 supporting Dana Fixture in the 2026 general election. Independent spending is not a contribution to any candidate.',
    );
    expect(render('money.ie_support', { ...values, fecKind: 'Q9' })).toContain(
      'Fixture Committee D PAC, a committee, reported',
    );
    expect(render('money.ie_support', { ...values, fecKind: null })).toContain(
      'Fixture Committee D PAC, a committee, reported',
    );
  });

  it('election year phrase', () => {
    expect(
      render('money.comm_cost_support', {
        organization: 'Fixture Union',
        amountCents: 120_000,
        name: 'Dana Fixture',
        election: 'primary',
        year: 2026,
      }),
    ).toBe(
      'Fixture Union reported spending $1,200 on communications to its own members supporting Dana Fixture, 2026 primary (FEC Form 7).',
    );
  });

  it('an unknown election code reads its other form', () => {
    expect(
      render('money.ie_oppose', {
        committee: 'Fixture Committee D PAC',
        fecKind: 'N',
        amountCents: 250_000,
        name: 'Dana Fixture',
        election: 'recall',
        year: 2026,
      }),
    ).toContain('opposing Dana Fixture in a 2026 election.');
  });

  it('type breakdown row', () => {
    expect(
      render('money.type_breakdown_row', { kind: 'pac_corporation', amountCents: 52_000_000 }),
    ).toBe('corporate PACs: $520,000');
  });

  it('label change', () => {
    const values = {
      date: '2026-10-01',
      reason: 'dispute_upheld',
      oldForm: 'platform',
      oldTopic: null,
      oldRubricPhrase: null,
      oldName: null,
      newForm: 'notPlatform',
      newTopic: null,
      newRubricPhrase: null,
      newName: null,
    };
    expect(render('record.label_changed', values)).toBe(
      'Label changed on Thursday, October 1, 2026: a payment platform to not a payment platform, reason: an upheld report.',
    );
    expect(render('record.label_changed', { ...values, oldForm: null })).toBe(
      'Label changed on Thursday, October 1, 2026: no label to not a payment platform, reason: an upheld report.',
    );
    expect(
      render('record.label_changed', {
        ...values,
        oldForm: 'listed',
        oldTopic: 'Fixture topic',
        newForm: 'displayName',
        newName: 'Fixture Display Name',
      }),
    ).toBe(
      'Label changed on Thursday, October 1, 2026: on the list for Fixture topic to Fixture Display Name, reason: an upheld report.',
    );
  });

  it('a window phrase', () => {
    const fixture = fixtureT((funding) => {
      funding.money.fixture_window = 'In {{window}}.';
    });
    const window = (fromCycle: number, toCycle: number): string | null =>
      renderLine(wireLine('money.fixture_window', { fromCycle, toCycle }), fixture);
    expect(window(2026, 2026)).toBe('In 2025-26.');
    expect(window(2024, 2026)).toBe('In 2023-24 to 2025-26.');
  });

  it('record plurals', () => {
    expect(render('record.one_or_two', { count: 1 })).toBe('Counted votes: 1. It is listed below.');
    expect(render('record.one_or_two', { count: 2 })).toBe(
      'Counted votes: 2. They are listed below.',
    );
  });

  it('a topic line window', () => {
    const pointer = (fromCycle: number, toCycle: number): string | null =>
      render('money.pointer', {
        name: 'Fixture Person',
        fromCycle,
        toCycle,
        names: 'NORPAC, AIPAC PAC',
      });
    expect(pointer(2026, 2026)).toBe(
      "Committees on this topic's list that gave to Fixture Person's campaign, or passed on individuals' earmarked contributions to it, in 2025-26: NORPAC, AIPAC PAC. Amounts and filings are in Funding.",
    );
    expect(pointer(2024, 2026)).toBe(
      "Committees on this topic's list that gave to Fixture Person's campaign, or passed on individuals' earmarked contributions to it, in 2023-24 to 2025-26: NORPAC, AIPAC PAC. Amounts and filings are in Funding.",
    );
  });

  it('percent', () => {
    expect(
      render('money.funded', {
        committee: 'Fixture Committee E PAC',
        amountCents: 100_000_000,
        funder: 'Fixture Funder',
        cycle: 2026,
        shareBp: 2660,
      }),
    ).toContain('26.6%');
  });

  it('a not-shown line with a null difference reads its no-total form', () => {
    expect(
      render('money.not_shown_item', { committee: 'Fixture Committee B PAC', differenceBp: null }),
    ).toBe(
      "Our sum of Fixture Committee B PAC's itemized contributions differs from the total it reported to the FEC, which was zero or not reported. We have not found why, so its rows are not shown.",
    );
    const text = render('money.not_shown_item', {
      committee: 'Fixture Committee B PAC',
      differenceBp: null,
    });
    expect(text).not.toContain('%');
    expect(text).not.toContain(' by .');
    expect(
      render('money.not_shown_item', { committee: 'Fixture Committee B PAC', differenceBp: 1250 }),
    ).toBe(
      "Our sum of Fixture Committee B PAC's itemized contributions differs from the total it reported to the FEC by 12.5%. We have not found why, so its rows are not shown.",
    );
  });

  it('unknown template', () => {
    const unknown = renderLine(wireLine('money.not_a_template', {}), t);
    expect(unknown).toBeNull();
    expect(String(unknown)).not.toContain('money.not_a_template');
    // An id a newer server may send that this build's catalog does not hold.
    expect(renderLine(wireLine('record.fixture_unknown', {}), t)).toBeNull();
    expect(renderLine(wireLine('ui.section.title', {}), t)).toBeNull();
  });

  it('a prior office line renders', () => {
    expect(
      render('record.prior_office', {
        office: 'state senator',
        fromYear: 2019,
        toYear: 2024,
        x: 6,
        count: 7,
        phrase: 'expand fixture housing',
      }),
    ).toBe(
      'As a state senator (2019 to 2024): voted for 6 of 7 contested measures that would expand fixture housing.',
    );
  });

  it('a unanimous local item renders', () => {
    expect(render('record.approved_unanimous', { yes: 9, no: 0 })).toBe('Approved 9-0.');
  });

  it('a state row with one contribution renders', () => {
    expect(
      render('money.state_row', { entity: 'Fixture Org', amountCents: 250000, count: 1 }),
    ).toBe('Fixture Org $2,500 (1 contribution)');
  });

  it('a platform total renders', () => {
    expect(
      render('money.platform_total', {
        platform: 'Fixture Platform One',
        amountCents: 1250000,
        cycle: 2026,
      }),
    ).toBe(
      "Donors' contributions passed on through Fixture Platform One, a payment platform, as the campaign reported them: $12,500 in 2025-26.",
    );
    expect(
      render('money.platform_total_gifts', {
        platform: 'Fixture Platform One',
        amountCents: 12_500_000,
        giftCount: 1234,
        averageCents: 10_130,
        cycle: 2026,
      }),
    ).toBe(
      "Donors' contributions passed on through Fixture Platform One, a payment platform, as the campaign reported them: $125,000 in 1,234 gifts, $101.30 on average, in 2025-26.",
    );
  });

  it('the gift figures say about how many donors and name the gifts they cover', () => {
    const gifts = giftFigures({
      giftDonorCount: 412,
      giftCount: 1_034,
      giftCents: 20_680_517,
      giftMedianCents: 12_500,
      giftThrough: '2026-06-30',
      itemisationThresholdCents: 20_000,
      individualItemisedCents: 20_680_517,
      scope: 'federal',
      through: '2026-06-30',
      cycle: 2026,
      electionsInCycle: 2,
    });
    if (gifts === null) throw new Error('no figures');
    const lines = giftLines(gifts);
    expect(renderLine(lines.donors, t)).toBe(
      'About 412 donors gave 1,034 itemized gifts, in reports through Tuesday, June 30, 2026.',
    );
    expect(renderLine(lines.average, t)).toBe(
      'The average itemized gift was $200.01; the median was $125.',
    );
    expect(renderLine(lines.covered, t)).toBe(
      'This covers itemized gifts, from donors who gave more than $200.',
    );
    expect(renderLine(giftsCoveredLine(0), t)).toBe(
      'This covers every reported gift from an individual.',
    );
    expect(renderLine(giftsCoveredLine(null), t)).toBe(
      'This covers itemized gifts from individuals.',
    );
  });

  it('each reason for no report reads as its own sentence', () => {
    expect(render('money.no_report_exempt', {})).toBe(
      'The law asks for no report from this office.',
    );
    expect(render('money.no_report_declared', { thresholdCents: 200_000 })).toBe(
      'The campaign declared it would stay under $2,000.',
    );
    expect(render('money.no_report_none_listed', {})).toBe(
      'Filed its reports; none lists a contribution.',
    );
    expect(render('money.no_report_none_on_file', { thresholdCents: 100_000 })).toBe(
      'None on file; the law asks for one only above $1,000.',
    );
  });

  it('small-donor money names the money its share is of', () => {
    expect(
      render('money.small_donors_share', {
        amountCents: 30_000_000,
        limitCents: 20_000,
        shareBp: 2_500,
        baseCents: 120_000_000,
      }),
    ).toBe(
      '$300,000 came from donors who gave $200 or less, 25% of the $1,200,000 from individuals.',
    );
  });

  it("a state's outside totals and itemized contributions claim no more than was identified", () => {
    const window = { from: '2025-01-01', to: '2026-12-31' };
    const amountCents = 70_000;
    expect(
      render('money.outside_state_oppose', { name: 'Fixture Person', amountCents, ...window }),
    ).toMatch(
      /^Independent spending opposing Fixture Person, .*\$700, from the spenders identified so far\.$/,
    );
    expect(
      render('money.race_outside_state_support', { amountCents, year: 2026, ...window }),
    ).toMatch(
      /^Independent spending supporting the candidates in this race, 2026 election year, .*identified so far\.$/,
    );
    // Where campaigns are kept by election year the line names it, and no day.
    expect(render('money.race_outside_state_support_year', { amountCents, year: 2026 })).toBe(
      'Independent spending supporting the candidates in this race, 2026 election year: $700, from the spenders identified so far.',
    );
    expect(
      render('money.state_total', {
        ...window,
        name: 'Fixture Person',
        totalCents: 500_000,
        agency: 'Fixture Agency',
      }),
    ).toContain('reported $5,000 in itemized contributions to Fixture Agency.');
  });

  it('what individuals gave reads whole without its unitemized amount', () => {
    expect(render('money.individuals_itemized', { itemizedCents: 300_000, cycle: 2026 })).toBe(
      'Individuals gave $3,000 in itemized contributions in 2025-26, as the campaign reported them.',
    );
  });

  it("a race's totals name the election year and the period, and speak of the race", () => {
    expect(
      render('money.race_outside_support', { amountCents: 70_000, year: 2026, cycle: 2026 }),
    ).toBe(
      'Independent spending supporting the candidates in this race, 2026 election year, in 2025-26: $700.',
    );
    expect(render('money.race_outside_counted_review', { counted: 1, listed: 3, year: 2026 })).toBe(
      'Counted in full for 1 of 3 candidates in this race, 2026 election year. At least one entry about the others is under review.',
    );
  });

  it('own spending lines read their purpose as its phrase', () => {
    expect(
      render('money.own_spending_line', { purpose: 'advertising', cents: 1_500_000, count: 2 }),
    ).toBe('Advertising: $15,000 in 2 payments.');
    expect(
      render('money.own_spending_line', { purpose: 'not_categorised', cents: 5_000, count: 1 }),
    ).toBe('Payments with no category: $50 in 1 payment.');
    expect(
      render('money.own_spending_line_mapped', { purpose: 'travel', cents: 20_000, count: 3 }),
    ).toBe('Travel: $200 in 3 payments, grouped by the purpose the campaign wrote.');
    expect(
      render('money.spend_purpose_total', { purpose: 'advertising', amountCents: 1_500_000 }),
    ).toBe('Advertising: $15,000 in total.');
  });

  it('a plural template with its keys removed is unknown too', () => {
    const fixture = fixtureT((funding) => {
      delete funding.money.ie_context_one;
      delete funding.money.ie_context_other;
    });
    const values = {
      committee: 'Fixture Committee C PAC',
      totalCents: 1_000_000,
      cycle: 2026,
      through: '2026-10-14',
    };
    for (const count of [1, 3]) {
      expect(
        renderLine({ template: 'money.ie_context', values: { ...values, count } }, fixture),
      ).toBeNull();
    }
    expect(renderLine({ template: 'money.not_shown', values: { count: 3 } }, fixture)).toBe(
      "3 committees' rows are not shown: our reading of their filings did not match the totals they reported.",
    );
  });

  it('data is never translated', () => {
    expect(render('money.link_committee', { committee: 'ui.section.title' })).toBe(
      'ui.section.title on fec.gov.',
    );
    expect(render('money.link_committee', { committee: "O'Fixture & Sons <PAC>" })).toBe(
      "O'Fixture & Sons <PAC> on fec.gov.",
    );
  });
});

// The worked examples' lines as the catalog's English reads them, values filled.
const EXPECTED: Readonly<Record<keyof typeof WORKED_EXAMPLES, readonly string[]>> = {
  GOTTHEIMER_AIPAC_DIRECT: [
    'AIPAC PAC gave $10,000 to Josh for Jersey in 2025-26, net of refunds and voided contributions.',
    'AIPAC PAC is registered as a multicandidate committee, which may give a candidate $5,000 per election.',
  ],
  GOTTHEIMER_AIPAC_EARMARKED: [
    "Individuals gave $807,114 to Josh for Jersey in 602 contributions earmarked for it through AIPAC PAC, 2025-26. AIPAC PAC passed them on. Federal rules count each one as the individual's contribution, not AIPAC PAC's (11 CFR 110.6). Shown as passed on: refunds the campaign later made to individuals are not subtracted.",
    'Among 2025-26 campaigns for the House that received $1,000 or more in contributions earmarked through AIPAC PAC, the median was $33,577.',
  ],
  GOTTHEIMER_NORPAC_EARMARKED: [
    "Individuals gave $28,240 to Josh for Jersey earmarked for it through NORPAC, 2025-26. NORPAC passed them on. Federal rules count each one as the individual's contribution, not NORPAC's (11 CFR 110.6). Shown as passed on: refunds the campaign later made to individuals are not subtracted.",
  ],
  COLLINS_AIPAC_EARMARKED: [
    "Individuals gave $3,382,575 to Collins for Senator in 2,123 contributions earmarked for it through AIPAC PAC, 2025-26. AIPAC PAC passed them on. Federal rules count each one as the individual's contribution, not AIPAC PAC's (11 CFR 110.6). Shown as passed on: refunds the campaign later made to individuals are not subtracted.",
    'Among 2025-26 campaigns for the 2026 Senate elections that received $1,000 or more in contributions earmarked through AIPAC PAC, the median was $238,448.',
  ],
  ROSEN_AIPAC_EARMARKED_2024: [
    "Individuals gave $1,812,565 to Rosen for Nevada in 1,449 contributions earmarked for it through AIPAC PAC, 2023-24. AIPAC PAC passed them on. Federal rules count each one as the individual's contribution, not AIPAC PAC's (11 CFR 110.6). Shown as passed on: refunds the campaign later made to individuals are not subtracted.",
  ],
  MASSIE_UDP_OPPOSE: [
    'United Democracy Project, a super PAC, reported spending $3,576,966 opposing Thomas Massie in the 2026 primary. Independent spending is not a contribution to any candidate.',
    'United Democracy Project reported $53,603,927 of independent spending in 2025-26 through Wednesday, October 14, 2026, for or against 12 federal candidates, plus $638,685 in 24- and 48-hour notices since Wednesday, October 14, 2026.',
    "From United Democracy Project's notices and the reports the FEC has itemized so far. Its latest reports are not itemized yet, so this may change.",
  ],
  GALLREIN_UDP_SUPPORT: [
    'United Democracy Project, a super PAC, reported spending $579,316 supporting Ed Gallrein in the 2026 primary. Independent spending is not a contribution to any candidate.',
    'United Democracy Project reported $53,603,927 of independent spending in 2025-26 through Wednesday, October 14, 2026, for or against 12 federal candidates, plus $638,685 in 24- and 48-hour notices since Wednesday, October 14, 2026.',
    "From United Democracy Project's notices and the reports the FEC has itemized so far. Its latest reports are not itemized yet, so this may change.",
  ],
  WAHAB_JSTREETPAC_EARMARKED: [
    "Individuals gave $32,379 to Dr. Aisha Wahab for Congress in 80 contributions earmarked for it through JStreetPAC, 2025-26. JStreetPAC passed them on. Federal rules count each one as the individual's contribution, not JStreetPAC's (11 CFR 110.6). Shown as passed on: refunds the campaign later made to individuals are not subtracted.",
    'Among 2025-26 campaigns for the House that received $1,000 or more in contributions earmarked through JStreetPAC, the median was $16,463.',
  ],
  SANDERS_JSTREETPAC_EARMARKED: [
    'Individuals gave under $1,000 to Friends of Bernie Sanders earmarked through JStreetPAC, 2025-26.',
  ],
  // Nothing net in the period: the row has no line and is listed nowhere.
  VOIDED_MEMBER_AIPAC_DIRECT: [],
};

/** The example's line, side line (when set) and notes, rendered; [] for a row with no line. */
function renderedExample(example: WorkedExample): { lines: RenderedLine[]; text: string[] } {
  if (!hasRowLine(example.row)) {
    return { lines: [], text: [] };
  }
  const { line, sideLine, notes } = rowLines(example.row, example.ctx);
  const lines = [line, ...(sideLine === null ? [] : [sideLine]), ...notes];
  return {
    lines,
    text: lines.map((rendered) => {
      const text = renderLine(rendered, t);
      if (text === null) {
        throw new Error(`no text for ${rendered.template}`);
      }
      return text;
    }),
  };
}

describe('the worked examples render through the catalog', () => {
  it('every example', () => {
    for (const [name, example] of Object.entries(WORKED_EXAMPLES)) {
      const { text } = renderedExample(example);
      for (const sentence of text) {
        expect(sentence).not.toContain('{{');
        expect(sentence).not.toMatch(/\b(?:money|record)\.[a-z]/);
        expect(sentence).not.toContain('undefined');
      }
      expect({ name, text }).toEqual({ name, text: EXPECTED[name as keyof typeof EXPECTED] });
    }
  });

  it("Gottheimer's AIPAC PAC rows", () => {
    const direct = renderedExample(WORKED_EXAMPLES.GOTTHEIMER_AIPAC_DIRECT);
    expect(direct.lines[1]?.template).toBe('money.limit_multicandidate');
    expect(direct.text[1]).toContain('$5,000 per election');
    const earmarked = renderedExample(WORKED_EXAMPLES.GOTTHEIMER_AIPAC_EARMARKED);
    expect(earmarked.text[0]).toContain('602');
    expect(earmarked.lines[1]?.template).toBe('money.earmark_median_house');
    expect(earmarked.text[1]).toContain('$33,577');
  });

  it("NORPAC's row has its amount and no count", () => {
    const norpac = renderedExample(WORKED_EXAMPLES.GOTTHEIMER_NORPAC_EARMARKED);
    expect(norpac.lines[0]?.template).toBe('money.earmarked_no_count');
    expect(norpac.text[0]).toContain('$28,240');
    expect(norpac.text[0]).not.toMatch(/ in [\d,]+ contributions/);
  });

  it("Collins's Senate median and Sanders's under-floor row", () => {
    const collins = renderedExample(WORKED_EXAMPLES.COLLINS_AIPAC_EARMARKED);
    expect(collins.lines[1]?.template).toBe('money.earmark_median_senate_year');
    expect(collins.text[1]).toContain('$238,448');
    const sanders = renderedExample(WORKED_EXAMPLES.SANDERS_JSTREETPAC_EARMARKED);
    expect(sanders.lines[0]?.template).toBe('money.under_earmarked');
  });
});
