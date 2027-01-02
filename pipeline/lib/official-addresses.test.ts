import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sendableAddress } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

// The addresses of official pages in `data/` are sent with the facts they prove (D-1140). The check
// for personal data may hold back none of them but those listed here, each with its reason.
const HELD: Readonly<Record<string, string>> = {
  'https://cfb.mn.gov/reports-and-data/self-help/data-downloads/campaign-finance/?download=-2026985457':
    'the number of a download reads as a phone; the pipeline fetches it and no answer sends it',
  'https://maplight.atlassian.net/wiki/rest/api/content/2763390977/child/attachment?limit=100&expand=version':
    'the Confluence content id reads as a phone; the pipeline fetches it and no answer sends it',
  'https://services1.arcgis.com/BkFxaEFNwHqX3tAw/arcgis/rest/services/FS_VCGI_VT_Municipal_Voting_Districts_SP_v1/FeatureServer/0/query?where=HASWARDS%3D%27Yes%27+AND+TOWNGEOID+IN+%28%275000710675%27%2C%275001161675%27%2C%275002161225%27%2C%275002303175%27%2C%275002346000%27%29&outFields=TOWNGEOID%2CWARD&returnGeometry=true&outSR=4326&f=geojson':
    'the 10-digit Vermont Census county-subdivision GEOID reads as a phone; the pipeline fetches it and no answer sends it',
  'https://services1.arcgis.com/BkFxaEFNwHqX3tAw/arcgis/rest/services/FS_VCGI_VT_Municipal_Voting_Districts_SP_v1/FeatureServer/0/query?where=TOWNGEOID%3D%275000710675%27+AND+LCLDIST+IS+NOT+NULL&outFields=LCLDIST&returnGeometry=true&outSR=4326&f=geojson':
    'the 10-digit Vermont Census county-subdivision GEOID reads as a phone; the pipeline fetches it and no answer sends it',
};

const ROOT = join(import.meta.dirname, '../../data');
const ADDRESS = /https?:\/\/[^\s"'<>`\\]+/g;

function addressesOnFile(): Set<string> {
  const found = new Set<string>();
  for (const entry of readdirSync(ROOT, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && /\.(?:ya?ml|json|csv|xml)$/.test(entry.name)) {
      for (const [address] of readFileSync(join(entry.parentPath, entry.name), 'utf8').matchAll(
        ADDRESS,
      )) {
        found.add(address.replace(/[),.;\]}]+$/, ''));
      }
    }
  }
  return found;
}

describe('the addresses of official pages on file', () => {
  it('are sent, but for a short list', () => {
    const addresses = [...addressesOnFile()];
    expect(addresses.length).toBeGreaterThan(10_000);
    const held = addresses.filter((address) => sendableAddress(address) === null);
    expect(held.toSorted()).toEqual(Object.keys(HELD).toSorted());
  });
});
