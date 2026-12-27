// Verified pre-handover snapshot of the 121 newly elected Maricopa County school district
// governing board members across 54 districts published by the Office of Maricopa County School
// Superintendent at https://schoolsup.org/newly-elected-gbm-2026 (captured 2026-12-26).
// All members were elected in November 2026 and take office on 2027-01-01 (A.R.S. § 15-424(B)).
// Contains only district name, subtitle, member name, and optional ward/district seat label.

export type MaricopaNewlyElectedMemberSeed = {
  readonly name: string;
  readonly seat: string | null;
};

export type MaricopaNewlyElectedDistrictSeed = {
  readonly district: string;
  readonly subtitle: string;
  readonly members: readonly MaricopaNewlyElectedMemberSeed[];
};

export const AZ_MARICOPA_SEED_CAPTURED_ON = '2026-12-26';

export const AZ_MARICOPA_NEWLY_ELECTED_2026_SEED: readonly MaricopaNewlyElectedDistrictSeed[] = [
  {
    district: 'Agua Fria Union',
    subtitle: 'High School District No. 216',
    members: [
      {
        name: 'Eric Cultum',
        seat: null,
      },
      {
        name: 'Vickie Landis',
        seat: null,
      },
    ],
  },
  {
    district: 'Aguila',
    subtitle: 'Elementary School District No. 63',
    members: [
      {
        name: 'Marisol Hernandez',
        seat: null,
      },
      {
        name: 'Rogelia Robles',
        seat: null,
      },
    ],
  },
  {
    district: 'Alhambra',
    subtitle: 'Elementary School District No. 68',
    members: [
      {
        name: 'Wilmarie Maldonado Castro',
        seat: null,
      },
      {
        name: 'Mathew Nevarez',
        seat: null,
      },
      {
        name: 'Jonathan Ramsey',
        seat: null,
      },
    ],
  },
  {
    district: 'Arlington',
    subtitle: 'Elementary School District No. 47',
    members: [
      {
        name: 'Phillip Camp',
        seat: null,
      },
      {
        name: 'Brian Hansen',
        seat: null,
      },
    ],
  },
  {
    district: 'Avondale',
    subtitle: 'Elementary School District No. 44',
    members: [
      {
        name: 'Walter Gonzales',
        seat: null,
      },
      {
        name: 'David Griego',
        seat: null,
      },
    ],
  },
  {
    district: 'Balsz',
    subtitle: 'Elementary School District No. 31',
    members: [
      {
        name: 'Claudia Kline',
        seat: null,
      },
      {
        name: 'Ray Michaels',
        seat: null,
      },
    ],
  },
  {
    district: 'Buckeye',
    subtitle: 'Elementary School District No. 33',
    members: [
      {
        name: 'Barbara Hunt',
        seat: null,
      },
      {
        name: 'Joel John',
        seat: null,
      },
      {
        name: 'Jennie Ragsdale',
        seat: null,
      },
    ],
  },
  {
    district: 'Buckeye Union',
    subtitle: 'High School District No. 201',
    members: [
      {
        name: 'Heather Barron',
        seat: null,
      },
      {
        name: 'Richard Hopkins',
        seat: null,
      },
    ],
  },
  {
    district: 'Cartwright',
    subtitle: 'Elementary School District No. 83',
    members: [
      {
        name: 'Pedro Caudillo Paredes',
        seat: null,
      },
      {
        name: 'Marissa Hernandez',
        seat: null,
      },
    ],
  },
  {
    district: 'Cave Creek',
    subtitle: 'Unified School District No. 93',
    members: [
      {
        name: 'Scott Brown',
        seat: null,
      },
      {
        name: 'Marla Riney',
        seat: null,
      },
    ],
  },
  {
    district: 'Chandler',
    subtitle: 'Unified School District No. 80',
    members: [
      {
        name: 'Zeyna Pruzhanovsky',
        seat: null,
      },
      {
        name: 'Kurt Rohrs',
        seat: null,
      },
    ],
  },
  {
    district: 'Creighton',
    subtitle: 'Elementary School District No. 14',
    members: [
      {
        name: 'Sophia Carrillo',
        seat: null,
      },
      {
        name: 'Katie Gipson McLean',
        seat: null,
      },
    ],
  },
  {
    district: 'Deer Valley',
    subtitle: 'Unified School District No. 97',
    members: [
      {
        name: 'Paul Carver Jr.',
        seat: null,
      },
      {
        name: 'Kristi Cooper',
        seat: null,
      },
    ],
  },
  {
    district: 'Dysart',
    subtitle: 'Unified School District No. 89',
    members: [
      {
        name: 'T. William Coniam',
        seat: null,
      },
      {
        name: 'Lisa Everett',
        seat: null,
      },
    ],
  },
  {
    district: 'East Valley Institute of Technology',
    subtitle: 'Career & Technical Education District No. 401',
    members: [
      {
        name: 'Peter Boyle',
        seat: 'District 1',
      },
      {
        name: 'Jill Osborne',
        seat: 'District 3',
      },
      {
        name: 'Jared Hancock',
        seat: 'District 4',
      },
      {
        name: 'Laura Metcalfe',
        seat: 'District 5',
      },
      {
        name: 'Bonnie Hickman',
        seat: 'District 7',
      },
      {
        name: 'Jayson Hunt',
        seat: 'District 9',
      },
    ],
  },
  {
    district: 'Fountain Hills',
    subtitle: 'Unified School District No. 98',
    members: [
      {
        name: 'Lillian Acker',
        seat: null,
      },
      {
        name: 'Bernhard Hoenle',
        seat: null,
      },
      {
        name: 'Mary Franceska Murray',
        seat: null,
      },
    ],
  },
  {
    district: 'Fowler',
    subtitle: 'Elementary School District No. 45',
    members: [
      {
        name: 'Francisca Montoya',
        seat: null,
      },
      {
        name: 'Lisa Perez',
        seat: null,
      },
    ],
  },
  {
    district: 'Gilbert',
    subtitle: 'Unified School District No. 41',
    members: [
      {
        name: 'Whitney Pitt',
        seat: null,
      },
      {
        name: 'Chad Thompson',
        seat: null,
      },
    ],
  },
  {
    district: 'Glendale',
    subtitle: 'Elementary School District No. 40',
    members: [
      {
        name: 'Brenda Bartels',
        seat: null,
      },
      {
        name: 'Alejandra Lopez',
        seat: null,
      },
    ],
  },
  {
    district: 'Glendale Union',
    subtitle: 'High School District No. 205',
    members: [
      {
        name: 'Patrice (Patty) Kennedy',
        seat: null,
      },
      {
        name: 'Natalie Veidmark',
        seat: null,
      },
    ],
  },
  {
    district: 'Higley',
    subtitle: 'Unified School District No. 60',
    members: [
      {
        name: 'Michelle Morris',
        seat: null,
      },
      {
        name: 'Amanda Wade',
        seat: null,
      },
      {
        name: 'Travis White',
        seat: null,
      },
    ],
  },
  {
    district: 'Isaac',
    subtitle: 'Elementary School District No. 5',
    members: [
      {
        name: 'Savannah Galaviz',
        seat: null,
      },
      {
        name: 'Patricia Jimenez',
        seat: null,
      },
    ],
  },
  {
    district: 'Kyrene',
    subtitle: 'Elementary School District No. 28',
    members: [
      {
        name: 'Catherine Peters',
        seat: null,
      },
      {
        name: 'Kevin Walsh',
        seat: null,
      },
    ],
  },
  {
    district: 'Laveen',
    subtitle: 'Elementary School District No. 59',
    members: [
      {
        name: 'Linda Abegg',
        seat: null,
      },
      {
        name: 'Michele Anderson',
        seat: null,
      },
      {
        name: 'Maritza Cortazar',
        seat: null,
      },
    ],
  },
  {
    district: 'Liberty',
    subtitle: 'Elementary School District No. 25',
    members: [
      {
        name: 'Maeghan Kinnan',
        seat: null,
      },
      {
        name: 'Ashley Wright',
        seat: null,
      },
    ],
  },
  {
    district: 'Litchfield',
    subtitle: 'Elementary School District No. 79',
    members: [
      {
        name: 'Eddie James',
        seat: null,
      },
      {
        name: 'Ryan Owens',
        seat: null,
      },
    ],
  },
  {
    district: 'Littleton',
    subtitle: 'Elementary School District No. 65',
    members: [
      {
        name: 'Markus Ceniceros',
        seat: null,
      },
      {
        name: 'Valeria Rodriguez',
        seat: null,
      },
    ],
  },
  {
    district: 'Madison',
    subtitle: 'Elementary School District No. 38',
    members: [
      {
        name: 'Roger Freeman',
        seat: null,
      },
      {
        name: 'Christine Thompson',
        seat: null,
      },
    ],
  },
  {
    district: 'Mesa',
    subtitle: 'Unified School District No. 4',
    members: [
      {
        name: 'Jennifer Echols',
        seat: null,
      },
      {
        name: 'Rachel Walden',
        seat: null,
      },
    ],
  },
  {
    district: 'Mobile',
    subtitle: 'Elementary School District No. 86',
    members: [
      {
        name: 'Patricia Blair',
        seat: null,
      },
      {
        name: 'Delores Brown',
        seat: null,
      },
    ],
  },
  {
    district: 'Murphy',
    subtitle: 'Elementary School District No. 21',
    members: [
      {
        name: 'Guadalupe Gonzalez',
        seat: null,
      },
    ],
  },
  {
    district: 'Nadaburg',
    subtitle: 'Unified School District No. 81',
    members: [
      {
        name: 'Deborah Parris',
        seat: null,
      },
      {
        name: 'Valarie Serrano',
        seat: null,
      },
    ],
  },
  {
    district: 'Osborn',
    subtitle: 'Elementary School District No. 8',
    members: [
      {
        name: 'Violeta Ramos',
        seat: null,
      },
      {
        name: 'Erica Switalla',
        seat: null,
      },
    ],
  },
  {
    district: 'Palo Verde',
    subtitle: 'Elementary School District No. 49',
    members: [
      {
        name: 'Matthew Vanderhart',
        seat: null,
      },
    ],
  },
  {
    district: 'Paloma',
    subtitle: 'Elementary School District No. 94',
    members: [
      {
        name: 'Regan Ross',
        seat: null,
      },
    ],
  },
  {
    district: 'Paradise Valley',
    subtitle: 'Unified School District No. 69',
    members: [
      {
        name: 'Kea Carota',
        seat: null,
      },
      {
        name: 'Richard Ross',
        seat: null,
      },
    ],
  },
  {
    district: 'Pendergast',
    subtitle: 'Elementary School District No. 92',
    members: [
      {
        name: 'Martín Quezada',
        seat: null,
      },
      {
        name: 'Susan Serin',
        seat: null,
      },
    ],
  },
  {
    district: 'Peoria',
    subtitle: 'Unified School District No. 11',
    members: [
      {
        name: 'Melissa Ewing',
        seat: null,
      },
      {
        name: 'Heather Rooks',
        seat: null,
      },
    ],
  },
  {
    district: 'Phoenix',
    subtitle: 'Elementary School District No. 1',
    members: [
      {
        name: 'Allison Gullick',
        seat: null,
      },
      {
        name: 'Caitlin Millat',
        seat: null,
      },
      {
        name: 'Damian Sandoval',
        seat: null,
      },
      {
        name: 'Carmen Trujillo',
        seat: null,
      },
    ],
  },
  {
    district: 'Phoenix Union',
    subtitle: 'High School District No. 210',
    members: [
      {
        name: 'Isaac Young, Jr.',
        seat: 'Ward 1',
      },
      {
        name: 'Signa Oliver',
        seat: 'Ward 2',
      },
      {
        name: 'Debbie Cross',
        seat: 'Ward 3',
      },
      {
        name: 'Laura Pastor',
        seat: 'Ward 4',
      },
      {
        name: 'Steve Gallardo',
        seat: 'Ward 5',
      },
    ],
  },
  {
    district: 'Queen Creek',
    subtitle: 'Unified School District No. 95',
    members: [
      {
        name: 'Kelli Anderson',
        seat: null,
      },
      {
        name: 'Samantha Davis',
        seat: null,
      },
    ],
  },
  {
    district: 'Riverside',
    subtitle: 'Elementary School District No. 2',
    members: [
      {
        name: 'Joyce Luckie',
        seat: null,
      },
      {
        name: 'Martin Martinez',
        seat: null,
      },
    ],
  },
  {
    district: 'Roosevelt',
    subtitle: 'Elementary School District No. 66',
    members: [
      {
        name: 'Ashley Hodge',
        seat: null,
      },
      {
        name: 'Patricia Valenzuela',
        seat: null,
      },
    ],
  },
  {
    district: 'Saddle Mountain',
    subtitle: 'Unified School District No. 90',
    members: [
      {
        name: 'Amy Amaral',
        seat: null,
      },
      {
        name: 'Daniel Blackson',
        seat: null,
      },
      {
        name: 'Emilie Myth',
        seat: null,
      },
    ],
  },
  {
    district: 'Scottsdale',
    subtitle: 'Unified School District No. 48',
    members: [
      {
        name: 'Amy Carney',
        seat: null,
      },
      {
        name: 'Jennifer Johnson',
        seat: null,
      },
    ],
  },
  {
    district: 'Tempe',
    subtitle: 'Elementary School District No. 3',
    members: [
      {
        name: 'Michael Abramson, III',
        seat: null,
      },
      {
        name: 'Charlotte Winsor',
        seat: null,
      },
    ],
  },
  {
    district: 'Tempe Union',
    subtitle: 'High School District No. 213',
    members: [
      {
        name: 'Justine Centanni',
        seat: null,
      },
      {
        name: 'Stephania Lenzi',
        seat: null,
      },
    ],
  },
  {
    district: 'Tolleson',
    subtitle: 'Elementary School District No. 17',
    members: [
      {
        name: 'Eva Diaz',
        seat: null,
      },
      {
        name: 'Samuel Quezada',
        seat: null,
      },
    ],
  },
  {
    district: 'Tolleson Union',
    subtitle: 'High School District No. 214',
    members: [
      {
        name: 'Elda Luna-Najera',
        seat: null,
      },
      {
        name: 'Fernando Urbina',
        seat: null,
      },
    ],
  },
  {
    district: 'Union',
    subtitle: 'Elementary School District No. 62',
    members: [
      {
        name: 'Reanna Kiefer',
        seat: null,
      },
      {
        name: 'Tabitha Velasquez',
        seat: null,
      },
    ],
  },
  {
    district: 'Washington',
    subtitle: 'Elementary School District No. 6',
    members: [
      {
        name: 'Kyle Clayton',
        seat: null,
      },
      {
        name: 'Roxanne Smith',
        seat: null,
      },
    ],
  },
  {
    district: 'Western Maricopa Education Center (West-MEC)',
    subtitle: 'Career & Technical Education District No. 402',
    members: [
      {
        name: 'Jezreel Ramirez',
        seat: 'District 1',
      },
      {
        name: 'Linda Busam',
        seat: 'District 2',
      },
      {
        name: 'Frank Straka',
        seat: 'District 7',
      },
    ],
  },
  {
    district: 'Wickenburg',
    subtitle: 'Unified School District No. 9',
    members: [
      {
        name: 'Martin North',
        seat: null,
      },
      {
        name: 'Stephen "Doug" Roberts',
        seat: null,
      },
    ],
  },
  {
    district: 'Wilson',
    subtitle: 'Elementary School District No. 7',
    members: [
      {
        name: 'Anna Martinez',
        seat: null,
      },
      {
        name: 'Mario Martinez',
        seat: null,
      },
    ],
  },
];
