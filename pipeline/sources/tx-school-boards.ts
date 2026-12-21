// Only boards with an independently documented, unnumbered, district-wide
// contest. AskTED's person count says nothing about a district's election method.
// The two identifiers on the left are TEA's, not Census or federal FIPS numbers.
export const texasBoards = [
  {
    key: 'shallowater-isd-trustees',
    district: '152909',
    county: '152',
    countyName: 'LUBBOCK COUNTY',
    name: 'Shallowater',
    pid: 'census:118803',
    tiger: 'tiger:unsd:4839870',
    fips: '48303',
    source: 'https://shallowaterisd.net/326929_2',
  },
  {
    key: 'whitney-isd-trustees',
    district: '109911',
    county: '109',
    countyName: 'HILL COUNTY',
    name: 'Whitney',
    pid: 'census:183001',
    tiger: 'tiger:unsd:4845720',
    fips: '48217',
    source:
      'https://resources.finalsite.net/images/v1688026882/whitneyk12txus/rtdw5jeqoo1luuquwmld/BoardMemberElectionInformation.pdf',
  },
] as const;
