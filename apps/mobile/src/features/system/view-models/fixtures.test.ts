import { describe, expect, it } from 'vitest';

import * as adultsOnlyFixtures from './adults-only.fixtures';
import * as agreementsFixtures from './agreements.fixtures';
import * as rootFixtures from './root.fixtures';
import * as stateUnavailableFixtures from './state-unavailable.fixtures';
import * as suspendedFixtures from './suspended.fixtures';

describe('the system fixtures', () => {
  it('root fixtures are the ten states', () => {
    expect(Object.keys(rootFixtures).sort()).toEqual(
      [
        'rootStarting',
        'rootSignedOut',
        'rootSignedIn',
        'rootSignedInAccount',
        'rootSignedInLongText',
        'rootUpdate',
        'rootAdultsOnly',
        'rootAgreements',
        'rootSuspended',
        'rootSuspendedBanner',
      ].sort(),
    );
    expect(rootFixtures.rootSuspended).toMatchObject({
      system: 'suspended',
      shell: { mode: 'bare', active: null, suspended: { reason: 'content_policy' } },
      suspendedScreen: { reason: 'content_policy' },
    });
    expect(rootFixtures.rootSuspendedBanner).toMatchObject({
      system: null,
      shell: { mode: 'app', active: 'explore', suspended: { reason: 'content_policy' } },
      suspendedScreen: { reason: 'content_policy' },
    });
    for (const fixture of [rootFixtures.rootSignedIn, rootFixtures.rootAgreements]) {
      expect(fixture.shell.suspended).toBeNull();
      expect(fixture.suspendedScreen).toBeNull();
    }
    expect(rootFixtures.rootSignedIn.shell).toMatchObject({
      signedIn: true,
      mode: 'app',
      active: 'explore',
    });
    expect(rootFixtures.rootSignedInAccount.shell).toMatchObject({
      signedIn: true,
      mode: 'app',
      active: 'explore',
      viewer: 'account',
      account: { name: 'Carol Wynn', handle: 'carol_wynn', image: null },
    });
    expect(rootFixtures.rootSignedIn.shell.account).toBeNull();
    expect(rootFixtures.rootAgreements.shell.mode).toBe('app');
    for (const fixture of [rootFixtures.rootAdultsOnly, rootFixtures.rootUpdate]) {
      expect(fixture.shell.mode).toBe('bare');
      expect(fixture.shell.active).toBeNull();
    }
  });
  it('suspended fixtures are one per reason and one without Appeal', () => {
    expect(Object.keys(suspendedFixtures).sort()).toEqual(
      [
        'suspendedContentPolicy',
        'suspendedSpam',
        'suspendedImpersonation',
        'suspendedCopyright',
        'suspendedUnder18',
        'suspendedLegal',
        'suspendedOther',
        'suspendedNoAppeal',
      ].sort(),
    );
    const { suspendedNoAppeal, ...withAppeal } = suspendedFixtures;
    expect(Object.values(withAppeal).map((fixture) => fixture.reason)).toEqual(
      expect.arrayContaining([
        'content_policy',
        'spam',
        'impersonation',
        'copyright',
        'under_18',
        'legal',
        'other',
      ]),
    );
    for (const fixture of Object.values(withAppeal)) {
      expect(fixture.onAppeal).toBeTypeOf('function');
    }
    expect(suspendedNoAppeal).toMatchObject({ reason: 'content_policy', onAppeal: null });
  });

  it('adults-only fixture', () => {
    expect(Object.keys(adultsOnlyFixtures)).toEqual(['adultsOnly']);
  });

  it('agreements fixtures are the four states', () => {
    expect(Object.keys(agreementsFixtures).sort()).toEqual(
      ['agreementsTerms', 'agreementsPrivacyOnly', 'agreementsSaving', 'agreementsError'].sort(),
    );
    expect(agreementsFixtures.agreementsTerms.needed).toEqual(['terms', 'content_policy']);
    expect(agreementsFixtures.agreementsPrivacyOnly.needed).toEqual(['privacy_policy']);
    expect(agreementsFixtures.agreementsSaving.status).toBe('saving');
    expect(agreementsFixtures.agreementsError).toMatchObject({
      status: 'error',
      errorCode: 'unavailable',
    });
    for (const fixture of Object.values(agreementsFixtures)) {
      for (const link of Object.values(fixture.links)) {
        expect(link.startsWith('https://example.test/')).toBe(true);
      }
    }
  });

  it('state-unavailable fixtures are the two states', () => {
    expect(Object.keys(stateUnavailableFixtures).sort()).toEqual(
      ['stateUnavailableNamed', 'stateUnavailableGeneric'].sort(),
    );
    expect(stateUnavailableFixtures.stateUnavailableNamed).toMatchObject({
      stateCode: 'VT',
      signedIn: false,
      deleteHref: null,
    });
    expect(stateUnavailableFixtures.stateUnavailableGeneric).toMatchObject({
      stateCode: null,
      signedIn: true,
      deleteHref: '/settings/delete-account',
    });
  });
});
