import { describe, expect, it } from 'vitest';
import { FIXTURE_CREDITS, FIXTURE_STATE_SCOPE } from './__fixtures__/m16-rows.ts';
import { stateAgencyName } from './state-agency.ts';

const AGENCY = 'Fixture State Ethics Agency';

describe('stateAgencyName', () => {
  it('one publisher on the hosts names the agency', () => {
    expect(stateAgencyName(FIXTURE_STATE_SCOPE.officialHosts, FIXTURE_CREDITS)).toBe(AGENCY);
    expect(stateAgencyName(['OTHER.example.test'], FIXTURE_CREDITS)).toBe('Fixture Other Office');
  });

  it('a wildcard host matches', () => {
    const hosts = ['*.ethics.example.test'];
    expect(
      stateAgencyName(hosts, [
        { name: AGENCY, url: 'https://data.ethics.example.test/contributions.csv' },
      ]),
    ).toBe(AGENCY);
    expect(
      stateAgencyName(hosts, [
        { name: AGENCY, url: 'https://ethics.example.test/contributions.csv' },
      ]),
    ).toBeNull();
  });

  it('two publishers on the hosts name none', () => {
    const credits = [
      ...FIXTURE_CREDITS,
      { name: 'Fixture Second Agency', url: 'https://cf.example.test/other.csv' },
    ];
    expect(stateAgencyName(FIXTURE_STATE_SCOPE.officialHosts, credits)).toBeNull();
  });

  it('two datasets of one publisher name it once', () => {
    const credits = [
      ...FIXTURE_CREDITS,
      { name: AGENCY, url: 'https://cf.example.test/data/expenditures.csv' },
      { name: AGENCY, url: 'https://reports.ethics.example.test/' },
    ];
    expect(stateAgencyName(FIXTURE_STATE_SCOPE.officialHosts, credits)).toBe(AGENCY);
  });

  it('no publisher on the hosts names none', () => {
    expect(stateAgencyName(['nowhere.example.test'], FIXTURE_CREDITS)).toBeNull();
    expect(stateAgencyName([], FIXTURE_CREDITS)).toBeNull();
    expect(stateAgencyName(FIXTURE_STATE_SCOPE.officialHosts, [])).toBeNull();
  });

  it('an unparseable credit URL is skipped', () => {
    const credits = [
      { name: 'Fixture Broken Credit', url: 'not a url' },
      { name: 'Fixture No Url', url: null },
      ...FIXTURE_CREDITS,
    ];
    expect(stateAgencyName(FIXTURE_STATE_SCOPE.officialHosts, credits)).toBe(AGENCY);
  });
});
