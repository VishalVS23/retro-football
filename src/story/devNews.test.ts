import { describe, expect, it } from 'vitest';
import { developmentReport, inSeasonReport, notableRetirements } from './devNews';
import type { DevChange } from '../players/development';
import type { Player } from '../players/player';

const player = (id: number) => ({ id, position: 'WR', lastName: `P${id}` }) as unknown as Player;

describe('development news (8a-2)', () => {
  const changes: DevChange[] = [
    { id: 1, age: 23, before: 10, after: 11.4 },
    { id: 2, age: 32, before: 14, after: 12.9 },
    { id: 3, age: 22, before: 9, after: 11.5, event: 'breakout' },
    { id: 4, age: 24, before: 11, after: 11.1, event: 'bust' },
    { id: 5, age: 23, before: 12, after: 14.5, event: 'breakout' },
  ];
  it('the offseason report lists your risers, fallers, breakouts and busts, plus the league\'s breakouts', () => {
    const body = developmentReport(changes, new Set([1, 2, 3, 4]), player)!.join(' ');
    expect(body).toContain('BIGGEST RISERS: {p:3}');
    expect(body).toContain('{p:1} (WR, 23): 10.0 to 11.4 (+1.4)');
    expect(body).toContain('FALLING OFF: {p:2}');
    expect(body).toContain('BREAKOUT: {p:3}');
    expect(body).toContain('STALLED: {p:4}');
    expect(body).toContain('AROUND THE LEAGUE: breakouts by {p:5}');
    expect(developmentReport(changes, new Set([99]), player)).toBeNull();
  });
  it('in the season: only real gains are mentioned', () => {
    const small: DevChange[] = [
      { id: 1, age: 22, before: 10, after: 10.1 },
      { id: 2, age: 22, before: 10, after: 10.3 },
    ];
    expect(inSeasonReport(small, new Set([1, 2]), player)![0]).toContain('{p:2}');
    expect(inSeasonReport(small, new Set([1, 2]), player)![0]).not.toContain('{p:1}');
    expect(inSeasonReport(small, new Set([1]), player)).toBeNull();
  });
  it('notable retirements: good players from other teams, best first', () => {
    const gone = [
      { id: 1, team: 0, age: 34, rating: 16 },
      { id: 2, team: 3, age: 33, rating: 14.5 },
      { id: 3, team: 4, age: 35, rating: 15.5 },
      { id: 4, team: -1, age: 31, rating: 9 },
    ];
    expect(notableRetirements(gone, 0).map((r) => r.id)).toEqual([3, 2]);
  });
});
