import { describe, expect, it } from 'vitest';
import { chamberPageFields, loadChamberPages } from './chamber-pages.ts';

describe('data/chamber-pages.yaml', () => {
  it('loads and validates the verified legislative chamber pages', async () => {
    const pages = await loadChamberPages();
    expect(pages.size).toBeGreaterThanOrEqual(95);
    expect(pages.get('AL|state-house')).toMatchObject({
      body_page_url: 'https://alaleg.gov/house',
      contact_url: 'https://alaleg.gov/lsa/resources/contact-us',
    });
    // Excludes barred Illinois host and non-contact member directories (PA, US House).
    expect(pages.get('IL|state-house')).toBeUndefined();
    expect(pages.get('PA|state-house')?.contact_url).toBeNull();
    expect(pages.get('US|us-house')?.contact_url).toBeNull();
    expect(pages.get('US|us-senate')?.contact_url).toBe(
      'https://www.senate.gov/general/contacting.htm',
    );
    // Uses durable legislature root URLs for Kansas and Indiana instead of session-year paths.
    expect(pages.get('KS|state-house')?.body_page_url).not.toContain('b2025_26');
    expect(pages.get('IN|state-house')?.body_page_url).not.toContain('/2026/');
  });

  it('builds verified body_page_url, contact_url, and field_meta for state and federal chambers', async () => {
    const pages = await loadChamberPages();
    const senate = chamberPageFields('WA', 'us-senate', pages);
    expect(senate.body_page_url).toBe('https://www.senate.gov/');
    expect(senate.contact_url).toBe('https://www.senate.gov/general/contacting.htm');
    expect(senate.fieldMeta['body_page_url']?.confidence).toBe('verified');
    expect(senate.fieldMeta['contact_url']?.quote).toContain('US Senate');

    const waHouse = chamberPageFields('WA', 'state-house', pages);
    expect(waHouse.body_page_url).toBe(
      'https://leg.wa.gov/about-the-legislature/house-of-representatives/',
    );
    expect(waHouse.contact_url).toBe('https://leg.wa.gov/help/contact-us/');
  });
});
