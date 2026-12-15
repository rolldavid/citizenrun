import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';
import { HOUSE_LDA_FORMAT, parseLd203Xml, parseLd2Xml } from '../sources/house-lda.ts';
import type { HouseLdaFormat } from '../sources/house-lda.ts';
import { CaptureUsageError, cutLdaXml, runHouseLdaCapture } from './house-lda-capture.ts';

const FORMAT = HOUSE_LDA_FORMAT as HouseLdaFormat;
const LOBBYIST = join(
  import.meta.dirname,
  '..',
  'sources',
  '__fixtures__',
  'house-lda',
  'zz-ld203-lobbyist.xml',
);

async function organisationReport(): Promise<string> {
  // The made-up lobbyist's report turned into an organisation's, every other element left in.
  return (await readFile(LOBBYIST, 'utf8'))
    .replace('<filerType>L<', '<filerType>O<')
    .replace('<name>Fixture Lobbyist Leadership PAC</name>', '<name>Fixture &amp; Sons PAC</name>');
}

const LD2 = `<?xml version="1.0" encoding="utf-8"?>
<LOBBYINGDISCLOSURE2>
  <organizationName>Fixture Registrant Group</organizationName>
  <firstName>Fixture</firstName>
  <lastName>Lobbyist</lastName>
  <address1>123 Fixture St</address1>
  <contactIntlPhone>919-555-0100</contactIntlPhone>
  <senateID>400990-7</senateID>
  <houseID>400990007</houseID>
  <income>10000.00</income>
  <signedDate>8/1/2026 9:00:00 AM</signedDate>
  <alis>
    <ali_info>
      <issueAreaCode>TAX</issueAreaCode>
      <lobbyists><lobbyist><lobbyistFirstName>Fixture</lobbyistFirstName></lobbyist></lobbyists>
    </ali_info>
  </alis>
  <updates><clientAddress>123 Fixture St</clientAddress></updates>
</LOBBYINGDISCLOSURE2>
`;

describe('house-lda-capture', () => {
  it("refuses an individual lobbyist's report", async () => {
    const xml = await readFile(LOBBYIST, 'utf8');
    expect(() => cutLdaXml(xml, 'ld203', FORMAT, '799999999')).toThrow(CaptureUsageError);
    expect(() => cutLdaXml(LD2, 'ld203', FORMAT, '1')).toThrow(CaptureUsageError);
  });

  it('an LD-203 organisation report keeps only the elements the parser reads and names the rest by group', async () => {
    const xml = await organisationReport();
    const cut = cutLdaXml(xml, 'ld203', FORMAT, '799999998');
    const text = Buffer.from(cut.bytes).toString('utf8');
    for (const value of [
      'Lobbyist',
      'Fixture Prefix',
      '123 Fixture St',
      'Testville',
      'contribution',
      'Fixture Member',
    ]) {
      expect(text).not.toContain(value);
    }
    expect(text).toContain('<name>Fixture &amp; Sons PAC</name>');
    const from = { filingId: '799999998', year: 2026, period: 'MidYear' };
    expect(parseLd203Xml(text, FORMAT, from)).toEqual(parseLd203Xml(xml, FORMAT, from));
    expect(cut.transformations[0]).toBe(
      'cut to filerType, organizationName, senateRegID, houseRegID, pacs/pac/name of filing 799999998',
    );
    expect(cut.transformations.slice(1).map((t) => t.slice(0, t.indexOf(':')))).toEqual([
      'removed the lobbyists',
      'removed the contact person, telephone and email',
      'removed the addresses',
      'removed the contribution and expense items',
      'removed the other elements',
    ]);
    expect(cut.transformations.join(' ')).toContain('contributions');
    expect(cut.transformations.every((t) => t.length <= 200)).toBe(true);
  });

  it('an LD-2 report keeps the ids, name, filing date and issue codes and parses the same', () => {
    const cut = cutLdaXml(LD2, 'ld2', FORMAT, '301999999');
    const text = Buffer.from(cut.bytes).toString('utf8');
    expect(looksPersonal(text)).toBe(false);
    expect(text).not.toContain('Lobbyist');
    expect(parseLd2Xml(text, FORMAT)).toEqual(parseLd2Xml(LD2, FORMAT));
    expect(cut.transformations).toEqual([
      'cut to organizationName, senateID, houseID, signedDate, alis/ali_info/issueAreaCode of filing 301999999',
      'removed the lobbyists: alis/ali_info/lobbyists',
      'removed the contact person, telephone and email: firstName, lastName, contactIntlPhone',
      'removed the addresses: address1',
      'removed the contribution and expense items: income',
      'removed the other elements: updates',
    ]);
  });

  it('exits 2 with format_unrecorded and makes no request while the format is null', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(await runHouseLdaCapture(['lists', '--out', 'unused'], null)).toBe(2);
      expect(write).toHaveBeenCalledWith('format_unrecorded\n');
    } finally {
      write.mockRestore();
    }
  });
});
