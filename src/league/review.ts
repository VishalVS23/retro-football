/**
 * The assistant GM's season review (7d). Pure logic, no dice.
 *
 * Right after the championship: where your starters are strongest and weakest against the league's
 * average starter at each position, where your team ranked in scoring, defense, passing, running,
 * turnovers and sacks, and which positions to look at in the coming draft (your needs that the
 * class is deep at, and needs it's thin at: free agency then).
 * The assistant GM knows true ratings for now (Stage 8: as good as your staff).
 */
import { POSITIONS, STARTERS, type Position } from '../players/positions';
import { depthChart, type League } from './league';
import { MOCK, starterAverages, teamNeeds } from './mockDraft';
import { classOutlook } from './draftClass';
import type { TeamTotals } from './leaders';

export const REVIEW = {
  /** A position's starters this far above / below the league average are a strength / weakness. */
  strengthAt: 0.8,
  needAt: 0.8,
  shown: 3,
};

/** Your starters' average at a position minus the league's average starter there (+ = better). */
export function positionEdges(league: League, teamId: number, avg = starterAverages(league)): Record<Position, number> {
  const chart = depthChart(league, teamId);
  return Object.fromEntries(
    POSITIONS.map((pos) => {
      const s = chart[pos].slice(0, STARTERS[pos]);
      return [pos, s.length ? s.reduce((a, x) => a + x.rating, 0) / s.length - avg[pos] : 0];
    }),
  ) as Record<Position, number>;
}

/** The positions a team most needs (its weakest starter well below the league average), worst first. */
export function topNeeds(league: League, teamId: number, n = REVIEW.shown, avg = starterAverages(league)): Position[] {
  const raw = teamNeeds(league, teamId, avg);
  // Kickers and punters count half (like the mock draft): they shouldn't headline a review.
  const need = Object.fromEntries(POSITIONS.map((p) => [p, raw[p] * (p === 'K' || p === 'P' ? MOCK.kickerNeedShare : 1)])) as Record<Position, number>;
  return POSITIONS.filter((p) => need[p] >= REVIEW.needAt)
    .sort((a, b) => need[b] - need[a])
    .slice(0, n);
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** Where a team ranks (1 = best) by a number, among all teams. */
function rankBy(totals: TeamTotals[], teamId: number, value: (t: TeamTotals) => number, lowBest = false): number {
  const me = value(totals[teamId]);
  return 1 + totals.filter((t) => (lowBest ? value(t) < me : value(t) > me)).length;
}

export interface SeasonReview {
  title: string;
  body: string[];
  strengths: Position[];
  needs: Position[];
}

export function seasonReview(league: League, teamId: number, totals: TeamTotals[], year: number): SeasonReview {
  const avg = starterAverages(league);
  const edge = positionEdges(league, teamId, avg);
  const needs = topNeeds(league, teamId, REVIEW.shown, avg);
  const strengths = POSITIONS.filter((p) => edge[p] >= REVIEW.strengthAt && p !== 'K' && p !== 'P')
    .sort((a, b) => edge[b] - edge[a])
    .slice(0, REVIEW.shown);
  const body: string[] = [`Here's how season ${year} looked from my desk, coach.`];
  const t = totals[teamId];
  if (t && t.games) {
    const g = t.games;
    const per = (v: number) => (v / g).toFixed(1);
    const off = rankBy(totals, teamId, (x) => x.pointsFor / (x.games || 1));
    const def = rankBy(totals, teamId, (x) => x.pointsAgainst / (x.games || 1), true);
    const pass = rankBy(totals, teamId, (x) => x.passYards / (x.games || 1));
    const rush = rankBy(totals, teamId, (x) => x.rushYards / (x.games || 1));
    const to = rankBy(totals, teamId, (x) => x.takeaways - x.giveaways);
    const sacks = rankBy(totals, teamId, (x) => x.sacks);
    body.push(
      `OFFENSE: ${per(t.pointsFor)} points a game, ${ordinal(off)} of ${totals.length}. Passing ranked ${ordinal(pass)}, running ${ordinal(rush)}.`,
      `DEFENSE: ${per(t.pointsAgainst)} points allowed a game, ${ordinal(def)} of ${totals.length}. ${t.sacks} sacks (${ordinal(sacks)}). Turnovers ${t.takeaways - t.giveaways >= 0 ? '+' : ''}${t.takeaways - t.giveaways} (${ordinal(to)}).`,
    );
  }
  const pts = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
  body.push(
    strengths.length
      ? `STRENGTHS: ${strengths.map((p) => `${p} (${pts(edge[p])} on the average starter)`).join(', ')}.`
      : "STRENGTHS: nothing stands out: our starters are about league average everywhere, or below.",
  );
  body.push(
    needs.length
      ? `WEAKNESSES: ${needs.map((p) => `${p} (weakest starter ${pts(-teamNeeds(league, teamId, avg)[p])} on the average)`).join(', ')}. That's where I'd spend.`
      : 'WEAKNESSES: no starter is far below the league average. We can take the best player available.',
  );
  const cls = league.draftClass;
  if (cls) {
    const out = classOutlook(cls);
    const deep = needs.filter((p) => out.deep.includes(p));
    const thin = needs.filter((p) => out.thin.includes(p));
    const lines: string[] = [];
    if (deep.length) lines.push(`this class is deep at ${deep.join(', ')}: good timing for us`);
    if (thin.length) lines.push(`it's thin at ${thin.join(', ')}, so free agency may be the better place for those`);
    if (!lines.length && needs.length) lines.push(`look at ${needs.join(', ')} on your board`);
    if (lines.length) body.push(`THE DRAFT: ${lines.join('; ')}. The combine is done and interviews are open.`);
  }
  const title = needs.length ? `ASSISTANT GM: WE NEED HELP AT ${needs[0]}` : 'ASSISTANT GM: SEASON REVIEW';
  return { title, body, strengths, needs };
}
