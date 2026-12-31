import { runInNewContext } from 'node:vm';
import { GOOGLE_RETURN } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { pageHashes, sha256Source } from '../config/csp.ts';
import { GOOGLE_RETURN_JS, withGoogleReturn } from './google-return.ts';

/** Opens the page at an address and answers what the script leaves behind. */
function openWith(hash: string) {
  const window: Record<string, unknown> = {};
  const addresses: string[] = [];
  runInNewContext(GOOGLE_RETURN_JS, {
    window,
    location: { hash, pathname: GOOGLE_RETURN.path },
    history: {
      replaceState: (_state: unknown, _title: string, address: string) => {
        // The answer is held only once the address is clean.
        expect(window).toEqual({});
        addresses.push(address);
      },
    },
  });
  return { held: window[GOOGLE_RETURN.held], addresses };
}

describe('GOOGLE_RETURN_JS', () => {
  it('cleans the address first, and holds the answer for the app', () => {
    expect(openWith('#id_token=fixture&state=s')).toEqual({
      held: '#id_token=fixture&state=s',
      addresses: [GOOGLE_RETURN.path],
    });
    expect(openWith('')).toEqual({ held: undefined, addresses: [GOOGLE_RETURN.path] });
  });

  it('is the first thing in the head, sends and keeps nothing, and the policy lets it run', () => {
    const html = withGoogleReturn(
      '<html><head class="x"><meta charset="utf-8"><script src="/a.js"></script>',
    );
    expect(html).toBe(
      `<html><head class="x"><script>${GOOGLE_RETURN_JS}</script><meta charset="utf-8"><script src="/a.js"></script>`,
    );
    expect(GOOGLE_RETURN_JS).not.toMatch(/fetch|Beacon|cookie|console|Storage|document/);
    expect(pageHashes.scripts).toContain(sha256Source(GOOGLE_RETURN_JS));
  });
});
