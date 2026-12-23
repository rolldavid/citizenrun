import { SOURCE_CREDITS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { DOCUMENT_ORDER, documentUrl } from './document-links';
import * as aboutFixtures from './settings-about.fixtures';
import * as blockedFixtures from './settings-blocked.fixtures';
import * as deleteFixtures from './settings-delete-account.fixtures';
import * as exportFixtures from './settings-export.fixtures';
import * as privacyFixtures from './settings-privacy.fixtures';

function namesOf(module: object): string[] {
  return Object.keys(module).sort();
}

function hoursBetween(from: string | null | undefined, to: string | null | undefined): number {
  return (Date.parse(to ?? '') - Date.parse(from ?? '')) / 3_600_000;
}

describe('the privacy and data fixtures', () => {
  it('privacy fixtures are the states of the screen', () => {
    expect(namesOf(privacyFixtures)).toEqual(
      [
        'privacyM1',
        'privacyTags',
        'privacyTagsSaving',
        'privacySaveFailed',
        'privacyPersonalizeOff',
        'privacyPersonalizeSaving',
        'privacyLoading',
        'privacyError',
        'privacyOffline',
        'privacyStale',
        'privacyAll',
        'privacyDmFollowing',
        'privacyDmSaving',
        'privacyHelpOff',
        'privacySavingHelp',
        'privacyNoHelpSwitch',
      ].sort(),
    );
    // The person, the tag policy's control, the personalization switch, who can message and the
    // help switch; no AI-screening choice.
    expect(Object.keys(privacyFixtures.privacyM1.data).sort()).toEqual(
      [
        'me',
        'saving',
        'errorCode',
        'onSetTagPolicy',
        'onSetPersonalize',
        'onSetDmPolicy',
        'onSetAcceptsHelp',
        'showAcceptsHelp',
      ].sort(),
    );
    expect(privacyFixtures.privacyAll.data).toMatchObject({
      showAcceptsHelp: true,
      me: { acceptsHelp: true },
    });
    expect(privacyFixtures.privacyHelpOff.data.me.acceptsHelp).toBe(false);
    expect(privacyFixtures.privacySavingHelp.data.saving).toBe('acceptsHelp');
    expect(privacyFixtures.privacyNoHelpSwitch.data.showAcceptsHelp).toBe(false);
    expect(privacyFixtures.privacyM1.data.showAcceptsHelp).toBe(false);
    expect(privacyFixtures.privacyM1.data.me.consents).not.toHaveProperty('aiScreening');
    expect(privacyFixtures.privacyM1.data).toMatchObject({ saving: null, errorCode: null });
    expect(privacyFixtures.privacyTags.data.me.tagPolicy).toBe('following');
    expect(privacyFixtures.privacyTagsSaving.data).toMatchObject({
      me: { tagPolicy: 'following' },
      saving: 'tagPolicy',
      errorCode: null,
    });
    expect(privacyFixtures.privacySaveFailed.data).toMatchObject({
      saving: null,
      errorCode: 'unavailable',
    });
    // Personalization is on unless a fixture turns it off (INV-20).
    for (const fixture of [
      privacyFixtures.privacyM1,
      privacyFixtures.privacyTags,
      privacyFixtures.privacyTagsSaving,
      privacyFixtures.privacySaveFailed,
      privacyFixtures.privacyStale,
    ]) {
      expect(fixture.data.me.personalize).toBe(true);
    }
    expect(privacyFixtures.privacyPersonalizeOff.data).toMatchObject({
      me: { personalize: false },
      saving: null,
      errorCode: null,
    });
    expect(privacyFixtures.privacyPersonalizeSaving.data).toMatchObject({
      me: { personalize: true },
      saving: 'personalize',
      errorCode: null,
    });
    expect(privacyFixtures.privacyAll.data).toMatchObject({
      me: { dmPolicy: 'everyone', tagPolicy: 'everyone', personalize: true },
      saving: null,
      errorCode: null,
    });
    expect(privacyFixtures.privacyDmFollowing.data).toMatchObject({
      me: { dmPolicy: 'following' },
      saving: null,
      errorCode: null,
    });
    expect(privacyFixtures.privacyDmSaving.data).toMatchObject({
      me: { dmPolicy: 'everyone' },
      saving: 'dmPolicy',
      errorCode: null,
    });
    // Every other state keeps the default: anyone can start a conversation.
    for (const fixture of [
      privacyFixtures.privacyM1,
      privacyFixtures.privacyTags,
      privacyFixtures.privacyTagsSaving,
      privacyFixtures.privacySaveFailed,
      privacyFixtures.privacyPersonalizeOff,
      privacyFixtures.privacyPersonalizeSaving,
      privacyFixtures.privacyStale,
    ]) {
      expect(fixture.data.me.dmPolicy).toBe('everyone');
    }
    expect(privacyFixtures.privacyM1.stale).toBe(false);
    expect(privacyFixtures.privacyStale.stale).toBe(true);
  });

  it('blocked-accounts fixtures are the states of the screen', () => {
    expect(namesOf(blockedFixtures)).toEqual(
      [
        'blockedList',
        'blockedLongText',
        'blockedEmpty',
        'blockedUnblocking',
        'blockedLoading',
        'blockedError',
        'blockedOffline',
        'blockedStale',
      ].sort(),
    );
    const list = blockedFixtures.blockedList.data.blocked;
    expect(list.items.map((row) => row.view.user.handle)).toEqual([
      'test_ames',
      'test_bell',
      'test_diaz',
    ]);
    expect(list.items.every((row) => !row.unblocking && !row.view.user.viewer.following)).toBe(
      true,
    );
    expect(blockedFixtures.blockedList.data.errorCode).toBeNull();
    expect(blockedFixtures.blockedEmpty.data.blocked.items).toEqual([]);
    expect(
      blockedFixtures.blockedUnblocking.data.blocked.items.map((row) => row.unblocking),
    ).toEqual([false, true, false]);
    expect(blockedFixtures.blockedError.status).toBe('error');
    expect(blockedFixtures.blockedOffline.status).toBe('offline');
  });

  it('export fixtures are the states of the screen', () => {
    expect(namesOf(exportFixtures)).toEqual(
      [
        'exportNone',
        'exportQueued',
        'exportReady',
        'exportExpired',
        'exportFailed',
        'exportWait',
        'exportReauth',
        'exportLoading',
        'exportError',
        'exportOffline',
        'exportStale',
      ].sort(),
    );
    expect(exportFixtures.exportNone.data.status).toEqual({ export: null, nextRequestAt: null });
    expect(exportFixtures.exportQueued.data.status.export?.status).toBe('queued');
    const ready = exportFixtures.exportReady.data.status.export;
    expect(ready?.status).toBe('ready');
    expect(hoursBetween(ready?.readyAt, ready?.expiresAt)).toBe(24);
    expect(exportFixtures.exportExpired.data.status.export?.status).toBe('expired');
    expect(exportFixtures.exportFailed.data.status.export?.status).toBe('failed');
    const wait = exportFixtures.exportWait.data.status;
    expect(hoursBetween(wait.export?.requestedAt, wait.nextRequestAt)).toBe(24);
    expect(exportFixtures.exportReauth.data.reauth.open).toBe(true);
    expect(exportFixtures.exportNone.data.reauth).toMatchObject({
      open: false,
      appleButton: null,
      googleButton: null,
    });
    expect(exportFixtures.exportStale.stale).toBe(true);
  });

  it('deletion fixtures are the states of the screen', () => {
    expect(namesOf(deleteFixtures)).toEqual(
      [
        'deleteInfo',
        'deleteConfirm',
        'deleteLongText',
        'deleteReauth',
        'deleteDeleting',
        'deleteError',
        'deleteSuspended',
        'deleteDeleted',
        'deleteLoading',
        'deleteLoadError',
        'deleteOffline',
        'deleteStale',
      ].sort(),
    );
    expect(deleteFixtures.deleteInfo.data).toMatchObject({
      status: 'idle',
      exportHref: '/settings/export',
    });
    expect(deleteFixtures.deleteConfirm.data.status).toBe('confirming');
    expect(deleteFixtures.deleteReauth.data.reauth.open).toBe(true);
    expect(deleteFixtures.deleteDeleting.data.status).toBe('deleting');
    expect(deleteFixtures.deleteError.data.errorCode).toBe('unavailable');
    expect(deleteFixtures.deleteSuspended.data.me.status).toBe('suspended');
    expect(deleteFixtures.deleteSuspended.data.me.suspension).not.toBeNull();
    expect(deleteFixtures.deleteDeleted.data.status).toBe('deleted');
    expect(deleteFixtures.deleteLoadError.status).toBe('error');
    expect(deleteFixtures.deleteStale.stale).toBe(true);
  });

  it('about fixtures are the forms with and without the sources', () => {
    expect(namesOf(aboutFixtures)).toEqual(
      ['aboutM1', 'aboutSources', 'aboutMethodRows', 'aboutM9'].sort(),
    );
    expect(aboutFixtures.aboutSources.sources).toBe(SOURCE_CREDITS);
    expect(aboutFixtures.aboutSources.links).toEqual(aboutFixtures.aboutM1.links);
    expect(aboutFixtures.aboutM1.sources).toEqual([]);
    expect(aboutFixtures.aboutM1.links.map((link) => link.id)).toEqual([
      'privacy',
      'terms',
      'contentPolicy',
    ]);
    for (const link of aboutFixtures.aboutM1.links) {
      expect(link.url.startsWith('https://example.test/')).toBe(true);
    }
  });

  it('the nine pages fixture is the sources form with every server page as a same-origin path', () => {
    expect(aboutFixtures.aboutM9.sources).toBe(SOURCE_CREDITS);
    expect(aboutFixtures.aboutM9.links).toEqual(
      DOCUMENT_ORDER.map((id) => ({ id, url: documentUrl(id, '') })),
    );
  });

  it('the method rows fixture is the sources form with the two internal rows after the others', () => {
    expect(aboutFixtures.aboutMethodRows.sources).toBe(SOURCE_CREDITS);
    expect(aboutFixtures.aboutMethodRows.links).toEqual([
      ...aboutFixtures.aboutSources.links,
      { id: 'howWeCount', url: '/how-we-count' },
      { id: 'corrections', url: '/corrections' },
    ]);
  });
});
