import { createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { renderEmail } from './render.ts';
import type { EmailTemplateData } from './render.ts';

const t = createI18n({ lng: 'en' }).t;

const PUBLIC_URL = 'https://app.example.test';
const NAMED = {
  office: 'Fixture Village Clerk',
  slug: 'fixture-village-clerk',
  endsOn: '2027-12-31',
  ended: false,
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
  it('names the office and the day, and opens the run plan', () => {
    const email = ends();
    expect(email.subject).toBe('The government of Fixture Village Clerk ends on December 31, 2027');
    const runUrl = `${PUBLIC_URL}/office/fixture-village-clerk/run`;
    let at = 0;
    for (const part of [
      'The government of Fixture Village Clerk ends on December 31, 2027. No later election will be held.',
      `Open your run plan`,
      runUrl,
      'Fixture Address',
      "You get this email because you're running for this office.",
    ]) {
      const found = email.text.indexOf(part, at);
      expect(found, part).toBeGreaterThanOrEqual(at);
      at = found;
    }
    expect(email.text).not.toContain('Source');
    expect(email.text).not.toContain('Confirm with your election office.');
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

  it('names no office and no day for a private run', () => {
    const email = ends(null);
    expect(email.subject).toBe("The government of an office you're running for has an end date");
    for (const part of [email.subject, email.text, email.html]) {
      for (const word of [NAMED.office, NAMED.slug, '2027', 'source', '{{']) {
        expect(part).not.toContain(word);
      }
    }
    expect(email.html).toContain(`href="${PUBLIC_URL}/profile"`);
  });
});
