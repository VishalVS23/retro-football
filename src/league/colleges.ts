/**
 * The college world (Stage 7a): made-up schools in made-up conferences, one conference per region.
 * Every name here is invented on purpose (the brief's "fictional only" rule); scouting (7b) works
 * by region / conference.
 */

export interface CollegeConference {
  name: string;
  region: string;
}

export const COLLEGE_CONFERENCES: readonly CollegeConference[] = [
  { name: 'Ironwood Conference', region: 'Northeast' },
  { name: 'Cypress Belt Conference', region: 'Southeast' },
  { name: 'Lakeshore Union', region: 'Midwest' },
  { name: 'Red Mesa Conference', region: 'Southwest' },
  { name: 'High Pines Conference', region: 'Mountain' },
  { name: 'Sundown Coast Conference', region: 'Pacific' },
];

export interface College {
  name: string;
  /** Index into COLLEGE_CONFERENCES. */
  conference: number;
}

const SCHOOL_NAMES: readonly (readonly string[])[] = [
  ['Ashcombe State', 'Bramwell College', 'Coldharbor Tech', 'Dunvale University', 'Eastmere State', 'Fenwick Hill', 'Glenhollow College', 'Harrowgate Tech'],
  ['Bayard State', 'Calloway Tech', 'Delmont College', 'Everly University', 'Fernhope State', 'Grayport College', 'Hollis Bend', 'Indigo Bay State'],
  ['Jarrow State', 'Kettle Falls Tech', 'Lindgrove University', 'Marrow Lake College', 'Norwick State', 'Oakhaven Tech', 'Pellmar University', 'Quarry Ridge'],
  ['Arrowmesa State', 'Caliche Tech', 'Dry Creek University', 'Escarpa College', 'Llano Verde State', 'Mesquite Hill', 'Painted Bluff College', 'Sandoro Tech'],
  ['Timberline State', 'Bighorn Tech', 'Cold Spring University', 'Granite Pass College', 'Highmoor State', 'Larkspur University', 'Silver Creek Tech', 'Whitecap College'],
  ['Bellharbor State', 'Coral Cove University', 'Driftwood Tech', 'Fogmoor College', 'Kelp Point State', 'Redwood Bay University', 'Seacliff Tech', 'Tidecrest College'],
];

export const COLLEGES: readonly College[] = SCHOOL_NAMES.flatMap((names, conference) => names.map((name) => ({ name, conference })));

/** "Ashcombe State" and "Ironwood Conference · Northeast" for a college index (unknown = blank). */
export function collegeText(index: number | undefined): { school: string; conference: string; region: string } {
  const c = index === undefined ? undefined : COLLEGES[index];
  if (!c) return { school: 'UNKNOWN', conference: '', region: '' };
  const conf = COLLEGE_CONFERENCES[c.conference];
  return { school: c.name, conference: conf.name, region: conf.region };
}
