import { afterEach, describe, expect, it, vi } from 'vitest';

import { links } from '@/platform/links';
import { linksFake } from '@/test/platform/links';

import { DOCUMENT_ORDER, DOCUMENT_PATHS, documentUrl, openDocument } from './document-links';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('document links', () => {
  it('nine documents in the footer order, then the notices', () => {
    expect(DOCUMENT_ORDER).toEqual([
      'privacy',
      'terms',
      'contentPolicy',
      'childSafety',
      'deleteAccount',
      'dmca',
      'support',
      'reportIntimateImage',
      'credits',
      'notices',
    ]);
    expect(DOCUMENT_ORDER.map((id) => DOCUMENT_PATHS[id])).toEqual([
      '/privacy',
      '/terms',
      '/content-policy',
      '/child-safety',
      '/delete-account',
      '/dmca',
      '/support',
      '/report-intimate-image',
      '/credits',
      '/notices.txt',
    ]);
  });

  it('a same-origin path on the web', () => {
    expect(documentUrl('support', '')).toBe('/support');
  });

  it('an absolute URL on phones', () => {
    expect(documentUrl('credits', 'https://api.example.test')).toBe(
      'https://api.example.test/credits',
    );
  });

  it('a path loads in this tab', () => {
    openDocument('/support');
    expect(linksFake.calls).toEqual([{ op: 'followAppTarget', href: '/support' }]);
    expect(linksFake.calls.some((call) => call.op === 'openExternal')).toBe(false);
  });

  it('the notices open as every other document does', () => {
    openDocument(documentUrl('notices', ''));
    openDocument(documentUrl('notices', 'https://api.example.test'));
    expect(linksFake.calls).toEqual([
      { op: 'followAppTarget', href: '/notices.txt' },
      { op: 'openExternal', url: 'https://api.example.test/notices.txt' },
    ]);
  });

  it('an absolute URL opens outside', () => {
    openDocument('https://api.example.test/dmca');
    expect(linksFake.calls).toEqual([{ op: 'openExternal', url: 'https://api.example.test/dmca' }]);
    expect(linksFake.calls.some((call) => call.op === 'followAppTarget')).toBe(false);
  });

  it('a refused or failed open returns nothing and throws nothing', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      for (const answer of ['refused', 'failed'] as const) {
        const external = vi.spyOn(links, 'openExternal').mockResolvedValueOnce(answer);
        // Read as a function that may answer something, so the test sees what it really returns.
        const open: (url: string) => unknown = openDocument;
        const result = open('https://api.example.test/dmca');
        expect(result).toBeUndefined();
        await Promise.resolve();
        expect(external).toHaveBeenCalledWith('https://api.example.test/dmca');
        external.mockRestore();
      }
      // One macrotask, so Node would have reported a rejection left unhandled by now.
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
