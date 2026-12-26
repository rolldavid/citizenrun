import { describe, expect, it } from 'vitest';
import { isReadableLocalTitle, unreadableLocalTitleReason } from './local-title.ts';

describe('local measure title readability guard', () => {
  it('accepts descriptive local council and board measure titles', () => {
    for (const title of [
      'An ordinance limiting rent increases for fixture tenants',
      'Approve a tax abatement agreement with Fixture Corp',
      'Appointment to the Fixture Library Board',
      'Item 1. Contract for street resurfacing, phase 1.',
      'Ordinance 2026-14 establishing stormwater drainage fees',
      'Resolution 2025-88 authorizing park trail construction grant',
      'Consent to assignment of municipal airport hangar lease',
      'Resolution establishing public comment procedures for zoning hearings',
      'Budget amendment for fire station roof repairs',
    ]) {
      expect(unreadableLocalTitleReason(title), title).toBeNull();
      expect(isReadableLocalTitle(title), title).toBe(true);
    }
  });

  it('holds empty, punctuation-only, and placeholder titles', () => {
    for (const title of [null, undefined, '', '   ', '---', '...', 'N/A', 'TBD', 'Untitled']) {
      expect(unreadableLocalTitleReason(title), String(title)).toBe('empty');
      expect(isReadableLocalTitle(title), String(title)).toBe(false);
    }
  });

  it('holds bare numbers and item or bill identifiers without descriptive words', () => {
    for (const title of [
      '123',
      '#42',
      '2026-0412',
      'Item 4',
      'Item #4a',
      'Agenda Item 12',
      'Item 3.2',
      'File 25-019',
      'Ord. 2026-14',
      'Ordinance No. 2026-14',
      'Res. 25-102',
      'Resolution 2026-05',
      'CB-12-2026',
      'R-2026-004',
      'II.A',
    ]) {
      expect(unreadableLocalTitleReason(title), title).toBe('bare_number');
    }
  });

  it('holds file names and paths', () => {
    for (const title of [
      '2026-03-14_minutes.pdf',
      'agenda_packet_0412.docx',
      'ORD2026-14.pdf',
      'Exhibit_A.xlsx',
      'scan0042.tif',
      'Resolution 2026-14.pdf',
      '/uploads/2026/item-12.pdf',
      'packet.zip',
    ]) {
      expect(unreadableLocalTitleReason(title), title).toBe('file_name');
    }
  });

  it('holds consent agenda headers and generic procedural stubs', () => {
    for (const title of [
      'Consent Agenda',
      'Consent Calendar',
      'Approve Consent Agenda',
      'Approval of the Consent Agenda',
      'Consent Agenda Items 1-12',
      'Consent',
    ]) {
      expect(unreadableLocalTitleReason(title), title).toBe('consent_agenda');
    }
    for (const title of [
      'Approval of Minutes',
      'Approval of the minutes of December 2, 2025',
      'Approve Agenda',
      'Adoption of the Agenda',
      'Adjournment',
      'Motion to Adjourn',
      'Call to Order',
      'Roll Call',
      'Executive Session',
      'Closed Session',
      'Public Comment',
      'New Business',
    ]) {
      expect(unreadableLocalTitleReason(title), title).toBe('procedural_stub');
    }
  });
});
