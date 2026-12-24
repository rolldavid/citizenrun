import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IN_ACCCIND_CLERKS,
  IN_ACCCIND_CLERKS_URL,
  inAcccindClerkTitle,
  parseInAcccindClerksHtml,
  readInAcccindClerks,
} from './in-acccind-clerks.ts';

function mockContext(body: string): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: 'mock:in-acccind',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Indiana ACCCIND circuit court clerks adapter', () => {
  it('maps clerk rows to canonical Indiana template titles', () => {
    expect(inAcccindClerkTitle('Adams County', 'Clerk of the Circuit Court')).toBe(
      'Adams County Clerk of the Circuit Court',
    );
    expect(inAcccindClerkTitle('Adams County', 'Auditor')).toBeNull();
  });

  it('parses clerk cards with party affiliation and strips all contact fields', () => {
    const html = `
      <ul id="all-contacts">
        <li id="cl-1">
          <span class="contact-list-contact-name">Jordan M. Mercer</span>
          <span class="contact-list-email"><a href="mailto:mercer@example.gov">mercer@example.gov</a></span>
          <span class="contact-list-phone">260-555-0100</span>
          <div class="contact-list-address">112 Main St, Decatur, IN 46733</div>
          <div class="contact-list-custom-fields-container">
            <div class="contact-list-custom-field-1"><strong>County</strong>Adams</div>
            <div class="contact-list-custom-field-3"><strong>Party</strong>Republican</div>
          </div>
        </li>
        <li id="cl-2">
          <span class="contact-list-contact-name">Taylor Brooks</span>
          <div class="contact-list-custom-fields-container">
            <div class="contact-list-custom-field-1"><strong>County</strong>St Joseph</div>
            <div class="contact-list-custom-field-3"><strong>Party</strong>Democrat</div>
          </div>
        </li>
      </ul>
    `;
    const parsed = parseInAcccindClerksHtml(
      html,
      { sourceUrl: IN_ACCCIND_CLERKS_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Adams County', 'Clerk of the Circuit Court', 'Jordan M. Mercer', 'Republican'],
      ['St. Joseph County', 'Clerk of the Circuit Court', 'Taylor Brooks', 'Democratic'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Main St');
    }
  });

  it('fails closed when fewer than minimum expected counties are returned', async () => {
    const html = `<ul id="all-contacts"><li><span class="contact-list-contact-name">Jordan Mercer</span><div class="contact-list-custom-fields-container"><div><strong>County</strong>Adams</div></div></li></ul>`;
    const res = await readInAcccindClerks(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: IN_ACCCIND_CLERKS.key,
      url: IN_ACCCIND_CLERKS_URL,
    });
  });
});
