import { expect, it } from 'vitest';
import { reviewPaCouncils } from './pa-council-review.ts';
import { paCouncil } from './pa-borough-council.ts';

const county = 'SAMPLE';
const t = {
  county,
  code: '010123',
  name: 'SAMPLE',
  place: '4299999',
  pid: '111111',
  ambiguous: false,
};
const heading = { str: 'Member of Council 4 Year Term Sample Boro', x: 24, y: 200 };
const count = { str: 'Vote For 3', x: 23, y: 184 };
const prior = { county, date: '2023-11-07', pages: [[], [heading, count]] };
const contest = {
  contestName: 'Borough Council (4 Year Term) Sample Boro',
  magnitude: 4,
  jurisdictionText: 'Sample',
  partyText: null,
  electionLabel: '2025 General Election',
};
const current = { county, date: '2025-11-04', contests: [contest] };

it('pairs only unambiguous county headings and keeps the original PDF page', () => {
  const expected = [[t.code, t.pid, t.place, t.name, 3, 2, 4, null]];
  expect(reviewPaCouncils([t], prior, current)).toEqual(expected);
  const inline = {
    ...prior,
    pages: [[], [{ ...heading, str: 'Borough Council Sample Boro (4 Year Term) (Vote for 3)' }]],
  };
  expect(reviewPaCouncils([t], inline, current)).toEqual(expected);
  expect(
    reviewPaCouncils([t], prior, {
      ...current,
      contests: [
        contest,
        { ...contest, contestName: 'Borough Council (2 Year Term) Sample Boro', magnitude: 1 },
      ],
    }),
  ).toEqual(expected);
  expect(reviewPaCouncils([t, t], prior, current)).toEqual([]);
  expect(reviewPaCouncils([t, { ...t, code: '010133' }], prior, current)).toEqual([]);
  expect(
    reviewPaCouncils([{ ...t, ambiguous: true }], prior, {
      ...current,
      contests: [{ ...contest, contestName: 'Member of Council Sample' }],
    }),
  ).toEqual([]);
});
it('rejects cross-column and duplicate counts, dates, wards and incompatible cohorts', () => {
  for (const pages of [
    [[heading], [count]],
    [[heading, count, count]],
    [[heading, { ...count, x: 60 }]],
    [[heading, { ...count, y: 130 }]],
    [
      [heading, count],
      [heading, count],
    ],
    [[{ ...heading, str: 'BOROUGH COUNCIL - 4 FOR 4 YEARS SAMPLE' }, count]],
  ])
    expect(reviewPaCouncils([t], { ...prior, pages }, current)).toEqual([]);
  for (const change of [{ county: 'OTHER' }, { date: '2025-11-03' }])
    expect(reviewPaCouncils([t], prior, { ...current, ...change })).toEqual([]);
  for (const change of [
    { electionLabel: '2025 Primary' },
    { jurisdictionText: 'Other' },
    { partyText: 'DEM' },
    { magnitude: 3 },
    { magnitude: null },
    { contestName: 'Member of Council Sample Ward 1' },
  ])
    expect(
      reviewPaCouncils([t], prior, { ...current, contests: [{ ...contest, ...change }] }),
    ).toEqual([]);
  for (const extra of [
    { magnitude: 1 },
    { contestName: 'Member of Council Sample Ward 1' },
    { contestName: 'Member of Council At-Large Sample' },
  ])
    expect(
      reviewPaCouncils([t], prior, { ...current, contests: [contest, { ...contest, ...extra }] }),
    ).toEqual([]);
});
it('requires the registered county, place, class and active review window', () => {
  expect(paCouncil('BEAVER', '040063', 'AMBRIDGE', '2026-12-21')).toMatchObject({
    county: '42007',
  });
  expect(paCouncil('BERKS', '060123', 'BALLY', '2026-12-21')).toMatchObject({ county: '42011' });
  expect(paCouncil('LUZERNE', '400213', 'CONYNGHAM', '2026-12-21')).toMatchObject({
    county: '42079',
  });
  expect(paCouncil('LACKAWANNA', '350063', 'ARCHBALD', '2026-12-21')).toMatchObject({
    county: '42069',
  });
  expect(paCouncil('WASHINGTON', '630123', 'BENTLEYVILLE', '2026-12-21')).toMatchObject({
    county: '42125',
  });
  expect(paCouncil('WASHINGTON', '630033', 'ALLENPORT', '2026-12-21')).toBeNull();
  expect(paCouncil('BEAVER', '040063', 'AMBRIDGE', '2027-11-02')).toBeNull();
  expect(paCouncil('BERKS', '040063', 'AMBRIDGE', '2026-12-21')).toBeNull();
  expect(paCouncil('BEAVER', '040063', 'BADEN', '2026-12-21')).toBeNull();
});

it('accepts the council member heading only for a regular term and a reviewed location', () => {
  const summary = (text: string) => ({ ...prior, pages: [[{ ...heading, str: text }, count]] });
  for (const title of ['Council Member Sample', 'Council Member 4yr Sample'])
    expect(reviewPaCouncils([t], summary(title), current)).toHaveLength(1);
  for (const title of [
    'Council Member 2yr Sample',
    'Council Member-2 Year Sample',
    'Council Member Sample 2nd Ward',
  ])
    expect(reviewPaCouncils([t], summary(title), current)).toHaveLength(0);
  expect(paCouncil('ADAMS', '010063', 'ARENDTSVILLE', '2026-12-21')).toMatchObject({
    county: '42001',
    first: 4,
    second: 3,
  });
  expect(paCouncil('CHESTER', '150663', 'ELVERSON', '2026-12-21')).toMatchObject({
    county: '42029',
  });
  expect(paCouncil('LEBANON', '380153', 'CORNWALL', '2026-12-21')).toMatchObject({
    county: '42075',
  });
});
