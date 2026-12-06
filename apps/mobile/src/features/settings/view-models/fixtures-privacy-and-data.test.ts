import { SOURCE_CREDITS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import * as aboutFixtures from './settings-about.fixtures';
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
      ['privacyM1', 'privacyLoading', 'privacyError', 'privacyOffline', 'privacyStale'].sort(),
    );
    // The screen holds no control: its data is the person alone.
    expect(Object.keys(privacyFixtures.privacyM1.data)).toEqual(['me']);
    expect(privacyFixtures.privacyM1.data.me.consents).not.toHaveProperty('aiScreening');
    expect(privacyFixtures.privacyM1.stale).toBe(false);
    expect(privacyFixtures.privacyStale.stale).toBe(true);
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
    expect(namesOf(aboutFixtures)).toEqual(['aboutM1', 'aboutSources', 'aboutMethodRows'].sort());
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

  it('the method rows fixture is the sources form with the two internal rows after the others', () => {
    expect(aboutFixtures.aboutMethodRows.sources).toBe(SOURCE_CREDITS);
    expect(aboutFixtures.aboutMethodRows.links).toEqual([
      ...aboutFixtures.aboutSources.links,
      { id: 'howWeCount', url: '/how-we-count' },
      { id: 'corrections', url: '/corrections' },
    ]);
  });
});
