/**
 * Draft day (Stage 7d). Pure logic, no dice.
 *
 * The draft is held after free agency. Order: draftOrder (mockDraft.ts) for every round; whoever
 * OWNS a pick (League.picks, trades.ts) makes it. Each pick signs a 4-season rookie deal on a fixed
 * scale by pick number (no haggling) and joins the team's active roster at once, so rosters can go
 * above 31 until the season starts (trimRoster then cuts back).
 *
 * How AI teams read the class: what everyone knows (college tape + combine) plus their own scouting
 * (DRAFT_DAY.aiKnowledge), and a fixed per-team guessing error, so teams disagree and some are wrong
 * (busts and steals). They pick from their board's best few, bent toward positions they need.
 * The user's team picks from the user's board (scouting + combine).
 */
import { ACTIVE_MAX, PEAK_AGE, PRACTICE_MAX, ROSTER_TARGET, STARTERS, type Position } from '../players/positions';
import { currentAbility, type Player } from '../players/player';
import { capFor, deadIfCut, minSalary, releasePlayer, type Contract } from '../finance/contracts';
import { classProspects } from './draftClass';
import { SCOUT, boardOrder, errorOf, ratingEstimate } from './prospects';
import { combineKnow } from './combine';
import { draftScout, knowFor } from './draftScouting';
import { draftOrder, MOCK, starterAverages, teamNeeds } from './mockDraft';
import type { League } from './league';
import type { Season } from './season';
import type { DraftOffer, DraftTradeRecord } from './draftTrades';

export const DRAFT_DAY = {
  rounds: 4,
  /** How well AI teams know every prospect (their own scouting; the user starts at SCOUT.basicKnowledge). */
  aiKnowledge: 30,
  /** Each team's own fixed read error (+/- rating points) on each prospect. */
  teamNoise: 2.5,
  /** Already this many above ROSTER_TARGET at a position (rookies included): less interest. */
  depthOver: 1,
  depthPenalty: 2,
  /** Rookie pay: share of the cap = min + (top - min) x e^(-(pick - 1) / fall). Pick 1 ~4% (~$8M), 32 ~1.3%, 64 ~0.65%. */
  rookieTop: 0.04,
  rookieFall: 22,
  rookieYears: 4,
  /** Share of a rookie deal paid as a signing bonus, by round (none near the minimum). */
  bonusShare: [0.5, 0.35, 0.15, 0.15],
  /** Seasons of base salary guaranteed, by round. */
  guaranteedYears: [4, 1, 0, 0],
  /** Trimming: each 1% of the cap a cut would leave as dead money counts as this many rating points of "keep him". */
  deadPerCapPct: 1,
  /** Young players (<= peak - 3) are worth a little more to keep. */
  youthBonus: 0.5,
};

export interface DraftSelection {
  /** Overall pick number (1 = first). */
  pick: number;
  round: number;
  /** The team it originally belonged to, and the team that made it. */
  from: number;
  team: number;
  player: number;
}

export interface DraftState {
  /** The draft (= the class's year, held after season year - 1). */
  year: number;
  /** Original team ids in pick order (every round). */
  order: number[];
  made: DraftSelection[];
  /** 7d-3: the trade-up offer to the user on the clock, trades made during the draft, picks already rolled for a trade. */
  offer?: DraftOffer;
  trades?: DraftTradeRecord[];
  rolled?: number[];
  /** 7e: the undrafted players have gone to the free-agent pool. */
  closed?: boolean;
}

/** Where a player was drafted (kept for his profile). */
export interface DraftedInfo {
  year: number;
  round: number;
  pick: number;
  team: number;
}

export interface OnClock {
  pick: number;
  round: number;
  /** Pick within the round (1-32). */
  inRound: number;
  from: number;
  owner: number;
}

/** Starts the draft for the league's class (or returns the one already going). Null = no class. */
export function startDraft(league: League, season: Season): DraftState | null {
  const cls = league.draftClass;
  if (!cls) return null;
  if (league.draft?.year === cls.year) return league.draft;
  league.draft = { year: cls.year, order: draftOrder(season, league.teams), made: [] };
  return league.draft;
}

export const totalPicks = (d: DraftState) => d.order.length * DRAFT_DAY.rounds;

/** The n-th pick (0-based) of the draft. */
export function pickAt(league: League, d: DraftState, n: number): OnClock | null {
  if (n < 0 || n >= totalPicks(d)) return null;
  const round = Math.floor(n / d.order.length) + 1;
  const inRound = (n % d.order.length) + 1;
  const from = d.order[inRound - 1];
  const owner = (league.picks ?? []).find((k) => k.year === d.year && k.round === round && k.from === from)?.owner ?? from;
  return { pick: n + 1, round, inRound, from, owner };
}

/** Who's on the clock (null = the draft is over, or not started). */
export function onClock(league: League): OnClock | null {
  const d = league.draft;
  return d && d.year === league.draftClass?.year ? pickAt(league, d, d.made.length) : null;
}

export const draftOver = (league: League) => !!league.draft && league.draft.made.length >= totalPicks(league.draft);

/** A team's own read of a prospect (rating estimate; user's team = the user's scouting). */
export function teamRead(league: League, teamId: number, p: Player): number {
  if (teamId === league.userTeamId) return ratingEstimate(p, knowFor(league, p)).mid - (SCOUT.boardPenalty[p.position] ?? 0);
  const r = league.draftClass?.combine?.[p.id];
  const know = r ? { base: DRAFT_DAY.aiKnowledge, attrs: combineKnow(r) } : DRAFT_DAY.aiKnowledge;
  return ratingEstimate(p, know).mid + errorOf(p.id, 200 + teamId) * DRAFT_DAY.teamNoise - (SCOUT.boardPenalty[p.position] ?? 0);
}

/** The user's board: their own order (7d-2), then everyone else in their scouts' ranking. */
export function userBoard(league: League): Player[] {
  const scouts = boardOrder(classProspects(league), (p) => knowFor(league, p));
  const mine = draftScout(league)?.board;
  if (!mine?.length) return scouts;
  const at = new Map(mine.map((id, i) => [id, i]));
  const rank = new Map(scouts.map((p, i) => [p.id, i]));
  const key = (p: Player) => at.get(p.id) ?? mine.length + rank.get(p.id)!;
  return [...scouts].sort((a, b) => key(a) - key(b));
}

/** Is the user's board in their own order (not just the scouts')? */
export const boardIsMine = (league: League) => !!draftScout(league)?.board?.length;

/** 7d-2: swaps a prospect with another on the user's board (the one just above / below him in the list shown). */
export function swapOnBoard(league: League, id: number, other: number): boolean {
  const sc = draftScout(league);
  if (!sc) return false;
  const ids = userBoard(league).map((p) => p.id);
  const a = ids.indexOf(id);
  const b = ids.indexOf(other);
  if (a < 0 || b < 0 || a === b) return false;
  [ids[a], ids[b]] = [ids[b], ids[a]];
  sc.board = ids;
  return true;
}

export function resetBoard(league: League) {
  const sc = draftScout(league);
  if (sc) delete sc.board;
}

export interface MyPick {
  round: number;
  /** Overall pick number (projected from the standings before the draft). */
  pick: number;
  /** The team it originally belonged to. */
  from: number;
  /** Already made (the player taken). */
  player?: number;
}

/**
 * The user's picks in the coming draft: owned picks for the class's year, numbered from the draft
 * order (the draft's own once it has started, else `season`'s: the standings now, worst first).
 */
export function myPicks(league: League, season: Season, teamId: number): MyPick[] {
  const cls = league.draftClass;
  if (!cls) return [];
  const d = league.draft?.year === cls.year ? league.draft : null;
  const order = d ? d.order : draftOrder(season, league.teams);
  const out: MyPick[] = [];
  for (const m of d?.made ?? []) if (m.team === teamId) out.push({ round: m.round, pick: m.pick, from: m.from, player: m.player });
  for (const k of league.picks ?? []) {
    if (k.year !== cls.year || k.owner !== teamId) continue;
    out.push({ round: k.round, pick: (k.round - 1) * order.length + order.indexOf(k.from) + 1, from: k.from });
  }
  return out.sort((a, b) => a.pick - b.pick);
}

/** Who an AI team takes with its pick. */
export function aiChoice(league: League, teamId: number, avg: Record<Position, number> = starterAverages(league)): Player | null {
  const left = classProspects(league);
  if (!left.length) return null;
  const read = new Map(left.map((p) => [p.id, teamRead(league, teamId, p)]));
  const board = [...left].sort((a, b) => read.get(b.id)! - read.get(a.id)! || a.id - b.id);
  const pool = board.slice(0, MOCK.reach + 1);
  const need = teamNeeds(league, teamId, avg);
  const roster = league.teams[teamId].roster.map((id) => league.players[id]);
  const score = (p: Player) => {
    const have = roster.filter((q) => q.position === p.position).length;
    const depth = have >= ROSTER_TARGET[p.position] + DRAFT_DAY.depthOver ? DRAFT_DAY.depthPenalty : 0;
    const bonus = Math.min(MOCK.maxNeedBonus, need[p.position]) * (p.position === 'K' || p.position === 'P' ? MOCK.kickerNeedShare : 1);
    return read.get(p.id)! + bonus - depth;
  };
  return pool.reduce((a, b) => (score(b) > score(a) ? b : a));
}

/** A rookie deal for the n-th overall pick (1-based), starting in the draft's season. */
export function rookieContract(year: number, pick: number, round: number): Contract {
  const min = minSalary(year);
  const share = 0.0045 + (DRAFT_DAY.rookieTop - 0.0045) * Math.exp(-(pick - 1) / DRAFT_DAY.rookieFall);
  const perYear = Math.max(min, Math.round(capFor(year) * share));
  const years = DRAFT_DAY.rookieYears;
  const r = Math.min(DRAFT_DAY.bonusShare.length, round) - 1;
  const bonusPer = perYear < min * 1.6 ? 0 : Math.round(perYear * DRAFT_DAY.bonusShare[r]);
  const salary = Math.max(min, perYear - bonusPer);
  return { signed: year, years, salary, bonus: bonusPer * years, guaranteed: salary * DRAFT_DAY.guaranteedYears[r] };
}

/** Makes the pick on the clock: he signs his rookie deal and joins the team. Returns null if he can't be taken. */
export function makePick(league: League, playerId: number): DraftSelection | null {
  const d = league.draft;
  const c = onClock(league);
  const p = league.players[playerId];
  if (!d || !c || !p || p.prospect !== d.year) return null;
  p.contract = rookieContract(d.year, c.pick, c.round);
  delete p.prospect;
  p.drafted = { year: d.year, round: c.round, pick: c.pick, team: c.owner };
  const t = league.teams[c.owner];
  t.roster = [...t.roster, p.id];
  const sel: DraftSelection = { pick: c.pick, round: c.round, from: c.from, team: c.owner, player: p.id };
  d.made = [...d.made, sel];
  // The pick is used: it can't be traded any more.
  league.picks = (league.picks ?? []).filter((k) => !(k.year === d.year && k.round === c.round && k.from === c.from));
  return sel;
}

/**
 * Makes picks until it's the user's turn (`stopForUser`) or the draft ends. The user's own picks
 * (when not stopping) come from the top of the user's board. Returns the picks made.
 */
export function simPicks(league: League, stopForUser: boolean, max = Infinity): DraftSelection[] {
  const out: DraftSelection[] = [];
  const avg = starterAverages(league);
  for (let c = onClock(league); c && out.length < max; c = onClock(league)) {
    const mine = c.owner === league.userTeamId;
    if (mine && stopForUser) break;
    const p = mine ? userBoard(league)[0] : aiChoice(league, c.owner, avg);
    if (!p) break;
    const sel = makePick(league, p.id);
    if (!sel) break;
    out.push(sel);
  }
  return out;
}

export const UDFA = {
  /** An undrafted free agent's deal: this many seasons at the minimum (active or practice), no bonus. */
  years: 2,
  /** Most players on the active roster in the offseason (rookies and undrafted signings join before the cuts). */
  offseasonRoster: 36,
  practiceAge: 25,
};

/**
 * 7e: once the last pick is made, everyone left in the class becomes a free agent (`Player.undrafted`
 * = the draft; first season without a team = the draft's season, so a whole season unsigned = he
 * retires, like any free agent). Returns their ids (nothing if already done).
 */
export function closeDraft(league: League): number[] {
  const d = league.draft;
  if (!d || d.closed || !draftOver(league)) return [];
  const left = classProspects(league).map((p) => p.id);
  for (const id of left) {
    const p = league.players[id];
    delete p.prospect;
    p.undrafted = d.year;
    p.faSince = d.year;
  }
  league.freeAgents = [...(league.freeAgents ?? []).filter((id) => !left.includes(id)), ...left];
  d.closed = true;
  return left;
}

/** 7e: this draft's undrafted players still in the pool, in the user's board order. */
export function undraftedBoard(league: League): Player[] {
  const d = league.draft;
  if (!d) return [];
  const pool = new Set(league.freeAgents ?? []);
  const list = [...pool].map((id) => league.players[id]).filter((p) => p?.undrafted === d.year);
  const mine = draftScout(league)?.board ?? [];
  const at = new Map(mine.map((id, i) => [id, i]));
  const scouts = boardOrder(list, (p) => knowFor(league, p));
  const rank = new Map(scouts.map((p, i) => [p.id, i]));
  return [...scouts].sort((a, b) => (at.get(a.id) ?? mine.length + rank.get(a.id)!) - (at.get(b.id) ?? mine.length + rank.get(b.id)!));
}

export type UdfaCheck = { ok: true } | { ok: false; reason: string };

/** Can `teamId` sign him now (active: under the offseason limit; practice: young enough and a free spot)? */
export function udfaCheck(league: League, teamId: number, playerId: number, practice: boolean): UdfaCheck {
  const d = league.draft;
  const p = league.players[playerId];
  const t = league.teams[teamId];
  if (!d || !p || p.undrafted !== d.year || !(league.freeAgents ?? []).includes(playerId)) return { ok: false, reason: 'NO LONGER AVAILABLE' };
  if (practice) {
    if (p.age > UDFA.practiceAge) return { ok: false, reason: `PRACTICE SQUAD: ${UDFA.practiceAge} OR YOUNGER ONLY` };
    if (t.practice.length >= PRACTICE_MAX) return { ok: false, reason: `THE PRACTICE SQUAD IS FULL (${PRACTICE_MAX})` };
    return { ok: true };
  }
  if (t.roster.length >= UDFA.offseasonRoster) return { ok: false, reason: `THE ROSTER IS FULL FOR THE OFFSEASON (${UDFA.offseasonRoster})` };
  return { ok: true };
}

/** 7e: signs an undrafted free agent: UDFA.years seasons at the minimum (practice minimum on the practice squad), from the draft's season. */
export function signUndrafted(league: League, teamId: number, playerId: number, practice: boolean): boolean {
  if (!udfaCheck(league, teamId, playerId, practice).ok) return false;
  const year = league.draft!.year;
  const p = league.players[playerId];
  p.contract = { signed: year, years: UDFA.years, salary: minSalary(year, practice), bonus: 0, guaranteed: 0 };
  delete p.faSince;
  league.freeAgents = (league.freeAgents ?? []).filter((id) => id !== playerId);
  const t = league.teams[teamId];
  if (practice) t.practice = [...t.practice, playerId];
  else t.roster = [...t.roster, playerId];
  return true;
}

/** How much a team wants to keep a player (trimming): rating, youth, and the dead money a cut would leave. */
function keepScore(p: Player, year: number): number {
  const dead = p.contract ? deadIfCut(p.contract, year) : 0;
  const young = p.age <= PEAK_AGE[p.position] - 3 ? DRAFT_DAY.youthBonus : 0;
  return currentAbility(p) + young + ((dead / capFor(year)) * 100) * DRAFT_DAY.deadPerCapPct;
}

/**
 * Cuts a team back to `max` active players at the start of a season (rookies can push it over):
 * the players it least wants to keep go, never taking a position below its starters. Returns who was released.
 */
export function trimRoster(league: League, teamId: number, year: number, max = ACTIVE_MAX): number[] {
  const cut = trimPlan(league, teamId, year, max);
  for (const id of cut) releasePlayer(league, teamId, id, year);
  return cut;
}

/** 7e: who trimRoster would cut (the staff's suggestion on the final cuts screen), without cutting anyone. */
export function trimPlan(league: League, teamId: number, year: number, max = ACTIVE_MAX): number[] {
  const roster = [...league.teams[teamId].roster];
  const cut: number[] = [];
  while (roster.length > max) {
    const count = (pos: Position) => roster.filter((id) => league.players[id].position === pos).length;
    const pick = roster
      .map((id) => league.players[id])
      .filter((p) => count(p.position) > STARTERS[p.position])
      .sort((a, b) => keepScore(a, year) - keepScore(b, year) || a.id - b.id)[0];
    if (!pick) break;
    roster.splice(roster.indexOf(pick.id), 1);
    cut.push(pick.id);
  }
  return cut;
}

/** Light check of a saved draft. Null = damaged (the draft simply starts again; picks already made stay made). */
export function sanitizeDraft(raw: unknown, teamCount: number, playerCount: number): DraftState | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Partial<DraftState>;
  if (!Number.isInteger(d.year) || !Array.isArray(d.order) || d.order.length !== teamCount || !Array.isArray(d.made)) return null;
  if (!d.order.every((id) => Number.isInteger(id) && id >= 0 && id < teamCount)) return null;
  const ok = (s: DraftSelection) =>
    s && [s.pick, s.round, s.from, s.team, s.player].every(Number.isInteger) && s.team >= 0 && s.team < teamCount && s.player >= 0 && s.player < playerCount;
  if (!d.made.every(ok)) return null;
  const okTeam = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < teamCount;
  if (d.rolled !== undefined && !(Array.isArray(d.rolled) && d.rolled.every(Number.isInteger))) d.rolled = [];
  if (d.trades !== undefined && !(Array.isArray(d.trades) && d.trades.every((x) => x && Number.isInteger(x.pick) && okTeam(x.up) && okTeam(x.down) && Array.isArray(x.gave)))) d.trades = [];
  const o = d.offer;
  if (o !== undefined && !(o && Number.isInteger(o.pick) && okTeam(o.team) && Array.isArray(o.picks) && Number.isInteger(o.target))) delete d.offer;
  return d as DraftState;
}
