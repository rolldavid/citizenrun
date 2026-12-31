import { describe, expect, it } from 'vitest';
import {
  CHALLENGE_MARKERS,
  classifyChallenge,
  detectDisguisedBlockPage,
  isAcceptedCheckPage,
  isChallenge,
  isRateLimitAnswer,
  isStrikeMarker,
} from './challenge.ts';

describe('isChallenge', () => {
  it('each marker with 403, 429 and 503', () => {
    for (const marker of CHALLENGE_MARKERS) {
      for (const status of [403, 429, 503]) {
        expect(isChallenge(status, `<html><body>${marker}</body></html>`)).toBe(true);
      }
    }
  });

  it('Access Denied with Reference #', () => {
    expect(isChallenge(403, 'Access Denied ... Reference #18.abc')).toBe(true);
    expect(isChallenge(403, 'Access Denied')).toBe(false);
    expect(isChallenge(403, 'Reference #18.abc')).toBe(false);
  });

  it('a 200 with a marker is not a challenge', () => {
    expect(isChallenge(200, 'Just a moment...')).toBe(false);
  });

  it('a 404 is not', () => {
    expect(isChallenge(404, 'cf-chl')).toBe(false);
  });

  it('a marker after the first 64 KiB is not seen', () => {
    expect(isChallenge(403, `${' '.repeat(65_536)}cf-chl`)).toBe(false);
  });

  it('an Incapsula or Client Challenge marker is a challenge at any status', () => {
    expect(isChallenge(200, '<iframe src="/_Incapsula_Resource?x=1"></iframe>')).toBe(true);
    expect(isChallenge(200, 'Request unsuccessful. Incapsula incident ID: 0-1')).toBe(true);
    expect(
      isChallenge(
        200,
        '<!doctype html><html><head><title>Client Challenge</title><script src="/_fs-ch-abc/script.js"></script></head><body></body></html>',
      ),
    ).toBe(true);
  });

  it('a 403 alone is not a challenge without the first-request flag', () => {
    expect(isChallenge(403, 'Forbidden')).toBe(false);
  });
});

describe('classifyChallenge', () => {
  const page = (bytes: number, words: string): string =>
    `<html><body><p>${words}</p>${'x'.repeat(Math.max(0, bytes - words.length - 30))}</body></html>`;

  it('a 200 body with Incapsula incident ID is incapsula', () => {
    expect(
      classifyChallenge({
        status: 200,
        bodyHead: page(900, 'Request unsuccessful. Incapsula incident ID: 123-456'),
      }),
    ).toBe('incapsula');
  });

  it('a 212-byte 200 body with _Incapsula_Resource is incapsula', () => {
    const body = `<html><head><META NAME="robots" CONTENT="noindex"><script src="/_Incapsula_Resource?SWJIYLWA=abc"></script></head><body></body></html>`;
    const sized = body.padEnd(212, ' ');
    expect(Buffer.byteLength(sized)).toBe(212);
    expect(classifyChallenge({ status: 200, bodyHead: sized })).toBe('incapsula');
  });

  it('a 200 body >= 4096 bytes with _Incapsula_Resource and >= 50 visible words is NOT a challenge', () => {
    const prose = Array.from({ length: 80 }, (_, i) => `government${String(i)}`).join(' ');
    const filler = ' '.repeat(24_000);
    const body = `<!doctype html><html><head><script src="/_Incapsula_Resource?SWJIYLWA=abc"></script></head><body><main><h1>State Portal</h1><p>${prose}</p></main><!--${filler}--></body></html>`;
    expect(Buffer.byteLength(body)).toBeGreaterThan(24_000);
    expect(classifyChallenge({ status: 200, bodyHead: body })).toBeNull();
    expect(detectDisguisedBlockPage(Buffer.from(body, 'utf8'), 'html')).toBeNull();
    expect(detectDisguisedBlockPage(Buffer.from(body, 'utf8'), 'any')).toBeNull();
  });

  it('a 200 body >= 4096 bytes with _Incapsula_Resource but < 50 visible words IS incapsula', () => {
    const paddedScript = 'x'.repeat(5000);
    const body = `<!doctype html><html><head><script src="/_Incapsula_Resource?SWJIYLWA=abc"></script><script>var a="${paddedScript}";</script></head><body><p>Please wait</p></body></html>`;
    expect(Buffer.byteLength(body)).toBeGreaterThanOrEqual(4096);
    expect(classifyChallenge({ status: 200, bodyHead: body })).toBe('incapsula');
    expect(detectDisguisedBlockPage(Buffer.from(body, 'utf8'), 'html')).toEqual({
      vendor: 'incapsula',
      reason: 'incapsula_interstitial',
    });
  });

  it('a 403 body >= 4096 bytes with _Incapsula_Resource and >= 50 visible words is still incapsula', () => {
    const prose = Array.from({ length: 80 }, (_, i) => `notice${String(i)}`).join(' ');
    const body = `<html><head><script src="/_Incapsula_Resource?SWJIYLWA=abc"></script></head><body><p>${prose}</p>${' '.repeat(5000)}</body></html>`;
    expect(classifyChallenge({ status: 403, bodyHead: body })).toBe('incapsula');
  });

  it('a 302 with incap_ses_ and a 900-byte Loading body is incapsula', () => {
    const body = page(900, 'Loading');
    expect(Buffer.byteLength(body)).toBeLessThan(4096);
    expect(
      classifyChallenge({
        status: 302,
        bodyHead: body,
        setCookies: ['incap_ses_1234_567=abcdef; path=/; Domain=.example.gov'],
      }),
    ).toBe('incapsula');
    expect(
      classifyChallenge({
        status: 302,
        bodyHead: body,
        setCookies: ['visid_incap_567=abcdef; expires=Thu, 01 Jan 2099 00:00:00 GMT; path=/'],
      }),
    ).toBe('incapsula');
  });

  it('an Incapsula cookie on a body of 4,096 bytes or more is not a challenge', () => {
    const body = page(5000, 'The full page');
    expect(Buffer.byteLength(body)).toBeGreaterThanOrEqual(4096);
    expect(
      classifyChallenge({ status: 200, bodyHead: body, setCookies: ['incap_ses_1_2=a; path=/'] }),
    ).toBeNull();
  });

  it('a 200 page of 30 KB that mentions Incapsula in prose and sets no cookie is null', () => {
    const body = page(30_000, 'This site is protected by Incapsula, a content delivery network.');
    expect(Buffer.byteLength(body)).toBeGreaterThanOrEqual(30_000);
    expect(classifyChallenge({ status: 200, bodyHead: body, setCookies: [] })).toBeNull();
  });

  it('a cookie whose value only contains incap_ses_ is not an Incapsula cookie', () => {
    expect(
      classifyChallenge({
        status: 200,
        bodyHead: 'ok',
        setCookies: ['session=incap_ses_1; path=/'],
      }),
    ).toBeNull();
  });

  it('the old Cloudflare and Akamai cases are unchanged', () => {
    for (const marker of [
      'cf-chl',
      'challenge-platform',
      'Just a moment...',
      'Attention Required! | Cloudflare',
    ]) {
      for (const status of [403, 429, 503]) {
        expect(classifyChallenge({ status, bodyHead: `<p>${marker}</p>` })).toBe('cloudflare');
      }
      expect(classifyChallenge({ status: 200, bodyHead: `<p>${marker}</p>` })).toBeNull();
      expect(classifyChallenge({ status: 404, bodyHead: `<p>${marker}</p>` })).toBeNull();
    }
    expect(classifyChallenge({ status: 403, bodyHead: 'Access Denied ... Reference #18.ab' })).toBe(
      'akamai',
    );
    expect(classifyChallenge({ status: 200, bodyHead: 'Access Denied ... Reference #18.ab' })).toBe(
      null,
    );
    expect(classifyChallenge({ status: 403, bodyHead: 'Access Denied' })).toBeNull();
    for (const status of [403, 429, 503]) {
      expect(classifyChallenge({ status, bodyHead: '_Incapsula_Resource' })).toBe('incapsula');
    }
  });

  it('one same-URL reload is reload_loop, none is not', () => {
    expect(classifyChallenge({ status: 200, bodyHead: '<p>page</p>', sameUrlReloads: 1 })).toBe(
      'reload_loop',
    );
    expect(classifyChallenge({ status: 200, bodyHead: '<p>page</p>', sameUrlReloads: 0 })).toBe(
      null,
    );
  });

  it('a 403 on the first request to a host is forbidden_first, a later 403 is not', () => {
    expect(
      classifyChallenge({ status: 403, bodyHead: 'Forbidden', firstRequestToHost: true }),
    ).toBe('forbidden_first');
    expect(
      classifyChallenge({ status: 403, bodyHead: 'Forbidden', firstRequestToHost: false }),
    ).toBeNull();
    expect(
      classifyChallenge({ status: 404, bodyHead: 'Not found', firstRequestToHost: true }),
    ).toBeNull();
  });

  it('detects short Client Challenge pages (< 8000 bytes) at every status including 200 as a strike challenge', () => {
    const titlePage =
      '<!doctype html><html><head><title>Client Challenge</title></head><body>Loading...</body></html>';
    const scriptPage =
      '<!doctype html><html><head><script src="/_fs-ch-1T1wmsGaOg5tS/script.js"></script></head><body></body></html>';
    for (const status of [200, 202, 403, 503]) {
      expect(classifyChallenge({ status, bodyHead: titlePage }), `title ${String(status)}`).toBe(
        'client_challenge',
      );
      expect(classifyChallenge({ status, bodyHead: scriptPage }), `script ${String(status)}`).toBe(
        'client_challenge',
      );
    }
    expect(isStrikeMarker('client_challenge')).toBe(true);
    expect(detectDisguisedBlockPage(Buffer.from(titlePage, 'utf8'), 'html')).toEqual({
      vendor: 'client_challenge',
      reason: 'client_challenge',
    });
    expect(detectDisguisedBlockPage(Buffer.from(scriptPage, 'utf8'), 'html')).toEqual({
      vendor: 'client_challenge',
      reason: 'client_challenge',
    });
    // A full page (>= 8000 bytes) at HTTP 200 is not flagged as a short Client Challenge page.
    const longPage = `<html><head><title>Client Challenge</title></head><body>${'x'.repeat(8100)}</body></html>`;
    expect(Buffer.byteLength(longPage)).toBeGreaterThanOrEqual(8000);
    expect(classifyChallenge({ status: 200, bodyHead: longPage })).toBeNull();
    expect(detectDisguisedBlockPage(Buffer.from(longPage, 'utf8'), 'html')).toBeNull();
  });

  it('a body marker names its vendor before the first-request rule', () => {
    expect(classifyChallenge({ status: 403, bodyHead: 'cf-chl', firstRequestToHost: true })).toBe(
      'cloudflare',
    );
  });
});

describe('strikes and rate limits (D-1005)', () => {
  it('only a challenge page or a reload loop strikes; a plain first 403 does not', () => {
    expect(isStrikeMarker('cloudflare')).toBe(true);
    expect(isStrikeMarker('akamai')).toBe(true);
    expect(isStrikeMarker('incapsula')).toBe(true);
    expect(isStrikeMarker('reload_loop')).toBe(true);
    expect(isStrikeMarker('forbidden_first')).toBe(false);
    expect(isStrikeMarker(null)).toBe(false);
    expect(isStrikeMarker(undefined)).toBe(false);
  });

  it("GitHub's rate-limit 403, a 403 with Retry-After and any 429 are rate limits", () => {
    const headers =
      (values: Record<string, string>) =>
      (name: string): string | null =>
        values[name] ?? null;
    expect(isRateLimitAnswer(403, headers({ 'x-ratelimit-remaining': '0' }))).toBe(true);
    expect(isRateLimitAnswer(403, headers({ 'retry-after': '60' }))).toBe(true);
    expect(isRateLimitAnswer(429, headers({}))).toBe(true);
    expect(isRateLimitAnswer(403, headers({ 'x-ratelimit-remaining': '12' }))).toBe(false);
    expect(isRateLimitAnswer(403, headers({}))).toBe(false);
    expect(isRateLimitAnswer(503, headers({ 'retry-after': '60' }))).toBe(false);
  });
});

describe('detectDisguisedBlockPage', () => {
  const bytes = (text: string): Uint8Array => Buffer.from(text, 'utf8');

  it('accepts valid PDF, ZIP, XLSX, JSON, and CSV payloads', () => {
    expect(detectDisguisedBlockPage(bytes('%PDF-1.7\n1 0 obj\n<<>>\nendobj'), 'pdf')).toBeNull();
    expect(
      detectDisguisedBlockPage(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), 'zip'),
    ).toBeNull();
    expect(
      detectDisguisedBlockPage(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), 'xlsx'),
    ).toBeNull();
    expect(
      detectDisguisedBlockPage(bytes('{"status":"ok","message":"Just a moment..."}'), 'json'),
    ).toBeNull();
    expect(
      detectDisguisedBlockPage(bytes('name,office,county\nJane Doe,Mayor,Travis\n'), 'csv'),
    ).toBeNull();
  });

  it('detects Cloudflare, Akamai, Imperva/Incapsula, DataDome, and PerimeterX soft-blocks disguised as HTTP 200', () => {
    const cloudflare = bytes(
      '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>Enable JavaScript and cookies to continue</body></html>',
    );
    expect(detectDisguisedBlockPage(cloudflare, 'pdf')).toEqual({
      vendor: 'cloudflare',
      reason: 'cloudflare_challenge',
    });
    expect(detectDisguisedBlockPage(cloudflare, 'html')).toEqual({
      vendor: 'cloudflare',
      reason: 'cloudflare_challenge',
    });

    const akamai = bytes(
      '<html><head><title>Access Denied</title></head><body><h1>Access Denied</h1><p>Reference #18.deadbeef.1700000000</p></body></html>',
    );
    expect(detectDisguisedBlockPage(akamai, 'xlsx')).toEqual({
      vendor: 'akamai',
      reason: 'akamai_access_denied',
    });

    const incapsula = bytes(
      '<html><body><iframe src="/_Incapsula_Resource?SWKMTFSR=1"></iframe></body></html>',
    );
    expect(detectDisguisedBlockPage(incapsula, 'csv')).toEqual({
      vendor: 'incapsula',
      reason: 'incapsula_interstitial',
    });

    const datadome = bytes(
      '<!DOCTYPE html><html><head><script src="https://geo.captcha-delivery.com/captcha/?initialCid=abc"></script></head><body>DataDome captcha</body></html>',
    );
    expect(detectDisguisedBlockPage(datadome, 'json')).toEqual({
      vendor: 'datadome',
      reason: 'datadome_captcha',
    });

    const perimeterx = bytes(
      '<!DOCTYPE html><html><body><div id="px-captcha">Access to this page has been denied</div></body></html>',
    );
    expect(detectDisguisedBlockPage(perimeterx, 'zip')).toEqual({
      vendor: 'perimeterx',
      reason: 'perimeterx_block',
    });
  });

  it('flags generic HTML pages or missing magic bytes returned when binary, JSON, or CSV was expected', () => {
    const htmlError = bytes('<!DOCTYPE html><html><body><h1>Maintenance</h1></body></html>');
    expect(detectDisguisedBlockPage(htmlError, 'pdf')).toEqual({
      vendor: 'html_mismatch',
      reason: 'html_returned_for_pdf',
    });
    expect(detectDisguisedBlockPage(htmlError, 'zip')).toEqual({
      vendor: 'html_mismatch',
      reason: 'html_returned_for_zip',
    });
    expect(detectDisguisedBlockPage(htmlError, 'xlsx')).toEqual({
      vendor: 'html_mismatch',
      reason: 'html_returned_for_xlsx',
    });
    expect(detectDisguisedBlockPage(htmlError, 'json')).toEqual({
      vendor: 'html_mismatch',
      reason: 'html_returned_for_json',
    });
    expect(detectDisguisedBlockPage(htmlError, 'csv')).toEqual({
      vendor: 'html_mismatch',
      reason: 'html_returned_for_csv',
    });
    // Plain normal HTML is accepted when HTML is expected.
    expect(detectDisguisedBlockPage(htmlError, 'html')).toBeNull();

    // Non-HTML bytes missing PDF or ZIP magic bytes are caught as magic_mismatch.
    expect(detectDisguisedBlockPage(bytes('plain text error'), 'pdf')).toEqual({
      vendor: 'magic_mismatch',
      reason: 'missing_pdf_magic',
    });
    expect(detectDisguisedBlockPage(bytes('plain text error'), 'xlsx')).toEqual({
      vendor: 'magic_mismatch',
      reason: 'missing_zip_magic',
    });
  });

  it('detects visible-text bot-check interstitials and Turnstile/hCaptcha/reCAPTCHA/AWS WAF/Sucuri shells on HTTP 200 HTML', () => {
    const verifyHuman = bytes(
      '<!DOCTYPE html><html><head><title>Verification</title></head><body><h1>Verify you are human</h1><p>Please check the box below to continue.</p></body></html>',
    );
    expect(detectDisguisedBlockPage(verifyHuman, 'html')).toEqual({
      vendor: 'client_challenge',
      reason: 'verify_human_interstitial',
    });

    const checkingBrowser = bytes(
      '<!DOCTYPE html><html><body><p>Checking your browser before accessing the site.</p></body></html>',
    );
    expect(detectDisguisedBlockPage(checkingBrowser, 'html')).toEqual({
      vendor: 'cloudflare',
      reason: 'checking_browser_interstitial',
    });

    const securityCheck = bytes(
      '<!DOCTYPE html><html><body><p>Please complete the security check to proceed.</p></body></html>',
    );
    expect(detectDisguisedBlockPage(securityCheck, 'html')).toEqual({
      vendor: 'client_challenge',
      reason: 'security_check_interstitial',
    });

    const turnstile = bytes(
      '<!DOCTYPE html><html><head><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></head><body><div class="cf-turnstile"></div></body></html>',
    );
    expect(detectDisguisedBlockPage(turnstile, 'html')).toEqual({
      vendor: 'cloudflare',
      reason: 'cloudflare_turnstile',
    });

    const hcaptcha = bytes(
      '<!DOCTYPE html><html><head><script src="https://js.hcaptcha.com/1/api.js"></script></head><body><div class="h-captcha"></div></body></html>',
    );
    expect(detectDisguisedBlockPage(hcaptcha, 'html')).toEqual({
      vendor: 'client_challenge',
      reason: 'hcaptcha_challenge',
    });

    const recaptchaShell = bytes(
      '<!DOCTYPE html><html><head><script src="https://www.google.com/recaptcha/api.js"></script></head><body><div class="g-recaptcha"></div></body></html>',
    );
    expect(detectDisguisedBlockPage(recaptchaShell, 'html')).toEqual({
      vendor: 'client_challenge',
      reason: 'recaptcha_challenge',
    });

    const awsWaf = bytes(
      '<!DOCTYPE html><html><head><script src="https://edge.sdk.awswaf.com/challenge.js"></script></head><body><noscript>Enable JavaScript</noscript></body></html>',
    );
    expect(detectDisguisedBlockPage(awsWaf, 'html')).toEqual({
      vendor: 'client_challenge',
      reason: 'aws_waf_challenge',
    });

    const sucuri = bytes(
      '<!DOCTYPE html><html><head><title>Access Denied - Sucuri Website Firewall</title></head><body><p>Questions? Contact support@example.test</p></body></html>',
    );
    expect(detectDisguisedBlockPage(sucuri, 'html')).toEqual({
      vendor: 'client_challenge',
      reason: 'sucuri_challenge',
    });

    // Real government page with >= 80 visible words and a contact-form reCAPTCHA is NOT flagged.
    const realProse = Array.from({ length: 100 }, (_, i) => `councilmember${String(i)}`).join(' ');
    const realPageWithContactCaptcha = bytes(
      `<!DOCTYPE html><html><head><script src="https://www.google.com/recaptcha/api.js"></script></head><body><main><h1>City Council</h1><p>${realProse}</p><form><div class="g-recaptcha"></div></form></main></body></html>`,
    );
    expect(detectDisguisedBlockPage(realPageWithContactCaptcha, 'html')).toBeNull();
  });
});

describe('isAcceptedCheckPage', () => {
  const page =
    '<html><head><meta http-equiv="refresh" content="0;/check/?r=%2Flist%2F"></head></html>';
  it('is true only for a short HTML page under HTTP 202', () => {
    expect(isAcceptedCheckPage(202, Buffer.from(page))).toBe(true);
    expect(isAcceptedCheckPage(200, Buffer.from(page))).toBe(false);
    expect(isAcceptedCheckPage(202, Buffer.from('{"status":"queued"}'))).toBe(false);
    expect(isAcceptedCheckPage(202, Buffer.from('%PDF-1.7'))).toBe(false);
    expect(isAcceptedCheckPage(202, Buffer.from(page + ' '.repeat(1024)))).toBe(false);
  });
});
