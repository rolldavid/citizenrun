import { describe, expect, it } from 'vitest';
import { formBody, parseCommittee } from './oh-committee-parser.ts';

const day = '2026-12-18';
const controls = `<input name="__VIEWSTATE" type="hidden" value="a+b=">
  <input name="__VIEWSTATEGENERATOR" type="hidden" value="other">
  <input name="__EVENTVALIDATION" type="hidden" value="valid">
  <input name="unused" type="hidden" value="not included">
  <input name="output" type="radio" value="rdo_screen">
  <input name="btnsubmit" type="submit" value="Display Officials">
  <select name="cmbDistrictCat"><option value="X2">All officials</option>
  <option value="21" selected>CENTRAL COMMITTEE MEMBERS</option></select>`;
function page(cards: string) {
  return `<form action="./cnm.aspx" method="post">
    <p>The Elected Official Information was last updated: 12/17/26 09:00:00 PM</p>
    ${controls}${cards}</form>`;
}
const title = 'DEMOCRAT CENTRAL COMMITTEE MEMBER - EXAMPLE A';
const terms = 'Commences: 5/1/2026 Expires: 4/30/2028';
const card = `<div class="officeWrap">
  <div class="officeHeader"><h2><span>${title}</span>
    (2 Year Term) Total Seats:1</h2></div>
  <div class="officeData">
    <div>Alex Example (D) *Appointed*</div><div>Ignored location</div>
    <div>Ignored channel</div><div>${terms} Next Election: 3/21/2028</div>
  </div></div>`;

describe('Ohio public central committee report', () => {
  it('replays only the public screen fields', () => {
    const form = page('').replace(' selected', '');
    const body = formBody(form);
    expect(Object.fromEntries(new URLSearchParams(body ?? ''))).toEqual({
      __VIEWSTATE: 'a+b=',
      __VIEWSTATEGENERATOR: 'other',
      __EVENTVALIDATION: 'valid',
      output: 'rdo_screen',
      cmbDistrictCat: '21',
      btnsubmit: 'Display Officials',
    });
    for (const invalid of [
      form + form,
      form.replace('cnm.aspx', 'other.aspx'),
      form.replace('CENTRAL COMMITTEE MEMBERS', 'ALL OFFICIALS'),
      form.replace('__VIEWSTATE', 'unused'),
      form.replace('rdo_screen', 'rdo_csv'),
      form.replace('21', '22'),
    ])
      expect(formBody(invalid)).toBeNull();
  });
  it('separates the parties, the report date and term, and omits unrelated fields', () => {
    const other = card
      .replace(title, 'REPUBLICAN - EXAMPLE A - CENTRAL COMM')
      .replace('Alex Example (D) *Appointed*', 'Morgan Sample (R)');
    const result = parseCommittee(page(card + other), day);
    expect(result.asOf).toBe('2026-12-17');
    expect(result.rows).toEqual([
      {
        party: 'democratic',
        precinct: 'EXAMPLE A',
        name: 'Alex Example',
        termStart: '2026-05-01',
        termEnd: '2028-04-30',
        appointed: true,
        quote: title + ' … Alex Example (D) *Appointed* … ' + terms,
      },
      expect.objectContaining({ party: 'republican', name: 'Morgan Sample', appointed: false }),
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Ignored|Next Election|VIEWSTATE|unused/u);
    expect(
      parseCommittee(page(card.replace(title, 'DEMOCRATIC CENTRAL COMMITTEE - EXAMPLE A')), day)
        .counts.accepted,
    ).toBe(1);
  });
  it('does not resolve a conflict by source order', () => {
    const vacancy = card.replace('Seats:1', 'Seats:1 Vacancies:1');
    for (const cards of [card + card, card + vacancy, vacancy + card]) {
      const result = parseCommittee(page(cards), day);
      expect(result.rows).toEqual([]);
      expect(result.counts.duplicates).toBeGreaterThan(0);
    }
  });
  it('rejects unselected, stale, invalid, future or ambiguous report dates', () => {
    const html = page(card);
    for (const bad of [
      html.replace(' selected', ''),
      html.replace('12/17/26', '12/10/26'),
      html.replace('12/17/26', '12/19/26'),
      html.replace('12/17/26', '11/31/26'),
      html.replace('last updated', 'created'),
      html + html,
    ]) {
      expect(parseCommittee(bad, day)).toMatchObject({ rows: [], asOf: null });
    }
    expect(parseCommittee(html, '2026-11-31').asOf).toBeNull();
  });
  it('withholds mixed, incomplete and inactive records', () => {
    for (const [from, to] of [
      ['Seats:1', 'Seats:2'],
      ['Seats:1', 'Seats:1 Vacancies:1'],
      ['DEMOCRAT', 'LIBERTARIAN'],
      ['(D)', '(R)'],
      ['(D)', ''],
      ['DEMOCRAT', 'STATE DEMOCRAT'],
      ['Alex Example', 'Vacant Seat'],
      ['Alex Example', 'Alex Example 123'],
      ['Alex Example', 'Alex Example@'],
      ['Alex Example', 'Alex Example, Jamie Sample'],
      ['Alex Example', 'Alex Example, Chair'],
      ['Alex Example', '"Al" Example'],
      ['*Appointed*', '(former)'],
      ['Alex Example', '<span>Alex Example</span>'],
      ['5/1/2026', '12/18/2026'],
      ['4/30/2028', '12/18/2026'],
      ['4/30/2028', '2/30/2028'],
      ['4/30/2028', '5/2/2033'],
      ['Commences', 'Next Election'],
      ['Expires', 'Updated'],
    ] as const)
      expect(parseCommittee(page(card.replace(from, to)), day).rows).toEqual([]);
  });
  it('accepts generational suffixes, nicknames and full-year timestamps without allowing multi-person commas', () => {
    for (const name of [
      'Alex Example, Jr.',
      'Alex "Al" Example',
      'Alex “Al” Example, III',
      "Alex 'Al' Example",
      'Alex ‘Al’ Example',
      'Alex (Al) Example',
      'Maria de los Santos',
    ] as const) {
      const result = parseCommittee(page(card.replace('Alex Example', name)), day);
      expect(result.rows).toMatchObject([{ party: 'democratic', precinct: 'EXAMPLE A', name }]);
    }
    expect(parseCommittee(page(card).replace('12/17/26', '12/17/2026'), day)).toMatchObject({
      asOf: '2026-12-17',
      counts: { accepted: 1 },
    });
    expect(
      parseCommittee(page(card.replace('Alex Example', 'Alex (D) Example')), day).rows,
    ).toEqual([]);
  });
});

describe('county-specific committee headings', () => {
  const headings = [
    ['39001', 'CENTRAL COMMITTEE DEM EXAMPLE A', 'CENTRAL COMMITTEE REP EXAMPLE A', 'EXAMPLE A'],
    ['39009', 'EXAMPLE A DEM CENTRAL COMM', 'EXAMPLE A REP CENTRAL COMM', 'EXAMPLE A'],
    [
      '39011',
      'Democratic - Member of County Central Committee - Example A',
      'Republican - Member of County Central Committee - Example A',
      'EXAMPLE A',
    ],
    [
      '39015',
      'MEMBER OF COUNTY CENTRAL COMMITTEE - DEMOCRATIC - EXAMPLE A',
      'MEMBER OF COUNTY CENTRAL COMMITTEE-REPUBLICAN-EXAMPLE A',
      'EXAMPLE A',
    ],
    [
      '39019',
      'PRECINCT CENTRAL COMMITTEE - DEMOCRAT - EXAMPLE A',
      'PRECINCT CENTRAL COMMITTEE - REPUBLICAN -EXAMPLE A',
      'EXAMPLE A',
    ],
    [
      '39027',
      'PCT 01:Example A - Democratic Central Committee',
      'PCT 02:Example A - Republican Central Committee',
      'EXAMPLE A',
    ],
    ['39029', 'DEM CENT COMM EXAMPLE A', 'REP CENT COMM EXAMPLE A', 'EXAMPLE A'],
    ['39047', 'EXAMPLE A (D) CENTRAL COMM', 'EXAMPLE A (R) CENTRAL COMM', 'EXAMPLE A'],
    ['39051', 'EXAMPLE/WEST DEM CC', 'EXAMPLE/WEST REP CC', 'EXAMPLE/WEST'],
    ['39059', 'EXAMPLE/WEST CENTRAL COMM. DEM', 'EXAMPLE/WEST CENTRAL COMM REP', 'EXAMPLE/WEST'],
    [
      '39073',
      'DEMOCRATIC CENTRAL COMMITTEE EXAMPLE A',
      'REPUBLICAN CENTRAL COMMITTEE EXAMPLE A',
      'EXAMPLE A',
    ],
    [
      '39075',
      'Example A DEM Member of County Central Committee',
      'Example A REP Member of County Central Committee',
      'EXAMPLE A',
    ],
    [
      '39077',
      'CENTRAL COMMITTEE DEM - EXAMPLE A',
      'CENTRAL COMMITTEE REP - EXAMPLE A',
      'EXAMPLE A',
    ],
    [
      '39081',
      'MEMBER OF COUNTY CENTRAL COMMITTEE, DEMOCRATIC, EXAMPLE A',
      'MEMBER OF COUNTY CENTRAL COMMITTEE, REPUBLICAN, EXAMPLE A',
      'EXAMPLE A',
    ],
    ['39083', 'EXAMPLE A DEM CENTRAL COMM.', 'EXAMPLE A REP CENTRAL COMM', 'EXAMPLE A'],
    [
      '39087',
      'EXAMPLE A - DEM CENTRAL COMMITTEE',
      'EXAMPLE A - REP CENTRAL COMMITTEE',
      'EXAMPLE A',
    ],
    ['39101', 'EXAMPLE A DEM CC', 'EXAMPLE A REP CC', 'EXAMPLE A'],
    [
      '39109',
      'DEM MEMBER OF COUNTY CENTRAL COMMITTEE EXAMPLE A',
      'REP MEMBER OF COUNTY CENTRAL COMMITTEE EXAMPLE A',
      'EXAMPLE A',
    ],
    [
      '39111',
      'Member of County Central Committee - Dem - Example A',
      'Member of County Central Committee - Rep - Example A',
      'PRECINCT EXAMPLE A',
    ],
    [
      '39121',
      'EXAMPLE/WEST PRECINCT CENTRAL COMMITEE MEMBER - DEMOCRAT',
      'EXAMPLE/WEST PRECINCT CENTRAL COMMITTEE MEMBER - REPUBLICAN',
      'EXAMPLE/WEST',
    ],
    ['39125', 'Example Twp & West DCC', 'Example Twp & West RCC', 'EXAMPLE TWP & WEST'],
    [
      '39127',
      'Member of County Central Committee - Democratic - Example A/B',
      'Member of County Central Committee - Republican - Example A/B',
      'Example A/B',
    ],
    ['39131', 'EXAMPLE A DEM CENTRAL COMM', 'EXAMPLE A REP CENTRAL COMM', 'EXAMPLE A'],
    ['39145', 'DEM CC EXAMPLE A', 'REP CC EXAMPLE A', 'EXAMPLE A'],
    [
      '39159',
      'MEMBER OF COUNTY CENTRAL COMMITTEE - DEM - EXAMPLE A',
      'MEMBER OF COUNTY CENTRAL COMMITTEE - REP - EXAMPLE A',
      'EXAMPLE A',
    ],
    ['39161', 'Example 1A Dem CC', 'Example 1A REP CC', 'PRECINCT EXAMPLE 1A'],
    [
      '39163',
      'PRECINCT CENTRAL (DEMOCRATIC) Example South',
      'PRECINCT CENTRAL COMMITTEE (REPUBLICAN) Example South',
      'PRECINCT EXAMPLE SOUTH',
    ],
    [
      '39167',
      'MEMBER OF COUNTY CENTRAL COMMITTEE - DEMOCRAT - EXAMPLE 1A',
      'MEMBER OF COUNTY CENTRAL COMMITTEE - REPUBLICAN - EXAMPLE 1A',
      'Example 1A',
    ],
    [
      '39153',
      'MEMBER COUNTY CENTRAL COMMITTEE - DEMOCRAT - EXAMPLE A',
      'MEMBER OF COUNTY CENTRAL COMMITTEE - REPUBLICAN - EXAMPLE A',
      'EXAMPLE A',
    ],
  ] as const;
  for (const [fips, dem, rep, precinct] of headings) {
    it('requires an explicit matching party, single seat and original proof in ' + fips, () => {
      const d = card.replace(title, dem);
      const r = card
        .replace(title, rep)
        .replace('(D)', '(R)')
        .replace('Alex Example', 'Jamie Sample');
      const got = parseCommittee(page(d + r), day, fips);
      expect(got.rows).toMatchObject([
        { party: 'democratic', precinct, quote: expect.stringContaining(dem) },
        { party: 'republican', precinct, quote: expect.stringContaining(rep) },
      ]);
      expect(parseCommittee(page(d), day, '39023').rows).toEqual([]);
      for (const invalid of [
        d.replace('(D)', '(R)'),
        d.replace('Seats:1', 'Seats:2'),
        d + d,
        r + r,
        d.replace(/EXAMPLE[^ -]*/iu, 'WARD 2'),
        d.replace(/DEM(?:OCRATIC|OCRAT)?|\(D\)|DCC/iu, 'LIB'),
      ]) {
        expect(parseCommittee(page(invalid), day, fips).rows).toEqual([]);
      }
    });
  }
  it('never assigns a party from an unlabeled precinct heading or a different party grouping', () => {
    for (const other of [
      'MEMBER OF COUNTY CENTRAL COMMITTEE - EXAMPLE A',
      'EXAMPLE A LIB CENTRAL COMM',
      'COUNTY CENTRAL COMMITTEE EXAMPLE A',
    ]) {
      expect(parseCommittee(page(card.replace(title, other)), day, '39009').rows).toEqual([]);
    }
  });
});

describe('Delaware County paired central committee report', () => {
  const label = 'MEMBER OF COUNTY CENTRAL COMMITTEE - EXAMPLE A';
  const dem = card.replace(title, label);
  const rep = dem.replace('Alex Example (D) *Appointed*', 'Jamie Sample (R)');
  const read = (cards: string) => parseCommittee(page(cards), day, '39041');
  it('uses only explicit member markers with two complete, current single-seat cards', () => {
    const result = read(rep + dem);
    expect(result.rows).toMatchObject([
      {
        party: 'republican',
        precinct: 'EXAMPLE A',
        quote: label + ' … Jamie Sample (R) … ' + terms,
      },
      {
        party: 'democratic',
        precinct: 'EXAMPLE A',
        quote: label + ' … Alex Example (D) *Appointed* … ' + terms,
      },
    ]);
    expect(result.counts.accepted).toBe(2);
    expect(JSON.stringify(result)).not.toMatch(/Ignored|Next Election|VIEWSTATE/u);
    expect(parseCommittee(page(dem + rep), day, '39023').rows).toEqual([]);
    expect(read(rep.replace('Jamie Sample', 'Jamie "Jay" Sample, Jr.') + dem).counts.accepted).toBe(
      2,
    );
  });
  it('withholds both on vacancy, extra card, ambiguous party, inactive term or role drift', () => {
    for (const cards of [
      dem,
      dem + dem,
      dem + rep + dem.replace('(D)', '(L)'),
      dem + rep + rep.replace('Seats:1', 'Seats:1 Vacancies:1'),
      dem + rep + card,
      dem + rep.replace('Seats:1', 'Seats:1 Vacancies:1'),
      dem + rep.replace('Seats:1', 'Seats:2'),
      dem + rep.replace('(R)', '(D)'),
      dem + rep.replace('(R)', ''),
      dem + rep.replace('Jamie Sample', 'Alex Example'),
      dem + rep.replace('4/30/2028', '12/18/2026'),
      dem + rep.replace('5/1/2026', '12/18/2026'),
      dem + rep.replace('EXAMPLE A', 'EXAMPLE B'),
      (dem + rep).replaceAll('EXAMPLE A', 'WARD 2'),
      (dem + rep).replaceAll('EXAMPLE A', 'REP EXAMPLE A'),
    ])
      expect(read(cards).rows).toEqual([]);
    expect(read(dem + rep + dem.replace('EXAMPLE A', 'EXAMPLE B')).counts.accepted).toBe(2);
  });
});

describe('Seneca County paired central committee report', () => {
  const label = 'Member of County Central Committee EXAMPLE 1-A';
  const dem = card.replace(title, label);
  const rep = dem.replace('Alex Example (D) *Appointed*', 'Jamie Sample (R)');
  const read = (cards: string) => parseCommittee(page(cards), day, '39147');
  it('accepts only complete (D)/(R) pairs with the 2020 PRECINCT prefix and withholds singles', () => {
    const result = read(dem + rep);
    expect(result.rows).toMatchObject([
      {
        party: 'democratic',
        precinct: 'PRECINCT EXAMPLE 1-A',
        quote: label + ' … Alex Example (D) *Appointed* … ' + terms,
      },
      {
        party: 'republican',
        precinct: 'PRECINCT EXAMPLE 1-A',
        quote: label + ' … Jamie Sample (R) … ' + terms,
      },
    ]);
    expect(read(dem).rows).toEqual([]);
    expect(read(dem + rep.replace('Seats:1', 'Seats:1 Vacancies:1')).rows).toEqual([]);
    expect(read(dem + rep + card).rows).toEqual([]);
  });
});
