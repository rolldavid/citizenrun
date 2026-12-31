import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import {
  CO_SCHOOL_DISTRICT_ALIASES,
  coMultiCountyContestKey,
  coSchoolBoardTermEndDate,
  coSchoolBoardTermEndYear,
  parseCoSchoolBoardTitle,
  parseCoSpecialDistrictTitle,
  resolveCoSchoolBoardMatch,
  resolveOffice,
  selectActiveCoSchoolBoardWinners,
} from './co.ts';

/** All 373 Colorado 2023 and 2025 Clarity school board contest titles and their Census units. */
const ALL_CO_SCHOOL_TITLE_PAIRS: readonly (readonly [string, string, string, string])[] = [
  [
    '2023',
    'Adams 12 Five Star School District Director - District 1',
    'census:101657',
    'Adams 12 Five Star Schools',
  ],
  [
    '2023',
    'Adams 12 Five Star School District Director - District 2',
    'census:101657',
    'Adams 12 Five Star Schools',
  ],
  [
    '2023',
    'Adams 12 Five Star School District Director - District 5',
    'census:101657',
    'Adams 12 Five Star Schools',
  ],
  [
    '2023',
    'Adams-Arapahoe School District 28J Board of Directors - At Large',
    'census:101659',
    'Adams-Arapahoe School District 28J',
  ],
  [
    '2023',
    'Bennett School District 29J School Director - At Large',
    'census:101655',
    'Bennett School District 29-J',
  ],
  [
    '2023',
    'Byers School District 32J School Board Director',
    'census:201528',
    'Byers School District 32J',
  ],
  [
    '2023',
    'Brighton School District 27J Board of Education Director - District 1',
    'census:210121',
    'School District 27J',
  ],
  [
    '2023',
    'Brighton School District 27J Board of Education Director - District 3',
    'census:210121',
    'School District 27J',
  ],
  [
    '2023',
    'Brighton School District 27J Board of Education Director - District 6',
    'census:210121',
    'School District 27J',
  ],
  [
    '2023',
    'Brighton School District 27J Board of Education Director - District 7',
    'census:210121',
    'School District 27J',
  ],
  [
    '2023',
    'Strasburg School District 31J School Board Director',
    'census:201527',
    'Strasburg School District 31J',
  ],
  [
    '2023',
    'Westminster Public Schools Board Of Education',
    'census:178507',
    'Westminster Public School District',
  ],
  [
    '2023',
    'Alamosa School District RE-11J Director - District 1',
    'census:178509',
    'Alamosa School District RE-11J',
  ],
  [
    '2023',
    'Alamosa School District RE-11J Director - District 2',
    'census:178509',
    'Alamosa School District RE-11J',
  ],
  [
    '2023',
    'Alamosa School District RE-11J Director - District 5',
    'census:178509',
    'Alamosa School District RE-11J',
  ],
  [
    '2023',
    'Alamosa School District RE-11J Director - District 7',
    'census:178509',
    'Alamosa School District RE-11J',
  ],
  [
    '2023',
    'Center Consolidated School District 26 JT Director - District C',
    'census:201536',
    'Center School District 26-JT',
  ],
  [
    '2023',
    'Center Consolidated School District 26 JT Director - At Large',
    'census:201536',
    'Center School District 26-JT',
  ],
  [
    '2023',
    'Sanford School District 6J Director - At Large - Four Year Term',
    'census:116021',
    'Sanford School District 6J',
  ],
  [
    '2023',
    'Sanford School District 6J Director - At Large - Two Year Term',
    'census:116021',
    'Sanford School District 6J',
  ],
  [
    '2023',
    'Arapahoe County School District #6 Littleton Public Schools School Director - At Large',
    'census:213000',
    'Littleton School District 6',
  ],
  [
    '2023',
    'Cherry Creek School District No. 5 Director - District A',
    'census:178511',
    'Cherry Creek School District 5',
  ],
  [
    '2023',
    'Cherry Creek School District No. 5 Director - District B',
    'census:178511',
    'Cherry Creek School District 5',
  ],
  [
    '2023',
    'Cherry Creek School District No. 5 Director - District C',
    'census:178511',
    'Cherry Creek School District 5',
  ],
  [
    '2023',
    'Deer Trail School District 26J Board of Education Director - 4 Year Term',
    'census:204160',
    'Deer Trail School District 26J',
  ],
  [
    '2023',
    'Deer Trail School District 26J Board of Education Director - 2 Year Term',
    'census:204160',
    'Deer Trail School District 26J',
  ],
  [
    '2023',
    'Englewood School District No. 1 School Board Director',
    'census:101658',
    'Englewood School District 1',
  ],
  [
    '2023',
    'Sheridan School District No. 2 Board of Education Director - District B',
    'census:201529',
    'Sheridan School District 2',
  ],
  [
    '2023',
    'Sheridan School District No. 2 Board of Education Director - District D',
    'census:201529',
    'Sheridan School District 2',
  ],
  [
    '2023',
    'Archuleta County School District 50 JT Board of Directors - District 2',
    'census:201530',
    'Archuleta County School District 50-JT',
  ],
  [
    '2023',
    'Archuleta County School District 50 JT Board of Directors - District 3',
    'census:201530',
    'Archuleta County School District 50-JT',
  ],
  [
    '2023',
    'Archuleta County School District 50 JT Board of Directors - District 4',
    'census:201530',
    'Archuleta County School District 50-JT',
  ],
  [
    '2023',
    'Archuleta County School District 50 JT Board of Directors - District 5',
    'census:201530',
    'Archuleta County School District 50-JT',
  ],
  [
    '2023',
    'Bayfield School District 10 Jt-R Board of Directors',
    'census:116037',
    'Bayfield School District 10 JT-R',
  ],
  [
    '2023',
    'Ignacio School District 11JT Board of Directors',
    'census:178544',
    'Ignacio School District 11-JT',
  ],
  [
    '2023',
    'Pritchett School District RE-3 Director - Four-Year Term',
    'census:178514',
    'Pritchett School District RE-3',
  ],
  [
    '2023',
    'Pritchett School District RE-3 Director - Two-Year Term',
    'census:178514',
    'Pritchett School District RE-3',
  ],
  [
    '2023',
    'Springfield School District RE-4 Director - Four-Year Term',
    'census:178515',
    'Springfield School District RE-4',
  ],
  [
    '2023',
    'Springfield School District RE-4 Director - Two-Year Term',
    'census:178515',
    'Springfield School District RE-4',
  ],
  [
    '2023',
    'Boulder Valley School District RE-2 Director - District A',
    'census:101660',
    'Boulder Valley School District RE-2',
  ],
  [
    '2023',
    'Boulder Valley School District RE-2 Director - District C',
    'census:101660',
    'Boulder Valley School District RE-2',
  ],
  [
    '2023',
    'Boulder Valley School District RE-2 Director - District D',
    'census:101660',
    'Boulder Valley School District RE-2',
  ],
  [
    '2023',
    'Boulder Valley School District RE-2 Director - District G',
    'census:101660',
    'Boulder Valley School District RE-2',
  ],
  [
    '2023',
    'Estes Park School District R-3 School Board Director - At Large',
    'census:101670',
    'Estes Park School District R-3',
  ],
  [
    '2023',
    'Thompson School District R2-J Board of Education Director - District A',
    'census:116039',
    'Thompson School District R-2J',
  ],
  [
    '2023',
    'Thompson School District R2-J Board of Education Director - District C',
    'census:116039',
    'Thompson School District R-2J',
  ],
  [
    '2023',
    'Thompson School District R2-J Board of Education Director - District D',
    'census:116039',
    'Thompson School District R-2J',
  ],
  [
    '2023',
    'Thompson School District R2-J Board of Education Director - District G',
    'census:116039',
    'Thompson School District R-2J',
  ],
  [
    '2023',
    'Jefferson County School District R-1 Director - District 3',
    'census:116034',
    'Jefferson County School District R-1',
  ],
  [
    '2023',
    'Jefferson County School District R-1 Director - District 4',
    'census:116034',
    'Jefferson County School District R-1',
  ],
  [
    '2023',
    'Weld RE-8 School District Director - District B',
    'census:116056',
    'Weld County School District RE-8',
  ],
  [
    '2023',
    'Weld RE-8 School District Director - District D',
    'census:116056',
    'Weld County School District RE-8',
  ],
  [
    '2023',
    'Weld RE-8 School District Director - District E',
    'census:116056',
    'Weld County School District RE-8',
  ],
  [
    '2023',
    'Buena Vista School District R-31 Board of Education Director - District 1',
    'census:203022',
    'Buena Vista School District R-31',
  ],
  [
    '2023',
    'Buena Vista School District R-31 Board of Education Director - District 3',
    'census:203022',
    'Buena Vista School District R-31',
  ],
  [
    '2023',
    'Buena Vista School District R-31 Board of Education Director - District 4',
    'census:203022',
    'Buena Vista School District R-31',
  ],
  [
    '2023',
    'Buena Vista School District R-31 Board of Education Director - At Large - 4 Year Term',
    'census:203022',
    'Buena Vista School District R-31',
  ],
  [
    '2023',
    'Buena Vista School District R-31 Board of Education Director - At Large - 2 Year Term',
    'census:203022',
    'Buena Vista School District R-31',
  ],
  [
    '2023',
    'Clear Creek School District RE-1 Director - District A',
    'census:178521',
    'Clear Creek School District RE-1',
  ],
  [
    '2023',
    'Clear Creek School District RE-1 Director - District E',
    'census:178521',
    'Clear Creek School District RE-1',
  ],
  [
    '2023',
    'South Conejos School District RE-10 Director - At Large',
    'census:203023',
    'South Conejos School District RE-10',
  ],
  [
    '2023',
    'Centennial School District R-1 Director - District 1',
    'census:178523',
    'Centennial School District R-1',
  ],
  [
    '2023',
    'Centennial School District R-1 Director - District 5',
    'census:178523',
    'Centennial School District R-1',
  ],
  [
    '2023',
    'Crowley County School District RE1-J Board of Directors - 4 Year Term',
    'census:116022',
    'Crowley County School District RE-1-J',
  ],
  [
    '2023',
    'Crowley County School District RE1-J Board of Directors - 2 Year Term',
    'census:116022',
    'Crowley County School District RE-1-J',
  ],
  [
    '2023',
    'Custer County School District C-1 Board of Directors - At Large',
    'census:178524',
    'Custer County School District C-1',
  ],
  [
    '2023',
    'Florence School District RE-2 Board of Directors - At Large - 4 Year Term',
    'census:101665',
    'Fremont School District RE-2',
  ],
  [
    '2023',
    'Florence School District RE-2 Board of Directors - At Large - 2 Year Term',
    'census:101665',
    'Fremont School District RE-2',
  ],
  [
    '2023',
    'Delta County School District 50J Board of Education Director- District 2',
    'census:178525',
    'Delta County School District 50J',
  ],
  [
    '2023',
    'Delta County School District 50J Board of Education Director- District 3',
    'census:178525',
    'Delta County School District 50J',
  ],
  [
    '2023',
    'Delta County School District 50J Board of Education Director- District 4',
    'census:178525',
    'Delta County School District 50J',
  ],
  [
    '2023',
    'Denver Public Schools Director - At Large',
    'census:203024',
    'Denver County School District 1',
  ],
  [
    '2023',
    'Denver Public Schools Director - District 1',
    'census:203024',
    'Denver County School District 1',
  ],
  [
    '2023',
    'Denver Public Schools Director - District 5',
    'census:203024',
    'Denver County School District 1',
  ],
  [
    '2023',
    'Dolores County School District RE-2J Board of Directors - District A',
    'census:116023',
    'Dolores County School District RE-2',
  ],
  [
    '2023',
    'Dolores County School District RE-2J Board of Directors - District C',
    'census:116023',
    'Dolores County School District RE-2',
  ],
  [
    '2023',
    'Dolores County School District RE-2J Board of Directors - District B',
    'census:116023',
    'Dolores County School District RE-2',
  ],
  [
    '2023',
    'Douglas County School District RE-1 School Board Director - District A',
    'census:178528',
    'Douglas County School District RE-1',
  ],
  [
    '2023',
    'Douglas County School District RE-1 School Board Director - District C',
    'census:178528',
    'Douglas County School District RE-1',
  ],
  [
    '2023',
    'Douglas County School District RE-1 School Board Director - District F',
    'census:178528',
    'Douglas County School District RE-1',
  ],
  [
    '2023',
    'Eagle County School District RE 50J Board of Directors - District A',
    'census:203025',
    'Eagle County School District RE 50',
  ],
  [
    '2023',
    'Eagle County School District RE 50J Board of Directors - District C',
    'census:203025',
    'Eagle County School District RE 50',
  ],
  [
    '2023',
    'Eagle County School District RE 50J Board of Directors - District D',
    'census:203025',
    'Eagle County School District RE 50',
  ],
  [
    '2023',
    'Eagle County School District RE 50J Board of Directors - District E',
    'census:203025',
    'Eagle County School District RE 50',
  ],
  [
    '2023',
    'Roaring Fork School District RE-1 Board of Directors - District B',
    'census:210126',
    'Roaring Fork School District RE-1',
  ],
  [
    '2023',
    'Roaring Fork School District RE-1 Board of Directors - District C',
    'census:210126',
    'Roaring Fork School District RE-1',
  ],
  [
    '2023',
    'Roaring Fork School District RE-1 Board of Directors - District D',
    'census:210126',
    'Roaring Fork School District RE-1',
  ],
  [
    '2023',
    'West Grand School District 1-Jt Board of Directors',
    'census:178536',
    'West Grand School District 1-JT',
  ],
  [
    '2023',
    'Academy School District 20 Board of Directors',
    'census:210125',
    'Academy School District 20',
  ],
  [
    '2023',
    'Big Sandy School District 100J Board of Directors',
    'census:101663',
    'Big Sandy School District 100J',
  ],
  [
    '2023',
    'Cheyenne Mountain School District 12 Board of Directors',
    'census:210122',
    'Cheyenne Mountain School District 12',
  ],
  [
    '2023',
    'Colorado Springs School District 11 Board of Directors',
    'census:101664',
    'Colorado Springs School District 11',
  ],
  [
    '2023',
    'Ellicott School District 22 Board of Directors',
    'census:210123',
    'Ellicott School District 22',
  ],
  [
    '2023',
    'Fountain-Fort Carson School District 8 Board of Directors',
    'census:116027',
    'Fountain School District 8',
  ],
  [
    '2023',
    'Hanover School District 28 Board of Directors',
    'census:178532',
    'Hanover School District 28',
  ],
  [
    '2023',
    'Harrison School District No. 2 Board of Directors',
    'census:210124',
    'Harrison School District 2',
  ],
  [
    '2023',
    'Peyton School District 23JT Board of Directors',
    'census:178533',
    'Peyton School District 23-JT',
  ],
  [
    '2023',
    'Lewis-Palmer School District 38 Board of Directors - District 1',
    'census:116028',
    'Lewis-Palmer School District 38',
  ],
  [
    '2023',
    'Lewis-Palmer School District 38 Board of Directors - District 2',
    'census:116028',
    'Lewis-Palmer School District 38',
  ],
  [
    '2023',
    'Lewis-Palmer School District 38 Board of Directors - District 4',
    'census:116028',
    'Lewis-Palmer School District 38',
  ],
  [
    '2023',
    'Lewis-Palmer School District 38 Board of Directors - District 5',
    'census:116028',
    'Lewis-Palmer School District 38',
  ],
  [
    '2023',
    'Manitou Springs School District 14 Board of Directors',
    'census:188177',
    'Manitou Springs School District 14',
  ],
  [
    '2023',
    'Miami-Yoder School District JT-60 Board of Directors',
    'census:211294',
    'Miami-Yoder School District 60-JT',
  ],
  [
    '2023',
    'Widefield School District 3 Board of Directors',
    'census:212873',
    'Widefield School District 3',
  ],
  [
    '2023',
    'El Paso County School District 49 Board of Directors - District 2',
    'census:178531',
    'School District 49',
  ],
  [
    '2023',
    'El Paso County School District 49 Board of Directors - District 3',
    'census:178531',
    'School District 49',
  ],
  [
    '2023',
    'El Paso County School District 49 Board of Directors - District 5',
    'census:178531',
    'School District 49',
  ],
  [
    '2023',
    'Elizabeth School District C-1 Director - 2 Year Term',
    'census:194295',
    'Elizabeth School District',
  ],
  [
    '2023',
    'Elizabeth School District C-1 Director - 4 Year Term',
    'census:194295',
    'Elizabeth School District',
  ],
  ['2023', 'Kiowa School District C-2 Director', 'census:178530', 'Kiowa School District C-2'],
  [
    '2023',
    'Ca\u00f1on City School District RE-1 Board of Directors - At Large',
    'census:116030',
    'Canon City School District RE-1',
  ],
  [
    '2023',
    'Garfield School District RE-2 Board of Directors - District B',
    'census:178535',
    'Garfield School District RE-2',
  ],
  [
    '2023',
    'Garfield School District RE-2 Board of Directors - District C',
    'census:178535',
    'Garfield School District RE-2',
  ],
  [
    '2023',
    'Garfield School District RE-2 Board of Directors - District D',
    'census:178535',
    'Garfield School District RE-2',
  ],
  [
    '2023',
    'Gilpin County School District RE-1 Director At Large',
    'census:212794',
    'Gilpin County School District RE-1',
  ],
  [
    '2023',
    'Gunnison Watershed School District RE-1J Board of Directors',
    'census:116032',
    'Gunnison Watershed School District RE-1J',
  ],
  [
    '2023',
    'Montrose County School District RE-1J Board of Education Director - District A',
    'census:116040',
    'Montrose County School District RE-1J',
  ],
  [
    '2023',
    'Montrose County School District RE-1J Board of Education Director - District B',
    'census:116040',
    'Montrose County School District RE-1J',
  ],
  [
    '2023',
    'Montrose County School District RE-1J Board of Education Director - District D',
    'census:116040',
    'Montrose County School District RE-1J',
  ],
  [
    '2023',
    'Montrose County School District RE-1J Board of Education Director - District F',
    'census:116040',
    'Montrose County School District RE-1J',
  ],
  [
    '2023',
    'North Park School District R-1 Director - District 1',
    'census:101667',
    'North Park School District R-1',
  ],
  [
    '2023',
    'North Park School District R-1 Director - District 3',
    'census:101667',
    'North Park School District R-1',
  ],
  [
    '2023',
    'North Park School District R-1 Director - District A',
    'census:101667',
    'North Park School District R-1',
  ],
  [
    '2023',
    'North Park School District R-1 Director - District B',
    'census:101667',
    'North Park School District R-1',
  ],
  [
    '2023',
    'North Park School District R-1 Director - District D',
    'census:101667',
    'North Park School District R-1',
  ],
  [
    '2023',
    'Arriba-Flagler School District #20 Board of Directors',
    'census:101668',
    'Arriba-Flagler School District C-20',
  ],
  [
    '2023',
    'Bethune School District R-5 Board of Directors',
    'census:211516',
    'Bethune School District R-5',
  ],
  [
    '2023',
    'Burlington School District RE-6J Board of Directors',
    'census:178540',
    'Burlington School District RE-6J',
  ],
  [
    '2023',
    'Hi-Plains School District R-23 Board of Directors',
    'census:178542',
    'Hi-Plains School District R-23',
  ],
  [
    '2023',
    'Stratton School District R-4 Board of Directors',
    'census:116035',
    'Stratton School District R-4',
  ],
  [
    '2023',
    'Lake County School District R-1 Board of Directors',
    'census:101669',
    'Lake County School District R-1',
  ],
  [
    '2023',
    'Poudre School District R-1 Director - District A',
    'census:178546',
    'Poudre School District R-1',
  ],
  [
    '2023',
    'Poudre School District R-1 Director - District B',
    'census:178546',
    'Poudre School District R-1',
  ],
  [
    '2023',
    'Poudre School District R-1 Director - District F',
    'census:178546',
    'Poudre School District R-1',
  ],
  [
    '2023',
    'Poudre School District R-1 Director - District G',
    'census:178546',
    'Poudre School District R-1',
  ],
  [
    '2023',
    'Weld County School District RE-5J Director - District A',
    'census:178579',
    'Johnstown-Milliken School District RE-5J',
  ],
  [
    '2023',
    'Weld County School District RE-5J Director - District B',
    'census:178579',
    'Johnstown-Milliken School District RE-5J',
  ],
  [
    '2023',
    'Weld County School District RE-5J Director - District C',
    'census:178579',
    'Johnstown-Milliken School District RE-5J',
  ],
  [
    '2023',
    'Weld County School District RE-5J Director - District D',
    'census:178579',
    'Johnstown-Milliken School District RE-5J',
  ],
  [
    '2023',
    'Weld County School District RE-5J Director - District E',
    'census:178579',
    'Johnstown-Milliken School District RE-5J',
  ],
  [
    '2023',
    'Primero School District RE-2 School Board Members',
    'census:188178',
    'Primero Reorganized School District 2',
  ],
  [
    '2023',
    'Trinidad School District 1 School Directors',
    'census:178550',
    'Trinidad School District 1',
  ],
  [
    '2023',
    'Frenchman School District RE-3 Board of Directors - Four Year Term',
    'census:101672',
    'Frenchman School District RE-3',
  ],
  [
    '2023',
    'Frenchman School District RE-3 Board of Directors - Two Year Term',
    'census:101672',
    'Frenchman School District RE-3',
  ],
  [
    '2023',
    'Haxtun School District RE-2J Board of Directors',
    'census:201534',
    'Haxtun School District RE-2J',
  ],
  [
    '2023',
    'Mesa County Valley School District 51 Director - District A',
    'census:124033',
    'Mesa County Valley School District 51',
  ],
  [
    '2023',
    'Mesa County Valley School District 51 Director - District B',
    'census:124033',
    'Mesa County Valley School District 51',
  ],
  [
    '2023',
    'Plateau Valley School District 50 Director - District A',
    'census:201532',
    'Plateau Valley School District 50',
  ],
  [
    '2023',
    'Plateau Valley School District 50 Director - District C',
    'census:201532',
    'Plateau Valley School District 50',
  ],
  [
    '2023',
    'Plateau Valley School District 50 Director - District E',
    'census:201532',
    'Plateau Valley School District 50',
  ],
  ['2023', 'Creede School District Board Director', 'census:210128', 'Creede School District'],
  [
    '2023',
    'Moffat County School District RE-1 School Board Director - District B',
    'census:101675',
    'Moffat County School District RE-1',
  ],
  [
    '2023',
    'Moffat County School District RE-1 School Board Director - District C',
    'census:101675',
    'Moffat County School District RE-1',
  ],
  [
    '2023',
    'Moffat County School District RE-1 School Board Director - District D',
    'census:101675',
    'Moffat County School District RE-1',
  ],
  [
    '2023',
    'Moffat County School District RE-1 School Board Director - District E',
    'census:101675',
    'Moffat County School District RE-1',
  ],
  [
    '2023',
    'Dolores School District RE-4A Board of Directors',
    'census:178556',
    'Dolores School District RE-4A',
  ],
  [
    '2023',
    'Mancos School District RE-6 Board of Directors',
    'census:201533',
    'Mancos School District RE-6',
  ],
  [
    '2023',
    'Montezuma-Cortez School District RE-1 Director - District A',
    'census:210129',
    'Montezuma-Cortez School District RE-1',
  ],
  [
    '2023',
    'Montezuma-Cortez School District RE-1 Director - District C',
    'census:210129',
    'Montezuma-Cortez School District RE-1',
  ],
  [
    '2023',
    'Montezuma-Cortez School District RE-1 Director - District D',
    'census:210129',
    'Montezuma-Cortez School District RE-1',
  ],
  [
    '2023',
    'Montezuma-Cortez School District RE-1 Director - District G',
    'census:210129',
    'Montezuma-Cortez School District RE-1',
  ],
  [
    '2023',
    'Norwood School District R-2J Board of Directors',
    'census:124037',
    'Norwood School District R-2J',
  ],
  [
    '2023',
    'West End School District RE-2 Board of Education Directors - At Large',
    'census:116041',
    'West End School District RE-2',
  ],
  [
    '2023',
    'Morgan County School District RE-3 School Director',
    'census:178560',
    'Fort Morgan School District RE-3',
  ],
  [
    '2023',
    'East Otero School District R-1 School Board Member - At Large',
    'census:203028',
    'East Otero School District R-1',
  ],
  [
    '2023',
    'Ouray School District R-1 School Board Director - At Large',
    'census:116044',
    'Ouray School District R-1',
  ],
  [
    '2023',
    'Platte Canyon School District RE-1 Board of Directors - At large',
    'census:178564',
    'Platte Canyon School District 1',
  ],
  [
    '2023',
    'Holyoke School District RE-1J Board of Directors - 4 Year Term',
    'census:210132',
    'Holyoke School District RE-1J',
  ],
  [
    '2023',
    'Holyoke School District RE-1J Board of Directors - 2 Year Term',
    'census:210132',
    'Holyoke School District RE-1J',
  ],
  [
    '2023',
    'Aspen School District No. 1 Board of Directors',
    'census:178565',
    'Aspen School District 1',
  ],
  [
    '2023',
    'Lamar School District RE2 Director - District B',
    'census:116046',
    'Lamar School District RE-2',
  ],
  [
    '2023',
    'Lamar School District RE2 Director - District C',
    'census:116046',
    'Lamar School District RE-2',
  ],
  [
    '2023',
    'Lamar School District RE2 Director - District D',
    'census:116046',
    'Lamar School District RE-2',
  ],
  [
    '2023',
    'Lamar School District RE2 Director - District F',
    'census:116046',
    'Lamar School District RE-2',
  ],
  [
    '2023',
    'Lamar School District RE2 Director - District G',
    'census:116046',
    'Lamar School District RE-2',
  ],
  [
    '2023',
    'Pueblo School District No. 60 School Director - At Large - Two Year Term',
    'census:178566',
    'Pueblo City School District 60',
  ],
  [
    '2023',
    'Pueblo School District No. 60 School Director - At Large - Four Year Term',
    'census:178566',
    'Pueblo City School District 60',
  ],
  [
    '2023',
    'Silverton School District No. 1 School Board Director',
    'census:178572',
    'Silverton School District 1',
  ],
  [
    '2023',
    'Telluride School District R-1 Board of Directors',
    'census:178573',
    'Telluride School District R-1',
  ],
  [
    '2023',
    'Summit School District RE-1 Board of Directors - At Large',
    'census:101680',
    'Summit School District RE-1',
  ],
  [
    '2023',
    'Cripple Creek-Victor School District RE-1 Board of Directors - District A',
    'census:211517',
    'Cripple Creek-Victor School District RE-1',
  ],
  [
    '2023',
    'Cripple Creek-Victor School District RE-1 Board of Directors - District B',
    'census:211517',
    'Cripple Creek-Victor School District RE-1',
  ],
  [
    '2023',
    'Woodland Park School District RE-2 Board of Directors - District A',
    'census:178575',
    'Woodland Park School District RE-2',
  ],
  [
    '2023',
    'Woodland Park School District RE-2 Board of Directors - District C',
    'census:178575',
    'Woodland Park School District RE-2',
  ],
  [
    '2023',
    'Woodland Park School District RE-2 Board of Directors - District D',
    'census:178575',
    'Woodland Park School District RE-2',
  ],
  [
    '2023',
    'Akron School District R-1 Board of Directors',
    'census:178576',
    'Akron School District R-1',
  ],
  [
    '2023',
    'Ault-Highland School District RE-9 Director - District B',
    'census:116057',
    'Ault-Highland School District RE-9',
  ],
  [
    '2023',
    'Ault-Highland School District RE-9 Director - District D',
    'census:116057',
    'Ault-Highland School District RE-9',
  ],
  [
    '2023',
    'Ault-Highland School District RE-9 Director - District E',
    'census:116057',
    'Ault-Highland School District RE-9',
  ],
  [
    '2023',
    'Weld County School District RE-1 Board of Education - At Large',
    'census:201537',
    'Weld County School District RE-1',
  ],
  [
    '2023',
    'Weld County School District RE-1 Board of Education - District B',
    'census:201537',
    'Weld County School District RE-1',
  ],
  [
    '2023',
    'Weld County School District 6 Board of Education School Director',
    'census:116054',
    'Greeley School District 6',
  ],
  [
    '2023',
    'Prairie School District RE-11J Office of School Director',
    'census:178581',
    'Prairie School District RE-11',
  ],
  [
    '2023',
    'Weld County School District RE-4 Director - District A',
    'census:116055',
    'Windsor School District RE-4',
  ],
  [
    '2023',
    'Weld County School District RE-4 Director - District B',
    'census:116055',
    'Windsor School District RE-4',
  ],
  [
    '2023',
    'Weld County School District RE-4 Director - District D',
    'census:116055',
    'Windsor School District RE-4',
  ],
  [
    '2023',
    'Weld County School District RE-4 Director - District E',
    'census:116055',
    'Windsor School District RE-4',
  ],
  [
    '2023',
    'Wray School District RD-2 Board of Education Directors - 2 Year Term',
    'census:200468',
    'Wray School District RD-2',
  ],
  [
    '2023',
    'Wray School District RD-2 Board of Education Directors - 4 Year Term',
    'census:200468',
    'Wray School District RD-2',
  ],
  [
    '2023',
    'Yuma School District-1 Board of Education Directors',
    'census:200466',
    'Yuma School District 1',
  ],
  [
    '2025',
    'Adams 12 Five Star Schools School Director - District 3',
    'census:101657',
    'Adams 12 Five Star Schools',
  ],
  [
    '2025',
    'Adams 12 Five Star Schools School Director - District 4',
    'census:101657',
    'Adams 12 Five Star Schools',
  ],
  [
    '2025',
    'Adams County School District 14 Board of Education',
    'census:178505',
    'Adams County School District 14',
  ],
  [
    '2025',
    'Brighton School District 27J Director - District 2',
    'census:210121',
    'School District 27J',
  ],
  [
    '2025',
    'Brighton School District 27J Director - District 4',
    'census:210121',
    'School District 27J',
  ],
  [
    '2025',
    'Brighton School District 27J Director - District 5',
    'census:210121',
    'School District 27J',
  ],
  [
    '2025',
    'Brighton School District 27J Director - District 6',
    'census:210121',
    'School District 27J',
  ],
  [
    '2025',
    'Adams-Arapahoe School District 28J Board of Directors - At-Large',
    'census:101659',
    'Adams-Arapahoe School District 28J',
  ],
  [
    '2025',
    'Strasburg School District 31J School Board Director',
    'census:201527',
    'Strasburg School District 31J',
  ],
  [
    '2025',
    'Byers School District 32J School Board Director',
    'census:201528',
    'Byers School District 32J',
  ],
  [
    '2025',
    'Wiggins School District RE-50J Board of Education',
    'census:101677',
    'Wiggins School District RE-50J',
  ],
  [
    '2025',
    'Alamosa School District RE-11J Director - District 3',
    'census:178509',
    'Alamosa School District RE-11J',
  ],
  [
    '2025',
    'Alamosa School District RE-11J Director - District 6',
    'census:178509',
    'Alamosa School District RE-11J',
  ],
  [
    '2025',
    'Center Consolidated School District 26 JT Director - District A',
    'census:201536',
    'Center School District 26-JT',
  ],
  [
    '2025',
    'Center Consolidated School District 26 JT Director - District B',
    'census:201536',
    'Center School District 26-JT',
  ],
  [
    '2025',
    'Sanford School District 6J Director - At-Large',
    'census:116021',
    'Sanford School District 6J',
  ],
  [
    '2025',
    'Sangre de Cristo School District RE-22J Director - At-Large',
    'census:184650',
    'Sangre de Cristo School District RE-22J',
  ],
  [
    '2025',
    'Sangre de Cristo School District RE-22J Director - District South',
    'census:184650',
    'Sangre de Cristo School District RE-22J',
  ],
  [
    '2025',
    'Arapahoe County School District #6 Littleton Public Schools School Director - At-Large',
    'census:213000',
    'Littleton School District 6',
  ],
  [
    '2025',
    'Cherry Creek School District No. 5 Director - District D',
    'census:178511',
    'Cherry Creek School District 5',
  ],
  [
    '2025',
    'Cherry Creek School District No. 5 Director - District E',
    'census:178511',
    'Cherry Creek School District 5',
  ],
  [
    '2025',
    'Englewood School District School Board Director',
    'census:101658',
    'Englewood School District 1',
  ],
  [
    '2025',
    'Bayfield School District 10 Jt-R Board of Directors',
    'census:116037',
    'Bayfield School District 10 JT-R',
  ],
  [
    '2025',
    'Ignacio School District 11JT Board of Directors',
    'census:178544',
    'Ignacio School District 11-JT',
  ],
  [
    '2025',
    'Walsh School District RE-1 Board of Directors - Four Year Term',
    'census:116018',
    'Walsh School District RE-1',
  ],
  [
    '2025',
    'Walsh School District RE-1 Board of Directors - Two Year Term',
    'census:116018',
    'Walsh School District RE-1',
  ],
  [
    '2025',
    'Springfield School District RE-4 Board of Directors - Four Year Term',
    'census:178515',
    'Springfield School District RE-4',
  ],
  [
    '2025',
    'Springfield School District RE-4 Board of Directors - Two Year Term',
    'census:178515',
    'Springfield School District RE-4',
  ],
  [
    '2025',
    'Boulder Valley School District RE-2 Director - District B',
    'census:101660',
    'Boulder Valley School District RE-2',
  ],
  [
    '2025',
    'Boulder Valley School District RE-2 Director - District E',
    'census:101660',
    'Boulder Valley School District RE-2',
  ],
  [
    '2025',
    'Boulder Valley School District RE-2 Director - District F',
    'census:101660',
    'Boulder Valley School District RE-2',
  ],
  [
    '2025',
    'St. Vrain Valley School District RE-1J Director - District B',
    'census:116019',
    'St. Vrain Valley School District RE 1J',
  ],
  [
    '2025',
    'St. Vrain Valley School District RE-1J Director - District D',
    'census:116019',
    'St. Vrain Valley School District RE 1J',
  ],
  [
    '2025',
    'St. Vrain Valley School District RE-1J Director - District E',
    'census:116019',
    'St. Vrain Valley School District RE 1J',
  ],
  [
    '2025',
    'St. Vrain Valley School District RE-1J Director - District F',
    'census:116019',
    'St. Vrain Valley School District RE 1J',
  ],
  [
    '2025',
    'Thompson School District R2-J Board of Education Director - District B',
    'census:116039',
    'Thompson School District R-2J',
  ],
  [
    '2025',
    'Thompson School District R2-J Board of Education Director - District E',
    'census:116039',
    'Thompson School District R-2J',
  ],
  [
    '2025',
    'Thompson School District R2-J Board of Education Director - District F',
    'census:116039',
    'Thompson School District R-2J',
  ],
  [
    '2025',
    'Jefferson County School District R-1 Director - District 1',
    'census:116034',
    'Jefferson County School District R-1',
  ],
  [
    '2025',
    'Jefferson County School District R-1 Director - District 2',
    'census:116034',
    'Jefferson County School District R-1',
  ],
  [
    '2025',
    'Jefferson County School District R-1 Director - District 5',
    'census:116034',
    'Jefferson County School District R-1',
  ],
  [
    '2025',
    'Weld RE-8 School District Director - District A',
    'census:116056',
    'Weld County School District RE-8',
  ],
  [
    '2025',
    'Weld RE-8 School District Director - District F',
    'census:116056',
    'Weld County School District RE-8',
  ],
  [
    '2025',
    'Weld RE-8 School District Director - District G',
    'census:116056',
    'Weld County School District RE-8',
  ],
  [
    '2025',
    'Buena Vista School District R-31 Board of Education - District 2',
    'census:203022',
    'Buena Vista School District R-31',
  ],
  [
    '2025',
    'Buena Vista School District R-31 Board of Education - District 10',
    'census:203022',
    'Buena Vista School District R-31',
  ],
  [
    '2025',
    'Buena Vista School District R-31 Board of Education - At-Large',
    'census:203022',
    'Buena Vista School District R-31',
  ],
  [
    '2025',
    'Salida School District R-32-J Board of Directors - District 3',
    'census:184651',
    'Salida School District R-32',
  ],
  [
    '2025',
    'Salida School District R-32-J Board of Directors - District 4',
    'census:184651',
    'Salida School District R-32',
  ],
  [
    '2025',
    'Salida School District R-32-J Board of Directors - District 5',
    'census:184651',
    'Salida School District R-32',
  ],
  [
    '2025',
    'Salida School District R-32-J Board of Directors - At-Large',
    'census:184651',
    'Salida School District R-32',
  ],
  [
    '2025',
    'Crowley County School District RE 1-J Board of Directors',
    'census:116022',
    'Crowley County School District RE-1-J',
  ],
  [
    '2025',
    'Manzanola School District 3J Board of Directors',
    'census:210130',
    'Manzanola School District 3J',
  ],
  [
    '2025',
    'Delta County School District Director - District 1',
    'census:178525',
    'Delta County School District 50J',
  ],
  [
    '2025',
    'Delta County School District Director - District 5',
    'census:178525',
    'Delta County School District 50J',
  ],
  [
    '2025',
    'Denver Public Schools Director - At-Large',
    'census:203024',
    'Denver County School District 1',
  ],
  [
    '2025',
    'Denver Public Schools Director - District 2',
    'census:203024',
    'Denver County School District 1',
  ],
  [
    '2025',
    'Denver Public Schools Director - District 3',
    'census:203024',
    'Denver County School District 1',
  ],
  [
    '2025',
    'Denver Public Schools Director - District 4',
    'census:203024',
    'Denver County School District 1',
  ],
  [
    '2025',
    'Dolores County School District RE-2J Board of Directors - District A',
    'census:116023',
    'Dolores County School District RE-2',
  ],
  [
    '2025',
    'Dolores County School District RE-2J Board of Directors - District B',
    'census:116023',
    'Dolores County School District RE-2',
  ],
  [
    '2025',
    'Dolores County School District RE-2J Board of Directors - District E',
    'census:116023',
    'Dolores County School District RE-2',
  ],
  [
    '2025',
    'Telluride School District R-1 Board of Directors',
    'census:178573',
    'Telluride School District R-1',
  ],
  [
    '2025',
    'Douglas County School Board Director - District B',
    'census:178528',
    'Douglas County School District RE-1',
  ],
  [
    '2025',
    'Douglas County School Board Director - District D',
    'census:178528',
    'Douglas County School District RE-1',
  ],
  [
    '2025',
    'Douglas County School Board Director - District E',
    'census:178528',
    'Douglas County School District RE-1',
  ],
  [
    '2025',
    'Douglas County School Board Director - District G',
    'census:178528',
    'Douglas County School District RE-1',
  ],
  [
    '2025',
    'Roaring Fork School District RE-1 Board of Directors - District A',
    'census:210126',
    'Roaring Fork School District RE-1',
  ],
  [
    '2025',
    'Roaring Fork School District RE-1 Board of Directors - District E',
    'census:210126',
    'Roaring Fork School District RE-1',
  ],
  [
    '2025',
    'West Grand School District 1-Jt Board of Directors - 4 year term',
    'census:178536',
    'West Grand School District 1-JT',
  ],
  [
    '2025',
    'West Grand School District 1-Jt Board of Directors - 2 year term',
    'census:178536',
    'West Grand School District 1-JT',
  ],
  [
    '2025',
    'Academy School District 20 Board of Directors',
    'census:210125',
    'Academy School District 20',
  ],
  ['2025', 'Calhan School District RJ1 Director', 'census:116025', 'Calhan School District RJ-1'],
  [
    '2025',
    'Cheyenne Mountain School District 12 Board of Directors',
    'census:210122',
    'Cheyenne Mountain School District 12',
  ],
  [
    '2025',
    'Colorado Springs School District 11 Board of Directors',
    'census:101664',
    'Colorado Springs School District 11',
  ],
  [
    '2025',
    'Ellicott School District 22 Board of Directors',
    'census:210123',
    'Ellicott School District 22',
  ],
  [
    '2025',
    'Lewis-Palmer School District 38 Board of Directors - District 1',
    'census:116028',
    'Lewis-Palmer School District 38',
  ],
  [
    '2025',
    'Lewis-Palmer School District 38 Board of Directors - District 3',
    'census:116028',
    'Lewis-Palmer School District 38',
  ],
  [
    '2025',
    'Manitou Springs School District 14 Board of Directors',
    'census:188177',
    'Manitou Springs School District 14',
  ],
  [
    '2025',
    'Miami-Yoder School District JT60 Board of Directors',
    'census:211294',
    'Miami-Yoder School District 60-JT',
  ],
  [
    '2025',
    'Peyton School District No. 23JT Board of Directors',
    'census:178533',
    'Peyton School District 23-JT',
  ],
  [
    '2025',
    'Widefield School District 3 Board of Directors',
    'census:212873',
    'Widefield School District 3',
  ],
  [
    '2025',
    'El Paso County School District 49 Director - District 1',
    'census:178531',
    'School District 49',
  ],
  [
    '2025',
    'El Paso County School District 49 Director - District 4',
    'census:178531',
    'School District 49',
  ],
  [
    '2025',
    'Elizabeth School District Board of Education Director',
    'census:194295',
    'Elizabeth School District',
  ],
  [
    '2025',
    'Kiowa School District C-2 Board of Education Director',
    'census:178530',
    'Kiowa School District C-2',
  ],
  [
    '2025',
    'Garfield School District RE-2 Board of Directors - District A',
    'census:178535',
    'Garfield School District RE-2',
  ],
  [
    '2025',
    'Garfield School District RE-2 Board of Directors - District E',
    'census:178535',
    'Garfield School District RE-2',
  ],
  [
    '2025',
    'Gilpin County School District RE-1 Director - At large - 2-year term',
    'census:212794',
    'Gilpin County School District RE-1',
  ],
  [
    '2025',
    'Gilpin County School District RE-1 Director - At large - 4-year term',
    'census:212794',
    'Gilpin County School District RE-1',
  ],
  [
    '2025',
    'East Grand School District No. 2 Director - District 1',
    'census:101666',
    'East Grand School District 2',
  ],
  [
    '2025',
    'East Grand School District No. 2 Director - District 2',
    'census:101666',
    'East Grand School District 2',
  ],
  [
    '2025',
    'East Grand School District No. 2 Director - District 3',
    'census:101666',
    'East Grand School District 2',
  ],
  [
    '2025',
    'East Grand School District No. 2 Director - District 6',
    'census:101666',
    'East Grand School District 2',
  ],
  [
    '2025',
    'Montrose County School District RE-1J Director - District A',
    'census:116040',
    'Montrose County School District RE-1J',
  ],
  [
    '2025',
    'Montrose County School District RE-1J Director - District C',
    'census:116040',
    'Montrose County School District RE-1J',
  ],
  [
    '2025',
    'Montrose County School District RE-1J Director - District E',
    'census:116040',
    'Montrose County School District RE-1J',
  ],
  [
    '2025',
    'Montrose County School District RE-1J Director - District G',
    'census:116040',
    'Montrose County School District RE-1J',
  ],
  [
    '2025',
    'Huerfano RE-1 School District School Board Director',
    'census:178537',
    'Huerfano School District RE-1',
  ],
  [
    '2025',
    'La Veta School District RE-2 School Board Director - 2-year term',
    'census:116033',
    'La Veta School District RE-2',
  ],
  [
    '2025',
    'La Veta School District RE-2 School Board Director - 4-year term',
    'census:116033',
    'La Veta School District RE-2',
  ],
  [
    '2025',
    'North Park School District R-1 Director - District 2',
    'census:101667',
    'North Park School District R-1',
  ],
  [
    '2025',
    'Burlington School District RE-6J Board of Directors',
    'census:178540',
    'Burlington School District RE-6J',
  ],
  [
    '2025',
    'Stratton School District R-4 Board of Directors',
    'census:116035',
    'Stratton School District R-4',
  ],
  [
    '2025',
    'Durango School District 9-R Board of Director - District A',
    'census:178543',
    'Durango School District 9-R',
  ],
  [
    '2025',
    'Durango School District 9-R Board of Director - District C',
    'census:178543',
    'Durango School District 9-R',
  ],
  [
    '2025',
    'Durango School District 9-R Board of Director - District E',
    'census:178543',
    'Durango School District 9-R',
  ],
  [
    '2025',
    'Poudre School District R-1 Director - District C',
    'census:178546',
    'Poudre School District R-1',
  ],
  [
    '2025',
    'Poudre School District R-1 Director - District D',
    'census:178546',
    'Poudre School District R-1',
  ],
  [
    '2025',
    'Poudre School District R-1 Director - District E',
    'census:178546',
    'Poudre School District R-1',
  ],
  [
    '2025',
    'Aguilar School District RE-6',
    'census:178548',
    'Aguilar Reorganized School District 6',
  ],
  [
    '2025',
    'Frenchman School District RE-3 Board of Directors',
    'census:101672',
    'Frenchman School District RE-3',
  ],
  [
    '2025',
    'Haxtun School District RE-2J Board Member',
    'census:201534',
    'Haxtun School District RE-2J',
  ],
  [
    '2025',
    'Peetz Plateau School District RE-5 Board of Directors',
    'census:101673',
    'Plateau School District RE-5',
  ],
  [
    '2025',
    'RE-1 Valley School District Board of Directors - District 1',
    'census:178555',
    'Valley School District RE-1',
  ],
  [
    '2025',
    'RE-1 Valley School District Board of Directors - District 2',
    'census:178555',
    'Valley School District RE-1',
  ],
  [
    '2025',
    'RE-1 Valley School District Board of Directors - District 5',
    'census:178555',
    'Valley School District RE-1',
  ],
  [
    '2025',
    'RE-1 Valley School District Board of Directors - District 6',
    'census:178555',
    'Valley School District RE-1',
  ],
  [
    '2025',
    'RE-1 Valley School District Board of Directors - District 7',
    'census:178555',
    'Valley School District RE-1',
  ],
  [
    '2025',
    'Mesa County Valley School District 51 Director - District C',
    'census:124033',
    'Mesa County Valley School District 51',
  ],
  [
    '2025',
    'Mesa County Valley School District 51 Director - District D',
    'census:124033',
    'Mesa County Valley School District 51',
  ],
  [
    '2025',
    'Mesa County Valley School District 51 Director - District E',
    'census:124033',
    'Mesa County Valley School District 51',
  ],
  [
    '2025',
    'Plateau Valley School District 50 Director - District B',
    'census:201532',
    'Plateau Valley School District 50',
  ],
  [
    '2025',
    'Plateau Valley School District 50 Director - District D',
    'census:201532',
    'Plateau Valley School District 50',
  ],
  [
    '2025',
    'Plateau Valley School District 50 Director - District E',
    'census:201532',
    'Plateau Valley School District 50',
  ],
  [
    '2025',
    'Mancos School District RE-6 Board of Directors',
    'census:201533',
    'Mancos School District RE-6',
  ],
  [
    '2025',
    'Montezuma-Cortez School District RE-1 Director - District A',
    'census:210129',
    'Montezuma-Cortez School District RE-1',
  ],
  [
    '2025',
    'Montezuma-Cortez School District RE-1 Director - District B',
    'census:210129',
    'Montezuma-Cortez School District RE-1',
  ],
  [
    '2025',
    'Montezuma-Cortez School District RE-1 Director - District E',
    'census:210129',
    'Montezuma-Cortez School District RE-1',
  ],
  [
    '2025',
    'Montezuma-Cortez School District RE-1 Director - District F',
    'census:210129',
    'Montezuma-Cortez School District RE-1',
  ],
  [
    '2025',
    'Montezuma-Cortez School District RE-1 Director - District D',
    'census:210129',
    'Montezuma-Cortez School District RE-1',
  ],
  [
    '2025',
    'Norwood School District R-2J Board of Directors',
    'census:124037',
    'Norwood School District R-2J',
  ],
  [
    '2025',
    'Weldon Valley School District RE-20J Board of Education (4 year term)',
    'census:203027',
    'Weldon Valley School District RE-20J',
  ],
  [
    '2025',
    'Weldon Valley School District RE-20J Board of Education (2 year term)',
    'census:203027',
    'Weldon Valley School District RE-20J',
  ],
  [
    '2025',
    'Swink School District 33 School Board Member - At-Large (Four Year Term)',
    'census:178562',
    'Swink School District 33',
  ],
  [
    '2025',
    'Swink School District 33 School Board Member - At-Large (Two Year Term)',
    'census:178562',
    'Swink School District 33',
  ],
  [
    '2025',
    'East Otero School District R-1 School Board Member - At-Large',
    'census:203028',
    'East Otero School District R-1',
  ],
  [
    '2025',
    'Ouray School District R-1 Board Director - At-Large',
    'census:116044',
    'Ouray School District R-1',
  ],
  [
    '2025',
    'Platte Canyon School District RE-1 Board of Directors - At-Large',
    'census:178564',
    'Platte Canyon School District 1',
  ],
  [
    '2025',
    'Aspen School District No. 1 Board of Directors',
    'census:178565',
    'Aspen School District 1',
  ],
  [
    '2025',
    'Granada School District RE-1 Director - District A',
    'census:194296',
    'Granada School District RE-1',
  ],
  [
    '2025',
    'Granada School District RE-1 Director - District C',
    'census:194296',
    'Granada School District RE-1',
  ],
  [
    '2025',
    'Granada School District RE-1 Director - District D - Two Year Term',
    'census:194296',
    'Granada School District RE-1',
  ],
  [
    '2025',
    'Pueblo School District No. 70 Director - District III',
    'census:178567',
    'Pueblo County School District 70',
  ],
  [
    '2025',
    'Pueblo School District No. 70 Director - District IV',
    'census:178567',
    'Pueblo County School District 70',
  ],
  [
    '2025',
    'Pueblo School District No. 70 Director - District V',
    'census:178567',
    'Pueblo County School District 70',
  ],
  [
    '2025',
    'Pueblo School District No. 60 School Director - At-Large',
    'census:178566',
    'Pueblo City School District 60',
  ],
  [
    '2025',
    'South Routt School District RE-3 Director - District 1',
    'census:184655',
    'South Routt School District RE-3',
  ],
  [
    '2025',
    'South Routt School District RE-3 Director - District 3',
    'census:184655',
    'South Routt School District RE-3',
  ],
  [
    '2025',
    'South Routt School District RE-3 Director - District 4',
    'census:184655',
    'South Routt School District RE-3',
  ],
  [
    '2025',
    'South Routt School District RE-3 Director - District 6',
    'census:184655',
    'South Routt School District RE-3',
  ],
  [
    '2025',
    'South Routt School District RE-3 Director - District 7',
    'census:184655',
    'South Routt School District RE-3',
  ],
  [
    '2025',
    'Rangely School District RE-4 Director - At-Large (4 Year Term)',
    'census:201535',
    'Rangely School District RE-4',
  ],
  [
    '2025',
    'Rangely School District RE-4 Director - At-Large (2 Year Term)',
    'census:201535',
    'Rangely School District RE-4',
  ],
  [
    '2025',
    'Upper Rio Grande School District C-7 Director',
    'census:178568',
    'Upper Rio Grande School District C-7',
  ],
  [
    '2025',
    'Hayden School District RE-1 Director - At-Large',
    'census:116049',
    'Hayden School District RE-1',
  ],
  [
    '2025',
    'Steamboat Springs School District RE2 Director - At-Large',
    'census:178570',
    'Steamboat Springs School District RE-2',
  ],
  [
    '2025',
    'Julesburg School District RE-1 Director - 2-year term',
    'census:203031',
    'Julesburg School District RE-1',
  ],
  [
    '2025',
    'Julesburg School District RE-1 Director - 4-year term',
    'census:203031',
    'Julesburg School District RE-1',
  ],
  [
    '2025',
    'Summit School District RE-1 Board of Directors - At-Large',
    'census:101680',
    'Summit School District RE-1',
  ],
  [
    '2025',
    'Cripple Creek-Victor School District RE-1 Board of Directors - At-Large',
    'census:211517',
    'Cripple Creek-Victor School District RE-1',
  ],
  [
    '2025',
    'Woodland Park School District RE-2 Board of Directors - District B - At-Large',
    'census:178575',
    'Woodland Park School District RE-2',
  ],
  [
    '2025',
    'Woodland Park School District RE-2 Board of Directors - District D',
    'census:178575',
    'Woodland Park School District RE-2',
  ],
  [
    '2025',
    'Woodland Park School District RE-2 Board of Directors - District E',
    'census:178575',
    'Woodland Park School District RE-2',
  ],
  [
    '2025',
    'Akron School District R-1 School Board Director - At large - 2-year term',
    'census:178576',
    'Akron School District R-1',
  ],
  [
    '2025',
    'Akron School District R-1 School Board Director - At large - 4-year term',
    'census:178576',
    'Akron School District R-1',
  ],
  [
    '2025',
    'Weld County School District 6 Board of Education School Director',
    'census:116054',
    'Greeley School District 6',
  ],
  [
    '2025',
    'Weld County School District RE-10J Director - District B',
    'census:101681',
    'Briggsdale School District RE-10',
  ],
  [
    '2025',
    'Weld County School District RE-10J Director - District C',
    'census:101681',
    'Briggsdale School District RE-10',
  ],
  [
    '2025',
    'Weld County School District RE-4 Director - District A',
    'census:116055',
    'Windsor School District RE-4',
  ],
  [
    '2025',
    'Weld County School District RE-4 Director - District C',
    'census:116055',
    'Windsor School District RE-4',
  ],
  [
    '2025',
    'Wray School District RD-2 Board of Education Directors',
    'census:200468',
    'Wray School District RD-2',
  ],
  [
    '2025',
    'Yuma School District-1 Board of Education Directors',
    'census:200466',
    'Yuma School District 1',
  ],
];

function filingRow(office: string, electionDate = '2025-11-04'): AllowedFilingRow {
  return {
    name: 'Alex Sample',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: office,
    district_text: null,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: electionDate,
    source_url: 'https://results.enr.clarityelections.com/CO/124409/367255/json/en/summary.json',
  };
}

describe('Colorado school board and special district contest map', () => {
  it('resolves all 373/373 Colorado 2023 and 2025 school board Clarity titles to their exact district', () => {
    expect(ALL_CO_SCHOOL_TITLE_PAIRS).toHaveLength(373);
    const unitsByKey = new Map<string, ContestJurisdiction>();
    for (const [, , unitKey, districtName] of ALL_CO_SCHOOL_TITLE_PAIRS) {
      unitsByKey.set(unitKey, {
        key: unitKey,
        name: districtName,
        kind: 'school_district',
        parentKey: 'state:CO',
      });
    }
    const jurisdictions = [...unitsByKey.values()];
    const offices: ContestOffice[] = jurisdictions.map((u) => ({
      slug: `co-${u.key.replace(':', '-')}-board`,
      title: `${u.name} Board of Education`,
      jurisdictionKey: u.key,
      districtKey: `tiger:sd:${u.key}`,
      officeTypeId: 'school-board',
      seats: 5,
      placeholder: false,
    }));
    const parse: ParseContext = {
      state: 'CO',
      today: '2026-12-29',
      checkedAt: '2026-12-29T00:00:00.000Z',
      jurisdictions,
      districts: [],
      offices,
      elections: [],
      tracks: [],
      officeholders: [],
    };

    let resolved = 0;
    for (const [election, title, unitKey] of ALL_CO_SCHOOL_TITLE_PAIRS) {
      const date = election === '2023' ? '2023-11-07' : '2025-11-04';
      const expectedSlug = `co-${unitKey.replace(':', '-')}-board`;
      const row = filingRow(title, date);
      const match = resolveCoSchoolBoardMatch(title, row, parse);
      expect(match?.officeSlug, `${election}: ${title}`).toBe(expectedSlug);
      expect(resolveOffice(row, parse), `${election}: ${title}`).toBe(expectedSlug);
      resolved += 1;
    }
    expect(resolved).toBe(373);
    expect(Object.keys(CO_SCHOOL_DISTRICT_ALIASES).length).toBeGreaterThanOrEqual(30);
  });

  it('keeps director district labels on whole-board fallback and matches per-district offices when present', () => {
    const parse: ParseContext = {
      state: 'CO',
      today: '2026-12-29',
      checkedAt: '2026-12-29T00:00:00.000Z',
      jurisdictions: [
        {
          key: 'census:116055',
          name: 'Windsor School District RE-4',
          kind: 'school_district',
          parentKey: 'state:CO',
        },
        {
          key: 'census:203024',
          name: 'Denver County School District 1',
          kind: 'school_district',
          parentKey: 'state:CO',
        },
      ],
      districts: [],
      offices: [
        // Whole-board office (no sub-unit director offices)
        {
          slug: 'co-windsor-re4-board',
          title: 'Windsor School District RE-4 Board of Education',
          jurisdictionKey: 'census:116055',
          districtKey: 'tiger:sd:census:116055',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        // Denver has dedicated director-district and at-large offices
        {
          slug: 'co-dps-district-2',
          title: 'Denver County School District 1 Board of Education, District 2',
          jurisdictionKey: 'census:203024',
          districtKey: 'parent_fallback:census:203024:district-2',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'co-dps-at-large',
          title: 'Denver County School District 1 Board of Education, At Large',
          jurisdictionKey: 'census:203024',
          districtKey: 'tiger:sd:census:203024',
          officeTypeId: 'school-board',
          seats: 2,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };

    const windsor = resolveCoSchoolBoardMatch(
      'Weld County School District RE-4 Director - District A',
      filingRow('Weld County School District RE-4 Director - District A'),
      parse,
    );
    expect(windsor).toEqual({
      officeSlug: 'co-windsor-re4-board',
      seatLabel: 'District A',
      termYears: null,
      districtName: 'Windsor School District RE-4',
    });

    const dpsDist = resolveCoSchoolBoardMatch(
      'Denver Public Schools Director - District 2',
      filingRow('Denver Public Schools Director - District 2'),
      parse,
    );
    expect(dpsDist?.officeSlug).toBe('co-dps-district-2');
    expect(dpsDist?.seatLabel).toBe('District 2');

    const dpsAtLarge = resolveCoSchoolBoardMatch(
      'Denver Public Schools Director - At-Large',
      filingRow('Denver Public Schools Director - At-Large'),
      parse,
    );
    expect(dpsAtLarge?.officeSlug).toBe('co-dps-at-large');
    expect(dpsAtLarge?.seatLabel).toBe('At Large');

    // Term parsing across hyphenated, spaced, and parenthesized forms
    expect(
      parseCoSchoolBoardTitle(
        'Swink School District 33 School Board Member - At-Large (Two Year Term)',
      )?.termYears,
    ).toBe(2);
    expect(
      parseCoSchoolBoardTitle('Pritchett School District RE-3 Director - Four-Year Term')
        ?.termYears,
    ).toBe(4);
    expect(
      parseCoSchoolBoardTitle('Pueblo School District No. 70 Director - District IV')?.seatLabel,
    ).toBe('District IV');
    expect(
      parseCoSchoolBoardTitle('Sangre de Cristo School District RE-22J Director - District South')
        ?.seatLabel,
    ).toBe('District South');
  });

  it('resolves Confluence Early Childhood Development Service District and Glade Park Fire Protection District', () => {
    const parse: ParseContext = {
      state: 'CO',
      today: '2026-12-29',
      checkedAt: '2026-12-29T00:00:00.000Z',
      jurisdictions: [
        {
          key: 'co:confluence-ecdsd',
          name: 'Confluence Early Childhood Development Service District',
          kind: 'special_district',
          parentKey: 'state:CO',
        },
        {
          key: 'census:253414',
          name: 'Glade Park Fire Protection District',
          kind: 'special_district',
          parentKey: 'state:CO',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'co-confluence-ecdsd-board',
          title: 'Confluence Early Childhood Development Service District Board of Directors',
          jurisdictionKey: 'co:confluence-ecdsd',
          districtKey: 'county_approx:co:confluence-ecdsd',
          officeTypeId: 'special-district-other',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'co-glade-park-fpd-board',
          title: 'Glade Park Fire Protection District Board of Directors',
          jurisdictionKey: 'census:253414',
          districtKey: 'county_approx:census:253414',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };

    expect(
      resolveOffice(
        filingRow(
          'Confluence Early Childhood Development Service District Board of Directors - 4-Year Term',
        ),
        parse,
      ),
    ).toBe('co-confluence-ecdsd-board');
    expect(
      resolveOffice(
        filingRow('Confluence Early Childhood Development Special District Director'),
        parse,
      ),
    ).toBe('co-confluence-ecdsd-board');
    expect(
      resolveOffice(filingRow('Glade Park Fire Protection District Board of Directors'), parse),
    ).toBe('co-glade-park-fpd-board');

    // Canonical multi-county grouping key matches across differing county spellings
    expect(
      coMultiCountyContestKey({
        contestName: 'Adams 12 Five Star School District Director - District 1',
      }),
    ).toBe(
      coMultiCountyContestKey({
        contestName: 'Adams 12 Five Star Schools School Director - District 1',
      }),
    );
    expect(
      coMultiCountyContestKey({
        contestName: 'Confluence Early Childhood Development Service District Board of Directors',
      }),
    ).toBe(
      coMultiCountyContestKey({
        contestName: 'Confluence Early Childhood Development Special District Director',
      }),
    );
    expect(
      parseCoSpecialDistrictTitle(
        'Confluence Early Childhood Development Service District Bond Issue',
      ),
    ).toBeNull();
  });

  it('computes 2027/2029 term ends, drops expired 2-year 2023 winners, and holds 2023 cohort when over board size', () => {
    expect(coSchoolBoardTermEndYear(2023, 4)).toBe(2027);
    expect(coSchoolBoardTermEndYear(2025, 2)).toBe(2027);
    expect(coSchoolBoardTermEndYear(2025, 4)).toBe(2029);
    expect(coSchoolBoardTermEndDate(2023, 2)).toBe('2025-11-30');

    // Normal 5-seat board: 3 winners in 2025 (two 4-year -> 2029, one 2-year -> 2027)
    // + 2 four-year winners in 2023 (-> 2027) + 1 expired 2-year 2023 winner (-> 2025, dropped).
    const normal = selectActiveCoSchoolBoardWinners(
      [
        { name: 'Jordan Sample', electionYear: 2025, termYears: 4 },
        { name: 'Morgan Sample', electionYear: 2025, termYears: 4 },
        { name: 'Taylor Sample', electionYear: 2025, termYears: 2 },
        { name: 'Casey Sample', electionYear: 2023, termYears: 4 },
        { name: 'Riley Sample', electionYear: 2023, termYears: 4 },
        { name: 'Pat Expired', electionYear: 2023, termYears: 2 },
      ],
      5,
      '2026-12-29',
    );
    expect(normal.seated.map((w) => [w.name, w.termEndYear])).toEqual([
      ['Jordan Sample', 2029],
      ['Morgan Sample', 2029],
      ['Taylor Sample', 2027],
      ['Casey Sample', 2027],
      ['Riley Sample', 2027],
    ]);
    expect(normal.held).toEqual([]);
    expect(normal.droppedExpired.map((w) => w.name)).toEqual(['Pat Expired']);

    // Over-seat 5-seat board (e.g., 2 winners in 2025 + 4 winners in 2023 = 6 > 5):
    // keeps 2025 winners seated and holds the 2023 cohort until the board page confirms departures.
    const overSeat = selectActiveCoSchoolBoardWinners(
      [
        { name: 'Avery Sample', electionYear: 2025, termYears: 4 },
        { name: 'Blake Sample', electionYear: 2025, termYears: 4 },
        { name: 'Cameron Sample', electionYear: 2023, termYears: 4 },
        { name: 'Devon Sample', electionYear: 2023, termYears: 4 },
        { name: 'Ellis Sample', electionYear: 2023, termYears: 4 },
        { name: 'Finley Sample', electionYear: 2023, termYears: 4 },
      ],
      5,
      '2026-12-29',
    );
    expect(overSeat.seated.map((w) => w.name)).toEqual(['Avery Sample', 'Blake Sample']);
    expect(overSeat.held.map((w) => w.name)).toEqual([
      'Cameron Sample',
      'Devon Sample',
      'Ellis Sample',
      'Finley Sample',
    ]);
  });
});
