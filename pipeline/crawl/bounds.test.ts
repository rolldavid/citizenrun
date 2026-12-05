import { describe, expect, it } from 'vitest';
import { inBounds, isSignInHost, isSignInUrl, siteBounds, withHost } from './bounds.ts';

describe('isSignInHost', () => {
  it('names the sign-in, account and password hosts discovery reached', () => {
    for (const host of [
      'cpauthentication.civicplus.com',
      'login.microsoftonline.com',
      'accounts.google.com',
      'login.aol.com',
      'login.frontlineeducation.com',
      'login.myschoolbucks.com',
      'myaccount.apexnc.org',
      'myaccount.concordnc.gov',
      'password.lexcs.org',
      'sso.county-x.example.gov',
      'secure.login.gov',
      'tenant.okta.com',
    ]) {
      expect(isSignInHost(host), host).toBe(true);
    }
  });

  it('leaves an ordinary government host alone', () => {
    for (const host of [
      'www.wake.gov',
      'www.ncleg.gov',
      'thenovaauthority.org',
      'accounting.county-x.example.gov',
      'www.co.ada.id.us',
      'www.statelogin.example.gov',
      'www.authority.example.gov',
    ]) {
      expect(isSignInHost(host), host).toBe(false);
    }
  });
});

describe('isSignInUrl', () => {
  it('refuses sign-in, account and password paths on any host', () => {
    for (const url of [
      'https://www.town.example.gov/MyAccount',
      'https://www.town.example.gov/Account/Login.aspx',
      'https://www.town.example.gov/user/login?destination=/',
      'https://www.town.example.gov/wp-login.php',
      'https://www.town.example.gov/wp-admin/',
      'https://www.town.example.gov/forgot-password',
      'https://www.town.example.gov/Admin',
      'https://www.town.example.gov/sign-in',
      'https://www.town.example.gov/oauth2/authorize',
    ]) {
      expect(isSignInUrl(url), url).toBe(true);
    }
  });

  it('keeps pages whose names only resemble one', () => {
    for (const url of [
      'https://www.town.example.gov/elections/register-to-vote',
      'https://www.town.example.gov/departments/accounting',
      'https://www.town.example.gov/government/administration',
      'https://www.town.example.gov/candidate-filing',
      'https://www.town.example.gov/minutes/2026',
    ]) {
      expect(isSignInUrl(url), url).toBe(false);
    }
  });
});

describe('inBounds', () => {
  const bounds = siteBounds({
    host: 'www.town.example.gov',
    pages: [
      { url: 'https://www.town.example.gov/' },
      { url: 'https://docs.vendor.example.com/town/notices' },
    ],
    template_pages: [{ url: 'https://www.legislature.example.org/statutes/1' }],
  });

  it('holds the site host, its registrable domain and the hosts the inventory lists', () => {
    expect(inBounds('https://www.town.example.gov/clerk', bounds)).toBe(true);
    expect(inBounds('https://services.town.example.gov/clerk', bounds)).toBe(true);
    expect(inBounds('https://docs.vendor.example.com/town/agenda', bounds)).toBe(true);
    expect(inBounds('https://www.legislature.example.org/statutes/2', bounds)).toBe(true);
  });

  it('leaves out other hosts, other names on a listed host’s domain and sign-in pages', () => {
    expect(inBounds('https://www.facebook.com/town', bounds)).toBe(false);
    expect(inBounds('https://other.vendor.example.com/', bounds)).toBe(false);
    expect(inBounds('https://login.town.example.gov/', bounds)).toBe(false);
    expect(inBounds('https://www.town.example.gov/MyAccount', bounds)).toBe(false);
    expect(inBounds('not a url', bounds)).toBe(false);
  });

  it('adds the host a home page answered from', () => {
    const moved = withHost(bounds, 'www.town-new.example.org');
    expect(inBounds('https://www.town-new.example.org/clerk', moved)).toBe(true);
    expect(inBounds('https://other.town-new.example.org/clerk', moved)).toBe(false);
  });
});
