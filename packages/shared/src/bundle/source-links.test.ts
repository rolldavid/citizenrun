import { describe, expect, it } from 'vitest';
import { namedWords } from './known-words.ts';
import { namelessSource } from './source-links.ts';

// The address of an answer's source. Every place and person is invented.

const unit = {
  name: 'Wren County',
  kind: 'county',
  state: 'PA',
  website: 'https://www.wrenlocal.example/',
  countyWebsite: null,
};
const source = (address: string) =>
  namelessSource(address, namedWords(['County Commissioner', 'Wren County', 'Pennsylvania']), unit);

describe('namelessSource', () => {
  it.each([
    'https://www.wrencounty.gov/DocumentCenter/View/7586/SUMMARY-PDF',
    'https://www.co.wren.pa.us/getmedia/a6562cee-f1ff-44e0-b12f-ccea0e13b5fd/2023-General-Election-Summary-Results-Official.pdf',
    'https://www.wrencountypa.org/wp-content/uploads/November-7-2023-Official-Summary.pdf',
    'https://www.wrenlocal.example/council/minutes?id=12',
    'https://www.legis.state.pa.us/statutes/Title25/Chapter7/Section-702.html',
    'https://results.enr.clarityelections.com/PA/Wren/115000/',
    'https://wrencounty.legistar.com/Calendar.aspx',
    'https://electionresults.wrencountypa.gov/2023/summary.pdf',
  ])('links %s', (address) => {
    expect(source(address)).toEqual({ url: address, publisher: null });
  });

  it.each([
    ['https://www.facebook.com/dale.whitcomb/posts/12345', 'facebook.com'],
    ['https://dalewhitcomb.blogspot.com/2026/03/news.html', null],
    ['https://whitcomb.legistar.com/Calendar.aspx', null],
    ['https://whitcomb.wrencounty.gov/minutes', null],
    ['https://dale-whitcomb.municode.com/', null],
    ['https://www.whitcomb.gov/minutes', null],
    ['https://cole.wrencounty.gov/minutes', null],
    ['https://newhouse.wrencounty.gov/minutes', null],
    ['https://whitcombcounty.gov/minutes', null],
    ['https://whitcomb@www.wrencounty.gov/minutes', null],
    ['https://www.dalewhitcomb.example/news', null],
    ['https://www.wrencounty.gov/staff/dale-whitcomb', 'wrencounty.gov'],
    ['https://www.wrencounty.gov/docs/Dale-Whitcomb-resignation-letter.pdf', 'wrencounty.gov'],
    ['https://www.wrencounty.gov/docs/dalewhitcomb2026.pdf', 'wrencounty.gov'],
    ['https://www.wrencounty.gov/minutes?member=Whitcomb', 'wrencounty.gov'],
    ['https://www.wrencounty.gov/docs/Whit%63omb.pdf', 'wrencounty.gov'],
    ['https://www.wrenlocal.example/council#whitcomb', 'wrenlocal.example'],
  ])('withholds %s and says whose site it is where that names nobody', (address, publisher) => {
    expect(source(address)).toEqual({ url: null, publisher });
  });
});
