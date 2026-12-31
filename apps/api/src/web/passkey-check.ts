// A page to try a browser and a password manager by hand: does a passkey give its secret (WebAuthn
// prf), when, and is it the same each time. Production does not have it, nothing links to it, and its
// policy lets it send nothing. Its words are for whoever builds the product, so no catalog holds them.
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Handler } from 'hono';
import { compress } from 'hono/compress';
import { DOCUMENT_PAGE_CSS, brandVariant, variantForAppEnv } from '@citizenrun/shared';
import { sha256Source } from '../config/csp.ts';
import type { Deps } from '../deps.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv } from '../router.ts';
import { brandHeader } from './brand-header.ts';
import { escapeHtml } from './escape.ts';

export const PASSKEY_CHECK_PATH = '/passkey-check';

/** The first bytes of the user handle of every passkey this page makes: no account has such a one. */
export const PASSKEY_CHECK_HANDLE = 'passkey-check:';

/**
 * The page's script. The secret stays in one function, which makes a short code of it and wipes it;
 * only the code is shown and kept, in this browser. The salt is the page's own, so the secret is none
 * that any other part of the product could ever ask for.
 */
export const PASSKEY_CHECK_JS = String.raw`(function () {
  'use strict';
  var KEY = 'passkey-check';
  var FRESH = 'passkey-check-fresh';
  var HANDLE = '${PASSKEY_CHECK_HANDLE}';
  var SALT = new TextEncoder().encode('passkey-check salt, version 1');
  var MANAGERS = {
    'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'Apple Passwords',
    'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'Apple Passwords (managed)',
    'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
    'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome on this Mac',
    'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
    '50726f74-6f6e-5061-7373-50726f746f6e': 'Proton Pass',
    'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
    '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
    'b84e4048-15dc-4dd0-8640-f4f60813c8af': 'NordPass',
    '0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6': 'Keeper',
    '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
    '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
    '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
    '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello'
  };
  var ALGORITHMS = { '-7': 'ES256', '-257': 'RS256' };
  var byId = function (id) { return document.getElementById(id); };
  var browser = '';

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }
  function write(state) {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { say('This browser keeps nothing, so the fresh page cannot compare.'); }
  }
  function say(text) { byId('status').textContent = text; }

  // The one place that holds the secret: eight signs of a hash of it come out, then it is wiped.
  async function codeOf(credential) {
    var results = (credential.getClientExtensionResults().prf || {}).results;
    if (!results || !results.first) { return null; }
    var secret = new Uint8Array(results.first instanceof ArrayBuffer ? results.first : results.first.buffer.slice(results.first.byteOffset, results.first.byteOffset + results.first.byteLength));
    var label = new TextEncoder().encode('passkey-check code');
    var input = new Uint8Array(label.length + secret.length);
    input.set(label);
    input.set(secret, label.length);
    var hash = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
    secret.fill(0);
    input.fill(0);
    var text = '';
    for (var i = 0; i < 4; i += 1) { text += hash[i].toString(16).padStart(2, '0'); }
    return (text.slice(0, 4) + ' ' + text.slice(4)).toUpperCase();
  }

  function flagsOf(buffer) {
    if (!buffer || buffer.byteLength < 33) { return {}; }
    var bytes = new Uint8Array(buffer);
    var flags = bytes[32];
    var out = { verified: (flags & 4) !== 0, canSync: (flags & 8) !== 0, synced: (flags & 16) !== 0 };
    if ((flags & 64) !== 0 && bytes.length >= 53) {
      var hex = Array.from(bytes.slice(37, 53), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      out.manager = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    }
    return out;
  }

  function reason(error) {
    if (error && error.name === 'NotAllowedError') { return 'closed, refused or too late (NotAllowedError)'; }
    return error && error.name ? error.name : 'an unknown reason';
  }

  async function make() {
    var handle = new Uint8Array(HANDLE.length + 16);
    handle.set(new TextEncoder().encode(HANDLE));
    handle.set(crypto.getRandomValues(new Uint8Array(16)), HANDLE.length);
    var name = 'TEST ' + new Date().toLocaleString('en-US');
    say('Waiting for the browser.');
    var credential;
    try {
      credential = await navigator.credentials.create({
        publicKey: {
          rp: { id: location.hostname, name: 'Passkey test' },
          user: { id: handle, name: name, displayName: name },
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'preferred' },
          extensions: { credProps: true, prf: { eval: { first: SALT } } }
        }
      });
    } catch (error) {
      say('No passkey was made: ' + reason(error) + '.');
      return;
    }
    var response = credential.response;
    var results = credential.getClientExtensionResults();
    var state = {
      browser: browser,
      id: credential.id,
      ids: (read().ids || []).concat(credential.id),
      made: {
        code: await codeOf(credential),
        can: results.prf ? results.prf.enabled === true : null,
        findable: results.credProps && typeof results.credProps.rk === 'boolean' ? results.credProps.rk : null,
        algorithm: response.getPublicKeyAlgorithm ? response.getPublicKeyAlgorithm() : null,
        flags: flagsOf(response.getAuthenticatorData ? response.getAuthenticatorData() : null)
      }
    };
    write(state);
    sessionStorage.removeItem(FRESH);
    say('A passkey was made. Go on with step 2.');
    show();
  }

  async function ask(step) {
    say('Waiting for the browser.');
    var credential;
    try {
      // As at signing in: no passkey is named, so the browser has to find it.
      credential = await navigator.credentials.get({
        publicKey: {
          rpId: location.hostname,
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          userVerification: 'preferred',
          extensions: { prf: { eval: { first: SALT } } }
        }
      });
    } catch (error) {
      say('No passkey answered: ' + reason(error) + '.');
      return;
    }
    var state = read();
    var handle = credential.response.userHandle ? new TextDecoder().decode(credential.response.userHandle) : '';
    state.browser = browser;
    state[step] = {
      code: await codeOf(credential),
      sameKey: state.id === undefined ? null : state.id === credential.id,
      test: handle.indexOf(HANDLE) === 0,
      flags: flagsOf(credential.response.authenticatorData)
    };
    write(state);
    say(step === 'asked' ? 'It answered. Go on with step 3.' : 'It answered. All is measured.');
    show();
  }

  function yes(value) { return value === true ? 'yes' : value === false ? 'no' : 'the browser does not say'; }

  function lines() {
    var state = read();
    var made = state.made;
    var out = [['Browser', state.browser || browser]];
    if (made) {
      var id = made.flags.manager;
      out.push(['Passkey made', 'yes']);
      out.push(['Kept by', !id || /^[0-]+$/.test(id) ? 'the browser does not say' : (MANAGERS[id] || 'unknown') + ' (' + id + ')']);
      out.push(['Algorithm', made.algorithm === null ? 'the browser does not say' : (ALGORITHMS[made.algorithm] || 'number') + ' (' + made.algorithm + ')']);
      out.push(['Can be found without a name', yes(made.findable)]);
      out.push(['Can sync to other devices', yes(made.flags.canSync)]);
      out.push(['Is backed up now', yes(made.flags.synced)]);
      out.push(['Asked for a finger, a face or a PIN', yes(made.flags.verified)]);
      out.push(['Says it can give a secret', yes(made.can)]);
      out.push(['Secret at making', made.code ? 'yes, code ' + made.code : 'no']);
    }
    var asked = state.asked;
    var fresh = state.fresh;
    [['asked', 'Secret when asked'], ['fresh', 'Secret in the fresh page']].forEach(function (each) {
      var answer = state[each[0]];
      if (!answer) { return; }
      out.push([each[1], (answer.code ? 'yes, code ' + answer.code : 'no') + (answer.sameKey === false ? ', from another passkey' : '') + (answer.test ? '' : ', not a passkey of this test')]);
      out.push(['Asked for a finger, a face or a PIN then', yes(answer.flags.verified)]);
    });
    if (made && (made.code || asked)) {
      out.push(['Touches until the secret is there', made.code ? 'one' : asked.code ? 'two' : 'it gives none']);
    }
    var codes = [made, asked, fresh].filter(function (one) { return one && one.code; }).map(function (one) { return one.code; });
    if (codes.length > 1) {
      out.push(['Same secret each time', codes.every(function (code) { return code === codes[0]; }) ? 'yes' : 'NO']);
    }
    return out;
  }

  function show() {
    var list = byId('result');
    list.textContent = '';
    lines().forEach(function (line) {
      var item = document.createElement('li');
      var name = document.createElement('strong');
      name.textContent = line[0] + ': ';
      item.append(name, line[1]);
      list.append(item);
    });
    var state = read();
    byId('fresh-go').hidden = sessionStorage.getItem(FRESH) === '1';
    byId('fresh').hidden = !byId('fresh-go').hidden;
    byId('remove').hidden = !(state.ids && state.ids.length && window.PublicKeyCredential && PublicKeyCredential.signalUnknownCredential);
  }

  async function remove() {
    var ids = read().ids || [];
    for (var i = 0; i < ids.length; i += 1) {
      try { await PublicKeyCredential.signalUnknownCredential({ rpId: location.hostname, credentialId: ids[i] }); } catch (e) { /* the manager decides */ }
    }
    localStorage.removeItem(KEY);
    sessionStorage.removeItem(FRESH);
    say('The password manager was told that the test passkeys are not needed. If one named TEST is still there, delete it by hand.');
    show();
  }

  async function nameBrowser() {
    var ua = navigator.userAgent;
    var data = navigator.userAgentData;
    if (data && data.getHighEntropyValues) {
      try {
        var more = await data.getHighEntropyValues(['fullVersionList', 'platformVersion', 'model']);
        var brand = (more.fullVersionList || []).filter(function (one) { return !/not.?a.?brand|^chromium$/i.test(one.brand); })[0] || (more.fullVersionList || [])[0];
        if (brand) { return brand.brand + ' ' + brand.version + ', ' + data.platform + ' ' + (more.platformVersion || '') + (more.model ? ', ' + more.model : ''); }
      } catch (e) { /* the text below says it */ }
    }
    var known = [['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/], ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/], ['Samsung Internet', /SamsungBrowser\/([\d.]+)/], ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/], ['Safari', /Version\/([\d.]+).*Safari/]];
    for (var i = 0; i < known.length; i += 1) {
      var found = known[i][1].exec(ua);
      if (found) { return known[i][0] + ' ' + found[1] + ', ' + ((/\(([^)]*)\)/.exec(ua) || [])[1] || ''); }
    }
    return ua;
  }

  // One question at a time: a second one would end the first.
  function press(id, act) {
    byId(id).addEventListener('click', async function () {
      var buttons = Array.from(document.querySelectorAll('button'));
      buttons.forEach(function (button) { button.disabled = true; });
      try { await act(); } catch (error) { say('That failed: ' + reason(error) + '.'); }
      buttons.forEach(function (button) { button.disabled = false; });
    });
  }

  press('make', make);
  press('ask', function () { return ask('asked'); });
  press('fresh-go', function () { sessionStorage.setItem(FRESH, '1'); location.reload(); });
  press('fresh', async function () { await ask('fresh'); sessionStorage.removeItem(FRESH); show(); });
  press('remove', remove);
  press('copy', async function () {
    await navigator.clipboard.writeText(lines().map(function (line) { return line[0] + ': ' + line[1]; }).join('\n'));
    say('Copied.');
  });
  nameBrowser().then(function (name) {
    browser = name;
    if (!window.PublicKeyCredential) { say('This browser has no passkeys.'); }
    show();
  });
})();`;

/** The page's own policy: its one style and script, its fonts, and no way to send anything. */
export const PASSKEY_CHECK_CSP = [
  "default-src 'none'",
  `script-src ${sha256Source(PASSKEY_CHECK_JS)}`,
  `style-src ${sha256Source(DOCUMENT_PAGE_CSS)}`,
  "font-src 'self'",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

function button(id: string, label: string): string {
  return `<p><button type="button" id="${id}">${escapeHtml(label)}</button></p>`;
}

export function buildPasskeyCheckPage(appName: string): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    '<title>Passkey test</title>',
    `<style>${DOCUMENT_PAGE_CSS}</style>`,
    '</head>',
    '<body>',
    brandHeader(appName),
    '<main><article>',
    '<h1>Passkey test</h1>',
    '<p>Do the three steps in every browser and with every password manager. Nothing is sent or stored on the server, and a passkey made here opens no account.</p>',
    '<h2>1. Make one</h2>',
    button('make', 'Make a passkey'),
    '<h2>2. Ask for its secret</h2>',
    '<p>On a second device, start here: pick the passkey named TEST and compare the code with the first device.</p>',
    button('ask', 'Ask for the secret'),
    '<h2>3. Ask again in a fresh page</h2>',
    button('fresh-go', 'Load the page again'),
    '<p><button type="button" id="fresh" hidden>Ask once more</button></p>',
    '<p id="status" role="status"></p>',
    '<h2>Result</h2>',
    '<p>The code is made from the secret and does not give it away. The same code means the same secret.</p>',
    '<ul id="result"></ul>',
    button('copy', 'Copy the result'),
    '<p><button type="button" id="remove" hidden>Remove the test passkeys</button></p>',
    '</article></main>',
    `<script>${PASSKEY_CHECK_JS}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function passkeyCheckHandler(deps: Deps): Handler<ApiEnv> {
  let html: string | null = null;
  return async (c, next) => {
    if (deps.env.APP_ENV === 'production') {
      // The path is one like any other that does not exist.
      await next();
      return;
    }
    html ??= buildPasskeyCheckPage(brandVariant(variantForAppEnv(deps.env.APP_ENV)).displayName);
    return c.body(html, 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': PASSKEY_CHECK_CSP,
    });
  };
}

/** Attaches the passkey test page: no session, no cookie and no database is read. */
export function registerPasskeyCheckRoute(app: OpenAPIHono<ApiEnv>, deps: Deps): void {
  app.get(
    PASSKEY_CHECK_PATH,
    limit(deps, 'web_seo'),
    compress({ encoding: 'gzip' }),
    passkeyCheckHandler(deps),
  );
}
