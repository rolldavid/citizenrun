import { SOURCE_URL_MAX, parseSafeUrl } from '@citizenrun/shared';
import { channelIndex } from '@citizenrun/shared/funding';
import { findForbiddenKeys } from '@citizenrun/shared/record';
import { expect, it, vi } from 'vitest';

import { committeeReady, committeeRegistrant } from './committee.fixtures';
import { rowScope } from './funding-section.build';
import {
  fundingBundled,
  fundingPlatformTotal,
  fundingReady,
  fundingState,
  fundingStateAsFiled,
  fundingStateAsFiledNoSummary,
} from './funding-section.fixtures';
import * as pages from './person-funding.fixtures';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const STATES = [fundingState, fundingStateAsFiled, fundingStateAsFiledNoSummary];
const ALL = [...STATES, fundingBundled, fundingPlatformTotal];

it('each person page carries its matching section', () => {
  const screens = [
    pages.fundingState,
    pages.fundingStateAsFiled,
    pages.fundingStateAsFiledNoSummary,
    pages.fundingBundled,
    pages.fundingPlatformTotal,
  ];
  for (const [index, screen] of screens.entries()) {
    if (screen.status !== 'ready' || screen.data.section.status !== 'ready')
      throw new Error('missing funding section');
    const { person, section } = screen.data;
    expect(section).toBe(ALL[index]);
    const { money } = section.data;
    expect(money).toMatchObject({
      personId: person.id,
      name: person.name,
      itemUrl: `${person.href}/funding`,
    });
  }
});

function stateRows(fixture: typeof fundingState) {
  const group = fixture.data.money.periods[0]?.groups.find((entry) => entry.group === 'state');
  if (!group) throw new Error('missing state group');
  return group.rows;
}

it("state rows in the server's order", () => {
  expect(STATES.map((fixture) => stateRows(fixture).length)).toEqual([4, 3, 3]);
  // A state's independent spending is with spending by others, and in no other group.
  const [first] = STATES;
  expect(
    first?.data.money.periods[0]?.groups.map((g) => [
      g.group,
      g.rows.filter((row) => row.channel === 'state_ie').length,
    ]),
  ).toEqual([
    ['others', 1],
    ['state', 0],
  ]);
  for (const fixture of STATES) {
    const rows = stateRows(fixture);
    for (const [index, row] of rows.entries()) {
      const previous = rows[index - 1];
      if (previous === undefined) continue;
      if (previous.channel === row.channel) {
        expect(previous.committee.name < row.committee.name).toBe(true);
      } else {
        expect(channelIndex(previous.channel)).toBeLessThan(channelIndex(row.channel));
      }
    }
  }
});

it('matched by name only in Louisiana', () => {
  for (const fixture of ALL) {
    for (const period of fixture.data.money.periods) {
      for (const row of period.groups.flatMap((group) => group.rows)) {
        expect(row.matchedByName).toBe(rowScope(row.key) === 'LA');
      }
    }
  }
  for (const fixture of [fundingStateAsFiled, fundingStateAsFiledNoSummary]) {
    expect(stateRows(fixture).every((row) => row.matchedByName)).toBe(true);
  }
});

it('as filed with no summary', () => {
  const original = fundingStateAsFiled.data.money;
  expect(original).toMatchObject({ scope: 'LA', asFiled: true });
  expect(original.stateSummary?.template).toBe('money.state_summary');
  expect(fundingStateAsFiledNoSummary).toEqual({
    ...fundingStateAsFiled,
    data: { ...fundingStateAsFiled.data, money: { ...original, stateSummary: null } },
  });
  expect(stateRows(fundingStateAsFiledNoSummary)).toEqual(stateRows(fundingStateAsFiled));
});

it('a platform total names no row', () => {
  if (fundingReady?.status !== 'ready') throw new Error('missing covered period');
  const platform = 'Fixture Pay Platform';
  const [period] = fundingPlatformTotal.data.money.periods;
  expect(period?.platformTotals).toEqual([
    {
      template: 'money.platform_total',
      values: {
        platform,
        amountCents: 4_815_000,
        giftCount: 963,
        averageCents: 5_000,
        cycle: 2026,
      },
    },
  ]);
  const [original] = fundingReady.data.money.periods;
  expect(original?.individualsTotal?.template).toBe('money.individuals_total');
  expect(fundingPlatformTotal.data.money).toEqual({
    ...fundingReady.data.money,
    periods: [{ ...original, platformTotals: period?.platformTotals }],
  });
  expect(JSON.stringify(period?.groups)).not.toContain(platform);
  for (const fixture of [...STATES, fundingBundled]) {
    for (const other of fixture.data.money.periods) expect(other.platformTotals).toEqual([]);
  }
});

it('scope is one of the scopes', () => {
  for (const {
    data: { scope, money },
  } of ALL) {
    expect(money.scopes).toContain(money.scope);
    if (money.scopes.length === 1) expect(scope).toBeNull();
    else expect(scope).toMatchObject({ value: money.scope, options: money.scopes });
  }
});

it('the five rule', () => {
  for (const fixture of ALL) {
    const { money } = fixture.data;
    expect(findForbiddenKeys(money)).toEqual([]);
    for (const period of money.periods) {
      for (const row of period.groups.flatMap((group) => group.rows)) {
        if (row.count !== null) expect(row.count).toBeGreaterThanOrEqual(5);
        expect(row.reportTarget).toEqual({ targetType: 'money_row', targetKey: row.key });
        expect(row.itemUrl).toBe(`${money.itemUrl}?row=${encodeURIComponent(row.key)}`);
      }
    }
  }
  const bundled = fundingBundled.data.money.periods[0]?.groups.find(
    (group) => group.group === 'bundled',
  );
  expect(bundled?.rows).toMatchObject([
    { line: { template: 'money.bundled' }, amountCents: 4_200_000 },
    { line: { template: 'money.bundled_people' }, count: 7 },
    {
      line: { template: 'money.bundled_people_small' },
      smallGroup: true,
      amountCents: null,
      count: null,
      links: [
        {
          label: { template: 'money.link_committee' },
          url: 'https://www.fec.gov/data/committee/C00000009/?cycle=2026',
        },
      ],
    },
  ]);
});

it('hosts match their links', () => {
  for (const fixture of ALL) {
    const { stateSiteUrl, periods } = fixture.data.money;
    if (STATES.includes(fixture)) expect(stateSiteUrl).not.toBeNull();
    if (stateSiteUrl !== null) expect(parseSafeUrl(stateSiteUrl, SOURCE_URL_MAX)).not.toBeNull();
    for (const period of periods) {
      for (const row of period.groups.flatMap((group) => group.rows)) {
        expect(row.links.length).toBeGreaterThan(0);
        for (const link of row.links) {
          expect(parseSafeUrl(link.url, SOURCE_URL_MAX)).not.toBeNull();
          expect(link.host).toBe(new URL(link.url).hostname);
        }
      }
    }
  }
});

it('the registrant names an organisation only', () => {
  if (committeeRegistrant.status !== 'ready' || committeeReady.status !== 'ready')
    throw new Error('missing committee');
  const { committee } = committeeRegistrant.data;
  expect(committee).toMatchObject({
    key: 'fec:C00000005',
    itemUrl: '/committees/C00000005',
    reportTarget: { targetType: 'entity_platform', targetKey: 'fec:C00000005' },
  });
  expect(findForbiddenKeys(committee)).toEqual([]);
  for (const link of committee.links) {
    expect(parseSafeUrl(link.url, SOURCE_URL_MAX)).not.toBeNull();
    expect(link.host).toBe(new URL(link.url).hostname);
  }
  expect(committee.registrant).toEqual({
    name: 'Fixture Advocacy Group LLC',
    issueCodes: ['BUD', 'HCR', 'TAX'],
  });
  expect(committeeReady.data.committee.registrant).toBeNull();
});
