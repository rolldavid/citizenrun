import { createHash } from 'node:crypto';
import { DOCUMENT_PAGE_CSS, PUBLIC_HERO_CSS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { testApiEnv } from '../testing/env.ts';
import { UNSUBSCRIBE_PAGE_JS } from '../web/unsubscribe.ts';
import {
  CSP_ENFORCED,
  V1_CSP,
  buildShellCsp,
  cspInputs,
  mediaOrigin,
  pageHashes,
  sha256Source,
  shellCspHeaderName,
  wsOrigin,
} from './csp.ts';
import type { CspInputs } from './csp.ts';

const FIXTURE_INPUTS: CspInputs = {
  mediaOrigin: 'https://media-x.t3.example.test',
  wsOrigin: 'wss://app.example.test',
  tilesOrigin: null,
  glyphsOrigin: null,
  scriptHashes: ["'sha256-c2NyaXB0Zml4dHVyZQ=='"],
  styleHashes: ["'sha256-c3R5bGVmaXh0dXJl'"],
  upgradeInsecureRequests: true,
};

// The document stylesheet's and the unsubscribe script's hashes, computed here independently of
// csp.ts.
const DOCUMENT_STYLE_HASH = `'sha256-${createHash('sha256').update(DOCUMENT_PAGE_CSS, 'utf8').digest('base64')}'`;
const HERO_STYLE_HASH = `'sha256-${createHash('sha256').update(PUBLIC_HERO_CSS, 'utf8').digest('base64')}'`;
const UNSUBSCRIBE_SCRIPT_HASH = `'sha256-${createHash('sha256').update(UNSUBSCRIBE_PAGE_JS, 'utf8').digest('base64')}'`;

function directive(policy: string, name: string): string | undefined {
  return policy.split('; ').find((part) => part === name || part.startsWith(`${name} `));
}

describe('content security policy', () => {
  it('the shell policy for a fixture input is exactly this string', () => {
    expect(buildShellCsp(FIXTURE_INPUTS)).toBe(
      "default-src 'self'; " +
        `script-src 'self' https://appleid.cdn-apple.com https://accounts.google.com/gsi/client 'sha256-c2NyaXB0Zml4dHVyZQ==' ${UNSUBSCRIBE_SCRIPT_HASH}; ` +
        `style-src 'self' https://accounts.google.com/gsi/style 'sha256-c3R5bGVmaXh0dXJl' ${HERO_STYLE_HASH} ${DOCUMENT_STYLE_HASH}; ` +
        "img-src 'self' data: blob: https://media-x.t3.example.test; " +
        "media-src 'self' blob: https://media-x.t3.example.test; " +
        "font-src 'self' data:; " +
        "connect-src 'self' wss://app.example.test https://media-x.t3.example.test https://accounts.google.com/gsi/; " +
        'frame-src https://accounts.google.com/gsi/; ' +
        "worker-src 'self' blob:; " +
        "child-src 'self' blob:; " +
        "manifest-src 'self'; " +
        "object-src 'none'; " +
        "base-uri 'none'; " +
        "form-action 'self'; " +
        "frame-ancestors 'none'; " +
        'upgrade-insecure-requests',
    );
    expect(pageHashes).toEqual({
      styles: [HERO_STYLE_HASH, DOCUMENT_STYLE_HASH],
      scripts: [UNSUBSCRIBE_SCRIPT_HASH],
    });
  });

  it('pageHashes holds the hero stylesheet', () => {
    expect(pageHashes.styles).toContain(HERO_STYLE_HASH);
    expect(pageHashes.styles).toContain(DOCUMENT_STYLE_HASH);
    expect(CSP_ENFORCED).toBe(false);
    const styleSrc = directive(buildShellCsp(FIXTURE_INPUTS), 'style-src') ?? '';
    expect(styleSrc.split(' ')).toContain(HERO_STYLE_HASH);
    expect(directive(buildShellCsp(FIXTURE_INPUTS), 'script-src')).not.toContain(HERO_STYLE_HASH);
  });

  it('pageHashes holds the hash of the document stylesheet', () => {
    expect(pageHashes.styles).toEqual([
      sha256Source(PUBLIC_HERO_CSS),
      sha256Source(DOCUMENT_PAGE_CSS),
    ]);
    const styleSrc = directive(buildShellCsp(FIXTURE_INPUTS), 'style-src') ?? '';
    expect(styleSrc.split(' ')).toContain(DOCUMENT_STYLE_HASH);
    expect(directive(buildShellCsp(FIXTURE_INPUTS), 'script-src')).not.toContain(
      DOCUMENT_STYLE_HASH,
    );
  });

  it('the policy hashes the unsubscribe script', () => {
    expect(pageHashes.scripts).toEqual([UNSUBSCRIBE_SCRIPT_HASH]);
    for (const inputs of [
      FIXTURE_INPUTS,
      cspInputs(testApiEnv(), { scriptHashes: [], styleHashes: [] }),
    ]) {
      const scriptSrc = directive(buildShellCsp(inputs), 'script-src') ?? '';
      expect(scriptSrc.split(' ')).toContain(UNSUBSCRIBE_SCRIPT_HASH);
      expect(directive(buildShellCsp(inputs), 'style-src')).not.toContain(UNSUBSCRIBE_SCRIPT_HASH);
    }
  });

  it('script-src has no unsafe-eval or unsafe-inline', () => {
    const policy = buildShellCsp(FIXTURE_INPUTS);
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).not.toContain("'unsafe-inline'");
    expect(policy).not.toContain('report-uri');
  });

  it('frame-ancestors and base-uri are none', () => {
    const policy = buildShellCsp(FIXTURE_INPUTS);
    expect(directive(policy, 'frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive(policy, 'base-uri')).toBe("base-uri 'none'");
    expect(V1_CSP).toBe("default-src 'none'; frame-ancestors 'none'");
  });

  it('upgrade-insecure-requests only on https', () => {
    const https = cspInputs(testApiEnv(), { scriptHashes: [], styleHashes: [] });
    expect(https.upgradeInsecureRequests).toBe(true);
    expect(directive(buildShellCsp(https), 'upgrade-insecure-requests')).toBe(
      'upgrade-insecure-requests',
    );
    const http = cspInputs(testApiEnv({ PUBLIC_URL: 'http://localhost:8080' }), {
      scriptHashes: [],
      styleHashes: [],
    });
    expect(http.upgradeInsecureRequests).toBe(false);
    expect(directive(buildShellCsp(http), 'upgrade-insecure-requests')).toBeUndefined();
  });

  it('two map origins follow the media origin', () => {
    const withMap = buildShellCsp({
      ...FIXTURE_INPUTS,
      tilesOrigin: 'https://tiles.example.test',
      glyphsOrigin: 'https://glyphs.example.test',
    });
    expect(directive(withMap, 'connect-src')).toBe(
      "connect-src 'self' wss://app.example.test https://media-x.t3.example.test https://tiles.example.test https://glyphs.example.test https://accounts.google.com/gsi/",
    );
  });

  it('with the defaults, connect-src holds the OpenFreeMap origin once', () => {
    const inputs = cspInputs(testApiEnv(), { scriptHashes: ["'sha256-x'"], styleHashes: [] });
    expect(inputs.tilesOrigin).toBe('https://tiles.openfreemap.org');
    expect(inputs.glyphsOrigin).toBe('https://tiles.openfreemap.org');
    expect(inputs.scriptHashes).toEqual(["'sha256-x'"]);
    const policy = buildShellCsp(inputs);
    expect(directive(policy, 'connect-src')).toBe(
      "connect-src 'self' wss://app.example.test http://localhost:8333 https://tiles.openfreemap.org https://accounts.google.com/gsi/",
    );
    expect(policy.split('https://tiles.openfreemap.org')).toHaveLength(2);
  });

  it('local map hosts join connect-src once and change no other directive', () => {
    const shell = { scriptHashes: [], styleHashes: [] };
    const defaults = buildShellCsp(cspInputs(testApiEnv(), shell));
    const local = buildShellCsp(
      cspInputs(
        testApiEnv({
          MAP_TILES_URL: 'http://localhost:8090/tiles.json',
          MAP_GLYPHS_URL: 'http://localhost:8090/fonts/{fontstack}/{range}.pbf',
        }),
        shell,
      ),
    );
    expect(directive(local, 'connect-src')).toBe(
      "connect-src 'self' wss://app.example.test http://localhost:8333 http://localhost:8090 https://accounts.google.com/gsi/",
    );
    const others = (policy: string): string[] =>
      policy.split('; ').filter((part) => !part.startsWith('connect-src '));
    expect(others(local)).toEqual(others(defaults));
  });

  it('two different map origins are both listed, tiles first', () => {
    const inputs = cspInputs(
      testApiEnv({
        MAP_TILES_URL: 'https://tiles.example.test/planet',
        MAP_GLYPHS_URL: 'https://glyphs.example.test/fonts/{fontstack}/{range}.pbf',
      }),
      { scriptHashes: [], styleHashes: [] },
    );
    expect(directive(buildShellCsp(inputs), 'connect-src')).toBe(
      "connect-src 'self' wss://app.example.test http://localhost:8333 https://tiles.example.test https://glyphs.example.test https://accounts.google.com/gsi/",
    );
  });

  it('mediaOrigin follows the addressing style', () => {
    const virtualHosted = testApiEnv({
      S3_FORCE_PATH_STYLE: 'false',
      MEDIA_BUCKET: 'media-x',
      MEDIA_ENDPOINT: 'https://t3.example.test',
    });
    expect(mediaOrigin(virtualHosted)).toBe('https://media-x.t3.example.test');
    const pathStyle = testApiEnv({
      S3_FORCE_PATH_STYLE: 'true',
      MEDIA_ENDPOINT: 'http://localhost:8333',
    });
    expect(mediaOrigin(pathStyle)).toBe('http://localhost:8333');
  });

  it('wsOrigin swaps the scheme', () => {
    expect(wsOrigin('https://app.example.test')).toBe('wss://app.example.test');
    expect(wsOrigin('http://localhost:8080')).toBe('ws://localhost:8080');
  });

  it("sha256Source of 'a' is 'sha256-ypeBEsobvcr6wjGzmiPcTaeG7/gUfE5yuYB3ha/uSLs='", () => {
    expect(sha256Source('a')).toBe("'sha256-ypeBEsobvcr6wjGzmiPcTaeG7/gUfE5yuYB3ha/uSLs='");
  });

  it('the header is report-only while CSP_ENFORCED is false', () => {
    expect(CSP_ENFORCED).toBe(false);
    expect(shellCspHeaderName()).toBe('Content-Security-Policy-Report-Only');
  });
});
