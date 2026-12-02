/**
 * Scouting the draft class (Stage 7b). Pure logic, no dice.
 *
 * Your chief scout (a stand-in until Stage 8's staff: average skill) has SCOUTING.pointsPerWeek
 * points every week of the season, playoffs included. They go to up to three assignments at once:
 * a FOCUS LIST of players you pick, one REGION (a college conference) and one POSITION. Each
 * assignment's share is split evenly between its players; a player in two assignments gets both.
 * Points raise his knowledge (prospects.ts: narrower ranges), with diminishing returns:
 * knowledge = 100 - (100 - knowledge) x e^(-points x rate). Reports open at 40%, a potential guess at 70%.
 *
 * Only the user's team scouts this way (AI teams' reads come with draft day, 7d).
 */
import { POSITIONS, type Position } from '../players/positions';
import { POSITION_WEIGHTS, type AttributeKey } from '../players/attributes';
import { currentAbility, ratingWords, type Player } from '../players/player';
import { stars } from '../players/display';
import { COLLEGES, COLLEGE_CONFERENCES } from './colleges';
import { classProspects } from './draftClass';
import { SCOUT, attrRange, errorOf, ratingEstimate, type Know } from './prospects';
import { combineKnow } from './combine';
import { personality, type Personality } from '../players/personality';
import type { League } from './league';

export const SCOUTING = {
  pointsPerWeek: 100,
  /** How the week's points are shared between the assignments in use (re-scaled to the ones set). */
  shares: { focus: 0.4, region: 0.35, position: 0.25 },
  /** Knowledge gained per point (see the formula above): 3 focus players reach ~70% in about 4 weeks. */
  rate: 0.019,
  focusMax: 8,
  reportAt: 40,
  potentialAt: 70,
  /** 7c: interviews per draft class (from the combine on). */
  interviews: 10,
  /** 7c: a hidden attribute this low (1-20) is a character concern. */
  concernAt: 6,
};

export interface DraftScout {
  /** The draft class being scouted (a new class starts again from basic knowledge). */
  year: number;
  /** Knowledge per prospect id (missing = basic). */
  knowledge: Record<number, number>;
  focus: number[];
  /** College conference index, or null. */
  region: number | null;
  position: Position | null;
  /** 7c: prospects interviewed (this class). */
  interviews?: number[];
  /** 7d: the user's own board order (prospect ids; missing ones follow in the scouts' order). */
  board?: number[];
}

/** The user's scouting for the current class (made, or started again for a new class; assignments carry over). */
export function draftScout(league: League): DraftScout | null {
  const cls = league.draftClass;
  if (!cls) return null;
  const s = league.draftScout;
  if (s?.year === cls.year) return s;
  const fresh: DraftScout = { year: cls.year, knowledge: {}, focus: [], region: s?.region ?? null, position: s?.position ?? null };
  league.draftScout = fresh;
  return fresh;
}

/** How well the user's scouts know a prospect (0-100). */
export function knowledgeOf(league: League, p: Player): number {
  const s = league.draftScout;
  const k = s && s.year === (p.prospect ?? p.undrafted) ? s.knowledge[p.id] : undefined;
  return Math.max(SCOUT.basicKnowledge, k ?? SCOUT.basicKnowledge);
}

/** 7c: everything the user knows about him: scouting, plus his combine / pro day numbers. */
export function knowFor(league: League, p: Player): Know {
  const r = league.draftClass?.year === (p.prospect ?? p.undrafted) ? league.draftClass?.combine?.[p.id] : undefined;
  const base = knowledgeOf(league, p);
  return r ? { base, attrs: combineKnow(r) } : base;
}

/** 7c: interviews are open once the combine has been held (until the draft). */
export const interviewsOpen = (league: League) => !!league.draftClass?.combine;

export function interviewsLeft(league: League): number {
  const s = draftScout(league);
  return s ? Math.max(0, SCOUTING.interviews - (s.interviews?.length ?? 0)) : 0;
}

export const wasInterviewed = (league: League, id: number) => !!draftScout(league)?.interviews?.includes(id);

/** Interviews a prospect. Returns why not, or null when done. */
export function interview(league: League, id: number): string | null {
  const s = draftScout(league);
  const p = league.players[id];
  if (!s || !p || p.prospect !== s.year) return "HE ISN'T IN THIS DRAFT CLASS";
  if (!interviewsOpen(league)) return 'INTERVIEWS START AT THE COMBINE, AFTER THE SEASON';
  if (s.interviews?.includes(id)) return 'ALREADY INTERVIEWED';
  if (interviewsLeft(league) <= 0) return `NO INTERVIEWS LEFT (${SCOUTING.interviews} A CLASS)`;
  s.interviews = [...(s.interviews ?? []), id];
  return null;
}

/** 7c: what an interview shows: his personality and any character concerns. Honest for now. */
export function interviewRead(p: Player): { personality: Personality; concerns: string[] } {
  const h = p.hidden;
  const c = SCOUTING.concernAt;
  const concerns = [
    h.professionalism <= c ? 'LOW PROFESSIONALISM' : '',
    h.temperament <= c ? 'SHORT TEMPER' : '',
    p.attributes.workRate <= c ? 'POOR WORK ETHIC' : '',
  ].filter(Boolean);
  return { personality: personality(h, p.attributes), concerns };
}

const conferenceOf = (p: Player) => (p.college === undefined ? -1 : (COLLEGES[p.college]?.conference ?? -1));

/** Who each assignment covers right now (still-undrafted prospects of the class). */
export function assignmentPlayers(league: League, s: DraftScout) {
  const all = classProspects(league);
  return {
    focus: s.focus.map((id) => league.players[id]).filter((p) => p && p.prospect === s.year),
    region: s.region === null ? [] : all.filter((p) => conferenceOf(p) === s.region),
    position: s.position === null ? [] : all.filter((p) => p.position === s.position),
  };
}

/** Points per player this week, by id. */
export function weeklyPoints(league: League, s: DraftScout): Map<number, number> {
  const groups = assignmentPlayers(league, s);
  const keys = (['focus', 'region', 'position'] as const).filter((k) => groups[k].length);
  const total = keys.reduce((a, k) => a + SCOUTING.shares[k], 0);
  const pts = new Map<number, number>();
  for (const k of keys) {
    const each = (SCOUTING.pointsPerWeek * SCOUTING.shares[k]) / total / groups[k].length;
    for (const p of groups[k]) pts.set(p.id, (pts.get(p.id) ?? 0) + each);
  }
  return pts;
}

/** One week of scouting. Returns the players whose report (40%) or potential guess (70%) just opened. */
export function scoutWeek(league: League): { reports: number[]; potentials: number[] } {
  const s = draftScout(league);
  const out = { reports: [] as number[], potentials: [] as number[] };
  if (!s) return out;
  for (const [id, pts] of weeklyPoints(league, s)) {
    const before = knowledgeOf(league, league.players[id]);
    const after = Math.min(100, 100 - (100 - before) * Math.exp(-pts * SCOUTING.rate));
    s.knowledge[id] = Math.round(after * 10) / 10;
    if (before < SCOUTING.reportAt && s.knowledge[id] >= SCOUTING.reportAt) out.reports.push(id);
    if (before < SCOUTING.potentialAt && s.knowledge[id] >= SCOUTING.potentialAt) out.potentials.push(id);
  }
  return out;
}

/** Adds or removes a player on the focus list. Returns why not, or null when done. */
export function toggleFocus(league: League, id: number): string | null {
  const s = draftScout(league);
  const p = league.players[id];
  if (!s || !p || p.prospect !== s.year) return 'HE ISN\'T IN THIS DRAFT CLASS';
  const i = s.focus.indexOf(id);
  if (i >= 0) {
    s.focus.splice(i, 1);
    return null;
  }
  if (s.focus.length >= SCOUTING.focusMax) return `THE FOCUS LIST IS FULL (${SCOUTING.focusMax})`;
  s.focus.push(id);
  return null;
}

export function setRegion(league: League, region: number | null) {
  const s = draftScout(league);
  if (s) s.region = region === null || (region >= 0 && region < COLLEGE_CONFERENCES.length) ? region : null;
}

export function setPosition(league: League, pos: Position | null) {
  const s = draftScout(league);
  if (s) s.position = pos;
}

export type Grade = 'A' | 'B' | 'C' | 'D';

export interface ScoutReport {
  grade: Grade;
  /** His best and worst key ratings by what the scouts see (the middle of each range). */
  strengths: AttributeKey[];
  weaknesses: AttributeKey[];
  /** e.g. "A STARTER" (ratingWords of the estimate). */
  role: string;
  /** A rostered player at his position rated close to the estimate (null = none). */
  comparable: number | null;
  /** 70%+: potential in stars (a guess: can be wrong). */
  potential: [number, number] | null;
}

/** ratingWords with an article, for "looks like a starter right now". */
const ROLE_WORDS: Record<string, string> = {
  Elite: 'AN ELITE PLAYER',
  Star: 'A STAR',
  'Solid starter': 'A SOLID STARTER',
  Starter: 'A STARTER',
  Backup: 'A BACKUP',
  Fringe: 'A FRINGE PLAYER',
};

/** "3-4 stars" / "5 stars" for a potential guess. */
export const starWords = ([lo, hi]: [number, number]) => (lo === hi ? `${lo} star${lo === 1 ? '' : 's'}` : `${lo}-${hi} stars`);

export function gradeOf(rating: number): Grade {
  if (rating >= 14) return 'A';
  if (rating >= 12.5) return 'B';
  if (rating >= 10.5) return 'C';
  return 'D';
}

/** The scout report (from what's known: a well-scouted bust can still read well). Null below 40%. */
export function scoutReport(league: League, p: Player): ScoutReport | null {
  const k = knowledgeOf(league, p);
  if (k < SCOUTING.reportAt) return null;
  const know = knowFor(league, p);
  const est = ratingEstimate(p, know).mid;
  const weights = POSITION_WEIGHTS[p.position];
  // The ratings that matter at his position (kickers have few: then all of them), never the same one twice.
  let keys = (Object.keys(weights) as AttributeKey[]).filter((key) => (weights[key] ?? 0) >= 2);
  if (keys.length < 4) keys = Object.keys(weights) as AttributeKey[];
  const mid = (key: AttributeKey) => {
    const [lo, hi] = attrRange(p, key, know);
    return (lo + hi) / 2;
  };
  const sorted = [...keys].sort((a, b) => mid(b) - mid(a) || (weights[b] ?? 0) - (weights[a] ?? 0));
  let comparable: number | null = null;
  let best = Infinity;
  for (const t of league.teams)
    for (const id of t.roster) {
      const q = league.players[id];
      if (q.position !== p.position) continue;
      const d = Math.abs(currentAbility(q) - est);
      if (d < best) {
        best = d;
        comparable = id;
      }
    }
  let potential: [number, number] | null = null;
  if (k >= SCOUTING.potentialAt) {
    const half = SCOUT.maxHalfWidth * (1 - k / 100);
    const guess = p.potential + errorOf(p.id, 99) * SCOUT.errorShare * half;
    const now = stars(est);
    potential = [Math.max(now, stars(guess - half)), Math.max(now, stars(guess + half))];
  }
  return {
    grade: gradeOf(est),
    strengths: sorted.slice(0, 2),
    weaknesses: sorted.slice(-2).reverse(),
    role: ROLE_WORDS[ratingWords(est)] ?? ratingWords(est).toUpperCase(),
    comparable,
    potential,
  };
}

/**
 * The inbox message for a week's scouting (null = nothing opened). Focus players get a line each;
 * players from the region / position assignments (whole groups open in the same week) get one
 * summary line per assignment with how many of each grade.
 */
export function scoutingMessage(league: League, done: { reports: number[]; potentials: number[] }): { title: string; body: string[] } | null {
  const s = league.draftScout;
  if (!s || (!done.reports.length && !done.potentials.length)) return null;
  const focus = new Set(s.focus);
  const line = (id: number) => {
    const p = league.players[id];
    const r = scoutReport(league, p);
    const school = p.college === undefined ? '' : `, ${COLLEGES[p.college]?.name ?? ''}`;
    return `{p:${id}} (${p.position}${school})${r ? `: grade ${r.grade}, looks like ${r.role.toLowerCase()} right now` : ''}${r?.potential ? `, potential ${starWords(r.potential)}` : ''}.`;
  };
  /** Who a non-focus player came through: the region if he's in it, else the position. */
  const label = (id: number) => {
    const p = league.players[id];
    return s.region !== null && conferenceOf(p) === s.region ? `${COLLEGE_CONFERENCES[s.region].region} region` : `${p.position}`;
  };
  const group = (ids: number[]) => {
    const out = new Map<string, number[]>();
    for (const id of ids.filter((x) => !focus.has(x))) out.set(label(id), [...(out.get(label(id)) ?? []), id]);
    return out;
  };
  const gradeCounts = (ids: number[]) => {
    const n: Record<Grade, number> = { A: 0, B: 0, C: 0, D: 0 };
    for (const id of ids) {
      const g = scoutReport(league, league.players[id])?.grade;
      if (g) n[g]++;
    }
    return (['A', 'B', 'C', 'D'] as Grade[]).filter((g) => n[g]).map((g) => `${n[g]} grade ${g}`).join(', ');
  };
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const body: string[] = [];
  const focusReports = done.reports.filter((id) => focus.has(id));
  const focusPotentials = done.potentials.filter((id) => focus.has(id) && !done.reports.includes(id));
  if (focusReports.length) body.push('From your focus list:', ...focusReports.map(line));
  if (focusPotentials.length) body.push('Potential guesses ready (70% scouted):', ...focusPotentials.map(line));
  for (const [who, ids] of group(done.reports)) body.push(`Your ${who} scouts finished ${plural(ids.length, 'report', 'reports')}: ${gradeCounts(ids)}.`);
  for (const [who, ids] of group(done.potentials)) body.push(`Your ${who} scouts now have a potential guess on ${plural(ids.length, 'player', 'players')}.`);
  body.push('See every report on PROSPECTS: the grade column shows who is who.');
  const n = done.reports.length;
  const title = n ? `SCOUTING: ${plural(n, 'NEW REPORT', 'NEW REPORTS')}` : `SCOUTING: ${plural(done.potentials.length, 'POTENTIAL GUESS', 'POTENTIAL GUESSES')}`;
  return { title, body };
}

/** Light check of saved scouting (ids must exist). */
export function sanitizeDraftScout(raw: unknown, playerCount: number): DraftScout | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<DraftScout>;
  if (!Number.isInteger(s.year) || !s.knowledge || typeof s.knowledge !== 'object' || !Array.isArray(s.focus)) return null;
  const okId = (id: unknown) => Number.isInteger(id) && (id as number) >= 0 && (id as number) < playerCount;
  const knowledge: Record<number, number> = {};
  for (const [id, v] of Object.entries(s.knowledge)) if (okId(Number(id)) && typeof v === 'number' && v >= 0 && v <= 100) knowledge[Number(id)] = v;
  const region = Number.isInteger(s.region) && (s.region as number) >= 0 && (s.region as number) < COLLEGE_CONFERENCES.length ? (s.region as number) : null;
  const position = POSITIONS.includes(s.position as Position) ? (s.position as Position) : null;
  const out: DraftScout = { year: s.year!, knowledge, focus: s.focus.filter(okId).slice(0, SCOUTING.focusMax), region, position };
  if (Array.isArray(s.interviews)) out.interviews = s.interviews.filter(okId).slice(0, SCOUTING.interviews);
  if (Array.isArray(s.board)) out.board = s.board.filter(okId);
  return out;
}
