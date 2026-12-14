import { describe, expect, it } from 'vitest';

import type { ViewState } from '@/lib/view-state';

import * as homeFixtures from './home.fixtures';

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}

describe('the Home fixtures', () => {
  it('are the states of the screen', () => {
    expect(Object.keys(homeFixtures).sort()).toEqual(
      [
        'homeOfficesLoading',
        'homeOfficesMine',
        'homeOfficesNation',
        'homeOfficesEmpty',
        'homeOfficesAllUnknown',
        'homeOfficesFollowing',
        'homeOfficesApproximate',
        'homeOfficesLongTitle',
        'homeOfficesLoadingMore',
        'homeOfficesMoreFailed',
        'homeOfficesError',
        'homeOfficesOffline',
        'homeOfficesStale',
        'uploadPreparing',
        'uploadProgress',
        'uploadFailed',
        'uploadRefused',
        'postProcessing',
        'postHeld',
        'postFailed',
      ].sort(),
    );
  });

  it('list three offices of the viewer, or of the nation', () => {
    const mine = dataOf(homeFixtures.homeOfficesMine);
    expect(mine.scope).toBe('mine');
    expect(mine.offices.status).toBe('end');
    expect(mine.offices.items.map((item) => item.office.title)).toEqual([
      'County Treasurer',
      'City Council, Ward 3',
      'School Board, Seat 4',
    ]);
    expect(mine.offices.items[1]?.office.issues.map((issue) => issue.issueId)).toEqual([
      'rent-housing',
      'schools',
    ]);
    expect(mine.viewerIssueIds).toEqual(['property-taxes', 'schools']);
    expect(mine.setLocationHref).toBe('/settings/location');
    for (const item of mine.offices.items) {
      expect(item.office.state).toBe('ZZ');
      expect(item.office.jurisdiction.name.startsWith('Fixture')).toBe(true);
      expect(item.href).toBe(`/office/${item.office.slug}`);
      expect(item.itemKey).toBe(`office:${item.office.id}`);
      expect(item.actions.runState).toBe('idle');
    }
    expect(new Set(mine.offices.items.map((item) => item.office.id)).size).toBe(3);

    const nation = dataOf(homeFixtures.homeOfficesNation);
    expect(nation.scope).toBe('nation');
    expect(nation.offices.status).toBe('ready');
    expect(nation.offices.items).toEqual(mine.offices.items);
  });

  it('cover the empty, unknown and flagged cases', () => {
    expect(dataOf(homeFixtures.homeOfficesEmpty).offices).toMatchObject({
      items: [],
      status: 'end',
    });

    const [unknown] = dataOf(homeFixtures.homeOfficesAllUnknown).offices.items;
    expect(unknown?.office).toMatchObject({
      payAnnualCents: null,
      payAmountCents: null,
      payKind: null,
      hoursPerWeek: null,
      filingFeeCents: null,
      votesToWin: null,
      nextElection: null,
      filingDeadline: null,
      filingStatus: 'dates_not_known',
      fieldMeta: {},
    });

    const [followed] = dataOf(homeFixtures.homeOfficesFollowing).offices.items;
    expect(followed?.actions).toMatchObject({ following: true, bookmarked: true });
    expect(followed?.office.viewer).toMatchObject({ following: true, bookmarked: true });

    const [approx] = dataOf(homeFixtures.homeOfficesApproximate).offices.items;
    expect(approx?.office.district.geometryQuality).toBe('county_approx');

    const [long] = dataOf(homeFixtures.homeOfficesLongTitle).offices.items;
    expect(long?.office.title).toBe('Soil and Water Conservation District Supervisor');
    expect(long?.office.jurisdiction.name).toBe('Fixture Soil and Water Conservation District');
  });

  it('cover paging and the generic states', () => {
    expect(dataOf(homeFixtures.homeOfficesLoadingMore).offices.status).toBe('loadingMore');
    expect(dataOf(homeFixtures.homeOfficesMoreFailed).offices.status).toBe('moreFailed');
    expect(homeFixtures.homeOfficesLoading).toEqual({ status: 'loading' });
    expect(homeFixtures.homeOfficesError).toMatchObject({ status: 'error', code: 'unavailable' });
    expect(homeFixtures.homeOfficesOffline.status).toBe('offline');
    expect(homeFixtures.homeOfficesStale).toEqual({ ...homeFixtures.homeOfficesMine, stale: true });
  });

  it('show the upload row and the new post over the offices of the viewer', () => {
    const mine = dataOf(homeFixtures.homeOfficesMine);
    expect(mine.upload).toBeNull();
    expect(mine.ownPosts).toEqual([]);
    expect(dataOf(homeFixtures.uploadPreparing).upload).toEqual({
      status: 'preparing',
      fraction: 0.4,
    });
    const progress = dataOf(homeFixtures.uploadProgress).upload;
    expect(progress).toMatchObject({ status: 'uploading', current: 2, total: 3 });
    if (progress?.status === 'uploading') {
      expect(progress.sentBytes / progress.totalBytes).toBe(0.6);
    }
    const failed = dataOf(homeFixtures.uploadFailed).upload;
    expect(failed).toMatchObject({ failure: 'upload_failed' });
    expect(failed?.status === 'failed' && failed.onRetry !== null).toBe(true);
    expect(dataOf(homeFixtures.uploadRefused).upload).toMatchObject({
      failure: 'daily_limit_reached',
      onRetry: null,
    });
    for (const [fixture, status] of [
      [homeFixtures.postProcessing, 'processing'],
      [homeFixtures.postHeld, 'held'],
      [homeFixtures.postFailed, 'failed'],
    ] as const) {
      const data = dataOf(fixture);
      expect(data.offices.items).toEqual(mine.offices.items);
      expect(data.ownPosts[0]?.post.status).toBe(status);
      expect(data.ownPosts[0]?.menu.onShare).toBeNull();
      expect(data.ownPosts[0]?.menu.onDelete).not.toBeNull();
    }
  });
});
