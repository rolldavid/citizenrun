// The made-up body pages of the parser and body-facts tests: each in the markup of one page family,
// with fixture names and fixture hosts only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const BODY_FIXTURES = {
  legistar: {
    file: 'zz-legistar-department.html',
    url: 'https://fixturecity.legistar.com/DepartmentDetail.aspx?ID=12345&GUID=0000',
  },
  civicplusDirectory: {
    file: 'zz-civicplus-directory.html',
    url: 'https://www.fixturecounty.example.gov/Directory.aspx?did=7',
  },
  civicplusWidget: {
    file: 'zz-civicplus-widget.html',
    url: 'https://www.fixturetown.example.gov/140/City-Council',
  },
  finalsite: {
    file: 'zz-finalsite-board.html',
    url: 'https://www.fixtureschools.example.org/board-of-education/board-members',
  },
  table: {
    file: 'zz-table-board.html',
    url: 'https://www.fixturevalleywater.example.org/board',
  },
} as const;

export type BodyFixture = keyof typeof BODY_FIXTURES;

/** The HTML of a fixture page. */
export function bodyFixtureHtml(name: BodyFixture): string {
  return readFileSync(join(import.meta.dirname, BODY_FIXTURES[name].file), 'utf8');
}
