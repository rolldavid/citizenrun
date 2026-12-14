import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { refusePathFromRows } from '../lib/fetch/browser.ts';
import {
  OH_CFS_REFUSE_PATHS,
  ohCfsVerdict,
  ohRefusedPath,
  readFeatureFlags,
} from './oh-cfs-flag.ts';

const REFUSED = new Uint8Array(
  readFileSync(join(import.meta.dirname, '__fixtures__', 'oh-cfs', 'get-public-menus-401.txt')),
);

/**
 * Constructed menu answers: no answer carrying the flags could be captured (the endpoint answers a
 * plain client 401), so these stand only for the field the application reads, `isFeatureEnable`.
 */
function constructed(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

describe("Ohio's campaign finance feature-flag check", () => {
  it('isFeatureEnable false everywhere gives not_enabled', () => {
    const off = constructed([
      { isFeatureEnable: false, children: [{ isFeatureEnable: false }] },
      { isFeatureEnable: false },
    ]);
    expect(readFeatureFlags(off)).toEqual({ enabled: 0, disabled: 3 });
    expect(ohCfsVerdict(off)).toBe('not_enabled');
  });

  it('one flag on gives enabled', () => {
    const on = constructed({ menus: [{ isFeatureEnable: false }, { isFeatureEnable: true }] });
    expect(ohCfsVerdict(on)).toBe('enabled');
  });

  it('an answer with no flag, or the refusal the endpoint gave a plain client, is unreadable', () => {
    expect(ohCfsVerdict(constructed([{ name: 'menu' }]))).toBe('unreadable');
    expect(ohCfsVerdict(REFUSED)).toBe('unreadable');
    expect(ohCfsVerdict(constructed([{ isFeatureEnable: 'false' }]))).toBe('unreadable');
  });

  it('a voter-roster link is refused, and the finance paths are not', () => {
    expect(ohRefusedPath('https://data.ohiosos.gov/portal/voter-files/statewide')).toBe(true);
    expect(ohRefusedPath('https://www6.ohiosos.gov/ords/f?p=VOTERFTP:STWD')).toBe(true);
    expect(ohRefusedPath('https://data.ohiosos.gov/portal/Voter_Roster/county.zip')).toBe(true);
    expect(ohRefusedPath('https://data.ohiosos.gov/registered-voters.csv')).toBe(true);
    expect(
      ohRefusedPath('https://campaignfinanceapi.ohiosos.gov/api/PublicRole/GetPublicMenus'),
    ).toBe(false);
    expect(ohRefusedPath('https://campaignfinance.ohiosos.gov/public/cf/downloads')).toBe(false);
    // The register's row carries the same sources, and the browser's route check refuses with them.
    const refuse = refusePathFromRows([
      {
        url: 'https://campaignfinance.ohiosos.gov/',
        hosts: ['campaignfinance.ohiosos.gov', 'data.ohiosos.gov'],
        refuse_paths: [...OH_CFS_REFUSE_PATHS],
      },
    ]);
    expect(refuse('data.ohiosos.gov', '/portal/voter-files/statewide')).toBe(true);
    expect(refuse('data.ohiosos.gov', '/portal/campaign-finance')).toBe(false);
  });
});
