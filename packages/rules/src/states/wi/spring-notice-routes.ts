// Verified Wisconsin town and village spring nomination routes projected from data/wi-spring-notices.json.
// Pure data module (no node: imports) so @citizenrun/rules stays pure and browser/worker-safe.
import type { IsoDate, LocalTime } from '../../types.ts';

export type WiNominationRoute = 'caucus' | 'nomination_papers' | 'unknown';

export type WiSpringNoticeRouteEntry = {
  readonly censusKey: string;
  readonly unitKind: 'city' | 'village' | 'town' | 'school';
  readonly unitName: string;
  readonly noticeUrl: string;
  readonly nominationRoute?: WiNominationRoute;
  readonly caucusDate?: IsoDate | null;
  readonly caucusTime?: LocalTime | null;
};

export const WI_SPRING_NOTICE_ROUTES: readonly WiSpringNoticeRouteEntry[] = Object.freeze([
  {
    censusKey: 'census:115165',
    unitKind: 'town',
    unitName: 'Bristol',
    noticeUrl:
      'https://storage.googleapis.com/juniper-media-library/316/2026/11/2027%20Spring%20Type%20A.Nom%20Papers.Town.pdf',
    nominationRoute: 'nomination_papers',
  },
  {
    censusKey: 'census:115270',
    unitKind: 'town',
    unitName: 'Richmond',
    noticeUrl: 'https://townofrichmondwi.gov/news-and-notices/town-of-richmond-notice-of-caucus-3/',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:136650',
    unitKind: 'town',
    unitName: 'Herman',
    noticeUrl:
      'https://storage.googleapis.com/juniper-media-library/502/2026/12/Type%20A.Caucus.%20.pdf',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:136762',
    unitKind: 'town',
    unitName: 'Avon',
    noticeUrl:
      'https://storage.googleapis.com/juniper-media-library/208/2026/11/Type%20A%20Caucus%20Notice.pdf',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:177121',
    unitKind: 'village',
    unitName: 'Marshall',
    noticeUrl:
      'https://www.marshall-wi.com/vertical/sites/%7B498F1B85-D11A-471F-B2FD-985DC8706117%7D/uploads/Type_A.Nom_Papers.Village_spring.pdf',
    nominationRoute: 'nomination_papers',
  },
  {
    censusKey: 'census:177407',
    unitKind: 'town',
    unitName: 'Rubicon',
    noticeUrl:
      'https://storage.googleapis.com/juniper-media-library/398/2026/11/Caucus%202027%20postiing%20and%20election%201.pdf',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:177423',
    unitKind: 'town',
    unitName: 'New Haven',
    noticeUrl:
      'https://storage.googleapis.com/juniper-media-library/485/2026/11/2027-04-06%20Type%20A%20Notice%20of%20Spring%20Election%20&%20Caucus.pdf',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:177445',
    unitKind: 'town',
    unitName: 'Waupun',
    noticeUrl:
      'https://storage.googleapis.com/juniper-media-library/626/2026/11/Type%20A_%20NOTICE%20OF%20SPRING%20ELECTION-Caucus.pdf',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:177473',
    unitKind: 'town',
    unitName: 'Kingston',
    noticeUrl: 'https://www.townofkingstongreenlakecountywi.gov/notice-of-spring-election-caucus/',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:177586',
    unitKind: 'town',
    unitName: 'Greenfield',
    noticeUrl:
      'https://img1.wsimg.com/blobby/go/ca77a704-57e3-4819-8e73-2f7efed73b25/Type%20A%20Caucus%20462027.pdf',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:177815',
    unitKind: 'town',
    unitName: 'Poy Sippi',
    noticeUrl: 'https://tn.poysippi.wi.gov/CMS/files/NOTICE%20OF%20TOWN%20CAUCUS.pdf',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:184069',
    unitKind: 'village',
    unitName: 'Albany',
    noticeUrl:
      'https://storage.googleapis.com/juniper-media-library/163/2026/11/Type%20A%20Village%20Caucus%20April%202027%2018pt.pdf',
    nominationRoute: 'caucus',
  },
  {
    censusKey: 'census:209881',
    unitKind: 'town',
    unitName: 'New Glarus',
    noticeUrl:
      'https://storage.googleapis.com/juniper-media-library/296/2026/11/Type%20A.Nom%20Papers.Town%20Spring%202027%20FINAL.pdf',
    nominationRoute: 'nomination_papers',
  },
  {
    censusKey: 'census:211897',
    unitKind: 'town',
    unitName: 'Colfax',
    noticeUrl: 'https://www.townofcolfax.com/events/ZYQ27GTE09/notice-of-caucus',
    nominationRoute: 'caucus',
  },
]);
