// The meeting, pay, hours and benefit readers over sentences written the way county, city, school
// and district pages state them, each read through the page parser so that the grounding of every
// value against its quote is part of the check (PIPE-grounding).
import { describe, expect, it } from 'vitest';
import { excludesLocalRate } from '../../../pay/local-rate.ts';
import { BODY_FIXTURES, bodyFixtureHtml } from './__fixtures__/zz-bodies.ts';
import { readBodyPage, readByCode } from './index.ts';
import type { BodyFinding, BodyPageRead } from './index.ts';
import {
  isFuturePay,
  meetingClassesOf,
  parseMeetingRule,
  payClauses,
  sentencesOf,
} from './sentences.ts';

const TODAY = '2026-12-14';

function page(sentence: string, role: BodyPageRead['role'] = 'home'): BodyPageRead {
  const html = `<!doctype html><html><body><main><p>${sentence}</p></main></body></html>`;
  return readBodyPage({ url: 'https://www.fixture.example.gov/council', html, role, today: TODAY });
}

function only(findings: readonly BodyFinding[], field: BodyFinding['field']) {
  return findings
    .filter((f) => f.field === field)
    .map((f) => ({ value: f.value, target: f.target }));
}

describe('meeting schedule sentences', () => {
  it.each([
    [
      'Regular meetings of the City Council are held the first and third Tuesday of each month at 6:00 p.m. in the Council Chambers.',
      ['evenings'],
    ],
    ['The Board of Supervisors meets every Tuesday at 9:30 a.m.', ['daytime']],
    [
      'The Board of County Commissioners holds its regular meetings on the second and fourth Mondays of each month at 10:00 a.m.',
      ['daytime'],
    ],
    [
      'The Town Council meets on the first Monday of every month at 7 pm at Town Hall.',
      ['evenings'],
    ],
    [
      'Regular Board meetings are held on the third Wednesday of each month beginning at 5:30 PM.',
      ['evenings'],
    ],
    [
      'The Village Board of Trustees meets the second and fourth Thursday of the month at 7:00 p.m.',
      ['evenings'],
    ],
    ['Council meetings are held on Mondays at 6:00 p.m. unless otherwise noticed.', ['evenings']],
    [
      'The Board of Education meets monthly, generally on the second Tuesday, at 6:30 PM.',
      ['evenings'],
    ],
    [
      'The Commissioners Court meets in regular session on the second and fourth Tuesdays of each month at 9:00 a.m.',
      ['daytime'],
    ],
    [
      'Regular meetings are held at 1:30 p.m. on the first Wednesday of each month and at 6:00 p.m. on the third Wednesday of each month.',
      ['daytime', 'evenings'],
    ],
    [
      'The Board of Directors meets on the fourth Saturday of each month at 9:00 a.m.',
      ['weekends'],
    ],
    ['The Board meets twice a month in the evening.', ['evenings']],
    [
      'The Township Board of Supervisors meets the first Monday of each month at 7:30 PM.',
      ['evenings'],
    ],
    ['Board meetings are held at noon on the first Friday of every month.', ['daytime']],
    [
      'The Fire District Board of Commissioners meets the second Tuesday of every month at 19:00 at Station 1.',
      ['evenings'],
    ],
    [
      'City Council work sessions are held at 4:00 p.m. and regular meetings at 7:00 p.m. on the first and third Tuesdays.',
      ['daytime', 'evenings'],
    ],
    [
      'The Selectboard meets every other Monday at 6:30 p.m. in the Town Office meeting room.',
      ['evenings'],
    ],
    [
      'The Board of Trustees holds regular monthly meetings on the second Thursday at 8:30 a.m.',
      ['daytime'],
    ],
    [
      'The Board of Directors of the District meets regularly on the first Tuesday of each month at 3 p.m.',
      ['daytime'],
    ],
    ['The Council meets weekly on Wednesday afternoons.', ['daytime']],
  ])('%s', (sentence, classes) => {
    expect(only(page(sentence).findings, 'meeting_times')).toEqual([
      { value: classes, target: 'members' },
    ]);
  });

  it.each([
    'The Planning Commission meets on the first Thursday of each month at 6:00 p.m.',
    'A special meeting of the Board will be held on March 3, 2025 at 5:00 p.m.',
    'Meeting agendas are posted at least 72 hours before each meeting.',
    'Meetings are held monthly.',
    'The Library Board meets every other Wednesday at 4 p.m.',
    'Office hours are Monday through Friday, 8:00 a.m. to 5:00 p.m.',
  ])('reads no meeting times from: %s', (sentence) => {
    expect(only(page(sentence).findings, 'meeting_times')).toEqual([]);
  });

  it('does not read a sentence naming weekend and weekday meetings', () => {
    const sentence =
      'The Board meets on the first Saturday and third Tuesday of each month at 9:00 a.m.';
    expect(meetingClassesOf(sentence)).toEqual({ skip: 'meeting_ambiguous' });
    expect(page(sentence).counts['meeting_ambiguous']).toBe(1);
  });

  it('prefers the regular meeting sentence to another meeting sentence on the same page', () => {
    const read = page(
      'The Board holds work sessions on the first Monday of each month at 4:00 p.m. Regular meetings are held on the third Monday of each month at 7:00 p.m.',
      'meetings',
    );
    expect(only(read.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);
    expect(readByCode(read)).toBe(true);
  });
});

describe('pay sentences', () => {
  const pay = (sentence: string, role: BodyPageRead['role'] = 'home') => {
    const read = page(sentence, role);
    const groups = new Map<number, Record<string, unknown>>();
    for (const f of read.findings) {
      if (f.group === null) continue;
      const row = groups.get(f.group) ?? { target: f.target };
      row[f.field] = f.value;
      groups.set(f.group, row);
    }
    return [...groups.values()];
  };

  it.each([
    [
      'Council members receive a salary of $1,200 per month.',
      [{ target: 'members', pay_amount: 120000, pay_period: 'month' }],
    ],
    [
      'The Mayor is paid an annual salary of $45,000.',
      [{ target: 'mayor', pay_amount: 4500000, pay_period: 'year', pay_annual: 4500000 }],
    ],
    [
      'Each member of the Board of Supervisors receives an annual salary of $98,500.',
      [{ target: 'members', pay_amount: 9850000, pay_period: 'year', pay_annual: 9850000 }],
    ],
    [
      'Board members are paid $75 per meeting attended.',
      [{ target: 'members', pay_amount: 7500, pay_period: 'meeting' }],
    ],
    [
      'Commissioners receive a monthly stipend of $500.',
      [{ target: 'members', pay_amount: 50000, pay_period: 'month' }],
    ],
    [
      'Council Members receive $9,600 per year.',
      [{ target: 'members', pay_amount: 960000, pay_period: 'year', pay_annual: 960000 }],
    ],
    [
      'Trustees are compensated at a rate of $50 per meeting.',
      [{ target: 'members', pay_amount: 5000, pay_period: 'meeting' }],
    ],
    [
      'The annual compensation for each Commissioner is $24,000.',
      [{ target: 'members', pay_amount: 2400000, pay_period: 'year', pay_annual: 2400000 }],
    ],
    [
      'Directors receive $100 for each Board meeting attended, as set by Board resolution.',
      [{ target: 'members', pay_amount: 10000, pay_period: 'meeting' }],
    ],
    [
      'Council members receive $400 per month and the Mayor receives $600 per month.',
      [
        { target: 'members', pay_amount: 40000, pay_period: 'month' },
        { target: 'mayor', pay_amount: 60000, pay_period: 'month' },
      ],
    ],
    [
      'The Mayor and Council members each receive $500 per month.',
      [
        { target: 'members', pay_amount: 50000, pay_period: 'month' },
        { target: 'mayor', pay_amount: 50000, pay_period: 'month' },
      ],
    ],
    [
      'Effective July 1, 2024, the Mayor’s salary is $52,000 per year.',
      [{ target: 'mayor', pay_amount: 5200000, pay_period: 'year', pay_annual: 5200000 }],
    ],
    [
      'Supervisors earn $2,000 monthly.',
      [{ target: 'members', pay_amount: 200000, pay_period: 'month' }],
    ],
    [
      'Members of the Board of Education receive $25 per meeting; the Board President receives $35 per meeting.',
      [{ target: 'members', pay_amount: 2500, pay_period: 'meeting' }],
    ],
  ])('%s', (sentence, groups) => {
    expect(pay(sentence)).toEqual(groups);
  });

  it('separates a service limit from the pay, and keeps an independently stated rate', () => {
    expect(pay('Council members serve no more than two terms and receive $900 per year.')).toEqual([
      { target: 'members', pay_amount: 90000, pay_period: 'year', pay_annual: 90000 },
    ]);
    expect(
      pay('Directors receive $50 per meeting; the Mayor may receive up to $65 per meeting.'),
    ).toEqual([{ target: 'members', pay_amount: 5000, pay_period: 'meeting' }]);
    expect(
      pay('The salary for each council member is $500 per month, as authorized by ordinance.'),
    ).toEqual([{ target: 'members', pay_amount: 50000, pay_period: 'month' }]);
  });

  it('excludesLocalRate rejects percentage-based pay figures', () => {
    expect(excludesLocalRate('Filing fee is 1% of salary ($90).')).toBe(true);
    expect(excludesLocalRate('Qualifying amount is 2 percent of annual salary ($120).')).toBe(true);
    expect(excludesLocalRate('A percentage of annual salary ($90) is due at filing.')).toBe(true);
    expect(excludesLocalRate('Council members receive $1,200 per month.')).toBe(false);
  });

  it('reads a sentence that names no one only on the body’s compensation page', () => {
    const sentence = 'Compensation is $750 per month.';
    expect(pay(sentence)).toEqual([]);
    expect(pay(sentence, 'compensation')).toEqual([
      { target: 'members', pay_amount: 75000, pay_period: 'month' },
    ]);
  });

  it.each([
    'Board member compensation is set by law at a maximum of $500 per month.',
    'The maximum a member may earn in one month is $500.',
    'Council members shall be paid not more than $100 per meeting.',
    'Commissioners may receive compensation of $500 per month.',
    'Members are eligible for an annual stipend of $500.',
    'The city may pay board members up to $60 a meeting.',
    'Council members are paid no more than $500 per month.',
    'Trustees are paid $125 per meeting maximum.',
    'Members are not paid the annual salary of $6,000.',
    'The Council considered a motion to increase the Mayor’s pay to $6,000 per year.',
    'Under the proposed ordinance Council Members receive $6,000 per year.',
    'The City Council would receive $200 monthly.',
    'The Law Director is a full-time position with an annual salary of $60,000.',
    'The GM’s salary is set by the board of directors, and the annual salary is $90,000.',
    'The Deputy Supervisor receives a salary of $5,000 per year.',
    'Directors receive compensation of $120 per day for attendance at a meeting.',
    'Meeting minutes show the Supervisor’s pay as $18 per hour.',
    'The Council approved a stipend of $50 at the meeting.',
    'A motion was made to offer the Supervisor an annual salary of $42,000.',
    'Members of the Board of Education serve without compensation.',
    "The City Manager's annual salary is $165,000.",
    'The filing fee for City Council candidates is $25.',
    'Council members pay 1% of annual salary ($90) to qualify.',
    'The mayor qualifying amount is one percent of annual salary ($120).',
    'The adopted budget for the Council is $1.2 million.',
    'Council members receive $50 per meeting, up to $200 per month.',
    'Members are reimbursed for mileage at $0.67 per mile.',
    'The Board President receives $200 per month.',
    'Council members receive an annual stipend of $3,600, paid monthly.',
    'Council members receive $1,000.',
  ])('reads no pay from: %s', (sentence) => {
    expect(pay(sentence)).toEqual([]);
  });

  it('reads a pay change still to come as the next pay change, not as pay', () => {
    const sentence = 'Beginning January 1, 2027, council members will receive $700 per month.';
    const read = page(sentence);
    expect(only(read.findings, 'pay_amount')).toEqual([]);
    expect(only(read.findings, 'pay_change_note')).toEqual([
      { value: sentence, target: 'members' },
    ]);
    expect(
      isFuturePay('Effective January 1, 2027, the stipend rises to $700 per month.', TODAY),
    ).toBe(true);
    expect(isFuturePay('Effective January 1, 2025, the stipend is $700 per month.', TODAY)).toBe(
      false,
    );
  });

  it('cuts a sentence at a new subject only when each part states an amount', () => {
    expect(
      payClauses('Council members receive $400 per month and the Mayor receives $600 per month.'),
    ).toEqual(['Council members receive $400 per month', 'the Mayor receives $600 per month.']);
    expect(payClauses('The Mayor and Council members each receive $500 per month.')).toHaveLength(
      1,
    );
  });
});

describe('hours and benefit sentences', () => {
  it.each([
    ['Council members typically spend about 20 hours per week on council business.', [20]],
    ['Commissioners work 40 hours a week.', [40]],
    ['Council members spend 10-15 hours per week on council business.', []],
    ['The position requires 10 to 15 hours a week.', []],
    ['City Hall is open 40 hours per week.', []],
  ])('%s', (sentence, values) => {
    expect(only(page(sentence).findings, 'hours_per_week').map((f) => f.value)).toEqual(values);
  });

  it.each([
    ['Council members are eligible for health, dental and vision insurance.', [['health']]],
    [
      'Board members may participate in the state retirement system and receive health insurance.',
      [['health', 'retirement']],
    ],
    ['Trustees are not eligible for benefits.', [[]]],
    ['Supervisors do not receive health benefits.', []],
    ['City employees receive health insurance.', []],
  ])('%s', (sentence, values) => {
    expect(only(page(sentence).findings, 'benefits').map((f) => f.value)).toEqual(values);
  });
});

describe('the fixture pages', () => {
  it('reads the stated facts of each page, grounded against its main text', () => {
    const read = (name: keyof typeof BODY_FIXTURES, role: BodyPageRead['role']) =>
      readBodyPage({
        url: BODY_FIXTURES[name].url,
        html: bodyFixtureHtml(name),
        role,
        today: TODAY,
      });
    const widget = read('civicplusWidget', 'home');
    expect(widget.findings.map((f) => [f.field, f.target, f.value])).toEqual([
      ['meeting_times', 'members', ['evenings']],
      ['pay_amount', 'members', 60000],
      ['pay_period', 'members', 'month'],
      ['pay_amount', 'mayor', 90000],
      ['pay_period', 'mayor', 'month'],
      [
        'pay_change_note',
        'members',
        'Effective January 1, 2099, council member pay will increase to $650 per month.',
      ],
      ['benefits', 'members', []],
      ['body_size', 'members', 5],
      ['term_years', 'members', 4],
    ]);
    const table = read('table', 'members');
    expect(table.findings.map((f) => [f.field, f.value])).toEqual([
      ['meeting_times', ['daytime']],
      ['hours_per_week', 10],
      ['body_size', 5],
      ['term_years', 4],
    ]);
    // `$150 per meeting, for up to ten meetings per month` names two periods.
    expect(table.counts['pay_ambiguous']).toBe(1);
  });
});

describe('body size and term length sentences', () => {
  it.each([
    [
      'The City Council consists of seven members elected at large to four-year terms.',
      [{ value: 7, target: 'members' }],
      [{ value: 4, target: 'members' }],
    ],
    [
      'The Town Council is composed of five (5) councilmembers serving staggered 4-year terms.',
      [{ value: 5, target: 'members' }],
      [{ value: 4, target: 'members' }],
    ],
    [
      'The Board of Supervisors has five supervisors elected by district for terms of four years.',
      [{ value: 5, target: 'members' }],
      [{ value: 4, target: 'members' }],
    ],
    [
      'The District is governed by a five-member Board of Directors, each elected from a division for a four-year term.',
      [{ value: 5, target: 'members' }],
      [{ value: 4, target: 'members' }],
    ],
    [
      'The Board of Mayor and Aldermen consists of a Mayor and six (6) Aldermen.',
      [{ value: 6, target: 'members' }],
      [],
    ],
    [
      'The Mayor serves a two-year term and Council members serve four-year terms.',
      [],
      [
        { value: 2, target: 'mayor' },
        { value: 4, target: 'members' },
      ],
    ],
  ])('%s', (sentence, expectedSize, expectedTerm) => {
    const read = page(sentence);
    expect(only(read.findings, 'body_size')).toEqual(expectedSize);
    expect(only(read.findings, 'term_years')).toEqual(expectedTerm);
  });

  it.each([
    'The Planning Commission consists of seven members serving four-year terms.',
    'The City Council consists of five members appointed by the Governor.',
    'The City Council consists of seven members, including the Mayor.',
    'Five council members shall constitute a quorum.',
    'Council members elected in 2027 shall serve two-year terms.',
    'Candidates for Council must have resided in the city for two years.',
    'An appointee fills the unexpired term of two years.',
  ])('reads no body_size or term_years from: %s', (sentence) => {
    const read = page(sentence);
    expect(only(read.findings, 'body_size')).toEqual([]);
    expect(only(read.findings, 'term_years')).toEqual([]);
  });

  it('drops conflicting body_size or term_years statements on the same page', () => {
    const read = page(
      'The City Council consists of five members. The City Council consists of seven members. Council members serve two-year terms. Council members serve four-year terms.',
    );
    expect(only(read.findings, 'body_size')).toEqual([]);
    expect(only(read.findings, 'term_years')).toEqual([]);
    expect(read.counts['body_size_ambiguous']).toBe(1);
    expect(read.counts['term_years_ambiguous']).toBe(1);
  });
});

describe('sentences', () => {
  it('keeps a.m., p.m. and abbreviations inside a sentence', () => {
    expect(
      sentencesOf(
        'The Board meets at 9:00 a.m. on the first Tue. of each month. Agendas are posted online.',
      ),
    ).toEqual([
      'The Board meets at 9:00 a.m. on the first Tue. of each month.',
      'Agendas are posted online.',
    ]);
    expect(
      sentencesOf(
        'Regular meetings are held at 7:00 p.m. Mondays at City Hall. The Planning Commission meets on Thursday.',
      ),
    ).toEqual([
      'Regular meetings are held at 7:00 p.m. Mondays at City Hall.',
      'The Planning Commission meets on Thursday.',
    ]);
  });

  it('reads adjacent-line meeting times, Township/School Committee meetings, and expanded pay clauses safely', () => {
    // Split line between schedule and time.
    const splitHtml =
      '<main><p>Regular meetings are held on the first and third Monday of each month<br>at 6:30 p.m. in the Council Chambers.</p></main>';
    const splitRead = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: splitHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(splitRead.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);
    expect(readByCode(splitRead)).toBe(true);

    // Adjacent time sentence after schedule sentence.
    const followRead = page(
      'The Board of Supervisors meets on the second Tuesday of each month. Meetings begin at 7:00 p.m.',
      'meetings',
    );
    expect(only(followRead.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);

    // Does NOT attach unrelated office hours or irregular/other-body sentences.
    expect(
      only(
        page(
          'Meetings are held monthly. Office hours are Monday through Friday, 8:00 a.m. to 5:00 p.m.',
        ).findings,
        'meeting_times',
      ),
    ).toEqual([]);
    expect(
      only(
        page(
          'Regular meetings are held the 1st Tuesday of each month. A special meeting will be held at 5:00 p.m.',
        ).findings,
        'meeting_times',
      ),
    ).toEqual([]);
    expect(
      only(
        page(
          'Regular meetings are held the 1st Tuesday of each month. The Planning Commission meets at 6:00 p.m.',
        ).findings,
        'meeting_times',
      ),
    ).toEqual([]);

    // Does not double-count meeting_no_time on a single regular meeting sentence.
    expect(page('Regular meetings are held monthly.').counts['meeting_no_time']).toBe(1);

    // Township Committee & School Committee meetings and pay are read; advisory committees stay blocked.
    expect(
      only(
        page('The Township Committee meets on the 1st & 3rd Tuesday of each month at 7:00 p.m.')
          .findings,
        'meeting_times',
      ),
    ).toEqual([{ value: ['evenings'], target: 'members' }]);
    expect(
      only(
        page('The Finance Committee meets on the 1st Tuesday of each month at 7:00 p.m.').findings,
        'meeting_times',
      ),
    ).toEqual([]);

    // Expanded pay clauses: Councilmembers, Aldermen, Legislators, Township Committee members, comma-separated subjects.
    const multiPay = page(
      'The Mayor receives $12,000 per year and Councilmembers receive $4,800 per year.',
    );
    expect(
      multiPay.findings
        .filter((f) => f.field === 'pay_amount')
        .map((f) => ({ target: f.target, value: f.value })),
    ).toEqual([
      { target: 'mayor', value: 1200000 },
      { target: 'members', value: 480000 },
    ]);

    const commaPay = page('The Mayor receives $10,000 per year, Aldermen receive $3,600 per year.');
    expect(
      commaPay.findings
        .filter((f) => f.field === 'pay_amount')
        .map((f) => ({ target: f.target, value: f.value })),
    ).toEqual([
      { target: 'mayor', value: 1000000 },
      { target: 'members', value: 360000 },
    ]);

    const njCommitteePay = page('Township Committee members receive $5,000 per year.');
    expect(only(njCommitteePay.findings, 'pay_amount')).toEqual([
      { target: 'members', value: 500000 },
    ]);
    expect(
      only(page('Advisory committee members receive $500 per year.').findings, 'pay_amount'),
    ).toEqual([]);
  });

  it('reads expanded body size, term length, slash/labelled pay, and 2-line meeting schedules while rejecting ambiguities', () => {
    // Council-Manager form of government does not trigger staff rejection.
    const cm = page(
      'Under the Council-Manager form of government, the City Council consists of seven members elected to staggered four-year terms.',
    );
    expect(only(cm.findings, 'body_size')).toEqual([{ value: 7, target: 'members' }]);
    expect(only(cm.findings, 'term_years')).toEqual([{ value: 4, target: 'members' }]);

    // Executive chair + member counts, participial composition, and "There are N ... on the body".
    expect(
      only(
        page('The Town Board has a Town Supervisor and four (4) Councilmembers.').findings,
        'body_size',
      ),
    ).toEqual([{ value: 4, target: 'members' }]);
    expect(
      only(
        page("The Commissioners' Court consists of a County Judge and four (4) Commissioners.")
          .findings,
        'body_size',
      ),
    ).toEqual([{ value: 4, target: 'members' }]);
    expect(
      only(
        page('The Board of Education, composed of seven (7) members, sets district policy.')
          .findings,
        'body_size',
      ),
    ).toEqual([{ value: 7, target: 'members' }]);
    expect(
      only(page('There are five (5) trustees on the Village Board.').findings, 'body_size'),
    ).toEqual([{ value: 5, target: 'members' }]);

    // Rejects split partial counts (district + at-large) so partial counts are never emitted as total body_size.
    expect(
      only(
        page('The City Council consists of five district members and two at-large members.')
          .findings,
        'body_size',
      ),
    ).toEqual([]);

    // Body-level term sentences and colon-labeled term lines; rejects term-limit caps.
    expect(
      only(
        page('The Board of Education is elected to four-year, staggered terms.').findings,
        'term_years',
      ),
    ).toEqual([{ value: 4, target: 'members' }]);
    expect(only(page('Council Member Term Length: 4 years.').findings, 'term_years')).toEqual([
      { value: 4, target: 'members' },
    ]);
    expect(
      only(
        page('Council members are limited to 8 consecutive years in office.').findings,
        'term_years',
      ),
    ).toEqual([]);
    expect(
      only(page('Council members may serve for no more than 8 years.').findings, 'term_years'),
    ).toEqual([]);

    // Slash periods, each year, school/town meeting modifiers, labelled pay, $0, and ", with" officer split.
    for (const [sentence, expected] of [
      [
        'Council members receive $6,000/year.',
        [{ field: 'pay_amount', value: 600000, target: 'members' }],
      ],
      [
        'Trustees receive $4,800 each year.',
        [{ field: 'pay_amount', value: 480000, target: 'members' }],
      ],
      [
        'Commissioners receive $500/mo.',
        [{ field: 'pay_amount', value: 50000, target: 'members' }],
      ],
      [
        'Board members are paid $75 per school board meeting.',
        [{ field: 'pay_amount', value: 7500, target: 'members' }],
      ],
      [
        'Council Members: $400 per month',
        [{ field: 'pay_amount', value: 40000, target: 'members' }],
      ],
      ['Trustees: $0 per year', [{ field: 'pay_amount', value: 0, target: 'members' }]],
      [
        'Board members receive $50 per meeting, with the Chair receiving $75 per meeting.',
        [{ field: 'pay_amount', value: 5000, target: 'members' }],
      ],
    ] as const) {
      const amounts = page(sentence).findings.filter((f) => f.field === 'pay_amount');
      expect(
        amounts.map((f) => ({ field: f.field, value: f.value, target: f.target })),
        sentence,
      ).toEqual(expected);
    }

    // Staff salaries, ranges, and unstated "$0" phrases remain strictly excluded.
    for (const badPay of [
      'The City Manager receives $140,000/year.',
      'Council members receive $300 to $500 per month.',
      'Board members receive $50 per meeting, with a maximum of $200 per month.',
      'Trustees serve without compensation.',
    ]) {
      expect(only(page(badPay).findings, 'pay_amount'), badPay).toEqual([]);
    }

    // Alternate weekdays and 2-line lookahead across a location line.
    expect(
      only(
        page('The Town Board meets on alternate Tuesdays at 7:00 p.m.').findings,
        'meeting_times',
      ),
    ).toEqual([{ value: ['evenings'], target: 'members' }]);
    const twoLineHtml =
      '<main><p>Regular meetings are held on the first Monday of each month.</p><p>Council Chambers</p><p>Meetings begin at 6:30 p.m.</p></main>';
    const twoLineRead = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: twoLineHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(twoLineRead.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);
  });

  it('recovers padded 12-hour, o-clock, abbreviated-address, and multi-line meeting schedules while keeping strict rejections', () => {
    for (const [sentence, expected] of [
      [
        'The Borough Council meets on the 1st and 3rd Mondays at 07:00 PM in the Borough Bldg.',
        ['evenings'],
      ],
      [
        "Regular meetings are held on the second Tuesday of each month at 7 o'clock p.m.",
        ['evenings'],
      ],
      ['The Board of Supervisors meets every second Tuesday at 7:00 o’clock PM.', ['evenings']],
      [
        'The Township Board meets on the 2nd Monday of each month at 100 N. Main St., Rm. 201, at 6:30 p. m.',
        ['evenings'],
      ],
      ['The Village Board meets on the 1st & 3rd Mon. of each month at 09:00 a.m.', ['daytime']],
      ['Regular meetings are held at 7:00 p.m. Every second Wednesday of the month.', ['evenings']],
      [
        'The Board of Trustees meets on the first Tuesday of each month. Start time is 7:00 p.m.',
        ['evenings'],
      ],
      [
        'The City Council meets on the 2nd and 4th Monday of each month. The meeting starts at 6:00 p.m.',
        ['evenings'],
      ],
      [
        'The Board meets on the third Thursday of each month. Public session begins at 6:30 PM.',
        ['evenings'],
      ],
      [
        'The Borough Council meets on the first Wednesday of each month. Call to order at 7:00 p.m.',
        ['evenings'],
      ],
    ] as const) {
      const read = page(sentence, 'meetings');
      expect(only(read.findings, 'meeting_times'), sentence).toEqual([
        { value: expected, target: 'members' },
      ]);
      expect(read.counts['meeting_no_time']).toBeUndefined();
    }

    // Location line between schedule and Time line (non-contact) is bridged and grounded.
    const threeLineHtml =
      '<main><p>Regular meetings are held on the first Tuesday of each month.</p><p>Location: Borough Hall</p><p>Time: 7:00 p.m.</p></main>';
    const threeLine = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: threeLineHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(threeLine.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);
    expect(threeLine.counts['meeting_no_time']).toBeUndefined();

    // Contact-bearing street address line is NOT bridged into a meeting quote.
    const addressBridgeHtml =
      '<main><p>Regular meetings are held on the first Tuesday of each month.</p><p>Location: 100 Main Street</p><p>Time: 7:00 p.m.</p></main>';
    const addressBridge = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: addressBridgeHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(addressBridge.findings, 'meeting_times')).toEqual([]);

    // Preceding Meeting Time line is combined cleanly with the following schedule sentence.
    const precedingTimeHtml =
      '<main><p>Meeting Time: 7:00 p.m.</p><p>Regular meetings are held on the second Tuesday of each month.</p></main>';
    const precedingTime = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: precedingTimeHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(precedingTime.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);

    // A heading and agenda boilerplate before a real schedule sentence do not inflate meeting_no_time.
    const headingPageHtml =
      '<main><h1>Regular Monthly Meetings</h1><p>Minutes of monthly meetings are posted online.</p><p>The Board meets on the 2nd Tuesday of each month at 7:00 p.m.</p></main>';
    const headingRead = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: headingPageHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(headingRead.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);
    expect(headingRead.counts['meeting_no_time']).toBeUndefined();

    // Public hearings, executive sessions, and closed sessions stay excluded.
    for (const excluded of [
      'A public hearing is held on the first Monday of each month at 6:00 p.m.',
      'Executive sessions are held on the second Tuesday of each month at 5:30 p.m.',
      'Closed sessions convene every Monday at 4:00 p.m.',
    ]) {
      expect(only(page(excluded).findings, 'meeting_times'), excluded).toEqual([]);
    }
  });

  it('recovers 1st & 3rd, slash-ordinal, every-2nd, and table-formatted meeting schedules while rejecting ambiguous or other-body tables', () => {
    for (const [sentence, expected] of [
      ['The City Council meets on the 1st & 3rd Tue at 6:30 PM.', ['evenings']],
      ['Regular meetings convene 1st/3rd Mon at 7:00 p.m.', ['evenings']],
      ['The Board of Trustees meets every 2nd & 4th Thu at 9:00 a.m.', ['daytime']],
      ['Village Board meetings are held every 2nd Wed at 6:00 p.m.', ['evenings']],
    ] as const) {
      const read = page(sentence, 'meetings');
      expect(only(read.findings, 'meeting_times'), sentence).toEqual([
        { value: expected, target: 'members' },
      ]);
      expect(read.counts['meeting_no_time']).toBeUndefined();
    }

    // Key-value table rows (`Meeting Day | ...` followed by `Meeting Time | ...`).
    const kvTableHtml = `<main><h1>City Council</h1><table>
      <tr><th>Meeting Day</th><td>1st &amp; 3rd Tuesday of each month</td></tr>
      <tr><th>Meeting Time</th><td>7:00 p.m.</td></tr>
    </table></main>`;
    const kvTable = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: kvTableHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(kvTable.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);
    expect(readByCode(kvTable)).toBe(true);

    // Heading-scoped schedule table where "Meeting" is in the heading and row has recurrence + time.
    const scheduleTableHtml = `<main><h2>Regular Meeting Schedule</h2><table>
      <tr><th>Day</th><th>Time</th><th>Location</th></tr>
      <tr><td>1st &amp; 3rd Monday</td><td>6:30 PM</td><td>Council Chambers</td></tr>
    </table></main>`;
    const scheduleTable = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: scheduleTableHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(scheduleTable.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);
    expect(readByCode(scheduleTable)).toBe(true);

    // Consistent multi-row dated regular meeting schedule table (`Date | Time`).
    const datedTableHtml = `<main><h2>2026 Regular Meeting Schedule</h2><table>
      <tr><th>Date</th><th>Time</th></tr>
      <tr><td>January 12, 2026</td><td>7:00 PM</td></tr>
      <tr><td>February 9, 2026</td><td>7:00 PM</td></tr>
      <tr><td>March 9, 2026</td><td>7:00 PM</td></tr>
    </table></main>`;
    const datedTable = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: datedTableHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(datedTable.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);
    expect(readByCode(datedTable)).toBe(true);

    // Rejects other-body tables, single-date tables, and mixed-time dated tables.
    for (const badHtml of [
      `<main><h2>Planning Commission Meeting Schedule</h2><table><tr><th>Day</th><th>Time</th></tr><tr><td>1st &amp; 3rd Monday</td><td>7:00 PM</td></tr></table></main>`,
      `<main><h2>2026 Regular Meeting Schedule</h2><table><tr><th>Date</th><th>Time</th></tr><tr><td>January 12, 2026</td><td>7:00 PM</td></tr></table></main>`,
      `<main><h2>2026 Regular Meeting Schedule</h2><table><tr><th>Date</th><th>Time</th></tr><tr><td>January 12, 2026</td><td>9:00 AM</td></tr><tr><td>February 9, 2026</td><td>7:00 PM</td></tr></table></main>`,
      `<main><h2>Special Meetings</h2><table><tr><th>Date</th><th>Time</th></tr><tr><td>January 12, 2026</td><td>7:00 PM</td></tr><tr><td>February 9, 2026</td><td>7:00 PM</td></tr></table></main>`,
    ]) {
      const badRead = readBodyPage({
        url: 'https://www.fixture.example.gov/meetings',
        html: badHtml,
        role: 'meetings',
        today: TODAY,
      });
      expect(only(badRead.findings, 'meeting_times'), badHtml).toEqual([]);
    }
  });

  it('recovers timezone continuations, once-a-month/quarterly recurrence, preceding/followup time sentences, and bulleted dated regular schedules', () => {
    for (const [sentence, expected] of [
      [
        'The Board of Directors meets at 6:30 p.m. Mountain Time on the 2nd Thursday of each month.',
        ['evenings'],
      ],
      [
        'The City Council meets at 7:00 p.m. Eastern Standard Time on the 1st and 3rd Mondays.',
        ['evenings'],
      ],
      [
        'Regular meetings are held at 6:00 p.m. On the first and third Tuesdays of each month.',
        ['evenings'],
      ],
      ['The Board meets once a month at 6:00 p.m.', ['evenings']],
      ['The Board of Directors holds regular quarterly meetings at 9:00 a.m.', ['daytime']],
      ['The Town Council meets two times per month at 7 pm.', ['evenings']],
      [
        'The City Council meets on the 1st and 3rd Tuesday of each month. The Council convenes at 6:30 p.m.',
        ['evenings'],
      ],
      [
        'Regular meetings are held on the second Monday of each month. Regular meetings are scheduled for 7:00 PM.',
        ['evenings'],
      ],
      [
        'All regular meetings begin at 6:00 p.m. Meetings are held on the first and third Tuesday of each month.',
        ['evenings'],
      ],
      [
        'Regular meetings are held on the second Tuesday of each month. Start Time - 6:30 p.m.',
        ['evenings'],
      ],
    ] as const) {
      const read = page(sentence, 'meetings');
      expect(only(read.findings, 'meeting_times'), sentence).toEqual([
        { value: expected, target: 'members' },
      ]);
      expect(read.counts['meeting_no_time']).toBeUndefined();
    }

    // Labelled follow-up ("Regular Meeting: 7:00 PM") after schedule sentence.
    const labelledFollowupHtml =
      '<main><p>Regular Meetings: First and Third Tuesdays of each month.</p><p>Regular Meeting: 7:00 PM</p></main>';
    const labelledFollowup = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: labelledFollowupHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(labelledFollowup.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);

    // Board of Directors Meetings heading + 4-column Date | Day | Time | Location table.
    const fourColHtml = `<main><h2>Board of Directors Meetings</h2><table>
      <tr><th>Date</th><th>Day</th><th>Time</th><th>Location</th></tr>
      <tr><td>January 14, 2026</td><td>Wednesday</td><td>6:00 PM</td><td>District Hall</td></tr>
      <tr><td>February 11, 2026</td><td>Wednesday</td><td>6:00 PM</td><td>District Hall</td></tr>
    </table></main>`;
    const fourCol = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: fourColHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(fourCol.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);

    // Bulleted dated regular meeting schedule under "Meeting Dates & Times".
    const bulletDatesHtml = `<main><h2>Meeting Dates &amp; Times</h2><ul>
      <li>January 12, 2026 at 6:30 p.m.</li>
      <li>February 9, 2026 at 6:30 p.m.</li>
      <li>March 9, 2026 at 6:30 p.m.</li>
    </ul></main>`;
    const bulletDates = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: bulletDatesHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(bulletDates.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);

    // "When We Meet" heading with intro line + recurrence + time.
    const whenWeMeetHtml = `<main><h2>When We Meet</h2>
      <p>All meetings are open to the public.</p>
      <p>1st and 3rd Tuesday of each month at 7:00 p.m.</p>
    </main>`;
    const whenWeMeet = readBodyPage({
      url: 'https://www.fixture.example.gov/meetings',
      html: whenWeMeetHtml,
      role: 'meetings',
      today: TODAY,
    });
    expect(only(whenWeMeet.findings, 'meeting_times')).toEqual([
      { value: ['evenings'], target: 'members' },
    ]);

    // Still rejects mixed-time bulleted dates and non-governing schedules.
    const mixedBulletHtml = `<main><h2>Meeting Dates &amp; Times</h2><ul>
      <li>January 12, 2026 at 9:00 a.m.</li>
      <li>February 9, 2026 at 6:30 p.m.</li>
    </ul></main>`;
    expect(
      only(
        readBodyPage({
          url: 'https://www.fixture.example.gov/meetings',
          html: mixedBulletHtml,
          role: 'meetings',
          today: TODAY,
        }).findings,
        'meeting_times',
      ),
    ).toEqual([]);
  });

  it('refuses percentage-of-salary sentences such as 1% of salary ($90)', () => {
    expect(
      only(
        page('Council members pay 1% of salary ($90) per year.', 'compensation').findings,
        'pay_amount',
      ),
    ).toEqual([]);
    expect(
      only(
        page('Mayor receives 2 percent of annual salary ($150) per year.', 'compensation').findings,
        'pay_amount',
      ),
    ).toEqual([]);
  });
});

describe('structured printed meeting rule parsing', () => {
  type RuleExpectation = {
    readonly sentence: string;
    readonly week: string | null;
    readonly day: string | null;
    readonly hour: string | null;
    readonly place?: string | null;
  };

  // 100 realistic printed meeting sentences spanning councils, towns, special districts, school
  // boards, ordinals, biweekly, multiple days, 12h/24h/military times, noon/midnight, ranges,
  // room/hall places, day-only rules, and fail-closed ambiguous/unparseable edge cases.
  const HUNDRED_SENTENCES: readonly RuleExpectation[] = [
    // --- Councils (25) ---
    {
      sentence:
        'Regular meetings of the City Council are held the first and third Tuesday of each month at 6:00 p.m. in the Council Chambers.',
      week: '1st,3rd',
      day: 'tuesday',
      hour: '18:00',
      place: 'Council Chambers',
    },
    {
      sentence: 'The Board of Supervisors meets every Tuesday at 9:30 a.m.',
      week: 'every',
      day: 'tuesday',
      hour: '09:30',
      place: null,
    },
    {
      sentence:
        'The Board of County Commissioners holds its regular meetings on the second and fourth Mondays of each month at 10:00 a.m.',
      week: '2nd,4th',
      day: 'monday',
      hour: '10:00',
      place: null,
    },
    {
      sentence: 'Council meetings are held on Mondays at 6:00 p.m. unless otherwise noticed.',
      week: 'every',
      day: 'monday',
      hour: '18:00',
      place: null,
    },
    {
      sentence:
        'The Commissioners Court meets in regular session on the second and fourth Tuesdays of each month at 9:00 a.m.',
      week: '2nd,4th',
      day: 'tuesday',
      hour: '09:00',
      place: null,
    },
    {
      sentence:
        'Regular meetings are held at 1:30 p.m. on the first Wednesday of each month and at 6:00 p.m. on the third Wednesday of each month.',
      week: '1st,3rd',
      day: 'wednesday',
      hour: '13:30,18:00',
      place: null,
    },
    {
      sentence:
        'City Council work sessions are held at 4:00 p.m. and regular meetings at 7:00 p.m. on the first and third Tuesdays.',
      week: '1st,3rd',
      day: 'tuesday',
      hour: '19:00',
      place: null,
    },
    {
      sentence: '2nd & 4th Tuesday at 11:30 am EST',
      week: '2nd,4th',
      day: 'tuesday',
      hour: '11:30',
      place: null,
    },
    {
      sentence: 'Every 2nd and 4th Wednesday at 11:00 a.m.',
      week: '2nd,4th',
      day: 'wednesday',
      hour: '11:00',
      place: null,
    },
    {
      sentence:
        'The City Council meets at 7:00 p.m. Eastern Standard Time on the 1st and 3rd Mondays.',
      week: '1st,3rd',
      day: 'monday',
      hour: '19:00',
      place: null,
    },
    {
      sentence: 'The City Council meets on the 1st & 3rd Tue at 6:30 PM.',
      week: '1st,3rd',
      day: 'tuesday',
      hour: '18:30',
      place: null,
    },
    {
      sentence: 'Regular meetings convene 1st/3rd Mon at 7:00 p.m.',
      week: '1st,3rd',
      day: 'monday',
      hour: '19:00',
      place: null,
    },
    {
      sentence: '1st & 3rd Monday | 6:30 PM | Council Chambers',
      week: '1st,3rd',
      day: 'monday',
      hour: '18:30',
      place: 'Council Chambers',
    },
    {
      sentence:
        'The County Commission meets every Monday and Wednesday at 9:00 a.m. in the Courthouse Annex, Room 102.',
      week: 'every',
      day: 'monday,wednesday',
      hour: '09:00',
      place: 'Courthouse Annex, Room 102',
    },
    {
      sentence:
        'Meetings are held in the Courthouse Annex, Room 102, on the 2nd Monday at 9:00 a.m.',
      week: '2nd',
      day: 'monday',
      hour: '09:00',
      place: 'Courthouse Annex, Room 102',
    },
    {
      sentence: 'The City Council meets every Tuesday at 7:00 pm in the 2nd Floor Conference Room.',
      week: 'every',
      day: 'tuesday',
      hour: '19:00',
      place: '2nd Floor Conference Room',
    },
    {
      sentence: '2nd Tuesday at 7:00 p.m., Municipal Building, Room 204',
      week: '2nd',
      day: 'tuesday',
      hour: '19:00',
      place: 'Municipal Building, Room 204',
    },
    {
      sentence: 'Meets 1st and 3rd Tuesday at 7:00 p.m. at City Hall, 100 Main Street.',
      week: '1st,3rd',
      day: 'tuesday',
      hour: '19:00',
      place: 'City Hall',
    },
    {
      sentence: 'Regular meetings are held at 7:00 p.m. Mondays at City Hall.',
      week: 'every',
      day: 'monday',
      hour: '19:00',
      place: 'City Hall',
    },
    {
      sentence:
        'The Council meets on the 1st, 3rd, and 5th Tuesdays of each month from 6:00 p.m. to 8:00 p.m.',
      week: '1st,3rd,5th',
      day: 'tuesday',
      hour: '18:00',
      place: null,
    },
    {
      sentence:
        'City Council regular meetings: 2nd and 4th Thursdays, 6:00 - 8:00 PM at City Hall.',
      week: '2nd,4th',
      day: 'thursday',
      hour: '18:00',
      place: 'City Hall',
    },
    {
      sentence: 'County Board meets every Tuesday 9:00 to 11:00 a.m. in the Boardroom.',
      week: 'every',
      day: 'tuesday',
      hour: '09:00',
      place: 'Boardroom',
    },
    {
      sentence: 'Mondays and Thursdays at 5:30 p.m. in Assembly Chambers.',
      week: 'every',
      day: 'monday,thursday',
      hour: '17:30',
      place: 'Assembly Chambers',
    },
    {
      sentence: 'Regular meetings are 1st Tuesday at 7:00 pm; special meetings as needed.',
      week: '1st',
      day: 'tuesday',
      hour: '19:00',
      place: null,
    },
    {
      sentence:
        'The Council meets the second Tuesday of each month at 7:00 p.m. (executive session at 6:00 p.m.) in Council Chambers.',
      week: '2nd',
      day: 'tuesday',
      hour: '19:00',
      place: 'Council Chambers',
    },

    // --- Towns, Villages, Boroughs, Townships & Selectboards (25) ---
    {
      sentence: 'The Town Council meets on the first Monday of every month at 7 pm at Town Hall.',
      week: '1st',
      day: 'monday',
      hour: '19:00',
      place: 'Town Hall',
    },
    {
      sentence:
        'The Village Board of Trustees meets the second and fourth Thursday of the month at 7:00 p.m.',
      week: '2nd,4th',
      day: 'thursday',
      hour: '19:00',
      place: null,
    },
    {
      sentence:
        'The Township Board of Supervisors meets the first Monday of each month at 7:30 PM.',
      week: '1st',
      day: 'monday',
      hour: '19:30',
      place: null,
    },
    {
      sentence:
        'The Selectboard meets every other Monday at 6:30 p.m. in the Town Office meeting room.',
      week: 'biweekly',
      day: 'monday',
      hour: '18:30',
      place: 'Town Office meeting room',
    },
    {
      sentence: 'The Town Board meets on alternate Tuesdays at 7:00 p.m.',
      week: 'biweekly',
      day: 'tuesday',
      hour: '19:00',
      place: null,
    },
    {
      sentence:
        'The Borough Council meets on the 1st and 3rd Mondays at 07:00 PM in the Borough Bldg.',
      week: '1st,3rd',
      day: 'monday',
      hour: '19:00',
      place: 'Borough Bldg.',
    },
    {
      sentence: "Regular meetings are held on the second Tuesday of each month at 7 o'clock p.m.",
      week: '2nd',
      day: 'tuesday',
      hour: '19:00',
      place: null,
    },
    {
      sentence: 'The Board of Supervisors meets every second Tuesday at 7:00 o’clock PM.',
      week: '2nd',
      day: 'tuesday',
      hour: '19:00',
      place: null,
    },
    {
      sentence:
        'The Township Board meets on the 2nd Monday of each month at 100 N. Main St., Rm. 201, at 6:30 p. m.',
      week: '2nd',
      day: 'monday',
      hour: '18:30',
      place: null,
    },
    {
      sentence: 'The Village Board meets on the 1st & 3rd Mon. of each month at 09:00 a.m.',
      week: '1st,3rd',
      day: 'monday',
      hour: '09:00',
      place: null,
    },
    {
      sentence: 'Regular meetings are held at 7:00 p.m. Every second Wednesday of the month.',
      week: '2nd',
      day: 'wednesday',
      hour: '19:00',
      place: null,
    },
    {
      sentence: 'The Board of Trustees meets every 2nd & 4th Thu at 9:00 a.m.',
      week: '2nd,4th',
      day: 'thursday',
      hour: '09:00',
      place: null,
    },
    {
      sentence: 'Village Board meetings are held every 2nd Wed at 6:00 p.m.',
      week: '2nd',
      day: 'wednesday',
      hour: '18:00',
      place: null,
    },
    {
      sentence: '2nd T, 6:00 PM',
      week: '2nd',
      day: 'tuesday',
      hour: '18:00',
      place: null,
    },
    {
      sentence: '1st & 3rd M, 7:00 PM',
      week: '1st,3rd',
      day: 'monday',
      hour: '19:00',
      place: null,
    },
    {
      sentence: '2nd Th, 6:30 PM',
      week: '2nd',
      day: 'thursday',
      hour: '18:30',
      place: null,
    },
    {
      sentence: 'Thursdays, 5:00 p.m.',
      week: 'every',
      day: 'thursday',
      hour: '17:00',
      place: null,
    },
    {
      sentence: '3rd Wednesday, 7:00 p.m.',
      week: '3rd',
      day: 'wednesday',
      hour: '19:00',
      place: null,
    },
    {
      sentence: '2nd Monday — 6 p.m.',
      week: '2nd',
      day: 'monday',
      hour: '18:00',
      place: null,
    },
    {
      sentence:
        'Regular meetings are held on the first Tuesday of each month. Location: Borough Hall Time: 7:00 p.m.',
      week: '1st',
      day: 'tuesday',
      hour: '19:00',
      place: 'Borough Hall',
    },
    {
      sentence:
        'The Town Council meets on the last Thursday of each month at midnight at Town Hall.',
      week: 'last',
      day: 'thursday',
      hour: '00:00',
      place: 'Town Hall',
    },
    {
      sentence: 'Township Committee meets on the 1st Tuesday at 12:00 a.m. at Township Hall.',
      week: '1st',
      day: 'tuesday',
      hour: '00:00',
      place: 'Township Hall',
    },
    {
      sentence: 'THIRD TUESDAY OF EACH MONTH',
      week: '3rd',
      day: 'tuesday',
      hour: null,
      place: null,
    },
    {
      sentence: 'The Council meets on the first Tuesday at 5:30 at City Hall.',
      week: '1st',
      day: 'tuesday',
      hour: null,
      place: 'City Hall',
    },
    {
      sentence: 'The Town Board meets 2nd Thursday at 6:00 PM at the Community Center (Main Hall).',
      week: '2nd',
      day: 'thursday',
      hour: '18:00',
      place: 'Community Center (Main Hall)',
    },

    // --- Special Districts & School Boards (25) ---
    {
      sentence:
        'The Fire District Board of Commissioners meets the second Tuesday of every month at 19:00 at Station 1.',
      week: '2nd',
      day: 'tuesday',
      hour: '19:00',
      place: 'Station 1',
    },
    {
      sentence: 'Fire District Board meets 3rd Thursday at 1900 hours at Fire Station #2.',
      week: '3rd',
      day: 'thursday',
      hour: '19:00',
      place: 'Fire Station #2',
    },
    {
      sentence: 'Water District Commission meets 1st Wednesday at 0830 hrs in the District Office.',
      week: '1st',
      day: 'wednesday',
      hour: '08:30',
      place: 'District Office',
    },
    {
      sentence: 'Board meetings are held at noon on the first Friday of every month.',
      week: '1st',
      day: 'friday',
      hour: '12:00',
      place: null,
    },
    {
      sentence: 'District Board meets 2nd Tuesday at 12:00 noon at the District Office.',
      week: '2nd',
      day: 'tuesday',
      hour: '12:00',
      place: 'District Office',
    },
    {
      sentence: 'Meets the third Tuesday of each month at 12:00 p.m.',
      week: '3rd',
      day: 'tuesday',
      hour: '12:00',
      place: null,
    },
    {
      sentence: 'Meets the second Friday of each month at 1:30 p.m. at the district office.',
      week: '2nd',
      day: 'friday',
      hour: '13:30',
      place: 'district office',
    },
    {
      sentence: 'Meets the third Tuesday of each month at 4:30 p.m. at the district office.',
      week: '3rd',
      day: 'tuesday',
      hour: '16:30',
      place: 'district office',
    },
    {
      sentence: 'Meets the second Wednesday of every month.',
      week: '2nd',
      day: 'wednesday',
      hour: null,
      place: null,
    },
    {
      sentence: 'First Thursday at 8:00 a.m.',
      week: '1st',
      day: 'thursday',
      hour: '08:00',
      place: null,
    },
    {
      sentence: '1st Monday 7:00 pm',
      week: '1st',
      day: 'monday',
      hour: '19:00',
      place: null,
    },
    {
      sentence: '2nd Thursday, 6:00 pm - District Office',
      week: '2nd',
      day: 'thursday',
      hour: '18:00',
      place: 'District Office',
    },
    {
      sentence: 'The Board of Directors meets on the fourth Saturday of each month at 9:00 a.m.',
      week: '4th',
      day: 'saturday',
      hour: '09:00',
      place: null,
    },
    {
      sentence:
        'The Board of Directors meets at 6:30 p.m. Mountain Time on the 2nd Thursday of each month.',
      week: '2nd',
      day: 'thursday',
      hour: '18:30',
      place: null,
    },
    {
      sentence:
        'The Board of Directors of the District meets regularly on the first Tuesday of each month at 3 p.m.',
      week: '1st',
      day: 'tuesday',
      hour: '15:00',
      place: null,
    },
    {
      sentence:
        'Sanitation District meets every two weeks on Wednesday at 14:00 in the Administration Building.',
      week: 'biweekly',
      day: 'wednesday',
      hour: '14:00',
      place: 'Administration Building',
    },
    {
      sentence: 'Hospital District Board meets bi-weekly on Thursdays at 18:30 via Zoom.',
      week: 'biweekly',
      day: 'thursday',
      hour: '18:30',
      place: 'Zoom',
    },
    {
      sentence:
        'Irrigation District meets on the 3rd Wednesday of January, April, July, and October at 10:00 a.m.',
      week: '3rd',
      day: 'wednesday',
      hour: '10:00',
      place: null,
    },
    {
      sentence: 'Transit Board meets 2nd Tuesday from 18:00 to 20:00 in the Boardroom.',
      week: '2nd',
      day: 'tuesday',
      hour: '18:00',
      place: 'Boardroom',
    },
    {
      sentence:
        'Effective January 1, 2026, the Park District meets on the 1st and 3rd Monday at 7:00 p.m.',
      week: '1st,3rd',
      day: 'monday',
      hour: '19:00',
      place: null,
    },
    {
      sentence:
        'The Board of Education meets monthly, generally on the second Tuesday, at 6:30 PM.',
      week: '2nd',
      day: 'tuesday',
      hour: '18:30',
      place: null,
    },
    {
      sentence:
        'School Board meets on the 1st and 3rd Mondays at 7:00 p.m., Board Room, Administration Building.',
      week: '1st,3rd',
      day: 'monday',
      hour: '19:00',
      place: 'Board Room, Administration Building',
    },
    {
      sentence: 'Tuesdays, 1st and 3rd week at 7:00 p.m. at Pioneer Hall.',
      week: '1st,3rd',
      day: 'tuesday',
      hour: '19:00',
      place: 'Pioneer Hall',
    },
    {
      sentence: 'The Board meets once a month at 6:00 p.m.',
      week: null,
      day: null,
      hour: '18:00',
      place: null,
    },
    {
      sentence:
        'Council meets at least two times each month on a Tuesday at 5:00 p.m., per approved annual calendar',
      week: null,
      day: 'tuesday',
      hour: '17:00',
      place: null,
    },

    // --- Fail-Closed Edge Cases & Unparseable / Ambiguous / Non-Rule Sentences (25) ---
    { sentence: 'TBD', week: null, day: null, hour: null, place: null },
    { sentence: 'TBA', week: null, day: null, hour: null, place: null },
    { sentence: 'To be determined', week: null, day: null, hour: null, place: null },
    { sentence: 'At the call of the Chair', week: null, day: null, hour: null, place: null },
    { sentence: 'Upon call of the chairman', week: null, day: null, hour: null, place: null },
    { sentence: 'As needed', week: null, day: null, hour: null, place: null },
    { sentence: 'On call', week: null, day: null, hour: null, place: null },
    { sentence: 'Varies by month', week: null, day: null, hour: null, place: null },
    { sentence: 'No regular meetings', week: null, day: null, hour: null, place: null },
    {
      sentence: 'Call the Town Clerk for meeting schedule.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    {
      sentence: 'See website calendar for meeting dates.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    { sentence: 'Meetings are held monthly.', week: null, day: null, hour: null, place: null },
    { sentence: 'Meetings are held at Town Hall.', week: null, day: null, hour: null, place: null },
    {
      sentence: 'Meeting agendas are posted at least 72 hours before each meeting.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    { sentence: 'January 12, 2026 at 7:00 PM', week: null, day: null, hour: null, place: null },
    {
      sentence: 'A special meeting of the Board will be held on March 3, 2025 at 5:00 p.m.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    {
      sentence: 'Next meeting: 03/15/2026 at 6:00 PM',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    { sentence: '2026-04-14 at 18:00', week: null, day: null, hour: null, place: null },
    {
      sentence: 'Emergency session on Tuesday at 5:00 p.m.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    {
      sentence: 'Office hours are Monday through Friday, 8:00 a.m. to 5:00 p.m.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    {
      sentence: 'Open Mon-Fri 8:30 a.m. to 4:30 p.m.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    {
      sentence:
        'The Board meets on the first Saturday and third Tuesday of each month at 9:00 a.m.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    {
      sentence: 'Council meets on the 1st Monday and 3rd Thursday at 7:00 p.m.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    {
      sentence: 'Regular meetings are at 6:00 p.m. or 7:00 p.m. on the 1st Tuesday.',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
    {
      sentence:
        'Meetings are held on the 2nd Tuesday at 7:00 p.m. (April-October) and 6:00 p.m. (November-March).',
      week: null,
      day: null,
      hour: null,
      place: null,
    },
  ];

  it('parses >= 98% of 100 varied printed meeting rules accurately and fails closed on unparseable text', () => {
    expect(HUNDRED_SENTENCES).toHaveLength(100);
    let exactCoreMatches = 0;
    const mismatches: string[] = [];

    for (const item of HUNDRED_SENTENCES) {
      const parsed = parseMeetingRule(item.sentence);
      // Always preserve the exact printed text without computing synthetic future dates.
      expect(parsed.raw).toBe(item.sentence.trim());
      expect('nextDate' in parsed).toBe(false);

      const coreMatch =
        parsed.week === item.week && parsed.day === item.day && parsed.hour === item.hour;
      const placeMatch = item.place === undefined || parsed.place === item.place;

      if (coreMatch) {
        exactCoreMatches += 1;
      }
      if (!coreMatch || !placeMatch) {
        mismatches.push(
          `${item.sentence} => got {week:${String(parsed.week)}, day:${String(parsed.day)}, hour:${String(parsed.hour)}, place:${String(parsed.place)}} expected {week:${String(item.week)}, day:${String(item.day)}, hour:${String(item.hour)}, place:${String(item.place)}}`,
        );
      }
    }

    expect(mismatches).toEqual([]);
    expect(exactCoreMatches).toBeGreaterThanOrEqual(98);
  });

  it('attaches structured rules on meetingClassesOf without breaking skip contracts', () => {
    const res = meetingClassesOf(
      'The Town Council meets on the second Tuesday at 7 pm at Town Hall.',
    );
    expect('classes' in res).toBe(true);
    if ('classes' in res) {
      expect(res.classes).toBe('evenings');
      expect(res.rule).toEqual({
        raw: 'The Town Council meets on the second Tuesday at 7 pm at Town Hall.',
        weeks: ['2nd'],
        days: ['tuesday'],
        hours: ['19:00'],
        week: '2nd',
        day: 'tuesday',
        hour: '19:00',
        place: 'Town Hall',
      });
    }

    // Existing skip contracts stay exact.
    expect(
      meetingClassesOf(
        'The Board meets on the first Saturday and third Tuesday of each month at 9:00 a.m.',
      ),
    ).toEqual({ skip: 'meeting_ambiguous' });
    expect(meetingClassesOf('THIRD TUESDAY OF EACH MONTH')).toEqual({ skip: 'meeting_no_time' });
  });
});
