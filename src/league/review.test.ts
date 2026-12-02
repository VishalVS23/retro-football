import { describe, expect, it } from 'vitest';
import { feel } from '../config/feel';
import { generateLeague, type League } from './league';
import { classProspects, ensureDraftClass } from './draftClass';
import { draftOrder } from './mockDraft';
import { newSeason, type Season } from './season';
import { addBoxes, applyResults, weekJobs } from './seasonRun';
import { simGames } from './weekSim';
import { afterWeek, seasonDone } from './playoffs';
import { ensurePicks } from '../finance/trades';
import { teamTotals } from './leaders';
import { boardIsMine, myPicks, resetBoard, simPicks, startDraft, swapOnBoard, userBoard } from './draft';
import { positionEdges, seasonReview, topNeeds } from './review';

function played(seed: number): { l: League; s: Season; totals: ReturnType<typeof teamTotals> } {
  const l = generateLeague(seed);
  l.userTeamId = 3;
  ensureDraftClass(l, seed, 1);
  ensurePicks(l, 1);
  const rules = { rules: feel.oppDrive, clock: feel.clock };
  let s: Season = newSeason(l.teams, 1, seed ^ 7);
  let boxes: Parameters<typeof addBoxes>[0] = {};
  while (!seasonDone(s)) {
    const res = simGames(weekJobs(l, s, s.week, feel), rules);
    boxes = addBoxes(boxes, res);
    s = afterWeek(applyResults(s, res), l.teams);
  }
  return { l, s, totals: teamTotals(boxes, l.teams.length) };
}

describe('the assistant GM review (7d)', () => {
  const { l, s, totals } = played(777);

  it('names real strengths and needs, with team ranks', () => {
    const r = seasonReview(l, 3, totals, 1);
    const edge = positionEdges(l, 3);
    for (const p of r.strengths) expect(edge[p]).toBeGreaterThan(0);
    expect(r.needs).toEqual(topNeeds(l, 3));
    expect(r.body.some((x) => x.startsWith('OFFENSE:') && / of 32/.test(x))).toBe(true);
    expect(r.body.some((x) => x.startsWith('DEFENSE:'))).toBe(true);
    expect(r.title).toMatch(/ASSISTANT GM/);
    // The weakest team in the league has needs.
    const weakest = l.teams.map((t) => t.id).sort((a, b) => Object.values(positionEdges(l, a)).reduce((x, y) => x + y, 0) - Object.values(positionEdges(l, b)).reduce((x, y) => x + y, 0))[0];
    expect(topNeeds(l, weakest).length).toBeGreaterThan(0);
  });

  it('your picks are numbered from the draft order; your own board order is used and can be reset', () => {
    const order = draftOrder(s, l.teams);
    const mine = myPicks(l, s, 3);
    expect(mine.map((k) => k.pick)).toEqual([1, 2, 3, 4].map((r) => (r - 1) * 32 + order.indexOf(3) + 1));
    const before = userBoard(l).map((p) => p.id);
    expect(swapOnBoard(l, before[5], before[0])).toBe(true);
    expect(boardIsMine(l)).toBe(true);
    const after = userBoard(l).map((p) => p.id);
    expect(after[0]).toBe(before[5]);
    expect(after[5]).toBe(before[0]);
    expect(after.length).toBe(classProspects(l).length);
    startDraft(l, s);
    simPicks(l, true);
    // The user's top board player (if still there) goes first when auto-picking.
    const top = userBoard(l)[0].id;
    const made = simPicks(l, false, 1);
    expect(made[0].player).toBe(top);
    expect(myPicks(l, s, 3).filter((k) => k.player !== undefined).length).toBe(1);
    resetBoard(l);
    expect(boardIsMine(l)).toBe(false);
  });
});
