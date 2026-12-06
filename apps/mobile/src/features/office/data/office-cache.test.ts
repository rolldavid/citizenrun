import type { OfficeCandidateView, OfficeDetail, OfficeListPage } from '@citizenrun/shared';
import { getGetOfficeQueryKey, getListOfficesInfiniteQueryKey } from '@citizenrun/shared/api';
import { QueryClient } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { officeCandidates, officeReady } from '../view-models/office.fixtures';

import { patchOfficeViewer, patchOfficeViewerEverywhere } from './office-cache';

function officeOf(vm: typeof officeReady): OfficeDetail {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data.office;
}

const OFFICE = officeOf(officeReady);
const OTHER: OfficeDetail = {
  ...OFFICE,
  id: '01890000-0000-7000-8000-000000000199',
  slug: 'other',
};

function page(items: OfficeDetail[]): OfficeListPage {
  return { items, nextCursor: null, total: items.length };
}

describe('patchOfficeViewer', () => {
  it('patches a detail, a page and pages', () => {
    const detail = patchOfficeViewer(OFFICE, OFFICE.id, { following: true }) as OfficeDetail;
    expect(detail).not.toBe(OFFICE);
    expect(detail.viewer).toEqual({ ...OFFICE.viewer, following: true });
    expect(detail.title).toBe(OFFICE.title);

    const list = page([OTHER, OFFICE]);
    const patchedList = patchOfficeViewer(list, OFFICE.id, { bookmarked: true }) as OfficeListPage;
    expect(patchedList).not.toBe(list);
    expect(patchedList.items[0]).toBe(OTHER);
    expect(patchedList.items[1]?.viewer.bookmarked).toBe(true);
    expect(patchedList.items[1]?.viewer.following).toBe(false);

    const untouched = page([OTHER]);
    const pages = { pages: [untouched, page([OFFICE])], pageParams: [undefined, 'next'] };
    const patchedPages = patchOfficeViewer(pages, OFFICE.id, { following: true }) as typeof pages;
    expect(patchedPages).not.toBe(pages);
    expect(patchedPages.pageParams).toBe(pages.pageParams);
    expect(patchedPages.pages[0]).toBe(untouched);
    expect(patchedPages.pages[1]?.items[0]?.viewer.following).toBe(true);
  });

  it('returns the same reference when nothing matches', () => {
    expect(patchOfficeViewer(OTHER, OFFICE.id, { following: true })).toBe(OTHER);
    const list = page([OTHER]);
    expect(patchOfficeViewer(list, OFFICE.id, { following: true })).toBe(list);
    const pages = { pages: [list], pageParams: [undefined] };
    expect(patchOfficeViewer(pages, OFFICE.id, { following: true })).toBe(pages);
  });

  it('ignores other shapes', () => {
    expect(patchOfficeViewer(null, OFFICE.id, { following: true })).toBeNull();
    expect(patchOfficeViewer('office', OFFICE.id, { following: true })).toBe('office');
    expect(patchOfficeViewer(undefined, OFFICE.id, { following: true })).toBeUndefined();
    const candidates: { items: OfficeCandidateView[]; nextCursor: string | null } = {
      items: officeOf(officeCandidates).candidates,
      nextCursor: null,
    };
    expect(patchOfficeViewer(candidates, OFFICE.id, { following: true })).toBe(candidates);
  });
});

describe('patchOfficeViewerEverywhere', () => {
  it('patches the viewer of one office everywhere', () => {
    const client = new QueryClient();
    const detailKey = getGetOfficeQueryKey(OFFICE.slug);
    const otherKey = getGetOfficeQueryKey(OTHER.slug);
    const listKey = getListOfficesInfiniteQueryKey({ sort: 'ease' });
    client.setQueryData(detailKey, OFFICE);
    client.setQueryData(otherKey, OTHER);
    const list: InfiniteData<OfficeListPage, string | undefined> = {
      pages: [page([OTHER, OFFICE]), page([OFFICE])],
      pageParams: [undefined, 'next'],
    };
    client.setQueryData(listKey, list);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const cancel = vi.spyOn(client, 'cancelQueries');
    const declarationId = '01890000-0000-7000-8000-000000000141';

    patchOfficeViewerEverywhere(client, OFFICE.id, { running: true, declarationId });

    const expected = { ...OFFICE.viewer, running: true, declarationId };
    expect(client.getQueryData<OfficeDetail>(detailKey)?.viewer).toEqual(expected);
    const patched = client.getQueryData<InfiniteData<OfficeListPage>>(listKey);
    expect(patched?.pages[0]?.items[1]?.viewer).toEqual(expected);
    expect(patched?.pages[1]?.items[0]?.viewer).toEqual(expected);
    // Another office is untouched, wherever it is cached.
    expect(patched?.pages[0]?.items[0]).toBe(OTHER);
    expect(client.getQueryData(otherKey)).toBe(OTHER);
    // Not an optimistic toggle: nothing is cancelled or read again.
    expect(invalidate).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(client.getQueryState(detailKey)?.isInvalidated).toBe(false);
  });
});
