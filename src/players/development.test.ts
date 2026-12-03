import { describe, expect, it } from 'vitest';
import { createRng } from '../sim/rng';
import { generatePlayer } from './generate';
import { currentAbility, type Player } from './player';
import { PEAK_AGE, POSITIONS, STARTERS, type Position } from './positions';
import { depthChart, generateLeague, sanitizeLeague, type League } from '../league/league';
import { ensureContracts, fillRosters, startContractYear } from '../finance/contracts';
import { finishFreeAgency, openFreeAgency } from '../finance/freeAgency';
import { practiceYear } from '../finance/practice';
import { ensurePicks, tradeCtx } from '../finance/trades';
import { ensureDraftClass } from '../league/draftClass';
import { closeDraft, startDraft, trimRoster } from '../league/draft';
import { simDraft } from '../league/draftTrades';
import { newSeason } from '../league/season';
import {
  developInSeason,
  developOffseason,
  expectedGrowth,
  inSeasonDevelopment,
  offseasonDevelopment,
  retireChance,
  sanitizeHistory,
  seasonRetirements,
  type DevChange,
} from './development';

let nextId = 1;
const make = (position: Position, age: number, quality: number, seed = 7): Player => generatePlayer(createRng(seed), { id: nextId++, position, age, quality });
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

/** Same player many times over, each with its own dice: the average change in one offseason. */
function meanChange(p: Player, played: number, runs = 300): number {
  const out: number[] = [];
  for (let i = 0; i < runs; i++) {
    const q = structuredClone(p);
    const c = developOffseason(q, 2, played, createRng(1000 + i));
    out.push(c.after - c.before);
  }
  return avg(out);
}

describe('development (8a)', () => {
  it('a young player with room grows; more with good habits and playing time; never past his potential by much', () => {
    const p = make('WR', 22, 10);
    p.potential = 15;
    const lazy = structuredClone(p);
    lazy.hidden.professionalism = 2;
    lazy.attributes.workRate = 2;
    const pro = structuredClone(p);
    pro.hidden.professionalism = 19;
    pro.attributes.workRate = 19;
    expect(meanChange(p, 1)).toBeGreaterThan(0.5);
    expect(meanChange(pro, 1)).toBeGreaterThan(meanChange(lazy, 1) + 0.3);
    expect(meanChange(p, 1)).toBeGreaterThan(meanChange(p, 0) + 0.1);
    expect(expectedGrowth(p, 1)).toBeGreaterThan(0);
  });

  it('a player at his potential barely moves; past his peak he declines, speed first, his reads hold', () => {
    const p = make('RB', 22, 12);
    p.potential = currentAbility(p);
    expect(Math.abs(meanChange(p, 1))).toBeLessThan(0.25);
    const old = make('RB', PEAK_AGE.RB + 4, 14);
    expect(meanChange(old, 1)).toBeLessThan(-0.3);
    const q = structuredClone(old);
    const speed = q.attributes.speed;
    const vision = q.attributes.vision;
    developOffseason(q, 2, 1, createRng(3));
    expect(q.attributes.speed).toBeLessThan(speed);
    expect(q.attributes.vision).toBeGreaterThanOrEqual(vision - 1);
    expect(q.age).toBe(old.age + 1);
    // Past his peak, potential = where he is now.
    expect(q.potential).toBe(currentAbility(q));
  });

  it('decline starts later for quarterbacks and kickers than for running backs', () => {
    const rb = make('RB', 30, 14);
    const qb = make('QB', 30, 14);
    expect(meanChange(rb, 1)).toBeLessThan(meanChange(qb, 1) - 0.3);
  });

  it('breakouts and busts happen, rarely; potential never ends below his rating', () => {
    let breakouts = 0;
    let busts = 0;
    for (let i = 0; i < 1000; i++) {
      const p = make('LB', 22, 9, i);
      p.potential = 15;
      const c = developOffseason(p, 2, 1, createRng(i));
      if (c.event === 'breakout') breakouts++;
      if (c.event === 'bust') busts++;
      expect(p.potential).toBeGreaterThanOrEqual(currentAbility(p));
    }
    expect(breakouts).toBeGreaterThan(10);
    expect(breakouts).toBeLessThan(80);
    expect(busts).toBeGreaterThan(10);
    expect(busts).toBeLessThan(80);
  });

  it('in the season young players move a little, veterans not at all', () => {
    const young = make('CB', 22, 10);
    young.potential = 16;
    const gains: number[] = [];
    for (let i = 0; i < 200; i++) {
      const q = structuredClone(young);
      const c = developInSeason(q, 1, createRng(i))!;
      gains.push(c.after - c.before);
    }
    expect(avg(gains)).toBeGreaterThan(0.02);
    expect(avg(gains)).toBeLessThan(meanChange(young, 1) / 2);
    expect(developInSeason(make('CB', PEAK_AGE.CB + 2, 14), 1, createRng(1))).toBeNull();
  });

  it('retirement: rises with age, earlier for running backs than kickers; certain at 40', () => {
    expect(retireChance(make('WR', 24, 13))).toBe(0);
    expect(retireChance(make('WR', 33, 13))).toBeGreaterThan(retireChance(make('WR', 31, 13)));
    expect(retireChance(make('RB', 31, 13))).toBeGreaterThan(retireChance(make('K', 31, 13)));
    expect(retireChance(make('QB', 39, 16))).toBe(1);
    // A fading backup goes sooner than a good starter of the same age.
    expect(retireChance(make('LB', 31, 7))).toBeGreaterThan(retireChance(make('LB', 31, 14)));
  });

  it('the league: once a year each, rookies drafted this season do not age, retirees leave their team, same dice = same result', () => {
    const run = () => {
      const l = generateLeague(31);
      const games = new Map<number, number>();
      const ret = seasonRetirements(l, 5, 1);
      const again = seasonRetirements(l, 5, 1);
      expect(again).toEqual([]);
      const rookie = l.players[l.teams[3].roster[0]];
      rookie.drafted = { year: 2, round: 1, pick: 4, team: 3 };
      const age = rookie.age;
      const dev = offseasonDevelopment(l, 5, 2, games, 17);
      expect(offseasonDevelopment(l, 5, 2, games, 17)).toEqual([]);
      expect(rookie.age).toBe(age);
      return { l, ret, dev };
    };
    const a = run();
    const b = run();
    expect(a.ret.map((r) => r.id)).toEqual(b.ret.map((r) => r.id));
    expect(a.dev.map((d) => d.after)).toEqual(b.dev.map((d) => d.after));
    expect(a.ret.length).toBeGreaterThan(0);
    for (const r of a.ret) {
      const p = a.l.players[r.id];
      expect(p.retired).toBe(1);
      expect(p.contract).toBeUndefined();
      for (const t of a.l.teams) expect([...t.roster, ...t.practice]).not.toContain(r.id);
    }
    // Every developed player got a history point for season 1.
    const p = a.l.players[a.dev[0].id];
    expect(p.history?.at(-1)?.[0]).toBe(1);
  });

  it('a saved history survives; a damaged one is cleaned', () => {
    const p = make('S', 24, 11);
    p.history = [[1, 11.2], [2, 'x' as unknown as number], [3, 12]];
    sanitizeHistory(p);
    expect(p.history).toEqual([[1, 11.2], [3, 12]]);
    const l = generateLeague(2);
    l.players[0].history = [[1, 10.5]];
    l.developed = 2;
    const back = sanitizeLeague(JSON.parse(JSON.stringify(l)))!;
    expect(back.players[0].history).toEqual([[1, 10.5]]);
    expect(back.developed).toBe(2);
  });

  it('12 seasons of offseasons: the league average stays flat, stars rise and fade, rosters stay full', () => {
    const seed = 11;
    const l: League = generateLeague(seed);
    ensureContracts(l, seed, 1);
    ensurePicks(l, 1);
    ensureDraftClass(l, seed, 1);
    const ctx = { form: new Map<number, number>(), winPct: l.teams.map(() => 0.5), userTeamId: null };
    const startersOf = (t: number) => {
      const c = depthChart(l, t);
      return POSITIONS.flatMap((pos) => c[pos].slice(0, STARTERS[pos]).filter((x) => !x.filler).map((x) => x.player));
    };
    const level = () => avg(l.teams.flatMap((t) => startersOf(t.id).map(currentAbility)));
    const start = level();
    const levels: number[] = [];
    const retired: number[] = [];
    const changes: DevChange[] = [];
    for (let y = 1; y <= 12; y++) {
      const games = new Map<number, number>();
      for (const t of l.teams) for (const p of startersOf(t.id)) games.set(p.id, 17);
      for (const w of [4, 8, 12, 16]) inSeasonDevelopment(l, seed, y, w, games, 17);
      retired.push(seasonRetirements(l, seed, y).length);
      openFreeAgency(l, seed, y, ctx);
      finishFreeAgency(l, seed, ctx);
      startDraft(l, newSeason(l.teams, y, seed ^ y));
      simDraft(l, tradeCtx(l, y, true, null), seed, false);
      closeDraft(l);
      changes.push(...offseasonDevelopment(l, seed, y + 1, games, 17));
      startContractYear(l, seed, y + 1);
      for (const t of l.teams) trimRoster(l, t.id, y + 1);
      fillRosters(l, seed, y + 1);
      practiceYear(l, seed, y + 1, null);
      ensurePicks(l, y + 1);
      ensureDraftClass(l, seed, y + 1);
      levels.push(level());
      for (const t of l.teams) expect(t.roster.length).toBeGreaterThanOrEqual(26);
    }
    for (const v of levels) expect(Math.abs(v - start)).toBeLessThan(0.6);
    expect(Math.abs(levels.at(-1)! - start)).toBeLessThan(0.4);
    // Steady retirements once the first veterans age out.
    expect(avg(retired.slice(4))).toBeGreaterThan(40);
    expect(avg(retired.slice(4))).toBeLessThan(160);
    // Stars rise (young big jumps) and fade (old big drops).
    expect(changes.some((c) => c.age <= 24 && c.after - c.before >= 2)).toBe(true);
    expect(changes.some((c) => c.age >= 31 && c.after - c.before <= -1)).toBe(true);
  }, 120_000);
});
