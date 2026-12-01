// TEST-forms-fill `petition sheets` and `the packet wording`, on forms the test builds, read back
// as text with unpdf.
import { fillForm } from '@citizenrun/shared/forms';
import type { FormFieldMap, FormValues } from '@citizenrun/shared/forms';
import { extractText, getDocumentProxy } from 'unpdf';
import { describe, expect, it } from 'vitest';
import { fixturePetitionSheet, fixtureThreePageForm } from './forms.fixtures.ts';

const NOTICE =
  'Prepared from official forms on November 2, 2026. Confirm with your election office before filing.';

const VALUES: FormValues = {
  name: 'Fixture Candidate',
  address: null,
  office: 'Fixture Office',
  district: null,
  election_date: null,
  party: null,
};

type Field = NonNullable<FormFieldMap>['fields'][number];

function field(pdfName: string, source: Field['source']): Field {
  return { pdfName, type: 'text', source, optionValue: null, maxLength: null, note: null };
}

async function pageTexts(bytes: Uint8Array): Promise<readonly string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const { text } = await extractText(pdf, { mergePages: false });
  return text.map((page) => page.replace(/\s+/g, ' '));
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('fillForm on built forms', () => {
  it('petition sheets', async () => {
    const rowsPerSheet = 20;
    const copies = Math.ceil((100 * 1.25) / rowsPerSheet);
    expect(copies).toBe(7);
    const map: FormFieldMap = {
      fields: [field('candidate', 'name'), field('office', 'office')],
      neverFill: [],
      flatten: true,
      rowsPerSheet,
    };
    const result = await fillForm(await fixturePetitionSheet(rowsPerSheet), map, VALUES, {
      copies,
      packetNotice: NOTICE,
    });
    if (result.kind !== 'filled') {
      throw new Error(result.kind);
    }
    const pages = await pageTexts(result.bytes);
    expect(pages).toHaveLength(7);
    for (const page of pages) {
      expect(count(page, 'Fixture Candidate')).toBe(1);
      expect(count(page, 'Fixture Office')).toBe(1);
      expect(page).toContain(NOTICE);
    }
  });

  it('the packet wording', async () => {
    const map: FormFieldMap = {
      fields: [field('candidate', 'name')],
      neverFill: [],
      flatten: true,
      rowsPerSheet: null,
    };
    const result = await fillForm(await fixtureThreePageForm(), map, VALUES, {
      copies: 1,
      packetNotice: NOTICE,
    });
    if (result.kind !== 'filled') {
      throw new Error(result.kind);
    }
    const pages = await pageTexts(result.bytes);
    expect(pages).toHaveLength(3);
    for (const page of pages) {
      expect(page).toContain(NOTICE);
    }
  });
});
