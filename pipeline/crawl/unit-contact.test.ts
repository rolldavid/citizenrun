import { createHash } from 'node:crypto';
import { contactPlaceKeys, contactPointSet } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { confirmPhoneContacts } from '../contacts/confirm.ts';
import { writePageIndex } from '../crawlers/page-index.ts';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  extractStateUnitHomePageContacts,
  extractUnitHomePageContacts,
  loadStoredUnitHomePages,
} from './unit-contact.ts';

describe('extractUnitHomePageContacts (rev-35 collector rules)', () => {
  it('reads footer first, strips nav menus, rejects vendor meeting links, and extracts valid contact points passing contactPointSet', () => {
    const html = `
      <!doctype html>
      <html>
        <head><title>City of Example, IL - Official Website</title></head>
        <body>
          <header>
            <nav>
              <a href="/">Home</a>
              <a href="/police/contact">Police Contact</a>
              <a href="/contact-us">Contact Us</a>
              <a href="/contact?tab=form">Contact Form With Query</a>
              <a href="/departments/contact-form-long">Contact the Parks Department</a>
              <a href="https://example.legistar.com/Calendar.aspx">City Council Meetings</a>
              <a href="https://us02web.zoom.us/j/123456789">Join Zoom Meeting</a>
              <a href="https://maps.google.com/?q=City+Hall">Map</a>
              <a href="https://forms.gle/abc123">Online Form</a>
              <a href="/agendas">Local Agendas</a>
            </nav>
          </header>
          <main>
            <p>Website designed by CivicPlus Support: (888) 228-2233</p>
            <p>Utility billing questions: <a href="mailto:billing@cityofexample.gov">billing@cityofexample.gov</a></p>
            <p>Police tips: <a href="mailto:police@cityofexample.gov">police@cityofexample.gov</a></p>
            <p>Webmaster: <a href="mailto:webmaster@cityofexample.gov">webmaster@cityofexample.gov</a></p>
            <p>Numbered role: <a href="mailto:clerk2@cityofexample.gov">clerk2@cityofexample.gov</a></p>
            <p>Personal staff email: <a href="mailto:jdoe@cityofexample.gov">jdoe@cityofexample.gov</a></p>
            <p>Mayor personal: <a href="mailto:mayor.example@gmail.com">mayor.example@gmail.com</a></p>
            <p>Public library hours: Mon - Sat 9:00 AM - 7:00 PM</p>
            <a href="https://www.facebook.com/sharer/sharer.php?u=https://cityofexample.gov">Share</a>
          </main>
          <footer>
            <p>City Hall Fax: (217) 555-9999</p>
            <p>Main Office: <a href="tel:+12175552400">(217) 555-2400</a></p>
            <p>City Hall<br />14 Elm Street, Example, IL 62701</p>
            <p>Office Hours: Monday - Friday 8:00 AM - 5:00 PM</p>
            <p>Email: <a href="mailto:clerk@cityofexample.gov?subject=Inquiry">City Clerk</a></p>
            <a href="https://www.facebook.com/CityOfExampleIL/">Follow us on Facebook</a>
          </footer>
        </body>
      </html>
    `;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://www.cityofexample.gov/',
      ownerKey: 'census:170001',
      unitName: 'CITY OF EXAMPLE',
      unitState: 'IL',
      checkedAt: '2026-12-24',
    });

    expect(result.hijacked).toBe(false);
    expect(result.namesUnit).toBe(true);
    expect(result.phone).toBe('(217) 555-2400');
    expect(result.phoneSource).toBe('footer');
    expect(result.postalAddress).toBe('14 Elm Street, Example, IL 62701');
    expect(result.contactPageUrl).toBe('https://www.cityofexample.gov/contact-us');
    // Rule 11: vendor meeting links (Legistar, Zoom) are refused; own-site /agendas is kept.
    expect(result.meetingsUrl).toBe('https://www.cityofexample.gov/agendas');
    expect(result.facebookUrl).toBe('https://www.facebook.com/CityOfExampleIL');
    expect(result.officeMailbox).toBe('clerk@cityofexample.gov');
    expect(result.officeHours).toBe('Monday - Friday 8:00 AM - 5:00 PM');

    const kinds = result.contactPoints.map((c) => c.kind).sort();
    expect(kinds).toEqual([
      'contact_page',
      'hours',
      'meeting_link',
      'office_mailbox',
      'phone',
      'postal_address',
      'social_account',
    ]);

    // Every emitted contact point must pass @citizenrun/shared's contactPointSet with zero refusals.
    const set = contactPointSet<number>({
      today: '2026-12-25',
      places: new Set(contactPlaceKeys('City of Example', 'IL')),
    });
    result.contactPoints.forEach((point, idx) => {
      set.add(idx, point, {
        key: 'census:170001',
        name: 'City of Example',
        kind: 'city',
        state: 'IL',
        website: 'https://www.cityofexample.gov/',
        countyWebsite: null,
        people: [],
      });
    });
    expect(set.problems()).toEqual([]);
    expect(set.points()).toHaveLength(result.contactPoints.length);

    // Confirming the footer phone with a second independent source marks it confirmed.
    expect(result.phoneObservation).not.toBeNull();
    if (result.phoneObservation !== null) {
      const confirmed = confirmPhoneContacts([
        result.phoneObservation,
        {
          owner_kind: 'unit',
          owner_key: 'census:170001',
          raw_phone: '2175552400',
          source_id: 'il-comptroller',
          source_url: 'https://illinoiscomptroller.gov/',
          quote: 'City of Example: 217-555-2400',
          checked_at: '2026-12-20',
          label: 'main office',
          source_tier: 'state_register',
        },
      ]);
      expect(confirmed.contacts[0]?.confirmation).toBe('confirmed');
      expect(confirmed.contacts[0]?.label).toBe('office phone');
    }
  });

  it('produces whole-word quotes without 20-char word splitting and isolates single-number clauses', () => {
    const html = `
      <html>
        <head><title>Town of Fixture</title></head>
        <body>
          <nav><a href="/">Home</a> | <a href="/about">About</a></nav>
          <footer>
            <p>Municipal Administration Switchboard: (336) 555-2368 | Water Department: (336) 555-2399</p>
          </footer>
        </body>
      </html>
    `;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://www.fixturetown.gov/',
      ownerKey: 'census:370100',
      unitName: 'Town of Fixture',
      unitState: 'NC',
      checkedAt: '2026-12-24',
    });

    expect(result.phone).toBe('(336) 555-2368');
    const phonePoint = result.contactPoints.find((c) => c.kind === 'phone');
    expect(phonePoint?.quote).toBe('Municipal Administration Switchboard: (336) 555-2368');
    // Whole words intact — never cut mid-word and never includes nav "Home".
    expect(phonePoint?.quote).not.toMatch(/Home/i);
    expect(phonePoint?.quote).not.toContain('2399');
  });

  it('rejects private/joined words (Home336-555-2368), campaign lines, listed people, and withheld judicial/prosecutor roles', () => {
    const html = `
      <html>
        <head><title>Town of Fixture</title></head>
        <body>
          <footer>
            <p>Home336-555-2001</p>
            <p>After hours emergency contact: (336) 555-2002</p>
            <p>Committee to Elect Mayor: (336) 555-2003</p>
            <p>Mayor Marina Wells: (336) 555-2004</p>
            <p>District Attorney Office: (336) 555-2005</p>
            <p>Public Defender: (336) 555-2006</p>
            <p>Municipal Judge Chambers: (336) 555-2007</p>
            <p>Town Hall Main Office: (336) 555-2400</p>
          </footer>
        </body>
      </html>
    `;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://www.fixturetown.gov/',
      ownerKey: 'census:370100',
      unitName: 'Town of Fixture',
      unitState: 'NC',
      people: ['Marina Wells'],
      checkedAt: '2026-12-24',
    });

    expect(result.phone).toBe('(336) 555-2400');
  });

  it('rejects mailboxes on foreign domains, free-mail domains, numbered roles, person names, and side departments', () => {
    const html = `
      <html>
        <head><title>Town of Oakridge</title></head>
        <body>
          <a href="mailto:clerk@gmail.com">Gmail Clerk</a>
          <a href="mailto:info@contractor-vendor.com">Vendor Info</a>
          <a href="mailto:clerk2@oakridge.gov">Second Clerk</a>
          <a href="mailto:jsmith@oakridge.gov">John Smith</a>
          <a href="mailto:police@oakridge.gov">Police</a>
          <a href="mailto:utilities@oakridge.gov">Utilities</a>
          <a href="mailto:webmaster@oakridge.gov">Webmaster</a>
          <a href="/meetings-and-minutes">Meetings &amp; Minutes</a>
          <a href="https://granicus.com/oakridge">Granicus Video</a>
        </body>
      </html>
    `;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://oakridge.gov/',
      ownerKey: 'census:200001',
      unitName: 'TOWN OF OAKRIDGE',
      unitState: 'NC',
      checkedAt: '2026-12-24',
    });

    expect(result.officeMailbox).toBeNull();
    expect(result.meetingsUrl).toBe('https://oakridge.gov/meetings-and-minutes');
  });

  it('requires a public building directly before a street with comma or newline, rejecting colon separators while accepting PO boxes', () => {
    const colonOnlyHtml = `
      <html>
        <head><title>Town of Fixture</title></head>
        <body>
          <footer>
            <p>Town Hall: 14 Elm Street, Fixture, NC 27000</p>
            <p>Mailing address: PO Box 88, Fixture, NC 27000</p>
          </footer>
        </body>
      </html>
    `;
    const poResult = extractUnitHomePageContacts({
      html: colonOnlyHtml,
      pageUrl: 'https://www.fixturetown.gov/',
      ownerKey: 'census:370100',
      unitName: 'Town of Fixture',
      unitState: 'NC',
      checkedAt: '2026-12-24',
    });
    expect(poResult.postalAddress).toBe('PO Box 88, Fixture, NC 27000');

    const badStreetOnlyHtml = `
      <html>
        <head><title>Town of Fixture</title></head>
        <body>
          <footer><p>Town Hall: 14 Elm Street, Fixture, NC 27000</p></footer>
        </body>
      </html>
    `;
    const noBuildingResult = extractUnitHomePageContacts({
      html: badStreetOnlyHtml,
      pageUrl: 'https://www.fixturetown.gov/',
      ownerKey: 'census:370100',
      unitName: 'Town of Fixture',
      unitState: 'NC',
      checkedAt: '2026-12-24',
    });
    expect(noBuildingResult.postalAddress).toBeNull();
  });

  it('falls back to body phone when footer has no phone, while skipping vendor and fax numbers', () => {
    const html = `
      <html>
        <head><title>Village of Pinehurst</title></head>
        <body>
          <p>Emergency: call 911</p>
          <p>Fax: (919) 555-1100</p>
          <p>Powered by Revize: (248) 269-9263</p>
          <p>Village Hall Phone: (919) 555-4321</p>
          <footer><p>&copy; 2026 Village of Pinehurst</p></footer>
        </body>
      </html>
    `;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://pinehurst.example.gov/',
      ownerKey: 'census:300001',
      unitName: 'VILLAGE OF PINEHURST',
      unitState: 'NC',
      checkedAt: '2026-12-24',
    });

    expect(result.phone).toBe('(919) 555-4321');
    expect(result.phoneSource).toBe('body');
  });

  it('returns no contacts when the page is hijacked or parked', () => {
    const html = `
      <html>
        <head><title>Best Online Casino Slot Gacor 2026</title></head>
        <body>
          <p>Play slot gacor and togel now!</p>
          <footer><p>Call (555) 234-5678</p><a href="mailto:info@oldtown.gov">info@oldtown.gov</a></footer>
        </body>
      </html>
    `;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://oldtown.gov/',
      ownerKey: 'census:400001',
      unitName: 'TOWN OF OLDTOWN',
      checkedAt: '2026-12-24',
    });

    expect(result.hijacked).toBe(true);
    expect(result.contactPoints).toEqual([]);
    expect(result.phone).toBeNull();
    expect(result.officeMailbox).toBeNull();
  });

  it('accepts only social accounts carrying the unit name in the handle and rejects profile.php, unrelated handles, and Nextdoor', () => {
    const html = `
      <html>
        <head><title>County of Lincoln</title></head>
        <body>
          <a href="https://www.facebook.com/plugins/like.php">Like</a>
          <a href="https://m.facebook.com/profile.php?id=100064829104512&amp;ref=page">Numeric Profile</a>
          <a href="https://www.facebook.com/SomeResidentsGroup/">Residents Group</a>
          <a href="https://nextdoor.com/agency/lincoln-county">Nextdoor</a>
          <a href="https://twitter.com/LincolnCountyNC?lang=en">Twitter</a>
          <a href="https://www.facebook.com/LincolnCountyNC/">Official Facebook</a>
        </body>
      </html>
    `;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://lincolncounty.gov/',
      ownerKey: 'census:500001',
      unitName: 'COUNTY OF LINCOLN',
      unitState: 'NC',
      checkedAt: '2026-12-24',
    });

    expect(result.facebookUrl).toBe('https://www.facebook.com/LincolnCountyNC');
    expect(result.socialLinks).toEqual({
      facebook: 'https://www.facebook.com/LincolnCountyNC',
      x: 'https://x.com/LincolnCountyNC',
    });
  });

  it('loads stored home pages with zero HTTP requests largest places first and prioritizes dedicated agenda links', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'unit-contact-test',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-29T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });

    const smallHtml = `<!doctype html><html><head><title>Town of Smallville</title></head><body>
      <a href="/contact">Contact Us</a>
      <a href="/meetings">Meetings</a>
      <a href="/agendas">Council Agendas</a>
      <footer><p>Town Hall Main Office: (540) 555-2200</p></footer>
    </body></html>`;
    const bigHtml = `<!doctype html><html><head><title>City of Bigtown</title></head><body>
      <a href="/contact-us">Contact Us</a>
      <a href="/agendas-and-minutes">Agendas and Minutes</a>
      <footer>
        <p>Mayor Morgan Rivera: (540) 555-2999</p>
        <p>City Hall Main Office: (540) 555-2300</p>
        <p>City Hall<br />123 Main St, Bigtown, VA 22001</p>
      </footer>
    </body></html>`;

    const smallBytes = Buffer.from(smallHtml, 'utf8');
    const bigBytes = Buffer.from(bigHtml, 'utf8');
    const smallSha = createHash('sha256').update(smallBytes).digest('hex');
    const bigSha = createHash('sha256').update(bigBytes).digest('hex');

    await bucket.putBytes(bucketKeys.rawCache(smallSha, 'html'), smallBytes, 'text/html');
    await bucket.putBytes(bucketKeys.rawCache(bigSha, 'html'), bigBytes, 'text/html');
    await writePageIndex(bucket, 'VA', [
      {
        url: 'https://smallville.example.invalid/',
        host: 'smallville.example.invalid',
        jurisdiction_key: 'census:510001',
        kind: 'html',
        status: 200,
        etag: null,
        last_modified: null,
        raw_sha256: smallSha,
        text_sha256: null,
        fetched_at: '2026-12-28T10:00:00.000Z',
        checked_at: '2026-12-28T10:00:00.000Z',
        selected: true,
        reason: 'unit_home_validated',
      },
      {
        url: 'https://bigtown.example.invalid/',
        host: 'bigtown.example.invalid',
        jurisdiction_key: 'census:510002',
        kind: 'html',
        status: 200,
        etag: null,
        last_modified: null,
        raw_sha256: bigSha,
        text_sha256: null,
        fetched_at: '2026-12-28T10:00:00.000Z',
        checked_at: '2026-12-28T10:00:00.000Z',
        selected: true,
        reason: 'unit_home_validated',
      },
    ]);

    const stored = await loadStoredUnitHomePages(ctx, 'VA', [
      {
        source_key: 'census:510001',
        name: 'Smallville town',
        state: 'VA',
        kind: 'city',
        website: 'https://smallville.example.invalid/',
        population: 1_200,
        census_active: true,
      },
      {
        source_key: 'census:510002',
        name: 'Bigtown city',
        state: 'VA',
        kind: 'city',
        website: 'https://bigtown.example.invalid/',
        population: 250_000,
        census_active: true,
      },
    ]);

    expect(stored.map((item) => item.jurisdiction.source_key)).toEqual([
      'census:510002',
      'census:510001',
    ]);

    const batch = extractStateUnitHomePageContacts({
      pages: stored,
      peopleByUnit: new Map([['census:510002', ['Morgan Rivera']]]),
    });
    expect(batch.scanned).toBe(2);
    expect(batch.hijacked).toBe(0);
    // Dedicated /agendas link is chosen over /meetings for Smallville.
    expect(
      batch.contactPoints.find(
        (point) => point.owner_key === 'census:510001' && point.kind === 'meeting_link',
      )?.value,
    ).toBe('https://smallville.example.invalid/agendas');
    // Listed person's phone is never emitted; City Hall main phone is kept.
    expect(
      batch.contactPoints.find(
        (point) => point.owner_key === 'census:510002' && point.kind === 'phone',
      )?.value,
    ).toBe('(540) 555-2300');
  });

  it('terminates on lines with multiple unlabeled non-fax phone numbers without re-matching', () => {
    const html = `<!doctype html><html><head><title>City of Oakridge, VA - Official Website</title></head><body><footer>
      <p>Phone: (540) 555-2300 / (540) 555-2301</p>
      <p>City Hall Main Office: (540) 555-2400</p>
    </footer></body></html>`;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://oakridge.example.invalid/',
      ownerKey: 'census:510003',
      unitName: 'Oakridge city',
      unitState: 'VA',
      checkedAt: '2027-01-02',
    });

    expect(result.phone).toBe('(540) 555-2400');

    const unlabeledOnly = extractUnitHomePageContacts({
      html: `<!doctype html><html><head><title>City of Oakridge, VA - Official Website</title></head><body><footer><p>Phone: (540) 555-2300 / (540) 555-2301</p></footer></body></html>`,
      pageUrl: 'https://oakridge.example.invalid/',
      ownerKey: 'census:510003',
      unitName: 'Oakridge city',
      unitState: 'VA',
      checkedAt: '2027-01-02',
    });
    expect(unlabeledOnly.phone).toBeNull();
  });
});
