// The states of the whole country under the zoom their numbers begin at: which district each is, where
// the middle of its people is, and where its two postal letters lie wholly inside it. The letters are
// measured on the shapes of `state-paths.ts` as the map writes them (`stateLettersSize`, bold): clear of
// every border by at least `LETTERS_CLEAR` points from the zoom given on. Another size is another
// measurement.

import type { LETTERS_FROM } from './layer-order';

/** `fips`: the state's number in the Census Bureau's files, which the key of its district ends with. */
export type CountryStateRow = {
  fips: string;
  /** districts.id: the same in every environment, made from the key of the district (L-civic-id). */
  districtId: string;
  /**
   * The middle of its people. Source: U.S. Census Bureau, Centers of Population by State, 2020
   * (www2.census.gov/geo/docs/reference/cenpop2020/CenPop2020_Mean_ST.txt), to a hundredth of a degree.
   */
  people: readonly [lng: number, lat: number];
  /** Where the letters stand, and the zoom they are drawn from; null for a state too small for them. */
  letters: { at: readonly [lng: number, lat: number]; from: (typeof LETTERS_FROM)[number] } | null;
};

/** How far the letters stay from every border, in points. */
export const LETTERS_CLEAR = 0.7;

/** Too narrow for its letters: they stand in the Gulf beside it. */
export const LETTERS_BESIDE: readonly string[] = ['FL'];

/**
 * The states too small for a finger here, by region. A press on one of them opens the region, where
 * each has its number.
 */
export const SMALL_STATES: readonly (readonly string[])[] = [
  ['CT', 'MA', 'NH', 'RI', 'VT'],
  ['DC', 'DE', 'MD', 'NJ'],
];

// prettier-ignore
export const COUNTRY_STATES: Readonly<Record<string, CountryStateRow>> = {
  AL: { fips: '01', people: [-86.75, 33.02], districtId: '06618904-08ce-5eea-96b2-3cfd2e0f5259', letters: { at: [-86.74, 31.93], from: 1.8 } },
  AR: { fips: '05', people: [-92.71, 35.2], districtId: '8c601184-ea8a-5616-84d5-2493bbb88bc2', letters: { at: [-92.49, 35.37], from: 1.8 } },
  AZ: { fips: '04', people: [-111.88, 33.37], districtId: '45ac470e-6063-5c71-9d91-baf124ca4f66', letters: { at: [-111.67, 34.29], from: 1.8 } },
  CA: { fips: '06', people: [-119.35, 35.49], districtId: 'a5fbaf32-1e26-5b4c-b8ed-bc4266ce819c', letters: { at: [-119.66, 36.66], from: 1.8 } },
  CO: { fips: '08', people: [-105.19, 39.53], districtId: '6ca9637b-510a-57f1-97bb-642fc0c20ce5', letters: { at: [-105.55, 39.0], from: 1.8 } },
  CT: { fips: '09', people: [-72.88, 41.49], districtId: '2545d04e-1dfc-5bc4-bd65-145ec9e2ac68', letters: null },
  DC: { fips: '11', people: [-77.01, 38.91], districtId: 'f70ab596-11a4-561a-acd5-68765b2ee54b', letters: null },
  DE: { fips: '10', people: [-75.55, 39.33], districtId: '2688ad2b-8d8d-5c55-841f-c17444170efc', letters: null },
  FL: { fips: '12', people: [-81.64, 27.84], districtId: 'ef5b6e8c-f60f-5977-a5ac-bfaf059ce218', letters: { at: [-84.6, 27.7], from: 1.8 } },
  GA: { fips: '13', people: [-83.89, 33.41], districtId: '649b1425-92c2-5665-8ba5-4b1e6b26cc2e', letters: { at: [-83.15, 32.01], from: 1.8 } },
  IA: { fips: '19', people: [-93.04, 41.94], districtId: '8cdbbb5d-7e63-5157-abba-23a535212466', letters: { at: [-93.5, 42.07], from: 1.8 } },
  ID: { fips: '16', people: [-115.22, 44.22], districtId: '15040ddd-af18-5e6f-a3a4-debd6c5db0c2', letters: { at: [-114.82, 43.9], from: 1.8 } },
  IL: { fips: '17', people: [-88.37, 41.31], districtId: '5c17a5d1-e976-59aa-b3b0-c2d248f1e8b5', letters: { at: [-89.19, 40.07], from: 1.8 } },
  IN: { fips: '18', people: [-86.25, 40.14], districtId: '65e8db8a-ed85-5947-91c5-018c102477a3', letters: { at: [-86.17, 39.91], from: 1.95 } },
  KS: { fips: '20', people: [-96.41, 38.48], districtId: '4384da6f-eaa3-5d69-92af-755c5edca3b2', letters: { at: [-98.38, 38.48], from: 1.8 } },
  KY: { fips: '21', people: [-85.26, 37.84], districtId: '69e32324-fc31-5f0a-9ee4-570a6a174b3a', letters: { at: [-84.32, 37.58], from: 1.95 } },
  LA: { fips: '22', people: [-91.47, 30.7], districtId: 'bfbab75b-ad02-5469-98ec-0bf9e97f7f6a', letters: { at: [-92.62, 32.28], from: 2.25 } },
  MA: { fips: '25', people: [-71.35, 42.27], districtId: 'f1c7cc67-54cc-54e5-b304-4a9ec297cff5', letters: null },
  MD: { fips: '24', people: [-76.8, 39.14], districtId: 'cb295c85-2524-5d2f-aac2-52ea0fae2da7', letters: null },
  ME: { fips: '23', people: [-69.76, 44.27], districtId: 'b13b38cd-32ba-52c0-bd4d-d1149471c2eb', letters: { at: [-69.14, 45.13], from: 2.25 } },
  MI: { fips: '26', people: [-84.21, 42.86], districtId: '61a880e0-9f29-5deb-84b1-d0c4b2c4e65c', letters: { at: [-84.68, 42.86], from: 1.95 } },
  MN: { fips: '27', people: [-93.56, 45.19], districtId: '5e4f3e2d-7439-50fa-9c3f-aa08ac697a43', letters: { at: [-94.48, 47.4], from: 1.8 } },
  MO: { fips: '29', people: [-92.23, 38.43], districtId: '05cb5762-dc12-5eb3-9ee9-e3d105b69da8', letters: { at: [-92.47, 37.9], from: 1.95 } },
  MS: { fips: '28', people: [-89.57, 32.58], districtId: '455bbbb0-718f-581c-88a7-de1dc837e563', letters: { at: [-89.69, 33.29], from: 2.25 } },
  MT: { fips: '30', people: [-111.32, 46.76], districtId: '3a49b47b-da8b-5334-90fd-c5717bd2e9c5', letters: { at: [-109.64, 47.03], from: 1.8 } },
  NC: { fips: '37', people: [-79.68, 35.54], districtId: 'dc14e700-b5ed-5798-a4b6-b500365835e7', letters: { at: [-78.9, 35.67], from: 1.8 } },
  ND: { fips: '38', people: [-99.44, 47.34], districtId: '99543dfc-b441-5ed7-9040-a0ac494ed33e', letters: { at: [-100.47, 47.45], from: 1.8 } },
  NE: { fips: '31', people: [-97.22, 41.17], districtId: '88e03c52-a416-5866-ac5c-15fc1d4b8966', letters: { at: [-99.81, 41.53], from: 1.8 } },
  NH: { fips: '33', people: [-71.46, 43.15], districtId: '6c57fccd-86e5-5d14-b894-8bffe2749e28', letters: null },
  NJ: { fips: '34', people: [-74.42, 40.44], districtId: 'ea93cb12-c4fb-599f-b2f9-326e9ea2933f', letters: null },
  NM: { fips: '35', people: [-106.33, 34.61], districtId: 'd9874bf7-d30a-5e5b-9599-d38dda46f459', letters: { at: [-106.11, 34.42], from: 1.8 } },
  NV: { fips: '32', people: [-116.17, 37.02], districtId: '87b8035c-7ce3-5b59-b14f-4569bfb43aaf', letters: { at: [-116.65, 39.36], from: 1.8 } },
  NY: { fips: '36', people: [-74.59, 41.47], districtId: 'c01d7c72-da35-5a75-80b6-52e90d168614', letters: { at: [-75.16, 42.67], from: 1.95 } },
  OH: { fips: '39', people: [-82.8, 40.44], districtId: '9b248793-6a2f-5239-90ca-16670463b6ce', letters: { at: [-82.84, 40.39], from: 1.8 } },
  OK: { fips: '40', people: [-96.85, 35.61], districtId: '1025e4b0-102c-541c-a8cd-6f2fdf350b4e', letters: { at: [-97.51, 35.58], from: 1.8 } },
  OR: { fips: '41', people: [-122.59, 44.75], districtId: '31abfb6c-d383-57b4-97b9-ead8a377815a', letters: { at: [-120.55, 43.91], from: 1.8 } },
  PA: { fips: '42', people: [-76.97, 40.44], districtId: 'a9281b65-46e5-50ba-b6dd-01e6b9286f02', letters: { at: [-77.8, 40.87], from: 1.8 } },
  RI: { fips: '44', people: [-71.45, 41.76], districtId: '29b60274-a133-55db-8056-703c1542b5e7', letters: null },
  SC: { fips: '45', people: [-81.0, 34.02], districtId: 'ef2ef9ed-6165-5f6d-b301-0faa080f31a2', letters: { at: [-80.49, 33.8], from: 2.1 } },
  SD: { fips: '46', people: [-98.92, 43.99], districtId: '5b4f9960-8407-5081-aa45-6c761828c864', letters: { at: [-100.23, 44.44], from: 1.8 } },
  TN: { fips: '47', people: [-86.33, 35.82], districtId: '9b379dc3-8b9a-5595-b219-55cc1bb6b6f8', letters: { at: [-86.32, 35.81], from: 1.8 } },
  TX: { fips: '48', people: [-97.33, 30.91], districtId: '0ccb4c34-0980-5202-86ff-c8d5c7bf6cfe', letters: { at: [-99.36, 31.49], from: 1.8 } },
  UT: { fips: '49', people: [-111.95, 40.39], districtId: '1b124192-670b-5090-a363-ab9fa654169c', letters: { at: [-111.73, 39.24], from: 1.8 } },
  VA: { fips: '51', people: [-77.77, 37.85], districtId: '1ebb020c-2309-5039-95aa-30bb8547b67c', letters: { at: [-78.48, 37.28], from: 1.95 } },
  VT: { fips: '50', people: [-72.82, 44.1], districtId: 'db452f27-3d12-5a9a-9ed3-5e3e1d525579', letters: null },
  WA: { fips: '53', people: [-121.63, 47.33], districtId: 'c158559e-e4b0-5223-bf5f-2fce18aa226f', letters: { at: [-119.83, 47.17], from: 1.8 } },
  WI: { fips: '55', people: [-89.03, 43.72], districtId: '3af6481d-9732-5f25-8afb-2449efe06cd4', letters: { at: [-89.96, 45.01], from: 1.8 } },
  WV: { fips: '54', people: [-80.67, 38.82], districtId: '464d8f7a-7b9b-5f6a-ae66-d493868c5791', letters: { at: [-81.09, 38.42], from: 2.7 } },
  WY: { fips: '56', people: [-106.98, 42.69], districtId: '09a5eaa3-a6e5-5fda-84cc-24e34599a2ee', letters: { at: [-107.55, 43.0], from: 1.8 } },
};
