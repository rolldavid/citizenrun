import { describe, expect, it } from 'vitest';
import { NoticeRunIdSchema, RecordNoticeContactRowSchema } from './notice-contact.ts';

// Fixture rows only: no real person, address or form.
const MEMBER = {
  line: 1,
  addressee: 'member',
  person_key: 'bioguide:X000001',
  entity_key: null,
  issue_id: null,
  delivery: 'web_form',
  email: null,
  web_form_url: 'https://fixture.example.test/contact',
  postal_address: null,
};

function ok(row: unknown): boolean {
  return RecordNoticeContactRowSchema.safeParse(row).success;
}

describe('RecordNoticeContactRowSchema', () => {
  it('a member row with only a contact form parses', () => {
    expect(ok(MEMBER)).toBe(true);
  });

  it('each delivery parses with its own field only', () => {
    expect(
      ok({ ...MEMBER, delivery: 'email', email: 'fixture@example.test', web_form_url: null }),
    ).toBe(true);
    expect(
      ok({ ...MEMBER, delivery: 'post', web_form_url: null, postal_address: ['1 Fixture St'] }),
    ).toBe(true);
    expect(ok({ ...MEMBER, delivery: 'no_address', web_form_url: null })).toBe(true);
    expect(
      ok({
        ...MEMBER,
        addressee: 'committee',
        person_key: null,
        entity_key: 'fec:C99999901',
        issue_id: 'defund-israel',
        delivery: 'post',
        web_form_url: null,
        postal_address: ['FIXTURE PAC', '1 Fixture St'],
      }),
    ).toBe(true);
    expect(ok({ ...MEMBER, addressee: 'clerk', person_key: null })).toBe(true);
  });

  it('a no_address row with an email fails', () => {
    expect(
      ok({ ...MEMBER, delivery: 'no_address', web_form_url: null, email: 'fixture@example.test' }),
    ).toBe(false);
  });

  it('a post row with an empty address fails', () => {
    expect(ok({ ...MEMBER, delivery: 'post', web_form_url: null, postal_address: [] })).toBe(false);
  });

  it('a web form row with a second contact field fails', () => {
    expect(ok({ ...MEMBER, email: 'fixture@example.test' })).toBe(false);
  });

  it('a clerk row with a person_key fails', () => {
    expect(ok({ ...MEMBER, addressee: 'clerk' })).toBe(false);
  });

  it('a committee row with no issue fails, and a member row with no person', () => {
    expect(
      ok({ ...MEMBER, addressee: 'committee', person_key: null, entity_key: 'fec:C99999901' }),
    ).toBe(false);
    expect(ok({ ...MEMBER, person_key: null })).toBe(false);
  });

  it('a row with an unknown field or a line below 1 fails', () => {
    expect(ok({ ...MEMBER, phone: '555' })).toBe(false);
    expect(ok({ ...MEMBER, line: 0 })).toBe(false);
  });
});

describe('NoticeRunIdSchema', () => {
  it('accepts a UTC run start and refuses a date', () => {
    expect(NoticeRunIdSchema.safeParse('20261116T120000Z').success).toBe(true);
    expect(NoticeRunIdSchema.safeParse('2026-11-16').success).toBe(false);
  });
});
