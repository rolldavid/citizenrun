import { createHash } from 'node:crypto';
import {
  DOCUMENT_PAGE_CSS,
  EXPLORE_HERO_CSS,
  LANDING_HERO_CSS,
  LIST_HERO_CSS,
  OFFICE_HERO_CSS,
  PAGE_HERO_CSS,
  PUBLIC_HERO_CSS,
  SIGN_IN_HERO_CSS,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { testApiEnv } from '../testing/env.ts';
import { APP_BAR_JS } from '../web/app-bar.ts';
import { EARLY_PRESS_JS } from '../web/early-press.ts';
import { KEPT_PRESS_JS } from '../web/kept-press.ts';
import { GOOGLE_RETURN_JS } from '../web/google-return.ts';
import { HERO_FIRST_JS } from '../web/hero-first.ts';
import { SIGNED_OUT_JS } from '../web/signed-out.ts';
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

// The hashes of the server's own stylesheets and scripts, computed here independently of csp.ts.
const DOCUMENT_STYLE_HASH = `'sha256-${createHash('sha256').update(DOCUMENT_PAGE_CSS, 'utf8').digest('base64')}'`;
const HERO_STYLE_HASH = `'sha256-${createHash('sha256').update(PUBLIC_HERO_CSS, 'utf8').digest('base64')}'`;
const EXPLORE_STYLE_HASH = `'sha256-${createHash('sha256').update(EXPLORE_HERO_CSS, 'utf8').digest('base64')}'`;
const UNSUBSCRIBE_SCRIPT_HASH = `'sha256-${createHash('sha256').update(UNSUBSCRIBE_PAGE_JS, 'utf8').digest('base64')}'`;
const HERO_FIRST_HASH = `'sha256-${createHash('sha256').update(HERO_FIRST_JS, 'utf8').digest('base64')}'`;
const EARLY_PRESS_HASH = `'sha256-${createHash('sha256').update(EARLY_PRESS_JS, 'utf8').digest('base64')}'`;
const APP_BAR_HASH = `'sha256-${createHash('sha256').update(APP_BAR_JS, 'utf8').digest('base64')}'`;
const GOOGLE_RETURN_HASH = `'sha256-${createHash('sha256').update(GOOGLE_RETURN_JS, 'utf8').digest('base64')}'`;
const SIGNED_OUT_HASH = `'sha256-${createHash('sha256').update(SIGNED_OUT_JS, 'utf8').digest('base64')}'`;
const KEPT_PRESS_HASH = `'sha256-${createHash('sha256').update(KEPT_PRESS_JS, 'utf8').digest('base64')}'`;

function directive(policy: string, name: string): string | undefined {
  return policy.split('; ').find((part) => part === name || part.startsWith(`${name} `));
}

describe('content security policy', () => {
  it('the shell policy for a fixture input is exactly this string', () => {
    expect(buildShellCsp(FIXTURE_INPUTS)).toBe(
      "default-src 'self'; " +
        `script-src 'self' 'sha256-c2NyaXB0Zml4dHVyZQ==' ${UNSUBSCRIBE_SCRIPT_HASH} ${HERO_FIRST_HASH} ${EARLY_PRESS_HASH} ${KEPT_PRESS_HASH} ${APP_BAR_HASH} ${GOOGLE_RETURN_HASH} ${SIGNED_OUT_HASH}; ` +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https://media-x.t3.example.test; " +
        "media-src 'self' blob: https://media-x.t3.example.test; " +
        "font-src 'self' data:; " +
        "connect-src 'self' blob: wss://app.example.test https://media-x.t3.example.test; " +
        "frame-src 'none'; " +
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
      styles: [
        HERO_STYLE_HASH,
        EXPLORE_STYLE_HASH,
        sha256Source(LANDING_HERO_CSS),
        sha256Source(LIST_HERO_CSS),
        sha256Source(OFFICE_HERO_CSS),
        sha256Source(PAGE_HERO_CSS),
        sha256Source(SIGN_IN_HERO_CSS),
        DOCUMENT_STYLE_HASH,
      ],
      scripts: [
        UNSUBSCRIBE_SCRIPT_HASH,
        HERO_FIRST_HASH,
        EARLY_PRESS_HASH,
        KEPT_PRESS_HASH,
        APP_BAR_HASH,
        GOOGLE_RETURN_HASH,
        SIGNED_OUT_HASH,
      ],
    });
  });

  it('pageHashes holds the hero stylesheet', () => {
    expect(pageHashes.styles).toContain(HERO_STYLE_HASH);
    expect(pageHashes.styles).toContain(DOCUMENT_STYLE_HASH);
    // Inline styles are allowed by 'unsafe-inline', which a hash beside it would switch off.
    const styleSrc = directive(buildShellCsp(FIXTURE_INPUTS), 'style-src') ?? '';
    expect(styleSrc.split(' ')).not.toContain(HERO_STYLE_HASH);
    expect(styleSrc.split(' ')).toContain("'unsafe-inline'");
    expect(directive(buildShellCsp(FIXTURE_INPUTS), 'script-src')).not.toContain(HERO_STYLE_HASH);
  });

  it('pageHashes holds the hash of the document stylesheet', () => {
    expect(pageHashes.styles).toEqual([
      sha256Source(PUBLIC_HERO_CSS),
      sha256Source(EXPLORE_HERO_CSS),
      sha256Source(LANDING_HERO_CSS),
      sha256Source(LIST_HERO_CSS),
      sha256Source(OFFICE_HERO_CSS),
      sha256Source(PAGE_HERO_CSS),
      sha256Source(SIGN_IN_HERO_CSS),
      sha256Source(DOCUMENT_PAGE_CSS),
    ]);
    const styleSrc = directive(buildShellCsp(FIXTURE_INPUTS), 'style-src') ?? '';
    expect(styleSrc.split(' ')).not.toContain(DOCUMENT_STYLE_HASH);
    expect(styleSrc.split(' ')).toContain("'unsafe-inline'");
    expect(directive(buildShellCsp(FIXTURE_INPUTS), 'script-src')).not.toContain(
      DOCUMENT_STYLE_HASH,
    );
  });

  it('the policy hashes the unsubscribe script and the start of the app after a hero', () => {
    expect(pageHashes.scripts).toEqual([
      UNSUBSCRIBE_SCRIPT_HASH,
      HERO_FIRST_HASH,
      EARLY_PRESS_HASH,
      KEPT_PRESS_HASH,
      APP_BAR_HASH,
      GOOGLE_RETURN_HASH,
      SIGNED_OUT_HASH,
    ]);
    for (const inputs of [
      FIXTURE_INPUTS,
      cspInputs(testApiEnv(), { scriptHashes: [], styleHashes: [] }),
    ]) {
      const scriptSrc = directive(buildShellCsp(inputs), 'script-src') ?? '';
      expect(scriptSrc.split(' ')).toContain(UNSUBSCRIBE_SCRIPT_HASH);
      expect(scriptSrc.split(' ')).toContain(HERO_FIRST_HASH);
      expect(scriptSrc.split(' ')).toContain(EARLY_PRESS_HASH);
      expect(scriptSrc.split(' ')).toContain(KEPT_PRESS_HASH);
      expect(scriptSrc.split(' ')).toContain(APP_BAR_HASH);
      expect(scriptSrc.split(' ')).toContain(SIGNED_OUT_HASH);
      expect(directive(buildShellCsp(inputs), 'style-src')).not.toContain(UNSUBSCRIBE_SCRIPT_HASH);
    }
  });

  it('script-src has no unsafe-eval or unsafe-inline', () => {
    const policy = buildShellCsp(FIXTURE_INPUTS);
    expect(policy).not.toContain("'unsafe-eval'");
    expect(directive(policy, 'script-src')).not.toContain("'unsafe-inline'");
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
      "connect-src 'self' blob: wss://app.example.test https://media-x.t3.example.test https://tiles.example.test https://glyphs.example.test",
    );
  });

  it('with the defaults, connect-src holds the OpenFreeMap origin once', () => {
    const inputs = cspInputs(testApiEnv(), { scriptHashes: ["'sha256-x'"], styleHashes: [] });
    expect(inputs.tilesOrigin).toBe('https://tiles.openfreemap.org');
    expect(inputs.glyphsOrigin).toBe('https://tiles.openfreemap.org');
    expect(inputs.scriptHashes).toEqual(["'sha256-x'"]);
    const policy = buildShellCsp(inputs);
    expect(directive(policy, 'connect-src')).toBe(
      "connect-src 'self' blob: wss://app.example.test http://localhost:8333 https://tiles.openfreemap.org",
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
      "connect-src 'self' blob: wss://app.example.test http://localhost:8333 http://localhost:8090",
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
      "connect-src 'self' blob: wss://app.example.test http://localhost:8333 https://tiles.example.test https://glyphs.example.test",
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

  it('the policy is enforced', () => {
    expect(CSP_ENFORCED).toBe(true);
    expect(shellCspHeaderName()).toBe('Content-Security-Policy');
  });
});

// A deployed configuration: virtual-hosted media, two map hosts and two fixed hash lists.
const FIXTURE_ENV = {
  PUBLIC_URL: 'https://example.test',
  MEDIA_ENDPOINT: 'https://s3.example.test',
  S3_FORCE_PATH_STYLE: 'false',
  MEDIA_BUCKET: 'media',
  MAP_TILES_URL: 'https://tiles.example.test/planet',
  MAP_GLYPHS_URL: 'https://glyphs.example.test/{fontstack}/{range}.pbf',
};
const FIXTURE_SCRIPT_HASHES = [
  "'sha256-Zml4dHVyZXNjcmlwdG9uZQ=='",
  "'sha256-Zml4dHVyZXNjcmlwdHR3bw=='",
];
const FIXTURE_STYLE_HASHES = ["'sha256-Zml4dHVyZXN0eWxlb25l'", "'sha256-Zml4dHVyZXN0eWxldHdv'"];

function fixturePolicy(overrides: Record<string, string> = {}): string {
  return buildShellCsp(
    cspInputs(testApiEnv({ ...FIXTURE_ENV, ...overrides }), {
      scriptHashes: FIXTURE_SCRIPT_HASHES,
      styleHashes: FIXTURE_STYLE_HASHES,
    }),
  );
}

describe('the enforced policy for a deployed configuration', () => {
  it('every directive matches the policy table', () => {
    const scripts = FIXTURE_SCRIPT_HASHES.join(' ');
    expect(fixturePolicy().split('; ')).toEqual([
      "default-src 'self'",
      `script-src 'self' ${scripts} ${UNSUBSCRIBE_SCRIPT_HASH} ${HERO_FIRST_HASH} ${EARLY_PRESS_HASH} ${KEPT_PRESS_HASH} ${APP_BAR_HASH} ${GOOGLE_RETURN_HASH} ${SIGNED_OUT_HASH}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://media.s3.example.test",
      "media-src 'self' blob: https://media.s3.example.test",
      "font-src 'self' data:",
      "connect-src 'self' blob: wss://example.test https://media.s3.example.test https://tiles.example.test https://glyphs.example.test",
      "frame-src 'none'",
      "worker-src 'self' blob:",
      "child-src 'self' blob:",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      'upgrade-insecure-requests',
    ]);
  });

  it('no unsafe source in scripts', () => {
    const policy = fixturePolicy();
    const scriptSrc = (directive(policy, 'script-src') ?? '').split(' ');
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    for (const part of policy.split('; ')) {
      expect(part.split(' '), part).not.toContain("'unsafe-eval'");
    }
  });

  it('runs no script and no frame of anybody else, neither Google nor Apple', () => {
    const policy = fixturePolicy();
    const [, ...sources] = (directive(policy, 'script-src') ?? '').split(' ');
    expect(sources).toContain("'self'");
    for (const source of sources) {
      expect(source).toMatch(/^'(?:self|sha256-[\w+/]+=*)'$/);
    }
    expect(directive(policy, 'frame-src')).toBe("frame-src 'none'");
    expect(policy).not.toMatch(/google|gstatic|apple/);
  });

  it('http locally drops upgrade-insecure-requests', () => {
    const policy = fixturePolicy({ PUBLIC_URL: 'http://localhost:8080' });
    expect(directive(policy, 'upgrade-insecure-requests')).toBeUndefined();
    expect((directive(policy, 'connect-src') ?? '').split(' ')).toContain('ws://localhost:8080');
    expect(policy).not.toContain('wss://');
  });

  it('style-src falls back to unsafe-inline without hashes', () => {
    const policy = fixturePolicy();
    expect(directive(policy, 'style-src')).toBe("style-src 'self' 'unsafe-inline'");
    expect(policy).not.toContain(FIXTURE_STYLE_HASHES[0]);
    expect(policy).not.toContain(HERO_STYLE_HASH);
    expect(policy).not.toContain(DOCUMENT_STYLE_HASH);
    const scriptSrc = (directive(policy, 'script-src') ?? '').split(' ');
    for (const hash of [...FIXTURE_SCRIPT_HASHES, UNSUBSCRIBE_SCRIPT_HASH]) {
      expect(scriptSrc).toContain(hash);
    }
    expect(scriptSrc).not.toContain("'unsafe-inline'");
  });

  it('path-style media uses the endpoint origin', () => {
    const policy = fixturePolicy({
      S3_FORCE_PATH_STYLE: 'true',
      MEDIA_ENDPOINT: 'http://localhost:8333',
    });
    expect((directive(policy, 'img-src') ?? '').split(' ')).toContain('http://localhost:8333');
    expect((directive(policy, 'media-src') ?? '').split(' ')).toContain('http://localhost:8333');
    expect(policy).not.toContain('media.localhost');
  });
});
