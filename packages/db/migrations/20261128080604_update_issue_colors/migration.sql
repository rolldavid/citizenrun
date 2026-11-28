update issues set color_light = v.color_light, color_dark = v.color_dark
from (values
  ('rent-housing', '#C35693', '#ED7CB9'),
  ('utility-bills', '#0A89A7', '#45AECE'),
  ('data-centers-ai', '#7970D6', '#9C95FE'),
  ('climate', '#2C9038', '#56B65D'),
  ('corporate-subsidies', '#9E418D', '#CA69B7'),
  ('property-taxes', '#50389D', '#7966CE'),
  ('wages-workers', '#4D5CBF', '#7084EC'),
  ('policing-justice', '#00479F', '#3674D0'),
  ('healthcare', '#118E76', '#41B499'),
  ('medicare-for-all', '#A860BE', '#CF85E6'),
  ('schools', '#1D80D5', '#4BA6FE'),
  ('water-land', '#006AA2', '#3D92CD'),
  ('transit', '#007174', '#3E989B'),
  ('voting-access', '#891D5C', '#BC4E89'),
  ('money-in-politics', '#7D4EB2', '#A476DD'),
  ('nominations', '#007539', '#3E9D5F'),
  ('public-money', '#095730', '#3F8259'),
  ('defund-israel', '#732B85', '#A259B5'),
  ('foreign-wars', '#015072', '#377DA2')
) as v (id, color_light, color_dark)
where issues.id = v.id;
