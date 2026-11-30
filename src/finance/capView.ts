/**
 * What the CAP view and the CONTRACT tab show (Stage 6a). Pure logic.
 */
import { fullName, type Player } from '../players/player';
import { canDemote, canPromote } from './practice';
import { onBlock } from './tradeOffers';
import { canTag, dealGrade, type DealGrade, type Grade, type TagCheck } from './negotiation';
import { AGENCIES, agencyOf, mainPriority, PRIORITY_WORDS, STYLE_WORDS, type Ask } from './agents';
import type { Position } from '../players/positions';
import type { League } from '../league/league';
import { canRelease, money, capHit, capSheet, contractYears, deadIfCut, lastYear, marketValue, yearsLeft, type CapSheet, type ReleaseCheck } from './contracts';

export interface CapRow {
  id: number;
  name: string;
  pos: Position;
  age: number;
  practice: boolean;
  capHit: number;
  yearsLeft: number;
  dead: number;
  /** 6b: the assistant GM's grade of his current deal (the seasons left). */
  grade: Grade | null;
}

export interface CapView {
  sheet: CapSheet;
  /** 6b-2 (your team only): players in their last season and where their contract stands. */
  expiring: {
    id: number;
    name: string;
    pos: Position;
    status: string;
    /** 6b: what he asks to stay (null once signed / gone), its grade, and whether SIGN AT ASK can take him. */
    ask: Ask | null;
    grade: Grade | null;
    selectable: boolean;
  }[];
  /** Everyone on the team, biggest cap hit first. */
  rows: CapRow[];
  /** This season's dead money, biggest first. */
  dead: { name: string; amount: number }[];
  /** 6d-2: the team's draft picks, soonest first ("S2 DRAFT · ROUND 1 (CHI)"). */
  picks: string[];
}

/** 6b-2: where a player in his last season stands with you. */
export function talkStatus(league: League, p: Player, year: number): string {
  if (p.extension && p.tagged === p.extension.signed) return 'FRANCHISE TAG';
  if (p.extension) return `SIGNED: ${p.extension.years} YR${p.extension.years === 1 ? '' : 'S'} FROM SEASON ${p.extension.signed}`;
  const t = league.talks?.[p.id];
  if (t && t.year === year) {
    if (t.walked) return 'BROKE OFF TALKS';
    if (t.pending) return 'OFFER SENT';
    if (t.strikes || t.last) return `ASKING ${money(t.ask.perYear)} A SEASON`;
  }
  return 'NOT SIGNED';
}

/** The grade of a player's current contract over the seasons he has left. */
export function currentGrade(p: Player, year: number): Grade | null {
  const c = p.contract;
  if (!c || yearsLeft(c, year) < 1) return null;
  const rows = contractYears(c, year);
  return dealGrade(p, rows.reduce((a, r) => a + r.capHit, 0) / rows.length, rows.length, year).grade;
}

export function capView(league: League, teamId: number, year: number, mine = false, askFor?: (p: Player, teamId: number) => Ask): CapView {
  const t = league.teams[teamId];
  const rows: CapRow[] = [];
  for (const [ids, practice] of [
    [t.roster, false],
    [t.practice, true],
  ] as const) {
    for (const id of ids) {
      const p = league.players[id];
      const c = p.contract;
      rows.push({
        id,
        name: fullName(p),
        pos: p.position,
        age: p.age,
        practice,
        capHit: c ? capHit(c, year) : 0,
        yearsLeft: c ? yearsLeft(c, year) : 0,
        dead: c ? deadIfCut(c, year) : 0,
        grade: currentGrade(p, year),
      });
    }
  }
  rows.sort((a, b) => b.capHit - a.capHit || a.name.localeCompare(b.name));
  const dead = (t.dead ?? [])
    .filter((d) => d.year === year)
    .map((d) => ({ name: (d.kind === 'incentive' ? 'INCENTIVE EARNED: ' : '') + (league.players[d.playerId] ? fullName(league.players[d.playerId]) : 'A released player'), amount: d.amount }))
    .sort((a, b) => b.amount - a.amount);
  const expiring = mine
    ? t.roster
        .map((id) => league.players[id])
        .filter((p) => p.contract && yearsLeft(p.contract, year) === 1)
        .map((p) => {
          const talk = league.talks?.[p.id];
          const live = talk && talk.year === year ? talk : null;
          const open = !p.extension && !live?.walked && !live?.pending;
          const ask = open ? (live?.ask ?? askFor?.(p, teamId) ?? null) : null;
          return { id: p.id, name: fullName(p), pos: p.position, status: talkStatus(league, p, year), ask, grade: ask ? dealGrade(p, ask.perYear, ask.years, year + 1).grade : null, selectable: !!ask };
        })
    : [];
  const picks = (league.picks ?? [])
    .filter((p) => p.owner === teamId)
    .sort((a, b) => a.year - b.year || a.round - b.round)
    .map((p) => `SEASON ${p.year} DRAFT · ROUND ${p.round}${p.from !== teamId ? ` (FROM ${league.teams[p.from].abbr})` : ''}`);
  return { sheet: capSheet(league, teamId, year), expiring, rows, dead, picks };
}

export interface ContractView {
  year: number;
  /** The season his contract runs through, and seasons left (this one included). */
  through: number;
  yearsLeft: number;
  signed: number;
  years: number;
  rows: ReturnType<typeof contractYears>;
  /** Everything still to be paid / counted (base + bonus). */
  remaining: number;
  guaranteedLeft: number;
  /** If released now: dead money this season and the cap saved this season (can be negative). */
  dead: number;
  saved: number;
  /** About what he'd get on the open market now, per season. */
  market: number;
  /** Null = not the user's team (or not allowed here: during a game). */
  release: ReleaseCheck | null;
  /** 6b-1: his agency and its style, and what he cares about most. */
  agent: string;
  agentStyle: string;
  priority: string;
  /** 6b-1: in his last season, what he'd ask to stay (per season, seasons); else null. */
  ask: Ask | null;
  /** 6b-2: you can open the contract sheet for him (your player, last season, no new deal yet, still talking). */
  negotiable: boolean;
  /** 6b-2: where talks stand (your players in their last season), and a new deal already agreed. */
  status: string | null;
  extension: { years: number; perYear: number; start: number; incentive: number; tag: boolean } | null;
  /** 6b-3 (your team, the re-sign window): the franchise tag for him. */
  tag: TagCheck | null;
  /** 6b-3: he asked for a new deal after a big season (you can negotiate in the re-sign window). */
  demand: boolean;
  /** 6b: the assistant GM on his current deal (seasons left). */
  grade: DealGrade | null;
  /** 6c-3a (your team): move him up from / down to the practice squad (null = not shown). */
  promote: ReleaseCheck | null;
  demote: ReleaseCheck | null;
  /** 6d-3a (your team, active roster): on the trade block? (null = not shown) */
  block: boolean | null;
}

export function contractView(
  league: League,
  teamId: number,
  playerId: number,
  year: number,
  releaseAllowed: boolean,
  askFor?: (p: Player, teamId: number) => Ask,
  /** 6b-3: the re-sign window is open (the season is over). */
  window = false,
): ContractView | null {
  const p = league.players[playerId];
  const c = p?.contract;
  if (!c) return null;
  const demand = releaseAllowed && window && p.demand === year && !p.extension;
  const last = yearsLeft(c, year) === 1;
  const rows = contractYears(c, year);
  const dead = deadIfCut(c, year);
  return {
    year,
    through: lastYear(c),
    yearsLeft: yearsLeft(c, year),
    signed: c.signed,
    years: c.years,
    rows,
    remaining: rows.reduce((a, r) => a + r.capHit, 0),
    guaranteedLeft: rows.reduce((a, r) => a + r.guaranteed, 0),
    dead,
    saved: capHit(c, year) - dead,
    market: marketValue(p, year),
    release: releaseAllowed ? canRelease(league, teamId, playerId) : null,
    agent: AGENCIES[agencyOf(p)].name,
    agentStyle: STYLE_WORDS[AGENCIES[agencyOf(p)].style],
    priority: PRIORITY_WORDS[mainPriority(p)],
    ask: askFor && (last || demand) && !p.extension ? askFor(p, teamId) : null,
    negotiable:
      releaseAllowed && (last || demand) && !p.extension && !league.teams[teamId].practice.includes(playerId) && !(league.talks?.[playerId]?.year === year && league.talks[playerId].walked),
    status: releaseAllowed && (last || demand) ? talkStatus(league, p, year) : null,
    extension: p.extension
      ? { years: p.extension.years, perYear: capHit(p.extension, p.extension.signed), start: p.extension.signed, incentive: p.extension.incentive?.amount ?? 0, tag: p.tagged === p.extension.signed }
      : null,
    tag: releaseAllowed && window && last && !p.extension && !league.teams[teamId].practice.includes(playerId) ? canTag(league, teamId, p, year) : null,
    demand,
    grade: rows.length ? dealGrade(p, rows.reduce((a, r) => a + r.capHit, 0) / rows.length, rows.length, year) : null,
    promote: releaseAllowed && league.teams[teamId].practice.includes(playerId) ? canPromote(league, teamId, playerId, year) : null,
    demote: releaseAllowed && league.teams[teamId].roster.includes(playerId) ? canDemote(league, teamId, playerId, year) : null,
    block: releaseAllowed && league.teams[teamId].roster.includes(playerId) ? onBlock(league, teamId, playerId) : null,
  };
}
