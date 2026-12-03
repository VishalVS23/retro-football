/**
 * 8a-2: inbox text about player development (pure: the scene posts it). Player names are `{p:id}`
 * tokens so the inbox makes them tappable.
 */
import type { DevChange, Retirement } from '../players/development';
import type { Player } from '../players/player';

export const DEV_NEWS = {
  /** Offseason: a change this big (rating points) counts as a riser / faller. */
  bigChange: 0.5,
  /** At most this many names in a list. */
  listMax: 6,
  /** In the season: a gain this big is worth a mention. */
  inSeasonGain: 0.2,
  /** A retiring player this good is "notable" league-wide. */
  notableRating: 14,
};

const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
const line = (c: DevChange, p: Player) => `{p:${c.id}} (${p.position}, ${c.age}): ${c.before.toFixed(1)} to ${c.after.toFixed(1)} (${signed(c.after - c.before)})`;

/**
 * The offseason DEVELOPMENT REPORT for your team (`mine` = your players' ids), with a line on the
 * league's biggest breakouts. Null when there's nothing to say.
 */
export function developmentReport(changes: readonly DevChange[], mine: ReadonlySet<number>, player: (id: number) => Player): string[] | null {
  const ours = changes.filter((c) => mine.has(c.id));
  if (!ours.length) return null;
  const d = (c: DevChange) => c.after - c.before;
  const risers = ours.filter((c) => d(c) >= DEV_NEWS.bigChange).sort((a, b) => d(b) - d(a));
  const fallers = ours.filter((c) => d(c) <= -DEV_NEWS.bigChange).sort((a, b) => d(a) - d(b));
  const breakouts = ours.filter((c) => c.event === 'breakout');
  const busts = ours.filter((c) => c.event === 'bust');
  const list = (cs: DevChange[]) => cs.slice(0, DEV_NEWS.listMax).map((c) => line(c, player(c.id))).join('; ') + (cs.length > DEV_NEWS.listMax ? `; and ${cs.length - DEV_NEWS.listMax} more` : '') + '.';
  const body: string[] = ['Everyone is a year older. Young players grew over the summer; players past their best lost a step.'];
  body.push(risers.length ? `BIGGEST RISERS: ${list(risers)}` : 'BIGGEST RISERS: nobody jumped this year.');
  if (fallers.length) body.push(`FALLING OFF: ${list(fallers)}`);
  if (breakouts.length) body.push(`BREAKOUT: ${breakouts.map((c) => `{p:${c.id}}`).join(', ')} made a sudden jump. The staff think there may be more to come.`);
  if (busts.length) body.push(`STALLED: ${busts.map((c) => `{p:${c.id}}`).join(', ')} didn't develop the way the staff hoped. They now think his ceiling is lower.`);
  const net = ours.reduce((a, c) => a + d(c), 0);
  body.push(`Overall your roster ${net >= 0 ? 'gained' : 'lost'} ${Math.abs(net).toFixed(1)} rating points. Each player's RATINGS tab shows his history.`);
  const theirs = changes.filter((c) => !mine.has(c.id) && c.event === 'breakout').sort((a, b) => d(b) - d(a)).slice(0, 3);
  if (theirs.length) body.push(`AROUND THE LEAGUE: breakouts by ${theirs.map((c) => `{p:${c.id}} (${player(c.id).position}, ${signed(d(c))})`).join(', ')}.`);
  return body;
}

/** After an in-season step: your young players who improved. Null if nobody did by much. */
export function inSeasonReport(changes: readonly DevChange[], mine: ReadonlySet<number>, player: (id: number) => Player): string[] | null {
  const d = (c: DevChange) => c.after - c.before;
  const up = changes.filter((c) => mine.has(c.id) && d(c) >= DEV_NEWS.inSeasonGain - 1e-9).sort((a, b) => d(b) - d(a));
  if (!up.length) return null;
  return [
    `Your coaches see progress: ${up.slice(0, DEV_NEWS.listMax).map((c) => line(c, player(c.id))).join('; ')}${up.length > DEV_NEWS.listMax ? `; and ${up.length - DEV_NEWS.listMax} more` : ''}.`,
    'Young players improve a little during the season (more if they play); most of a year\'s growth comes in the offseason.',
  ];
}

/** Notable retirements around the league (not yours), best first. */
export function notableRetirements(gone: readonly Retirement[], mineTeam: number | null): Retirement[] {
  return gone.filter((r) => r.team !== mineTeam && r.rating >= DEV_NEWS.notableRating).sort((a, b) => b.rating - a.rating);
}
