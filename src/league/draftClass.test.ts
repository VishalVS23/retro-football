import { describe, expect, it } from 'vitest';
import { generateLeague, sanitizeLeague } from './league';
import { DRAFT, classOutlook, classProspects, ensureDraftClass, generateDraftClass } from './draftClass';
import { COLLEGES } from './colleges';
import { currentAbility } from '../players/player';
import { POSITIONS } from '../players/positions';

describe('draft classes', () => {
  it('makes a full class of college prospects on no team', () => {
    const l = generateLeague(11);
    const before = l.players.length;
    const cls = generateDraftClass(l, 11, 2);
    expect(cls.ids.length).toBe(DRAFT.size);
    expect(l.players.length).toBe(before + DRAFT.size);
    const onTeam = new Set(l.teams.flatMap((t) => [...t.roster, ...t.practice]));
    for (const p of classProspects(l)) {
      expect(p.prospect).toBe(2);
      expect(onTeam.has(p.id)).toBe(false);
      expect(p.contract).toBeUndefined();
      expect(p.age).toBeGreaterThanOrEqual(21);
      expect(p.age).toBeLessThanOrEqual(23);
      expect(COLLEGES[p.college!]).toBeDefined();
      expect(p.potential).toBeGreaterThanOrEqual(currentAbility(p) - 0.05);
    }
    // Every position shows up, roughly as often as rosters need it.
    for (const pos of POSITIONS) expect(classProspects(l).some((p) => p.position === pos)).toBe(true);
  });

  it('is the same class for the same seed and year, a different one for another year', () => {
    const a = generateDraftClass(generateLeague(5), 5, 3);
    const l = generateLeague(5);
    const b = generateDraftClass(l, 5, 3);
    expect(b.ids).toEqual(a.ids);
    const names = b.ids.map((id) => l.players[id].lastName).join();
    const l2 = generateLeague(5);
    const c = generateDraftClass(l2, 5, 4);
    expect(c.ids.map((id) => l2.players[id].lastName).join()).not.toBe(names);
  });

  it('has a few starters at the top and backups further down', () => {
    for (const seed of [1, 2, 3, 4]) {
      const l = generateLeague(seed);
      generateDraftClass(l, seed, 2);
      const r = classProspects(l).map(currentAbility).sort((a, b) => b - a);
      // 8a: rookies start lower and grow (the best ~12.5, a typical first-rounder ~11.5).
      expect(r[0]).toBeGreaterThan(11.5);
      expect(r[0]).toBeLessThan(17);
      expect(r[31]).toBeGreaterThan(10);
      expect(r[31]).toBeLessThan(13);
      expect(r[127]).toBeGreaterThan(6);
      expect(r[127]).toBeLessThan(9.5);
    }
  });

  it('keeps one class per draft and closes the old one at a new season', () => {
    const l = generateLeague(9);
    expect(ensureDraftClass(l, 9, 1)).toBe(true);
    expect(l.draftClass!.year).toBe(2);
    expect(ensureDraftClass(l, 9, 1)).toBe(false);
    const old = l.draftClass!.ids;
    expect(ensureDraftClass(l, 9, 2)).toBe(true);
    expect(l.draftClass!.year).toBe(3);
    for (const id of old) {
      expect(l.players[id].prospect).toBeUndefined();
      expect(l.players[id].retired).toBe(2);
    }
  });

  it('survives a save round trip, and a damaged class is dropped', () => {
    const l = generateLeague(3);
    ensureDraftClass(l, 3, 1);
    const back = sanitizeLeague(JSON.parse(JSON.stringify(l)))!;
    expect(back.draftClass).toEqual(l.draftClass);
    const bad = JSON.parse(JSON.stringify(l));
    bad.draftClass.ids.push(999999);
    expect(sanitizeLeague(bad)!.draftClass).toBeUndefined();
  });

  it('describes the class', () => {
    const l = generateLeague(3);
    const o = classOutlook(generateDraftClass(l, 3, 2));
    expect(['STRONG', 'AVERAGE', 'WEAK']).toContain(o.overall);
    expect(o.deep.some((p) => o.thin.includes(p))).toBe(false);
  });
});
