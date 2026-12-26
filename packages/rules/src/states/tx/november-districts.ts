// Verified Texas special districts holding director elections on the even-year November uniform
// election date (Tex. Elec. Code § 41.001(a)(3)) rather than the default May even-year schedule
// (Tex. Water Code § 49.103(b)). Confirmed from Ector County election orders/results, Travis County
// cancelled-election orders (November 2024 and 2026), and district directory November term schedules.
export const TX_NOVEMBER_SPECIAL_DISTRICTS: ReadonlySet<string> = new Set([
  'census:135522', // Harris County Mud 211
  'census:135524', // Harris County Mud 233
  'census:135728', // Travis County Mud 9
  'census:140531', // Moores Crossing Mud
  'census:157368', // Ector County Utility District
  'census:157716', // West Park Mud
  'census:158323', // Northtown Mud
  'census:158325', // Senna Hills Mud
  'census:158328', // Travis County Mud 3
  'census:158329', // Travis County Mud 4
  'census:158330', // Travis County Mud 7
  'census:158331', // Travis County Mud 8
  'census:158345', // Cottonwood Creek Mud 1
  'census:187769', // Travis County Water Control and Improvement District 10
  'census:187770', // Travis County Mud 2
  'census:202651', // Travis County Mud 6
  'census:205516', // Travis County Mud 5
  'census:207268', // Hurst Creek Mud
  'census:218579', // Travis County Mud 14
  'census:218581', // West Travis County Municipal Utility District 6
  'census:218582', // West Travis County Mud 8
  'census:218587', // Wilbarger Creek Mud 1
  'census:218669', // Cypress Ranch Water Control and Improvement District 1
  'census:237061', // Lakeside Mud 5
  'census:237065', // Pilot Knob Mud 1
  'census:237066', // Pilot Knob Mud 2
  'census:237067', // Pilot Knob Mud 3
  'census:237068', // Pilot Knob Mud 4
  'census:237069', // Pilot Knob Mud 5
  'census:237071', // Southeast Travis County Mud 1
  'census:237072', // Southeast Travis County Mud 2
  'census:237083', // Presidential Glen Mud
  'census:237084', // Travis County Mud 11
  'census:237085', // Travis County Mud 12
  'census:237086', // Travis County Mud 13
  'census:237089', // Wilbarger Creek Mud 2
  'census:237090', // Kelly Lane Wcid 1 of Travis Co
  'census:237091', // Kelly Lane Wcid 2 of Travis Co
  'census:237335', // Lakeside Mud 3
  'census:237387', // Southeast Travis County Mud 4
  'census:249267', // Lake Pointe Mud
  'census:253180', // Kendall County Wcid 2B
  'census:253181', // Kendall County Wcid 4A
]);
