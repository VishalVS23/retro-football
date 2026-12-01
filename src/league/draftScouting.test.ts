import { describe, expect, it } from 'vitest';
import { generateLeague, sanitizeLeague, type League } from './league';
import { classProspects, ensureDraftClass } from './draftClass';
import { SCOUTING, draftScout, knowledgeOf, scoutReport, scoutWeek, scoutingMessage, setPosition, setRegion, toggleFocus } from './draftScouting';
import { SCOUT } from './prospects';
import { stars } from '../players/display';
import { COLLEGES } from './colleges';

function league(seed = 7): League {
  const l = generateLeague(seed);
  ensureDraftClass(l, seed, 1);
  return l;
}

const weeks = (l: League, n: number) => {
  for (let i = 0; i < n; i++) scoutWeek(l);
};

describe('draft scouting', () => {
  it('starts everyone at basic knowledge, with nothing assigned', () => {
    const l = league();
    const p = classProspects(l)[0];
    expect(knowledgeOf(l, p)).toBe(SCOUT.basicKnowledge);
    expect(scoutWeek(l)).toEqual({ reports: [], potentials: [] });
    expect(knowledgeOf(l, p)).toBe(SCOUT.basicKnowledge);
  });

  it('gets 3 focus players well scouted in about 4 weeks, even with a region and a position assigned', () => {
    const l = league();
    const list = classProspects(l);
    for (const p of list.slice(0, 3)) expect(toggleFocus(l, p.id)).toBeNull();
    setRegion(l, 0);
    setPosition(l, 'QB');
    weeks(l, 3);
    expect(knowledgeOf(l, list[0])).toBeLessThan(SCOUTING.potentialAt);
    weeks(l, 2);
    for (const p of list.slice(0, 3)) expect(knowledgeOf(l, p)).toBeGreaterThanOrEqual(SCOUTING.potentialAt);
  });

  it('takes most of a season to scout a whole region; nobody can scout the whole class', () => {
    const l = league();
    setRegion(l, 2);
    const region = classProspects(l).filter((p) => COLLEGES[p.college!].conference === 2);
    weeks(l, 6);
    expect(region.every((p) => knowledgeOf(l, p) < SCOUTING.reportAt)).toBe(true);
    weeks(l, 4);
    expect(region.every((p) => knowledgeOf(l, p) >= SCOUTING.reportAt)).toBe(true);
    // A whole season (22 weeks) with all three assignments: well under half the class gets a report.
    const l2 = league(8);
    const list = classProspects(l2);
    for (const p of list.slice(0, 8)) toggleFocus(l2, p.id);
    setRegion(l2, 1);
    setPosition(l2, 'WR');
    weeks(l2, 22);
    const reported = list.filter((p) => knowledgeOf(l2, p) >= SCOUTING.reportAt).length;
    expect(reported).toBeGreaterThan(30);
    expect(reported).toBeLessThan(list.length / 2);
  });

  it('says when a report or potential guess opens, once', () => {
    const l = league();
    const p = classProspects(l)[5];
    toggleFocus(l, p.id);
    const seen: number[] = [];
    const pot: number[] = [];
    for (let i = 0; i < 10; i++) {
      const r = scoutWeek(l);
      seen.push(...r.reports);
      pot.push(...r.potentials);
    }
    expect(seen).toEqual([p.id]);
    expect(pot).toEqual([p.id]);
  });

  it('names focus players in the message but sums up a whole region in one line', () => {
    const l = league();
    const list = classProspects(l);
    const star = list.find((p) => COLLEGES[p.college!].conference !== 2)!;
    toggleFocus(l, star.id);
    setRegion(l, 2);
    const region = list.filter((p) => COLLEGES[p.college!].conference === 2);
    let msgs: { title: string; body: string[] }[] = [];
    // Sharing the points with a focus player, the region takes about 20 weeks to reach 40%.
    for (let i = 0; i < 25; i++) {
      const m = scoutingMessage(l, scoutWeek(l));
      if (m) msgs.push(m);
    }
    const all = msgs.flatMap((m) => m.body);
    // The focus player by name; no region player by name.
    expect(all.some((b) => b.includes(`{p:${star.id}}`))).toBe(true);
    expect(region.some((p) => all.some((b) => b.includes(`{p:${p.id}}`)))).toBe(false);
    const summary = all.find((b) => b.startsWith('Your Midwest region scouts finished'))!;
    expect(summary).toContain(`${region.length} reports`);
    expect(summary).toMatch(/grade [ABCD]/);
    expect(msgs.every((m) => m.body.length <= 8)).toBe(true);
    msgs = [];
    expect(scoutingMessage(l, { reports: [], potentials: [] })).toBeNull();
  });

  it('limits the focus list and toggles players off', () => {
    const l = league();
    const list = classProspects(l);
    for (let i = 0; i < SCOUTING.focusMax; i++) expect(toggleFocus(l, list[i].id)).toBeNull();
    expect(toggleFocus(l, list[20].id)).toMatch(/FULL/);
    expect(toggleFocus(l, list[0].id)).toBeNull();
    expect(draftScout(l)!.focus).not.toContain(list[0].id);
    expect(toggleFocus(l, l.teams[0].roster[0])).toMatch(/ISN'T/);
  });

  it('writes reports from what is known, and a potential guess at 70%', () => {
    const l = league();
    const list = classProspects(l);
    for (const p of list.slice(0, 8)) toggleFocus(l, p.id);
    expect(scoutReport(l, list[0])).toBeNull();
    weeks(l, 10);
    for (const p of list.slice(0, 8)) {
      const r = scoutReport(l, p)!;
      expect(r.strengths.length).toBe(2);
      expect(r.weaknesses.length).toBe(2);
      expect(r.strengths.some((k) => r.weaknesses.includes(k))).toBe(false);
      expect(['A', 'B', 'C', 'D']).toContain(r.grade);
      expect(l.players[r.comparable!].position).toBe(p.position);
      expect(r.potential).not.toBeNull();
      expect(r.potential![0]).toBeLessThanOrEqual(r.potential![1]);
    }
    // Fully known: the guess is his real potential.
    const p = list[0];
    draftScout(l)!.knowledge[p.id] = 100;
    expect(scoutReport(l, p)!.potential).toEqual([Math.max(stars(p.potential), scoutReport(l, p)!.potential![0]), stars(p.potential)]);
  });

  it('starts again for a new class but keeps the region and position', () => {
    const l = league();
    const p = classProspects(l)[0];
    toggleFocus(l, p.id);
    setRegion(l, 3);
    setPosition(l, 'CB');
    weeks(l, 2);
    ensureDraftClass(l, 7, 2);
    const s = draftScout(l)!;
    expect(s.year).toBe(3);
    expect(s.focus).toEqual([]);
    expect(s.knowledge).toEqual({});
    expect(s.region).toBe(3);
    expect(s.position).toBe('CB');
  });

  it('survives a save round trip', () => {
    const l = league();
    toggleFocus(l, classProspects(l)[0].id);
    setRegion(l, 4);
    weeks(l, 3);
    const back = sanitizeLeague(JSON.parse(JSON.stringify(l)))!;
    expect(back.draftScout).toEqual(l.draftScout);
  });
});
