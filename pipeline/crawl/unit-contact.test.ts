import { describe, expect, it } from 'vitest';
import { confirmPhoneContacts } from '../contacts/confirm.ts';
import { extractUnitHomePageContacts } from './unit-contact.ts';

describe('extractUnitHomePageContacts', () => {
  it('reads footer first for phone to avoid vendor numbers and extracts all contact kinds', () => {
    const html = `
      <!doctype html>
      <html>
        <head><title>City of Example, IL - Official Website</title></head>
        <body>
          <header>
            <nav>
              <a href="/police/contact">Police Contact</a>
              <a href="/contact-us">Contact Us</a>
              <a href="/departments/contact-form-long">Contact the Parks Department</a>
              <a href="https://example.legistar.com/Calendar.aspx">City Council Meetings</a>
              <a href="/agendas">Local Agendas</a>
            </nav>
          </header>
          <main>
            <p>Website designed by CivicPlus Support: (888) 228-2233</p>
            <p>Utility billing questions: <a href="mailto:billing@cityofexample.gov">billing@cityofexample.gov</a></p>
            <p>Police tips: <a href="mailto:police@cityofexample.gov">police@cityofexample.gov</a></p>
            <p>Webmaster: <a href="mailto:webmaster@cityofexample.gov">webmaster@cityofexample.gov</a></p>
            <p>Mayor personal: <a href="mailto:mayor.example@gmail.com">mayor.example@gmail.com</a></p>
            <p>Public library hours: Mon - Sat 9:00 AM - 7:00 PM</p>
            <a href="https://www.facebook.com/sharer/sharer.php?u=https://cityofexample.gov">Share</a>
          </main>
          <footer>
            <p>City Hall Fax: (217) 555-9999</p>
            <p>Main Office: <a href="tel:+12175552400">(217) 555-2400</a></p>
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
      checkedAt: '2026-12-24',
    });

    expect(result.hijacked).toBe(false);
    expect(result.namesUnit).toBe(true);
    expect(result.phone).toBe('(217) 555-2400');
    expect(result.phoneSource).toBe('footer');
    expect(result.contactPageUrl).toBe('https://www.cityofexample.gov/contact-us');
    expect(result.meetingsUrl).toBe('https://example.legistar.com/Calendar.aspx');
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
      'social_account',
    ]);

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
          label: 'state filing contact',
          source_tier: 'state_register',
        },
      ]);
      expect(confirmed.contacts[0]?.confirmation).toBe('confirmed');
      expect(confirmed.contacts[0]?.label).toBe('office phone');
    }
  });

  it('rejects mailboxes on foreign domains, free-mail domains, and police/utility/webmaster locals', () => {
    const html = `
      <html>
        <head><title>Town of Oakridge</title></head>
        <body>
          <a href="mailto:clerk@gmail.com">Gmail Clerk</a>
          <a href="mailto:info@contractor-vendor.com">Vendor Info</a>
          <a href="mailto:police@oakridge.gov">Police</a>
          <a href="mailto:utilities@oakridge.gov">Utilities</a>
          <a href="mailto:webmaster@oakridge.gov">Webmaster</a>
          <a href="/meetings-and-minutes">Meetings &amp; Minutes</a>
        </body>
      </html>
    `;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://oakridge.gov/',
      ownerKey: 'census:200001',
      unitName: 'TOWN OF OAKRIDGE',
      checkedAt: '2026-12-24',
    });

    expect(result.officeMailbox).toBeNull();
    expect(result.meetingsUrl).toBe('https://oakridge.gov/meetings-and-minutes');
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

  it('normalises Facebook profile.php URLs and skips plugin/share links', () => {
    const html = `
      <html>
        <head><title>County of Lincoln</title></head>
        <body>
          <a href="https://www.facebook.com/plugins/like.php">Like</a>
          <a href="https://m.facebook.com/profile.php?id=100064829104512&amp;ref=page">Official Page</a>
        </body>
      </html>
    `;

    const result = extractUnitHomePageContacts({
      html,
      pageUrl: 'https://lincolncounty.gov/',
      ownerKey: 'census:500001',
      unitName: 'COUNTY OF LINCOLN',
      checkedAt: '2026-12-24',
    });

    expect(result.facebookUrl).toBe('https://www.facebook.com/profile.php?id=100064829104512');
  });
});
