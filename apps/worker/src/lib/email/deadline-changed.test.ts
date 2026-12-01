import { createI18n } from '@citizenrun/shared';
import type { DeadlineChangeField } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { escapeHtml } from './escape.ts';
import { renderEmail } from './render.ts';
import type { EmailContacts } from './render.ts';

const t = createI18n({ lng: 'en' }).t;

const CONTACTS: EmailContacts = {
  supportEmail: 'support@example.test',
  postalAddress: 'Fixture Address, Fixture City, ZZ 00000',
};
const PUBLIC_URL = 'https://app.example.test';
const NAMED = { office: 'Fixture Board of Education', slug: 'fixture-board-of-education' };

function changed(
  fields: readonly DeadlineChangeField[],
  named: typeof NAMED | null = NAMED,
): ReturnType<typeof renderEmail> {
  return renderEmail(
    'deadline_changed',
    {
      locale: 'en',
      contacts: CONTACTS,
      publicUrl: PUBLIC_URL,
      unsubscribeUrl: `${PUBLIC_URL}/unsubscribe?token=fixture-token`,
      named,
      fields,
    },
    t,
  );
}

const SENTENCES: Readonly<Record<DeadlineChangeField, string>> = {
  election_date: 'The election date changed.',
  opens_on: 'The date filing opens changed.',
  closes_on: 'The filing deadline changed.',
  closes_time: 'The filing closing time changed.',
  petition_opens: 'The date petitions can start changed.',
  petition_due: 'The petition due date changed.',
  fee_cents: 'The filing fee changed.',
  signatures: 'The number of signatures required changed.',
  where_to_file: 'Where to file changed.',
  eligibility: 'The eligibility rules changed.',
  form_status: 'A filing form changed.',
};

function occurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

describe('the changed deadline email', () => {
  it('a changed deadline names each field once, in order', () => {
    const email = changed(['closes_on', 'fee_cents']);
    expect(email.subject).toBe('The filing details for Fixture Board of Education changed');
    const intro =
      'The official filing details for Fixture Board of Education changed since we last checked.';
    const order = [
      intro,
      'The filing deadline changed.',
      'The filing fee changed.',
      'Confirm with your election office.',
    ];
    let at = 0;
    for (const sentence of order) {
      const found = email.text.indexOf(sentence, at);
      expect(found, sentence).toBeGreaterThanOrEqual(at);
      at = found + sentence.length;
      expect(occurrences(email.text, sentence), sentence).toBe(1);
      expect(email.html).toContain(escapeHtml(sentence));
    }
    expect(email.text).not.toContain('The election date changed.');
    const runUrl = `${PUBLIC_URL}/office/fixture-board-of-education/run`;
    expect(email.html).toContain(`href="${escapeHtml(runUrl)}"`);
    expect(email.text).toContain(`\n${runUrl}\n`);

    const generic = changed(['closes_on', 'fee_cents'], null);
    expect(generic.subject).toBe("Filing details changed for an office you're running for");
    expect(generic.text).toContain(
      "The official filing details for an office you're running for changed since we last checked.",
    );
    expect(generic.text).toContain('The filing deadline changed.\n\nThe filing fee changed.');
    for (const part of [generic.subject, generic.text, generic.html]) {
      expect(part).not.toContain(NAMED.office);
      expect(part).not.toContain(NAMED.slug);
    }
    expect(generic.html).toContain(`href="${PUBLIC_URL}/profile"`);
  });

  it('every field has its own sentence', () => {
    const fields = Object.keys(SENTENCES) as DeadlineChangeField[];
    const email = changed(fields);
    for (const field of fields) {
      expect(occurrences(email.text, SENTENCES[field]), field).toBe(1);
    }
    for (const part of [email.subject, email.text, email.html]) {
      expect(part).not.toContain('emailDeadlineChanged.');
      expect(part).not.toContain('{{');
    }
  });

  it('names no party or ballot line', () => {
    const email = changed(['closes_on']);
    for (const word of ['party', 'Party', 'primary', 'independent', 'write-in', 'ballot']) {
      expect(email.text).not.toContain(word);
    }
  });

  it('escapes what it writes into the page', () => {
    const email = changed(['closes_on'], { office: 'Fixture <b>Board</b>', slug: 'fixture-board' });
    expect(email.html).toContain('Fixture &lt;b&gt;Board&lt;/b&gt;');
    expect(email.html).not.toContain('<b>');
    expect(email.text).toContain('Fixture <b>Board</b>');
  });
});
