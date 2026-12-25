import { describe, expect, it } from 'vitest';
import { confirmPhoneContacts } from './confirm.ts';
import type { PhoneObservation } from './confirm.ts';
import {
  ContactPointSchema,
  buildContactPoint,
  contactBodyKey,
  contactPointKey,
  contactPointsCheck,
  extractWholeWordLine,
  formatUsPhone,
  hasPublicBuildingBeforeStreet,
  isElectedRecipientTitle,
  isFreeMailDomain,
  isOfficialRoleMailbox,
  isOfficialSourceUrl,
  isPlainOfficeHours,
  isWithheldContactRole,
  normaliseUsPhone,
  privateOrCampaignProblem,
  validateContactPoint,
} from './schema.ts';
import type { ContactPoint, ContactPointInput } from './schema.ts';

function sampleContact(overrides: Partial<ContactPointInput> = {}): ContactPoint {
  return buildContactPoint({
    owner_kind: 'unit',
    owner_key: 'census:100001',
    official_role: null,
    kind: 'phone',
    value: '(334) 358-6700',
    label: 'office phone',
    source_id: 'state-register',
    source_url: 'https://www.autaugaco.org/',
    quote: 'Main Office: (334) 358-6700',
    checked_at: '2026-12-24',
    confirmation: 'confirmed',
    agreeing_sources: ['state-register', 'unit-homepage'],
    recipient_title: null,
    ...overrides,
  });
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

describe('ContactPointSchema and rev-35 collector helpers', () => {
  it('builds a strict rev-35 contact point with deterministic source_key and rejects unknown keys or person/held rows', () => {
    const valid = sampleContact();
    expect(valid.source_key).toBe(contactPointKey(valid));
    expect(valid.official_role).toBeNull();
    expect(valid.recipient_title).toBeNull();
    expect(ContactPointSchema.safeParse(valid).success).toBe(true);
    expect(ContactPointSchema.safeParse({ ...valid, extra: 'nope' }).success).toBe(false);
    expect(
      ContactPointSchema.safeParse({ ...valid, source_url: 'http://insecure.example.gov/' })
        .success,
    ).toBe(false);
    expect(ContactPointSchema.safeParse({ ...valid, owner_kind: 'person' }).success).toBe(false);
    expect(ContactPointSchema.safeParse({ ...valid, confirmation: 'held' }).success).toBe(false);
    expect(ContactPointSchema.safeParse({ ...valid, checked_at: '2026-02-30' }).success).toBe(
      false,
    );

    const bodyPoint = sampleContact({
      owner_kind: 'body',
      owner_key: contactBodyKey('census:100001', 'city-council'),
      official_role: 'City Council',
    });
    expect(ContactPointSchema.safeParse(bodyPoint).success).toBe(true);
    expect(bodyPoint.owner_key).toBe('census:100001|city-council');
  });

  it('normalises valid 10- and 11-digit U.S. phones and rejects 911, 900/976, and malformed inputs', () => {
    expect(normaliseUsPhone('(512) 463-2000')).toBe('5124632000');
    expect(normaliseUsPhone('+1 512.463.2000 ext. 42')).toBe('5124632000');
    expect(normaliseUsPhone('1-800-555-0199')).toBeNull();
    expect(normaliseUsPhone('1-900-555-2000')).toBeNull();
    expect(normaliseUsPhone('512-976-2000')).toBeNull();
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

  it('identifies consumer free-mail providers, role-only mailboxes, and elected vs staff titles', () => {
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

    expect(
      isOfficialRoleMailbox('clerk@townoffixture.gov', 'townoffixture.gov', 'Town of Fixture'),
    ).toBe(true);
    expect(
      isOfficialRoleMailbox('foia@townoffixture.gov', 'townoffixture.gov', 'Town of Fixture'),
    ).toBe(true);
    expect(
      isOfficialRoleMailbox('townclerk@townoffixture.gov', 'townoffixture.gov', 'Town of Fixture'),
    ).toBe(true);
    expect(
      isOfficialRoleMailbox('clerk2@townoffixture.gov', 'townoffixture.gov', 'Town of Fixture'),
    ).toBe(false);
    expect(
      isOfficialRoleMailbox('jdoe@townoffixture.gov', 'townoffixture.gov', 'Town of Fixture'),
    ).toBe(false);
    expect(isOfficialRoleMailbox('clerk@gmail.com', 'townoffixture.gov', 'Town of Fixture')).toBe(
      false,
    );

    expect(isElectedRecipientTitle('MAYOR')).toBe(true);
    expect(isElectedRecipientTitle('TOWNSHIP TRUSTEE')).toBe(true);
    expect(isElectedRecipientTitle('TREASURER')).toBe(true);
    expect(isElectedRecipientTitle('CITY MANAGER')).toBe(false);
    expect(isElectedRecipientTitle('ADMINISTRATOR')).toBe(false);
    expect(isElectedRecipientTitle('FINANCE DIRECTOR')).toBe(false);
  });

  it('detects private/campaign/joined words, withheld judicial/prosecutor roles, whole-word lines, public buildings, hours, and official sources', () => {
    expect(privateOrCampaignProblem('Home336-555-2368')).toBe('home_line');
    expect(privateOrCampaignProblem('Clerk 336-555-2368Cell')).toBe('home_line');
    expect(privateOrCampaignProblem('After hours call 336-555-2368')).toBe('home_line');
    expect(privateOrCampaignProblem('Committee to Elect Jane Roe 336-555-2368')).toBe('campaign');
    expect(
      privateOrCampaignProblem('City of Mobile Main Office 251-555-2000', 'City of Mobile'),
    ).toBeNull();
    expect(privateOrCampaignProblem('County Court House 336-555-2368')).toBeNull();

    for (const withheld of [
      'District Attorney',
      'County Prosecutor',
      'Public Defender',
      'Municipal Judge',
      'Chancellor',
      'Corporation Counsel',
      'Family Court Referee',
      "Judge's Chambers",
    ]) {
      expect(isWithheldContactRole(withheld), withheld).toBe(true);
    }
    expect(isWithheldContactRole('Clerk of Superior Court')).toBe(false);
    expect(isWithheldContactRole('Town Clerk', 'Village of Justice')).toBe(false);

    const multiline = 'Header Menu\nWater Department: (336) 555-2368\nFooter';
    const start = multiline.indexOf('(336)');
    expect(extractWholeWordLine(multiline, start, start + 14)).toBe(
      'Water Department: (336) 555-2368',
    );

    expect(
      hasPublicBuildingBeforeStreet(
        'Town Hall, 14 Elm Street, Fixture, NC 27000',
        '14 Elm Street, Fixture, NC 27000',
        'own',
      ),
    ).toBe(true);
    expect(
      hasPublicBuildingBeforeStreet(
        'Town Hall\n14 Elm Street, Fixture, NC 27000',
        '14 Elm Street, Fixture, NC 27000',
        'own',
      ),
    ).toBe(true);
    expect(
      hasPublicBuildingBeforeStreet(
        'Town Hall: 14 Elm Street, Fixture, NC 27000',
        '14 Elm Street, Fixture, NC 27000',
        'own',
      ),
    ).toBe(false);
    expect(
      hasPublicBuildingBeforeStreet(
        '14 Elm Street, Fixture, NC 27000',
        '14 Elm Street, Fixture, NC 27000',
        'own',
      ),
    ).toBe(false);

    expect(isPlainOfficeHours('Monday - Friday 8:00 AM - 5:00 PM')).toBe(true);
    expect(isPlainOfficeHours('By appointment')).toBe(true);
    expect(isPlainOfficeHours('Mon - Fri 8:00 AM - 4:30 PM, closed on holidays')).toBe(true);
    expect(isPlainOfficeHours('Call Jane after 5')).toBe(false);

    const unit = {
      name: 'Town of Fixture',
      kind: 'city',
      state: 'NC',
      website: 'https://www.fixturetown.gov/',
      countyWebsite: 'https://www.fixturecounty.gov/',
    };
    expect(isOfficialSourceUrl('https://www.fixturetown.gov/contact', unit)).toBe('own');
    expect(isOfficialSourceUrl('https://www.census.gov/governments', unit)).toBe('government');
    expect(isOfficialSourceUrl('https://www.sos.nc.gov/directory', unit)).toBe('government');
    expect(isOfficialSourceUrl('https://www.fixturecounty.gov/towns', unit)).toBe('government');
    expect(isOfficialSourceUrl('https://www.othertown.gov/', unit)).toBeNull();
  });
});

describe('validateContactPoint rev-35 safety guard', () => {
  it('strictly rejects person owners, held rows, free-mail, non-role mailboxes, and foreign domains', () => {
    expect(validateContactPoint({ ...sampleContact(), owner_kind: 'person' })).toEqual({
      status: 'reject',
      reason: 'person_owner_forbidden',
    });
    expect(validateContactPoint({ ...sampleContact(), confirmation: 'held' })).toEqual({
      status: 'reject',
      reason: 'held_contact_forbidden',
    });

    for (const address of [
      'jane.doe@gmail.com',
      'jdoe@yahoo.com',
      'jdoe@hotmail.com',
      'jdoe@aol.com',
      'jdoe@icloud.com',
      'jdoe@outlook.com',
    ]) {
      const officeResult = validateContactPoint(
        sampleContact({
          owner_kind: 'office',
          owner_key: 'fixture-town-clerk',
          kind: 'office_mailbox',
          value: address,
          label: 'town clerk',
          quote: `Town clerk ${address}`,
        }),
      );
      expect(officeResult).toEqual({ status: 'reject', reason: 'personal_freemail' });
    }

    const officialMailbox = validateContactPoint(
      sampleContact({
        owner_kind: 'office',
        owner_key: 'fixture-town-clerk',
        kind: 'office_mailbox',
        value: 'clerk@autaugaco.org',
        label: 'town clerk',
        quote: 'Town clerk clerk@autaugaco.org',
      }),
      { unitOfficialHost: 'www.autaugaco.org' },
    );
    expect(officialMailbox.status).toBe('accept');

    const numberedMailbox = validateContactPoint(
      sampleContact({
        owner_kind: 'office',
        owner_key: 'fixture-town-clerk',
        kind: 'office_mailbox',
        value: 'clerk2@autaugaco.org',
        label: 'town clerk',
        quote: 'Town clerk clerk2@autaugaco.org',
      }),
      { unitOfficialHost: 'www.autaugaco.org' },
    );
    expect(numberedMailbox).toEqual({ status: 'reject', reason: 'mailbox_not_official' });

    const foreignMailbox = validateContactPoint(
      sampleContact({
        owner_kind: 'office',
        owner_key: 'fixture-town-clerk',
        kind: 'office_mailbox',
        value: 'clerk@contractor.org',
        label: 'town clerk',
        quote: 'Town clerk clerk@contractor.org',
      }),
      { unitOfficialHost: 'www.autaugaco.org' },
    );
    expect(foreignMailbox).toEqual({ status: 'reject', reason: 'foreign_email_domain' });
  });

  it('rejects street addresses without a public building or on unlisted elected units, while accepting PO boxes and public buildings', () => {
    const unlistedStreet = validateContactPoint(
      sampleContact({
        owner_kind: 'unit',
        owner_key: 'census:200100',
        kind: 'postal_address',
        value: '412 MAPLE ST, SMALLTOWN, IA 50248',
        label: 'mailing address',
        quote: '412 MAPLE ST, SMALLTOWN, IA 50248',
        confirmation: 'single_source',
      }),
      { unitHasOfficialSite: false, recipientTitle: 'TOWNSHIP TREASURER' },
    );
    expect(unlistedStreet).toEqual({ status: 'reject', reason: 'possible_home_address' });

    const colonStreet = validateContactPoint(
      sampleContact({
        owner_kind: 'unit',
        owner_key: 'census:200101',
        kind: 'postal_address',
        value: '14 Elm Street, Fixture, NC 27000',
        label: 'street address',
        quote: 'Town Hall: 14 Elm Street, Fixture, NC 27000',
        confirmation: 'single_source',
      }),
      { unitHasOfficialSite: true },
    );
    expect(colonStreet).toEqual({ status: 'reject', reason: 'no_public_building' });

    const hallStreet = validateContactPoint(
      sampleContact({
        owner_kind: 'unit',
        owner_key: 'census:200101',
        kind: 'postal_address',
        value: '14 Elm Street, Fixture, NC 27000',
        label: 'street address',
        quote: 'Town Hall\n14 Elm Street, Fixture, NC 27000',
        confirmation: 'single_source',
      }),
      { unitHasOfficialSite: true },
    );
    expect(hallStreet.status).toBe('accept');

    const poBox = validateContactPoint(
      sampleContact({
        owner_kind: 'unit',
        owner_key: 'census:200100',
        kind: 'postal_address',
        value: 'PO BOX 44, SMALLTOWN, IA 50248',
        label: 'mailing address',
        quote: 'PO BOX 44, SMALLTOWN, IA 50248',
        confirmation: 'single_source',
      }),
      { unitHasOfficialSite: false, recipientTitle: 'TOWNSHIP TREASURER' },
    );
    expect(poBox.status).toBe('accept');
  });

  it('rejects withheld offices even when owner_kind is unit, plus bad phones, private quotes, and query-string links', () => {
    expect(
      validateContactPoint(
        sampleContact({
          owner_kind: 'unit',
          label: 'District Attorney',
          quote: 'District Attorney: (334) 358-6700',
        }),
      ),
    ).toEqual({ status: 'reject', reason: 'office_withheld' });

    expect(
      validateContactPoint(
        sampleContact({
          owner_kind: 'unit',
          quote: 'Home336-555-2368',
          value: '(336) 555-2368',
        }),
      ),
    ).toEqual({ status: 'reject', reason: 'home_line' });

    expect(
      validateContactPoint(
        sampleContact({
          kind: 'meeting_link',
          value: 'https://www.autaugaco.org/meetings?page=2',
          label: 'meetings and agendas',
          quote: 'Meetings link',
        }),
        { unitOfficialHost: 'autaugaco.org' },
      ),
    ).toEqual({ status: 'reject', reason: 'link_not_official' });

    for (const badPhone of ['911', '411', '555-1234', '800-911-0000', '12345']) {
      expect(
        validateContactPoint(sampleContact({ kind: 'phone', value: badPhone })),
        badPhone,
      ).toEqual({ status: 'reject', reason: 'invalid_us_phone' });
    }
  });

  it('reports pass/fail counts through contactPointsCheck without logging values or labels', () => {
    const pass = contactPointsCheck([sampleContact()]);
    expect(pass.passed).toBe(true);

    const fail = contactPointsCheck([
      sampleContact(),
      sampleContact({ kind: 'phone', value: '911' }),
      sampleContact({
        kind: 'office_mailbox',
        value: 'someone@gmail.com',
        label: 'office mailbox',
        quote: 'office mailbox someone@gmail.com',
      }),
    ]);
    expect(fail.passed).toBe(false);
    expect(fail.failures).toEqual({
      invalid_us_phone: 1,
      personal_freemail: 1,
    });
    expect(fail.detail).not.toContain('someone@gmail.com');
  });
});

describe('confirmPhoneContacts', () => {
  it('marks a phone confirmed when two or more independent sources agree across formats and populates rev-35 fields', () => {
    const out = confirmPhoneContacts([
      sampleObservation({
        raw_phone: '334.358.6700',
        source_id: 'fac-single-audits',
        source_tier: 'federal_register',
        label: 'finance',
      }),
      sampleObservation({
        raw_phone: '+1 (334) 358-6700',
        source_id: 'hud-housing-authorities',
        source_tier: 'federal_register',
        label: 'housing authority office',
      }),
    ]);

    expect(out.rejectedCount).toBe(0);
    expect(out.heldCount).toBe(0);
    expect(out.verificationQueue).toEqual([]);
    expect(out.contacts).toHaveLength(1);
    expect(out.contacts[0]).toMatchObject({
      source_key: contactPointKey({
        owner_kind: 'unit',
        owner_key: 'census:100001',
        kind: 'phone',
        value: '(334) 358-6700',
      }),
      official_role: null,
      recipient_title: null,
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
        label: 'water department',
        publish_alone: false,
      }),
      sampleObservation({
        raw_phone: '(512) 463-2000',
        source_id: 'unit-homepage',
        source_url: 'https://www.example.tx.us/',
        source_tier: 'official_homepage',
        label: 'office phone',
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

  it('drops unconfirmed publish_alone=false observations instead of emitting held rows', () => {
    const out = confirmPhoneContacts([
      sampleObservation({
        owner_key: 'census:100002',
        raw_phone: '512-555-2200',
        source_id: 'imls-library-districts',
        source_tier: 'federal_register',
        label: 'public library',
      }),
      sampleObservation({
        owner_key: 'census:100003',
        raw_phone: '512-555-3300',
        source_id: 'epa-water',
        source_tier: 'utility_register',
        label: 'water department',
        publish_alone: false,
      }),
    ]);

    expect(out.heldCount).toBe(1);
    expect(out.contacts).toHaveLength(1);
    expect(out.contacts[0]).toMatchObject({
      owner_key: 'census:100002',
      value: '(512) 555-2200',
      label: 'public library',
      confirmation: 'single_source',
    });
  });

  it('accepts 7-digit local phones only when another observation of the same unit proves the area code', () => {
    const alone = confirmPhoneContacts([
      sampleObservation({
        owner_key: 'census:100010',
        raw_phone: '555-2368',
        quote: 'Town Clerk 555-2368',
        label: 'town clerk',
      }),
    ]);
    expect(alone.contacts).toHaveLength(0);
    expect(alone.rejectedCount).toBe(1);

    const corroborated = confirmPhoneContacts([
      sampleObservation({
        owner_kind: 'unit',
        owner_key: 'census:100010',
        raw_phone: '(336) 555-2000',
        quote: 'Town Hall (336) 555-2000',
        label: 'main office',
      }),
      sampleObservation({
        owner_kind: 'body',
        owner_key: contactBodyKey('census:100010', 'city-council'),
        raw_phone: '555-2368',
        quote: 'City Council 555-2368',
        label: 'city council',
      }),
    ]);
    expect(corroborated.contacts).toHaveLength(2);
    expect(corroborated.contacts.find((c) => c.owner_kind === 'body')?.value).toBe(
      '(336) 555-2368',
    );
  });

  it('keeps the newest state value on disagreement and emits a home-page verification queue item', () => {
    const out = confirmPhoneContacts([
      sampleObservation({
        owner_key: 'census:300001',
        raw_phone: '217-555-1000',
        source_id: 'il-comptroller-2025',
        source_tier: 'state_register',
        checked_at: '2025-11-01',
        label: 'main office',
        homepage_url: 'https://www.springfield.il.us/',
      }),
      sampleObservation({
        owner_key: 'census:300001',
        raw_phone: '217-555-2000',
        source_id: 'il-comptroller-2026',
        source_tier: 'state_register',
        checked_at: '2026-12-10',
        label: 'main office',
        homepage_url: 'https://www.springfield.il.us/',
      }),
      sampleObservation({
        owner_key: 'census:300001',
        raw_phone: '217-555-3000',
        source_id: 'fac-single-audits',
        source_tier: 'federal_register',
        checked_at: '2026-12-22',
        label: 'finance',
      }),
    ]);

    expect(out.contacts).toHaveLength(1);
    expect(out.contacts[0]).toMatchObject({
      owner_key: 'census:300001',
      value: '(217) 555-2000',
      source_id: 'il-comptroller-2026',
      checked_at: '2026-12-10',
      confirmation: 'single_source',
      label: 'main office',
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

  it('drops invalid phone numbers, withheld roles, and private/campaign quotes while tallying rejectedCount', () => {
    const out = confirmPhoneContacts([
      sampleObservation({ raw_phone: '911' }),
      sampleObservation({ raw_phone: 'not-a-phone' }),
      sampleObservation({
        raw_phone: '512-463-2001',
        label: 'District Attorney',
        quote: 'District Attorney 512-463-2001',
      }),
      sampleObservation({
        raw_phone: '512-463-2002',
        quote: 'Home512-463-2002',
      }),
      sampleObservation({ raw_phone: '512-463-2000', label: 'contact on file' }),
    ]);

    expect(out.rejectedCount).toBe(4);
    expect(out.contacts).toHaveLength(1);
    expect(out.contacts[0]?.value).toBe('(512) 463-2000');
  });
});
