import { describe, expect, it } from 'vitest';
import {
  PayeeTally,
  individualKey,
  individualTotal,
  payeeKeyTail,
  payeeKind,
  payeeNameAsFiled,
  payeeOf,
} from './payees.ts';
import type { PayeeRef } from './payees.ts';

const ORG_NAME = 'Fixture Media LLC';

function individual(n: number, zip = `0000${String(n)}`): PayeeRef {
  return payeeOf('IND', `FIXTURE, PERSON ${String(n)}`, zip);
}

describe('payeeKind', () => {
  it('ORG, COM, PAC, PTY and CCM with an organisation name are organisations', () => {
    for (const code of ['ORG', 'COM', 'PAC', 'PTY', 'CCM', 'org']) {
      expect(payeeKind(code, ORG_NAME), code).toBe('organisation');
    }
  });

  it('IND, CAN, a blank and an unknown code are individuals', () => {
    for (const code of ['IND', 'CAN', '', null, 'XYZ']) {
      expect(payeeKind(code, ORG_NAME), String(code)).toBe('individual');
    }
  });

  it("an ORG-typed name that looks like a person's is an individual", () => {
    expect(payeeKind('ORG', 'Fixture Person, 123 Fixture St')).toBe('individual');
    expect(payeeKind('ORG', 'Fixture Person 555-555-0100')).toBe('individual');
    expect(payeeKind('ORG', 'fixture@example.test')).toBe('individual');
    expect(payeeKind('ORG', '   ')).toBe('individual');
    expect(payeeKind('ORG', null)).toBe('individual');
  });

  it("an ORG-typed name with a person's LAST, FIRST shape is an individual (D-1060 item 2)", () => {
    expect(payeeKind('ORG', 'SMITH, JOHN')).toBe('individual');
    expect(payeeKind('COM', 'Smith, John Q.')).toBe('individual');
    expect(payeeKind('ORG', 'SMITH CONSULTING, LLC')).toBe('organisation');
    expect(payeeKind('V', 'SMITH, JOHN', { V: 'organisation' })).toBe('individual');
    expect(payeeOf('ORG', 'SMITH, JOHN', '00001')).toEqual({
      kind: 'individual',
      key: individualKey('SMITH, JOHN', '00001'),
    });
  });

  it("a state's codes decide only through its classes; with none, every payee is an individual", () => {
    const classes = { V: 'organisation', I: 'individual' } as const;
    expect(payeeKind('V', ORG_NAME, classes)).toBe('organisation');
    expect(payeeKind('I', ORG_NAME, classes)).toBe('individual');
    expect(payeeKind('ORG', ORG_NAME, classes)).toBe('individual');
    expect(payeeKind('V', ORG_NAME, {})).toBe('individual');
  });

  it('keeps an organisation name as filed with its whitespace collapsed, cut to 200 characters', () => {
    expect(payeeNameAsFiled('  Fixture   Media\tLLC ')).toBe('Fixture Media LLC');
    expect(payeeNameAsFiled('')).toBeNull();
    expect(payeeNameAsFiled(`Fixture ${'A'.repeat(300)}`)?.length).toBe(200);
    expect(payeeOf('ORG', ' Fixture  Media LLC', '00000')).toEqual({
      kind: 'organisation',
      name: 'Fixture Media LLC',
      entity: 'ORG',
    });
  });
});

describe('the payees of a group', () => {
  it('four distinct individuals give a null total with few true', () => {
    const tally = new PayeeTally();
    for (const n of [1, 2, 3, 4, 1, 2]) {
      tally.add({ payee: individual(n), amountCents: 10_000, date: '2026-06-01', fileNumber: 1 });
    }
    expect(tally.distinctIndividuals()).toBe(4);
    expect(individualTotal(tally.distinctIndividuals(), tally.individualCents)).toEqual({
      cents: null,
      few: true,
    });
    expect(individualTotal(0, 0)).toEqual({ cents: null, few: false });
  });

  it('five distinct individuals give their total', () => {
    const tally = new PayeeTally();
    for (const n of [1, 2, 3, 4, 5, 5]) {
      tally.add({ payee: individual(n), amountCents: 10_000, date: '2026-06-01', fileNumber: 1 });
    }
    expect(tally.distinctIndividuals()).toBe(5);
    expect(individualTotal(tally.distinctIndividuals(), tally.individualCents)).toEqual({
      cents: 60_000,
      few: false,
    });
    // A total below zero is written as 0.
    expect(individualTotal(5, -100)).toEqual({ cents: 0, few: false });
  });

  it('one name at two ZIP codes is two individuals; a count from elsewhere is a lower bound', () => {
    expect(individualKey('FIXTURE, PERSON 1', '00001')).not.toBe(
      individualKey('FIXTURE, PERSON 1', '00002-1234'),
    );
    expect(individualKey('Fixture,  Person 1', '00001-0000')).toBe(
      individualKey('FIXTURE PERSON 1', '00001'),
    );
    const tally = new PayeeTally();
    tally.add({ payee: individual(1), amountCents: 100, date: null, fileNumber: 1 });
    tally.addIndividuals(500, 4, 4);
    expect(tally.distinctIndividuals()).toBe(4);
    expect(tally.individualCents).toBe(600);
  });

  it("an individual's name and ZIP code are in no output", () => {
    const tally = new PayeeTally();
    for (const n of [1, 2, 3, 4, 5]) {
      tally.add({ payee: individual(n), amountCents: 100, date: '2026-06-01', fileNumber: 7 });
    }
    tally.add({
      payee: payeeOf('ORG', ORG_NAME, '00009'),
      amountCents: 500,
      date: '2026-06-02',
      fileNumber: 7,
    });
    const out = JSON.stringify({
      organisations: [...tally.organisations.values()],
      cents: tally.individualCents,
      distinct: tally.distinctIndividuals(),
      ref: individual(1),
    });
    expect(out).not.toContain('PERSON');
    expect(out).not.toContain('00001');
    expect(out).not.toContain('00009');
    expect(out).toContain(ORG_NAME);
  });

  it("an organisation's spellings group by the normalised name, the latest spelling kept", () => {
    const tally = new PayeeTally();
    tally.add({
      payee: payeeOf('ORG', 'Fixture Media, LLC', null),
      amountCents: 100,
      date: '2026-06-01',
      fileNumber: 1,
    });
    tally.add({
      payee: payeeOf('ORG', 'FIXTURE MEDIA LLC', null),
      amountCents: 200,
      date: '2026-07-01',
      fileNumber: 2,
    });
    expect([...tally.organisations.values()]).toEqual([
      {
        name: 'FIXTURE MEDIA LLC',
        entity: 'ORG',
        amountCents: 300,
        count: 2,
        latestDate: '2026-07-01',
        latestFileNumber: 2,
      },
    ]);
    expect(payeeKeyTail('Fixture Media, LLC')).toBe(payeeKeyTail('FIXTURE MEDIA LLC'));
    expect(payeeKeyTail('Fixture Media LLC')).toMatch(/^[0-9a-f]{16}$/);
  });
});
