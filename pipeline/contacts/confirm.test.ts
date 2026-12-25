import { describe, expect, it } from 'vitest';
import { confirmPhoneContacts } from './confirm.ts';
import type { PhoneObservation } from './confirm.ts';
import {
  ContactPointSchema,
  contactPointsCheck,
  formatUsPhone,
  isElectedRecipientTitle,
  isFreeMailDomain,
  normaliseUsPhone,
  validateContactPoint,
} from './schema.ts';
import type { ContactPoint } from './schema.ts';

function sampleContact(overrides: Partial<ContactPoint> = {}): ContactPoint {
  return {
    owner_kind: 'unit',
    owner_key: 'census:100001',
    kind: 'phone',
    value: '(334) 358-6700',
    label: 'office phone',
    source_id: 'state-register',
    source_url: 'https://www.autaugaco.org/',
    quote: 'Main Office: (334) 358-6700',
    checked_at: '2026-12-24',
    confirmation: 'confirmed',
    agreeing_sources: ['state-register', 'unit-homepage'],
    ...overrides,
  };
}

function sampleObservation(overrides: Partial<PhoneObservation> = {}): PhoneObservation {
  return {
    owner_kind: 'unit',
    owner_key: 'census:100001',
    raw_phone: '334-358-6700',
    source_id: 'state-register',
    source_url: 'https://state.example.gov/register',
    quote: 'Autauga County: 334-358-6700',
    checked_at: '2026-12-20',
    label: 'contact on file',
    source_tier: 'state_register',
    ...overrides,
  };
}

describe('ContactPointSchema and phone/email helpers', () => {
  it('accepts a strict valid contact point and rejects unknown keys', () => {
    const valid = sampleContact();
    expect(ContactPointSchema.safeParse(valid).success).toBe(true);
    expect(ContactPointSchema.safeParse({ ...valid, extra: 'nope' }).success).toBe(false);
    expect(
      ContactPointSchema.safeParse({ ...valid, source_url: 'http://insecure.example.gov/' })
        .success,
    ).toBe(false);
  });

  it('normalises valid 10- and 11-digit U.S. phones and rejects 911 and malformed inputs', () => {
    expect(normaliseUsPhone('(512) 463-2000')).toBe('5124632000');
    expect(normaliseUsPhone('+1 512.463.2000 ext. 42')).toBe('5124632000');
    expect(normaliseUsPhone('1-800-555-0199')).toBeNull();
    expect(normaliseUsPhone('911')).toBeNull();
    expect(normaliseUsPhone('911-555-1234')).toBeNull();
    expect(normaliseUsPhone('512-911-1234')).toBeNull();
    expect(normaliseUsPhone('512-411-1234')).toBeNull();
    expect(normaliseUsPhone('123-456-7890')).toBeNull();
    expect(normaliseUsPhone('512-012-3456')).toBeNull();
    expect(normaliseUsPhone('512463200')).toBeNull();
    expect(normaliseUsPhone('222-222-2222')).toBeNull();
    expect(formatUsPhone('5124632000')).toBe('(512) 463-2000');
  });

  it('identifies consumer free-mail providers and distinguishes elected vs staff titles', () => {
    for (const provider of [
      'mayor@gmail.com',
      'clerk@yahoo.com',
      'treasurer@hotmail.com',
      'trustee@aol.com',
      'member@icloud.com',
      'board@outlook.com',
    ]) {
      expect(isFreeMailDomain(provider), provider).toBe(true);
    }
    expect(isFreeMailDomain('clerk@cityofexample.gov')).toBe(false);

    expect(isElectedRecipientTitle('MAYOR')).toBe(true);
    expect(isElectedRecipientTitle('TOWNSHIP TRUSTEE')).toBe(true);
    expect(isElectedRecipientTitle('TREASURER')).toBe(true);
    expect(isElectedRecipientTitle('CITY MANAGER')).toBe(false);
    expect(isElectedRecipientTitle('ADMINISTRATOR')).toBe(false);
    expect(isElectedRecipientTitle('FINANCE DIRECTOR')).toBe(false);
  });
});

describe('validateContactPoint safety guard', () => {
  it('strictly rejects personal free-mail providers on named individuals and office mailboxes', () => {
    for (const address of [
      'jane.doe@gmail.com',
      'jdoe@yahoo.com',
      'jdoe@hotmail.com',
      'jdoe@aol.com',
      'jdoe@icloud.com',
      'jdoe@outlook.com',
    ]) {
      const personResult = validateContactPoint(
        sampleContact({
          owner_kind: 'person',
          owner_key: 'person:123',
          kind: 'office_mailbox',
          value: address,
          label: 'official email',
        }),
      );
      expect(personResult).toEqual({ status: 'reject', reason: 'personal_freemail_on_person' });

      const officeResult = validateContactPoint(
        sampleContact({
          owner_kind: 'office',
          owner_key: 'office:123',
          kind: 'office_mailbox',
          value: address,
          label: 'clerk mailbox',
        }),
      );
      expect(officeResult).toEqual({ status: 'reject', reason: 'personal_freemail' });
    }

    const officialMailbox = validateContactPoint(
      sampleContact({
        owner_kind: 'office',
        owner_key: 'office:123',
        kind: 'office_mailbox',
        value: 'clerk@autaugaco.org',
        label: 'clerk mailbox',
      }),
      { unitOfficialHost: 'www.autaugaco.org' },
    );
    expect(officialMailbox.status).toBe('accept');

    const foreignMailbox = validateContactPoint(
      sampleContact({
        owner_kind: 'office',
        owner_key: 'office:123',
        kind: 'office_mailbox',
        value: 'clerk@contractor.org',
        label: 'clerk mailbox',
      }),
      { unitOfficialHost: 'www.autaugaco.org' },
    );
    expect(foreignMailbox).toEqual({ status: 'reject', reason: 'foreign_email_domain' });
  });

  it('holds residential street addresses of elected titles on units without an official site', () => {
    const risky = validateContactPoint(
      sampleContact({
        owner_kind: 'unit',
        owner_key: 'census:200100',
        kind: 'postal_address',
        value: '412 MAPLE ST, SMALLTOWN, IA 50248',
        label: 'mailing address',
        confirmation: 'single_source',
      }),
      { unitHasOfficialSite: false, recipientTitle: 'TOWNSHIP TREASURER' },
    );
    expect(risky.status).toBe('hold');
    if (risky.status === 'hold') {
      expect(risky.reason).toBe('possible_home_address');
      expect(risky.point.confirmation).toBe('held');
    }

    const poBox = validateContactPoint(
      sampleContact({
        owner_kind: 'unit',
        owner_key: 'census:200100',
        kind: 'postal_address',
        value: 'PO BOX 44, SMALLTOWN, IA 50248',
        label: 'mailing address',
        confirmation: 'single_source',
      }),
      { unitHasOfficialSite: false, recipientTitle: 'TOWNSHIP TREASURER' },
    );
    expect(poBox.status).toBe('accept');

    const withSite = validateContactPoint(
      sampleContact({
        owner_kind: 'unit',
        owner_key: 'census:200101',
        kind: 'postal_address',
        value: '100 MAIN ST, BIGTOWN, IA 50248',
        label: 'mailing address',
        confirmation: 'single_source',
      }),
      { unitHasOfficialSite: true, recipientTitle: 'MAYOR' },
    );
    expect(withSite.status).toBe('accept');
  });

  it('rejects 911 and non-10-digit telephone numbers', () => {
    for (const badPhone of ['911', '411', '555-1234', '800-911-0000', '12345']) {
      expect(
        validateContactPoint(sampleContact({ kind: 'phone', value: badPhone })),
        badPhone,
      ).toEqual({ status: 'reject', reason: 'invalid_us_phone' });
    }
  });

  it('reports pass/fail counts through contactPointsCheck without touching people checks', () => {
    const pass = contactPointsCheck([sampleContact()]);
    expect(pass.passed).toBe(true);

    const fail = contactPointsCheck([
      sampleContact(),
      sampleContact({ kind: 'phone', value: '911' }),
      sampleContact({
        owner_kind: 'person',
        kind: 'office_mailbox',
        value: 'someone@gmail.com',
      }),
    ]);
    expect(fail.passed).toBe(false);
    expect(fail.failures).toEqual({
      invalid_us_phone: 1,
      personal_freemail_on_person: 1,
    });
  });
});

describe('confirmPhoneContacts', () => {
  it('marks a phone confirmed when two or more independent sources agree across formats', () => {
    const out = confirmPhoneContacts([
      sampleObservation({
        raw_phone: '334.358.6700',
        source_id: 'fac-single-audits',
        source_tier: 'federal_register',
        label: 'audit contact',
      }),
      sampleObservation({
        raw_phone: '+1 (334) 358-6700',
        source_id: 'hud-housing-authorities',
        source_tier: 'federal_register',
        label: 'housing authority office',
      }),
    ]);

    expect(out.rejectedCount).toBe(0);
    expect(out.verificationQueue).toEqual([]);
    expect(out.contacts).toHaveLength(1);
    expect(out.contacts[0]).toMatchObject({
      value: '(334) 358-6700',
      label: 'office phone',
      confirmation: 'confirmed',
      agreeing_sources: ['fac-single-audits', 'hud-housing-authorities'],
    });
  });

  it('does not count two sources in the same independence group as independent confirmation', () => {
    const out = confirmPhoneContacts([
      sampleObservation({
        raw_phone: '334-358-6700',
        source_id: 'mirror-a',
        independence_group: 'same-upstream-feed',
        label: 'contact on file',
      }),
      sampleObservation({
        raw_phone: '334-358-6700',
        source_id: 'mirror-b',
        independence_group: 'same-upstream-feed',
        label: 'contact on file',
      }),
    ]);

    expect(out.contacts).toHaveLength(1);
    expect(out.contacts[0]?.confirmation).toBe('single_source');
    expect(out.contacts[0]?.label).toBe('contact on file');
  });

  it('marks a phone confirmed when one source agrees with the unit official home page', () => {
    const out = confirmPhoneContacts([
      sampleObservation({
        raw_phone: '512-463-2000',
        source_id: 'epa-water',
        source_tier: 'utility_register',
        label: 'water office',
        publish_alone: false,
      }),
      sampleObservation({
        raw_phone: '(512) 463-2000',
        source_id: 'unit-homepage',
        source_url: 'https://www.example.tx.us/',
        source_tier: 'official_homepage',
        label: 'site home page',
        checked_at: '2026-12-24',
      }),
    ]);

    expect(out.verificationQueue).toEqual([]);
    expect(out.contacts).toHaveLength(1);
    expect(out.contacts[0]).toMatchObject({
      value: '(512) 463-2000',
      label: 'office phone',
      confirmation: 'confirmed',
      source_id: 'unit-homepage',
      agreeing_sources: ['epa-water', 'unit-homepage'],
    });
  });

  it('keeps single-source phones with their explicit label and holds publish_alone=false sources', () => {
    const out = confirmPhoneContacts([
      sampleObservation({
        owner_key: 'census:100002',
        raw_phone: '512-555-2200',
        source_id: 'imls-library-districts',
        source_tier: 'federal_register',
        label: 'library district office',
      }),
      sampleObservation({
        owner_key: 'census:100003',
        raw_phone: '512-555-3300',
        source_id: 'epa-water',
        source_tier: 'utility_register',
        label: 'water office',
        publish_alone: false,
      }),
    ]);

    expect(out.contacts).toHaveLength(2);
    expect(out.contacts[0]).toMatchObject({
      owner_key: 'census:100002',
      value: '(512) 555-2200',
      label: 'library district office',
      confirmation: 'single_source',
    });
    expect(out.contacts[1]).toMatchObject({
      owner_key: 'census:100003',
      value: '(512) 555-3300',
      label: 'water office',
      confirmation: 'held',
    });
  });

  it('keeps the newest state value on disagreement and emits a home-page verification queue item', () => {
    const out = confirmPhoneContacts([
      sampleObservation({
        owner_key: 'census:300001',
        raw_phone: '217-555-1000',
        source_id: 'il-comptroller-2025',
        source_tier: 'state_register',
        checked_at: '2025-11-01',
        label: 'state filing contact',
        homepage_url: 'https://www.springfield.il.us/',
      }),
      sampleObservation({
        owner_key: 'census:300001',
        raw_phone: '217-555-2000',
        source_id: 'il-comptroller-2026',
        source_tier: 'state_register',
        checked_at: '2026-12-10',
        label: 'state filing contact',
        homepage_url: 'https://www.springfield.il.us/',
      }),
      sampleObservation({
        owner_key: 'census:300001',
        raw_phone: '217-555-3000',
        source_id: 'fac-single-audits',
        source_tier: 'federal_register',
        checked_at: '2026-12-22',
        label: 'audit contact',
      }),
    ]);

    expect(out.contacts).toHaveLength(1);
    expect(out.contacts[0]).toMatchObject({
      owner_key: 'census:300001',
      value: '(217) 555-2000',
      source_id: 'il-comptroller-2026',
      checked_at: '2026-12-10',
      confirmation: 'single_source',
      label: 'state filing contact',
    });

    expect(out.verificationQueue).toHaveLength(1);
    expect(out.verificationQueue[0]).toEqual({
      owner_kind: 'unit',
      owner_key: 'census:300001',
      homepage_url: 'https://www.springfield.il.us/',
      competing_numbers: [
        {
          normalized_phone: '2175551000',
          formatted_phone: '(217) 555-1000',
          source_ids: ['il-comptroller-2025'],
          newest_checked_at: '2025-11-01',
        },
        {
          normalized_phone: '2175552000',
          formatted_phone: '(217) 555-2000',
          source_ids: ['il-comptroller-2026'],
          newest_checked_at: '2026-12-10',
        },
        {
          normalized_phone: '2175553000',
          formatted_phone: '(217) 555-3000',
          source_ids: ['fac-single-audits'],
          newest_checked_at: '2026-12-22',
        },
      ],
      selected_phone: '(217) 555-2000',
      selected_source_id: 'il-comptroller-2026',
      reason: 'source_disagreement',
    });
  });

  it('drops invalid phone numbers and tallies rejectedCount', () => {
    const out = confirmPhoneContacts([
      sampleObservation({ raw_phone: '911' }),
      sampleObservation({ raw_phone: 'not-a-phone' }),
      sampleObservation({ raw_phone: '512-463-2000', label: 'contact on file' }),
    ]);

    expect(out.rejectedCount).toBe(2);
    expect(out.contacts).toHaveLength(1);
    expect(out.contacts[0]?.value).toBe('(512) 463-2000');
  });
});
