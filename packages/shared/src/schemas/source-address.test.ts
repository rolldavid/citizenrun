import { describe, expect, it } from 'vitest';

import { sendableAddress } from './source-address.ts';

const SITE = 'https://www.wrencounty.example';

describe('sendableAddress', () => {
  it.each([
    'mailto:clerk@wrencounty.example',
    `${SITE}/staff?by=dale%40alder.example`,
    `${SITE}/staff?by=dale%252540alder.example`,
    `${SITE}/staff?by=dale%2525252525252540alder.example`,
    `${SITE}/staff?by=dale%EF%BC%A0alder.example`,
    `${SITE}/staff?by=dale%25EF%25BC%25A0alder.example`,
    `${SITE}/staff?by=dale\uFF20alder.example`,
    `${SITE}/homes/12%20Marker%20Lane`,
    `${SITE}/map?q=12+Marker+Lane`,
    `${SITE}/homes/12-Marker-Lane`,
    `${SITE}/homes/12_Marker_Lane`,
    `${SITE}/homes/12-Marker-Lane.html`,
    `${SITE}/homes/12%2DN%2DMarker%2DLane/`,
    `${SITE}/map?q=12-Marker-Lane&zoom=4`,
    // An escape that is not valid text does not hide the ones beside it.
    `${SITE}/staff?x=%FF&by=dale%40alder.example`,
    `${SITE}/staff?by=dale%FF%40alder.example dale%40alder.example`,
  ])('keeps back %s', (address) => {
    expect(sendableAddress(address)).toBeNull();
  });

  it.each([
    `${SITE}/courts/region-14-probate-court`,
    `${SITE}/calendars/2026_senate_house_district_court.pdf`,
    `${SITE}/laws/2023_PL_c304.pdf`,
    `${SITE}/data/01-Redistricting_File%2D%2DPL_94-171/Alabama/al2020.pl.zip`,
    `${SITE}/news/4-supreme-court-seats-open`,
    `${SITE}/news/12-streets-to-close`,
    `${SITE}/wiki/File:Parade_in_2024_on_St._Patrick%27s_Day.png`,
    `${SITE}/r%C3%A9sultats/2026`,
    `${SITE}/broken%E0%A4%A`,
  ])('sends %s as it is stored', (address) => {
    expect(sendableAddress(address)).toBe(address);
  });

  it('has nothing to say of no address', () => {
    expect(sendableAddress(null)).toBeNull();
  });
});
