import { describe, expect, it } from 'vitest';
import { feel } from '../config/feel';
import { generateLeague, sanitizeLeague, type League } from './league';
import { classProspects, ensureDraftClass } from './draftClass';
import { COMBINE, holdCombine, mediaKnow } from './combine';
import { SCOUT, attrRange, boardOrder } from './prospects';
import { SCOUTING, interview, interviewRead, interviewsLeft, knowFor, wasInterviewed } from './draftScouting';
import { draftOrder, mockDraft, starterAverages, teamNeeds } from './mockDraft';
import { isOver, newSeason, rankTeams, standingRows, type Season } from './season';
import { applyResults, weekJobs } from './seasonRun';
import { simGames } from './weekSim';
import { afterWeek, championOf, seasonDone } from './playoffs';
import { ensurePicks } from '../finance/trades';

function league(seed = 21): League {
  const l = generateLeague(seed);
  ensureDraftClass(l, seed, 1);
  return l;
}

describe('the combine (7c)', () => {
  it('invites the top of the media board; the rest (and anyone sitting out) have a pro day', () => {
    const l = league();
    const sum = holdCombine(l, 21)!;
    const cls = l.draftClass!;
    const list = classProspects(l);
    const board = boardOrder(list, () => SCOUT.basicKnowledge);
    board.forEach((p, i) => {
      const r = cls.combine![p.id];
      if (i >= COMBINE.invited) expect(r.at).toBe('proDay');
      else expect(r.at).toBe(r.skipped ? 'proDay' : 'combine');
    });
    expect(sum.invited).toBe(COMBINE.invited);
    expect(sum.skipped.length).toBeGreaterThan(0);
    expect(sum.skipped.length).toBeLessThan(20);
    expect(holdCombine(l, 21)).toBeNull(); // once a class
  });

  it('gives believable numbers that follow the ratings', () => {
    const l = league();
    holdCombine(l, 21);
    const cls = l.draftClass!;
    for (const p of classProspects(l)) {
      const r = cls.combine![p.id];
      expect(r.forty).toBeGreaterThan(4.2);
      expect(r.forty).toBeLessThan(5.6);
      expect(r.bench).toBeGreaterThanOrEqual(0);
      expect(r.bench).toBeLessThan(40);
      expect(r.vertical).toBeGreaterThan(20);
      expect(r.vertical).toBeLessThan(42);
      expect(r.cone).toBeGreaterThan(6.8);
      expect(r.cone).toBeLessThan(8);
    }
    const list = classProspects(l);
    const fast = list.filter((p) => p.attributes.speed >= 14);
    const slow = list.filter((p) => p.attributes.speed <= 8);
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(avg(fast.map((p) => cls.combine![p.id].forty))).toBeLessThan(avg(slow.map((p) => cls.combine![p.id].forty)) - 0.3);
  });

  it('pins down the measured ratings: nearly exact at the combine, about half as well at a pro day', () => {
    const l = league();
    holdCombine(l, 21);
    const cls = l.draftClass!;
    const width = (at: string) => {
      const ps = classProspects(l).filter((p) => cls.combine![p.id].at === at);
      const w = ps.map((p) => {
        const [lo, hi] = attrRange(p, 'speed', mediaKnow(cls, p));
        return hi - lo;
      });
      return w.reduce((a, b) => a + b, 0) / w.length;
    };
    const basic = 2 * SCOUT.maxHalfWidth * (1 - SCOUT.basicKnowledge / 100);
    expect(width('combine')).toBeLessThan(1);
    expect(width('proDay')).toBeGreaterThan(width('combine'));
    expect(width('proDay')).toBeLessThan(basic * 0.65);
    // The user's knowledge includes the combine too, and only for the drills' ratings.
    const p = classProspects(l).find((x) => cls.combine![x.id].at === 'combine')!;
    const [lo, hi] = attrRange(p, 'speed', knowFor(l, p));
    expect(hi - lo).toBeLessThanOrEqual(1);
    const [a, b] = attrRange(p, 'vision', knowFor(l, p));
    expect(b - a).toBeGreaterThan(3);
  });

  it('survives a save round trip', () => {
    const l = league();
    holdCombine(l, 21);
    const back = sanitizeLeague(JSON.parse(JSON.stringify(l)))!;
    expect(back.draftClass!.combine).toEqual(l.draftClass!.combine);
  });
});

describe('interviews (7c)', () => {
  it('open at the combine, 10 a class, and show personality and concerns', () => {
    const l = league();
    const list = classProspects(l);
    expect(interview(l, list[0].id)).toMatch(/COMBINE/);
    holdCombine(l, 21);
    for (let i = 0; i < SCOUTING.interviews; i++) expect(interview(l, list[i].id)).toBeNull();
    expect(interviewsLeft(l)).toBe(0);
    expect(interview(l, list[20].id)).toMatch(/NO INTERVIEWS LEFT/);
    expect(interview(l, list[0].id)).toMatch(/ALREADY/);
    expect(wasInterviewed(l, list[3].id)).toBe(true);
    const back = sanitizeLeague(JSON.parse(JSON.stringify(l)))!;
    expect(back.draftScout!.interviews).toEqual(l.draftScout!.interviews);
    // Concerns follow the hidden numbers.
    const p = list[30];
    p.hidden.temperament = 3;
    p.hidden.professionalism = 15;
    expect(interviewRead(p).concerns).toContain('SHORT TEMPER');
    expect(interviewRead(p).concerns).not.toContain('LOW PROFESSIONALISM');
  });
});

describe('draft order and mock drafts (7c)', () => {
  const l = generateLeague(31337);
  ensureDraftClass(l, 31337, 1);
  ensurePicks(l, 1);
  const rules = { rules: feel.oppDrive, clock: feel.clock };
  let s: Season = newSeason(l.teams, 1, 42);
  const step = () => (s = afterWeek(applyResults(s, simGames(weekJobs(l, s, s.week, feel), rules)), l.teams));
  for (let i = 0; i < 9; i++) step();
  const midOrder = draftOrder(s, l.teams);
  const midSeason = s;
  while (!isOver(s)) step();
  while (!seasonDone(s)) step();

  it('in the season: worst record first; after the playoffs: non-playoff teams, then the champion last', () => {
    expect(new Set(midOrder).size).toBe(32);
    const rows = standingRows(midSeason, l.teams);
    expect(rows[midOrder[0]].pct).toBeLessThanOrEqual(rows[midOrder[31]].pct);
    expect(midOrder).toEqual(rankTeams(midSeason, rows, l.teams.map((_, i) => i)).reverse());
    const order = draftOrder(s, l.teams);
    const champ = championOf(s)!;
    expect(order[31]).toBe(champ.champion);
    expect(order[30]).toBe(champ.runnerUp);
    const playoff = new Set(s.seeds!.flat());
    expect(order.slice(0, 20).every((id) => !playoff.has(id))).toBe(true);
  });

  it('needs are where a team is weak', () => {
    const avg = starterAverages(l);
    for (const t of l.teams) {
      const need = teamNeeds(l, t.id, avg);
      for (const v of Object.values(need)) expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it('a mock first round: 32 different players, close to the media board, some picks for need', () => {
    holdCombine(l, 31337);
    const mock = mockDraft(l, s);
    expect(mock.length).toBe(32);
    expect(new Set(mock.map((m) => m.player)).size).toBe(32);
    expect(mock.map((m) => m.from)).toEqual(draftOrder(s, l.teams));
    const board = boardOrder(classProspects(l), (p) => mediaKnow(l.draftClass, p)).map((p) => p.id);
    // Nobody from deep down the board in the first round.
    expect(mock.every((m) => board.indexOf(m.player) < 32 + 12)).toBe(true);
    expect(mock.some((m) => m.need)).toBe(true);
    expect(mock.filter((m) => ['K', 'P'].includes(l.players[m.player].position)).length).toBeLessThanOrEqual(1);
  });
});
