import { createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { escapeHtml } from './escape.ts';
import { renderEmail } from './render.ts';
import type { EmailTemplateData } from './render.ts';

const t = createI18n({ lng: 'en' }).t;

const PUBLIC_URL = 'https://app.example.test';
const LAW = 'https://laws.example.test/order?a=1&b=2';
const NAMED = {
  office: 'Fixture Village Clerk',
  slug: 'fixture-village-clerk',
  endsOn: '2027-12-31',
  ended: false,
  sourceUrl: LAW,
};

function ends(named: EmailTemplateData['government_ends']['named'] = NAMED) {
  return renderEmail(
    'government_ends',
    {
      locale: 'en',
      contacts: { supportEmail: null, postalAddress: 'Fixture Address, Fixture City, ZZ 00000' },
      publicUrl: PUBLIC_URL,
      unsubscribeUrl: `${PUBLIC_URL}/unsubscribe?token=fixture-token`,
      named,
    },
    t,
  );
}

describe('the email about the end of a government', () => {
  it('names the office, the day and the source, and opens the run plan', () => {
    const email = ends();
    expect(email.subject).toBe('The government of Fixture Village Clerk ends on December 31, 2027');
    const runUrl = `${PUBLIC_URL}/office/fixture-village-clerk/run`;
    let at = 0;
    for (const part of [
      'The government of Fixture Village Clerk ends on December 31, 2027. No later election will be held.',
      `Source: ${LAW}`,
      'Confirm with your election office.',
      `Open your run plan`,
      runUrl,
      'Fixture Address',
      "You get this email because you're running for this office.",
    ]) {
      const found = email.text.indexOf(part, at);
      expect(found, part).toBeGreaterThanOrEqual(at);
      at = found;
    }
    expect(email.html).toContain(escapeHtml(LAW));
    expect(email.html).toContain(`href="${runUrl}"`);
    expect(email.headers).toMatchObject({
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('says so when the last day has come', () => {
    const email = ends({ ...NAMED, ended: true });
    expect(email.subject).toBe(
      'The government of Fixture Village Clerk ended on December 31, 2027',
    );
    expect(email.text).toContain(
      'The government of Fixture Village Clerk ended on December 31, 2027. No one can run for this office.',
    );
  });

  it('names no office, day or source for a private run', () => {
    const email = ends(null);
    expect(email.subject).toBe("The government of an office you're running for has an end date");
    for (const part of [email.subject, email.text, email.html]) {
      for (const word of [NAMED.office, NAMED.slug, '2027', 'laws.example.test', '{{']) {
        expect(part).not.toContain(word);
      }
    }
    expect(email.html).toContain(`href="${PUBLIC_URL}/profile"`);
  });
});
