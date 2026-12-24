import { insertJurisdiction, insertOffice } from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// D-1110: the official pages of an office's governing body, from the stored row to the API's answer
// and the public page.

const BODY_PAGE = 'https://town.example.test/select-board';
const CONTACT = 'https://town.example.test/contact';
const PROOF = {
  source_url: 'https://town.example.test/',
  quote: 'Fixture page quote.',
  confidence: 'high',
  checked_at: '2026-12-01T12:00:00.000Z',
};

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function read(path: string): Promise<string> {
  const response = await testApp.request.get(path);
  const text = await response.text();
  expect(response.status, `${path} ${text.slice(0, 300)}`).toBe(200);
  return text;
}

async function linksOf(
  overrides: Parameters<typeof insertOffice>[1],
): Promise<{ bodyPageUrl: string | null; contactUrl: string | null; page: string }> {
  const { db } = testApp.deps;
  const town = await insertJurisdiction(db, { kind: 'city', name: 'Fixture Alder town' });
  const office = await insertOffice(db, {
    jurisdictionId: town.id,
    bodyPageUrl: BODY_PAGE,
    contactUrl: CONTACT,
    fieldMeta: { body_page_url: PROOF, contact_url: PROOF },
    ...overrides,
  });
  const { bodyPageUrl, contactUrl } = OfficeDetailSchema.parse(
    JSON.parse(await read(`/v1/offices/${office.id}`)),
  );
  const page = await read(`/office/${office.slug}`);
  // The hero alone: the page's data block holds the same addresses.
  return { bodyPageUrl, contactUrl, page: page.slice(0, page.indexOf('</section>')) };
}

describe('the official pages of an office', () => {
  it("a town's mayor: both links, and the contact link names the town", async () => {
    const { page, ...links } = await linksOf({
      officeTypeId: 'mayor',
      title: 'Fixture Alder town Mayor',
    });
    expect(links).toEqual({ bodyPageUrl: BODY_PAGE, contactUrl: CONTACT });
    const rel = 'rel="nofollow noopener noreferrer"';
    expect(page).toContain(`href="${BODY_PAGE}" ${rel}>Official page</a>`);
    expect(page).toContain(`href="${CONTACT}" ${rel}>Contact the town</a>`);
  });

  it('a link with no proof is not sent and not on the page', async () => {
    const { page, ...links } = await linksOf({ officeTypeId: 'mayor', fieldMeta: {} });
    expect(links).toEqual({ bodyPageUrl: null, contactUrl: null });
    expect(page).not.toContain('Official page');
    expect(page).not.toContain('Contact the');
  });

  it('a judge and a prosecutor have no contact link', async () => {
    for (const officeTypeId of ['trial-judge', 'district-attorney']) {
      const { page, ...links } = await linksOf({ officeTypeId });
      expect(links, officeTypeId).toEqual({ bodyPageUrl: BODY_PAGE, contactUrl: null });
      expect(page).not.toContain('Contact the');
      expect(page).not.toContain(CONTACT);
    }
  });
});
