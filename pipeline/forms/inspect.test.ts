import { describe, expect, it } from 'vitest';
import {
  fixtureAcroForm,
  fixtureEncrypted,
  fixtureEveryField,
  fixtureFlatPdf,
  fixtureXfaForm,
} from './forms.fixtures.ts';
import { fillableEligible, inspectPdf } from './inspect.ts';

describe('inspectPdf', () => {
  it('an AcroForm with three fields is eligible', async () => {
    const found = await inspectPdf(await (await fixtureAcroForm(3)).save());
    expect(found).toMatchObject({
      readable: true,
      encrypted: false,
      needsUserPassword: false,
      hasXfa: false,
      xfaOnly: false,
      hasAcroFormFields: true,
      fieldCount: 3,
      pageCount: 1,
    });
    expect(fillableEligible(found)).toBe(true);
  });

  it('counts buttons and signature fields', async () => {
    const found = await inspectPdf(await fixtureEveryField());
    expect(found).toMatchObject({ fieldCount: 8, buttonFields: 1, signatureFields: 1 });
  });

  it('a flat page is not eligible', async () => {
    const found = await inspectPdf(await fixtureFlatPdf());
    expect(found).toMatchObject({ readable: true, hasAcroFormFields: false, fieldCount: 0 });
    expect(fillableEligible(found)).toBe(false);
  });

  it('an owner-password-only file is encrypted and eligible', async () => {
    const found = await inspectPdf(await fixtureEncrypted(await fixtureAcroForm(2)));
    expect(found).toMatchObject({
      readable: true,
      encrypted: true,
      needsUserPassword: false,
      fieldCount: 2,
    });
    expect(fillableEligible(found)).toBe(true);
  });

  it('a file with a user password is not eligible', async () => {
    const bytes = await fixtureEncrypted(await fixtureAcroForm(2), 'user-pw');
    const found = await inspectPdf(bytes);
    expect(found).toMatchObject({
      readable: true,
      encrypted: true,
      needsUserPassword: true,
      fieldCount: 0,
      hasXfa: false,
      xfaOnly: false,
    });
    expect(fillableEligible(found)).toBe(false);
  });

  it('an XFA entry with no fields is XFA-only and not eligible', async () => {
    const found = await inspectPdf(await fixtureXfaForm(0));
    expect(found).toMatchObject({ readable: true, hasXfa: true, xfaOnly: true, fieldCount: 0 });
    expect(fillableEligible(found)).toBe(false);
  });

  it('an XFA entry beside two AcroForm fields is eligible', async () => {
    const found = await inspectPdf(await fixtureXfaForm(2));
    expect(found).toMatchObject({ readable: true, hasXfa: true, xfaOnly: false, fieldCount: 2 });
    expect(fillableEligible(found)).toBe(true);
  });

  it('HTML bytes are not a PDF', async () => {
    const html = new TextEncoder().encode('<!doctype html><title>Fixture</title>');
    expect(await inspectPdf(html)).toEqual({ readable: false, reason: 'not_pdf' });
  });

  it('a truncated file is unreadable', async () => {
    const bytes = await (await fixtureAcroForm(3)).save();
    const found = await inspectPdf(bytes.slice(0, 300));
    expect(found).toEqual({ readable: false, reason: 'unreadable' });
    expect(fillableEligible(found)).toBe(false);
  });
});
