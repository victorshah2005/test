/** Working satellites in orbit (McDowell catalogue via AeroCorner / planet4589.org). */
export const WORKING_SATELLITES = [
  ["2016", 1400],
  ["2020", 2300],
  ["2022", 4700],
  ["2024", 8900],
  ["2026", 14000],
  ["Nov 2026", 17316],
];

/** Orbital launch attempts per year (Flight Atlas; Wikipedia for 2020-2022). */
export const LAUNCHES = [
  ["2020", 114],
  ["2021", 146],
  ["2022", 186],
  ["2023", 223],
  ["2024", 263],
  ["2025", 329],
  ["2026 so far", 293],
];

/** Milestones. Third field marks debris-creating events. */
export const TIMELINE = [
  ["1957", "Sputnik 1 becomes the first satellite.", false],
  [
    "1978",
    "NASA scientists Donald Kessler and Burton Cour-Palais warn that collisions could become self-sustaining.",
    false,
  ],
  [
    "2007",
    "China destroys its Fengyun-1C weather satellite with a missile, creating more than 3,500 tracked pieces.",
    true,
  ],
  [
    "2009",
    "Iridium 33 and the dead Cosmos 2251 collide at 789 km, the first accidental crash between two intact satellites.",
    true,
  ],
  ["2019", "SpaceX launches its first 60 Starlink satellites.", false],
  [
    "2021",
    "Russia blows up Kosmos 1408 in a missile test; the ISS crew shelters as 1,500 tracked pieces spread out.",
    true,
  ],
  [
    "2024",
    "Rocket stages breaking up, among them a Chinese Long March 6A, add more than 3,000 tracked fragments in one year.",
    true,
  ],
  ["2025", "More than 300 launches carry about 4,000 satellites to orbit.", false],
  [
    "2026",
    "The FCC approves 7,500 more Starlinks; SpaceX starts deorbiting about 1,000 that fail its new safety rules.",
    false,
  ],
];

/** SpaceX collision-avoidance manoeuvres, Dec 2025 - May 2026 (182 days). */
export const STARLINK_MANOEUVRES = { count: 207152, days: 182 };
