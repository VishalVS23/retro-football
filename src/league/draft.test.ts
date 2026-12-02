import { describe, expect, it } from 'vitest';
import { feel } from '../config/feel';
import { generateLeague, sanitizeLeague, type League } from './league';
import { classProspects, ensureDraftClass } from './draftClass';
import { holdCombine } from './combine';
import { draftOrder } from './mockDraft';
import { newSeason, type Season } from './season';
import { applyResults, weekJobs } from './seasonRun';
import { simGames } from './weekSim';
import { afterWeek, seasonDone } from './playoffs';
import { ensurePicks } from '../finance/trades';
import { capFor, capSheet, minSalary } from '../finance/contracts';
import { currentAbility } from '../players/player';
import { ACTIVE_MAX, STARTERS, type Position } from '../players/positions';
import { DRAFT_DAY, UDFA, closeDraft, draftOver, makePick, onClock, rookieContract, signUndrafted, simPicks, startDraft, trimPlan, trimRoster, udfaCheck, undraftedBoard, userBoard } from './draft';
import { PRACTICE_MAX } from '../players/positions';

/** A league whose first season has been played out (playoffs too), with the combine held. */
function played(seed: number): { l: League; s: Season } {
  const l = generateLeague(seed);
  l.userTeamId = 0;
  ensureDraftClass(l, seed, 1);
  ensurePicks(l, 1);
  const rules = { rules: feel.oppDrive, clock: feel.clock };
  let s: Season = newSeason(l.teams, 1, seed ^ 99);
  while (!seasonDone(s)) s = afterWeek(applyResults(s, simGames(weekJobs(l, s, s.week, feel), rules)), l.teams);
  holdCombine(l, seed);
  return { l, s };
}

describe('rookie contracts (7d)', () => {
  it('fall with the pick number; 4 seasons; round 1 fully guaranteed; late picks near the minimum', () => {
    const per = (n: number, r: number) => {
      const c = rookieContract(2, n, r);
      return c.salary + c.bonus / c.years;
    };
    const cap = capFor(2);
    expect(per(1, 1) / cap).toBeGreaterThan(0.035);
    expect(per(1, 1) / cap).toBeLessThan(0.045);
    expect(per(32, 1) / cap).toBeGreaterThan(0.01);
    expect(per(32, 1) / cap).toBeLessThan(0.016);
    for (let n = 2; n <= 128; n++) expect(per(n, Math.ceil(n / 32))).toBeLessThanOrEqual(per(n - 1, Math.ceil((n - 1) / 32)));
    expect(per(100, 4)).toBeLessThan(minSalary(2) * 1.1);
    const top = rookieContract(2, 5, 1);
    expect(top.years).toBe(DRAFT_DAY.rookieYears);
    expect(top.guaranteed).toBe(top.salary * 4);
    expect(rookieContract(2, 110, 4).guaranteed).toBe(0);
  });
});

describe('the draft (7d)', () => {
  const { l, s } = played(4242);
  const order = draftOrder(s, l.teams);
  // A traded pick: the team picking first gives its round-1 pick to team 5.
  const first = l.picks!.find((k) => k.year === 2 && k.round === 1 && k.from === order[0])!;
  first.owner = 5;
  const before = l.teams.map((t) => t.roster.length);
  const truth = new Map(classProspects(l).map((p) => [p.id, currentAbility(p)]));
  const trueRank = [...truth.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  startDraft(l, s);
  const firstUser = simPicks(l, true);
  const userClock = onClock(l);
  const userTop = userBoard(l)[0].id;
  const rest = simPicks(l, false);
  const made = l.draft!.made;

  it('stops on the user pick, and the user picks from his own board', () => {
    expect(userClock!.owner).toBe(0);
    expect(firstUser.every((m) => m.team !== 0)).toBe(true);
    expect(rest[0].player).toBe(userTop);
  });

  it('128 picks, every player once, made by whoever owns the pick', () => {
    expect(draftOver(l)).toBe(true);
    expect(made.length).toBe(128);
    expect(new Set(made.map((m) => m.player)).size).toBe(128);
    expect(made.map((m) => m.from)).toEqual([...order, ...order, ...order, ...order]);
    expect(made[0].team).toBe(5);
    expect(made.slice(1).every((m) => m.team === m.from)).toBe(true);
    for (const m of made) {
      const p = l.players[m.player];
      expect(p.prospect).toBeUndefined();
      expect(p.drafted).toEqual({ year: 2, round: m.round, pick: m.pick, team: m.team });
      expect(l.teams[m.team].roster).toContain(p.id);
      expect(p.contract!.signed).toBe(2);
    }
    l.teams.forEach((t, i) => expect(t.roster.length).toBe(before[i] + made.filter((m) => m.team === i).length));
    expect(onClock(l)).toBeNull();
    expect(makePick(l, classProspects(l)[0].id)).toBeNull();
  });

  it('used picks are gone and stay gone after a save round trip', () => {
    expect(l.picks!.some((k) => k.year === 2)).toBe(false);
    const back = sanitizeLeague(JSON.parse(JSON.stringify(l)))!;
    expect(back.draft!.made.length).toBe(128);
    ensurePicks(back, 1);
    expect(back.picks!.some((k) => k.year === 2)).toBe(false);
    expect(back.picks!.some((k) => k.year === 3)).toBe(true);
  });

  it('early picks are mostly the best players, but there are busts and steals', () => {
    const avg = (r: number) => {
      const ms = made.filter((m) => m.round === r);
      return ms.reduce((a, m) => a + truth.get(m.player)!, 0) / ms.length;
    };
    expect(avg(1)).toBeGreaterThan(avg(2));
    expect(avg(2)).toBeGreaterThan(avg(3));
    expect(avg(3)).toBeGreaterThan(avg(4));
    const rankOf = (id: number) => trueRank.indexOf(id);
    // Busts: first-rounders outside the 40 best. Steals: later picks (not kickers / punters, ranked low on purpose) inside them.
    const kick = (id: number) => ['K', 'P'].includes(l.players[id].position);
    const busts = made.filter((m) => m.round === 1 && rankOf(m.player) >= 40).length;
    const steals = made.filter((m) => m.round >= 2 && !kick(m.player) && rankOf(m.player) < 40).length;
    expect(busts).toBeGreaterThan(0);
    expect(busts).toBeLessThan(12);
    expect(steals).toBeGreaterThan(0);
    expect(made.filter((m) => m.round === 1 && ['K', 'P'].includes(l.players[m.player].position)).length).toBeLessThanOrEqual(1);
  });

  it('trimming cuts back to 31, never below the starters, and seldom cuts a first-rounder', () => {
    let firstCut = 0;
    for (const t of l.teams) {
      const cut = trimRoster(l, t.id, 2);
      expect(t.roster.length).toBeLessThanOrEqual(ACTIVE_MAX);
      for (const pos of Object.keys(STARTERS) as Position[]) expect(t.roster.filter((id) => l.players[id].position === pos).length).toBeGreaterThanOrEqual(STARTERS[pos]);
      firstCut += cut.filter((id) => l.players[id].drafted?.round === 1).length;
      expect(capSheet(l, t.id, 2).space).toBeGreaterThan(-capFor(2) * 0.1);
    }
    expect(firstCut).toBeLessThanOrEqual(2);
  });
});

describe('undrafted free agents and final cuts (7e)', () => {
  const { l, s } = played(9090);
  startDraft(l, s);
  simPicks(l, false);
  const left = closeDraft(l);

  it('everyone left goes to the free-agent pool once (with your scouting kept)', () => {
    expect(left.length).toBe(224 - 128);
    expect(closeDraft(l)).toEqual([]);
    for (const id of left) {
      const p = l.players[id];
      expect(p.prospect).toBeUndefined();
      expect(p.undrafted).toBe(2);
      expect(p.faSince).toBe(2);
      expect(l.freeAgents).toContain(id);
    }
    expect(undraftedBoard(l).length).toBe(left.length);
    // A new class next season doesn't retire them (they're free agents now).
    ensureDraftClass(l, 9090, 2);
    expect(left.every((id) => l.players[id].retired === undefined)).toBe(true);
  });

  it('sign to the roster (up to 36) or the practice squad (25 or younger, a free spot): 2 seasons at the minimum', () => {
    const t = l.teams[0];
    const board = undraftedBoard(l);
    const p = board[0];
    expect(signUndrafted(l, 0, p.id, false)).toBe(true);
    expect(t.roster).toContain(p.id);
    expect(p.contract).toEqual({ signed: 2, years: UDFA.years, salary: minSalary(2), bonus: 0, guaranteed: 0 });
    expect(l.freeAgents).not.toContain(p.id);
    expect(udfaCheck(l, 0, p.id, false).ok).toBe(false);
    while (t.roster.length < UDFA.offseasonRoster) t.roster.push(t.roster[0]);
    expect(udfaCheck(l, 0, board[1].id, false)).toEqual({ ok: false, reason: expect.stringMatching(/FULL/) });
    t.roster = [...new Set(t.roster)];
    const young = board.find((x) => x.age <= 25 && x.id !== p.id)!;
    t.practice = t.practice.slice(0, PRACTICE_MAX - 1);
    expect(signUndrafted(l, 0, young.id, true)).toBe(true);
    expect(t.practice).toContain(young.id);
    expect(young.contract!.salary).toBe(minSalary(2, true));
    expect(udfaCheck(l, 0, board.find((x) => x.age <= 25 && x.id !== young.id && x.id !== p.id)!.id, true).ok).toBe(false);
  });

  it('the staff cut plan is exactly what trimming does', () => {
    const t = l.teams[3];
    const plan = trimPlan(l, 3, 2);
    expect(plan.length).toBe(Math.max(0, t.roster.length - 31));
    expect(trimRoster(l, 3, 2)).toEqual(plan);
  });
});