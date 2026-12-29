import { createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { escapeHtml } from './escape.ts';
import { renderEmail } from './render.ts';
import type { EmailContacts, EmailTemplateData } from './render.ts';

const t = createI18n({ lng: 'en' }).t;

const CONTACTS: EmailContacts = {
  supportEmail: 'support@example.test',
  postalAddress: 'Fixture Address, Fixture City, ZZ 00000',
};
const PUBLIC_URL = 'https://app.example.test';
const UNSUBSCRIBE_URL = `${PUBLIC_URL}/unsubscribe?token=fixture-token`;
const SOURCE_URL = 'https://elections.example.test/fixture-county/filing';

type Data = EmailTemplateData['deadline_reminder'];
type Named = NonNullable<Data['named']>;

const NAMED: Named = {
  office: 'Fixture Board of Education',
  slug: 'fixture-board-of-education',
  closesOn: '2027-04-01',
  closesTime: '17:00',
  timezone: 'America/New_York',
  track: { confidence: 'high', sourceUrl: SOURCE_URL },
};

function reminder(
  named: Named | null,
  days = 14,
  unsettled = false,
): ReturnType<typeof renderEmail> {
  return renderEmail(
    'deadline_reminder',
    {
      locale: 'en',
      contacts: CONTACTS,
      publicUrl: PUBLIC_URL,
      unsubscribeUrl: UNSUBSCRIBE_URL,
      days,
      unsettled,
      named,
    },
    t,
  );
}

describe('the deadline reminder email', () => {
  it('a day that is not settled is said so, with no day, hour, count or source', () => {
    const email = reminder(NAMED, 14, true);
    expect(email.subject).toBe('The filing day for Fixture Board of Education is not settled');
    expect(email.text).toContain(
      'The filing day for this office is not settled. Ask the election office before you plan.',
    );
    expect(email.text).toContain('/office/fixture-board-of-education/run');
    expect(`${email.subject} ${email.text}`).not.toMatch(
      /April|2027|5:00|\b14\b|days?:? left|Confidence|Source:/u,
    );
    // A private run: the office is not named either.
    const generic = reminder(null, 14, true);
    expect(generic.subject).toBe("The filing day for an office you're running for is not settled");
    expect(`${generic.subject} ${generic.text}`).not.toMatch(/Board of Education/u);
  });

  it('the reminder states the date, time, confidence, source and caution', () => {
    const email = reminder(NAMED);
    const sentences = [
      'The filing deadline is April 1, 2027.',
      'Filing closes at 5:00 pm Eastern.',
      'Confidence: high. Two sources agree.',
      `Source: ${SOURCE_URL}`,
      'Confirm with your election office.',
    ];
    let at = 0;
    for (const sentence of sentences) {
      const found = email.text.indexOf(sentence, at);
      expect(found, sentence).toBeGreaterThan(at);
      at = found;
      expect(email.html).toContain(escapeHtml(sentence));
    }
    const runUrl = `${PUBLIC_URL}/office/fixture-board-of-education/run`;
    expect(email.text).toContain(`Open your run plan\n${runUrl}\n`);
    expect(email.html).toContain(`href="${escapeHtml(runUrl)}"`);
    expect(email.html).toContain('>Open your run plan</a>');
    for (const part of [email.subject, email.text, email.html]) {
      expect(part).not.toContain('emailDeadlineReminder.');
      expect(part).not.toContain('{{');
    }
  });

  it('says the closing time is not known when it is not sourced', () => {
    const email = reminder({ ...NAMED, closesTime: null });
    expect(email.text).toContain('The closing time is not known yet.');
    expect(email.text).not.toContain('Filing closes at');
  });

  it('a low track with no source has no Source line; no track has neither line', () => {
    const low = reminder({ ...NAMED, track: { confidence: 'low', sourceUrl: null } });
    expect(low.text).toContain('Confidence: low. A default from the law or an estimate.');
    expect(low.text).not.toContain('Source:');
    const medium = reminder({ ...NAMED, track: { confidence: 'medium', sourceUrl: SOURCE_URL } });
    expect(medium.text).toContain('Confidence: medium. One source with the exact text.');
    const none = reminder({ ...NAMED, track: null });
    expect(none.text).not.toContain('Confidence:');
    expect(none.text).not.toContain('Source:');
    expect(none.text).toContain('Confirm with your election office.');
  });

  it('subjects count days', () => {
    expect(reminder(NAMED, 14).subject).toBe(
      'Filing for Fixture Board of Education closes in 14 days',
    );
    expect(reminder(NAMED, 1).subject).toBe(
      'Filing for Fixture Board of Education closes in 1 day',
    );
    expect(reminder(NAMED, 0).subject).toBe('Filing for Fixture Board of Education closes today');
    const email = reminder(NAMED, 3);
    expect(email.html).toContain(`<title>${escapeHtml(email.subject)}</title>`);
    expect(email.text.startsWith(`${email.subject}\n\n`)).toBe(true);
  });

  it('the generic reminder names nothing', () => {
    const email = reminder(null, 3);
    expect(email.subject).toBe("A filing deadline for an office you're running for is in 3 days");
    expect(reminder(null, 1).subject).toBe(
      "A filing deadline for an office you're running for is in 1 day",
    );
    for (const part of [email.subject, email.text, email.html]) {
      expect(part).not.toContain(NAMED.office);
      expect(part).not.toContain(NAMED.slug);
      expect(part).not.toContain('April 1, 2027');
      expect(part).not.toContain('2027-04-01');
      expect(part).not.toContain('/office/');
      expect(part).not.toContain(SOURCE_URL);
    }
    expect(email.text).toContain('Confirm with your election office.');
    expect(email.text).toContain(`Open your run plan\n${PUBLIC_URL}/profile\n`);
    expect(email.html).toContain(`href="${PUBLIC_URL}/profile"`);
  });

  it('escapes what it writes into the page', () => {
    const email = reminder({ ...NAMED, office: 'Fixture <b>Board</b>' });
    expect(email.html).toContain('Fixture &lt;b&gt;Board&lt;/b&gt;');
    expect(email.html).not.toContain('<b>');
    expect(email.html).not.toContain('&amp;lt;');
    expect(email.text).toContain('Fixture <b>Board</b>');
    expect(email.subject).toBe('Filing for Fixture <b>Board</b> closes in 14 days');
  });
});
