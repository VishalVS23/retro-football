/**
 * SEASON screen (Stage 4a): the season's home. A side rail (SEASON / STANDINGS / SCHEDULE / STATS / TEAM)
 * and, on the right: this week's game (PLAY GAME / SIM GAME, or SIM WEEK on a bye) with last week's
 * scores; the division tables; the user's 18 weeks (tap one for every score that week); or (4c) the
 * league leaders and every team's stats.
 * Look only: the game scene does the work through the callbacks.
 */
import '@fontsource/press-start-2p/latin-400.css';
import './seasonScreen.css';
import {
  SEASON_WEEKS,
  divisionStandings,
  gamesInWeek,
  recordText,
  standingRows,
  teamGame,
  type Season,
  type SeasonGame,
  type StandingRow,
} from '../league/season';
import { teamLogoHtml } from './teamLogo';
import { parseNewsText, unreadCount, type NewsItem, type NewsStore } from '../story/news';
import type { TeamTotals } from '../league/leaders';
import { ROUND_NAMES, championOf, inPlayoffs, playoffResult, playoffSeeds, resultWords, roundOfWeek, seasonDone, type SeasonSummary } from '../league/playoffs';

export interface SeasonTeamInfo {
  abbr: string;
  city: string;
  nickname: string;
  color: string;
  conference: number;
  division: number;
  /** 1-5 by league rank. */
  stars: number;
}

export interface SeasonScreenOptions {
  season: Season;
  teams: SeasonTeamInfo[];
  conferences: readonly string[];
  divisions: readonly (readonly string[])[];
  userTeamId: number;
  /** Show this week's scores under the week card (the week just finished). */
  resultsWeek?: number;
  onPlay: () => void;
  onSim: () => void;
  /** Bye week: sim everyone else's games. */
  onSimWeek: () => void;
  onNextSeason: () => void;
  /** 6b-2: the re-sign window (season over): your expiring contracts not yet signed, and opening them. */
  resign?: { unsigned: number; onOpen: () => void };
  onTeam: () => void;
  /** 4b: does this game have a box score, and open it. */
  hasBox?: (gameId: number) => boolean;
  onBox?: (gameId: number) => void;
  /** 4c: the STATS view's numbers (worked out when it opens), and tapping a leader opens his profile. */
  stats?: () => SeasonStatsData;
  onPlayer?: (playerId: number) => void;
  /** 4e: past seasons (champion, runner-up, the user's season), oldest first. */
  pastSeasons?: SeasonSummary[];
  /** 5a: the inbox. Names for the text's tokens; marking read returns the updated store (the scene saves it). */
  news?: {
    store: NewsStore;
    teamName: (id: number, full: boolean) => string;
    playerName: (id: number) => string;
    onRead: (id: number | 'all') => NewsStore;
    onTeam: (teamId: number) => void;
  };
  /** 6c-2: free agency (after the season): its stage, the pool, and the buttons. */
  fa?: FaScreen;
  /** 6d-2: the trade screen (missing = the trade window is closed). */
  onTrades?: () => void;
  /** 6d-3b: deadline day is going on (replaces the week's game until it's over). */
  deadline?: { hour: number; hours: number; onNextHour: () => void; onSkip: () => void };
  /** 6d-3a: trade offers in the inbox: where each stands and its buttons. */
  offers?: {
    info: (offerId: number) => OfferInfo | null;
    onAccept: (offerId: number) => void;
    onOpen: (offerId: number) => void;
    onDecline: (offerId: number) => void;
  };
  /** 7a: the draft class as your scouts see it. */
  prospects?: ProspectsScreen;
  /** Open on this view (e.g. back to the free agents after an offer, or a message in the inbox). */
  startView?: 'fa' | 'inbox' | 'prospects' | 'draft' | 'cuts';
  /** 7e: final cuts (only while the roster is over the limit before the season). */
  cuts?: CutsScreen;
  /** 7d-2: draft day (from the end of free agency until the next season starts). */
  draft?: DraftScreen;
  /** With startView 'inbox': this message open. */
  startNews?: number;
}

/** 6d-3a: a trade offer as the inbox shows it. */
export interface OfferInfo {
  state: 'pending' | 'accepted' | 'declined' | 'expired';
  /** The assistant GM (pending only): words and a class key good / fair / bad. */
  view?: { words: string; key: string };
  /** Why it can't be accepted right now (e.g. roster full), or a line after accepting. */
  problem?: string | null;
  /** When it runs out. */
  expires?: string;
}

/** 6c-2: one free agent in the list. */
export interface FaRow {
  id: number;
  name: string;
  pos: string;
  age: number;
  stars: number;
  /** What he asks you, per season, and for how many seasons. */
  ask: string;
  years: number;
  /** The assistant GM's grade of that ask (GRADE_SHORT) and its class key. */
  grade: string;
  gradeKey: string;
  /** Teams with an offer out (not yours). */
  interest: number;
  /** Your offer out, per season (null = none). */
  mine: string | null;
  /** The team he played for (abbr), if any. */
  from: string | null;
}
export interface FaScreen {
  /** 6c-3c: 'season' = the regular season's market (one-season deals, answered at once). */
  phase: 'closed' | 'open' | 'over' | 'season';
  /** 6c-3c: the title's second part and the note under the chips. */
  label?: string;
  note?: string;
  day: number;
  days: number;
  /** Your cap room next season after your offers out, offers out, and players signed with you so far. */
  room: string;
  offers: number;
  signed: number;
  rows: () => FaRow[];
  onOpen: () => void;
  onNextDay: () => void;
  onPlayer: (id: number) => void;
}

/** 7a: one prospect in the list. */
export interface ProspectRow {
  id: number;
  /** Board rank, 1 = first. */
  rank: number;
  name: string;
  pos: string;
  age: number;
  school: string;
  stars: number;
  /** Three key ratings as ranges, e.g. "SPD 9-17". */
  ranges: string[];
  /** e.g. "R1" / "UDFA". */
  round: string;
  /** 7b: how well your scouts know him (%), on your focus list, and his report grade (null = no report yet). */
  known: number;
  focus: boolean;
  grade: string | null;
}
export interface ProspectsScreen {
  /** e.g. "SEASON 2 DRAFT". */
  title: string;
  /** e.g. "AN AVERAGE CLASS · DEEP AT RB · THIN AT CB". */
  outlook: string;
  /** 7d-2: e.g. "YOUR PICKS (PROJECTED): R1 #14 · R2 #46". */
  picks?: string;
  rows: () => ProspectRow[];
  onPlayer: (id: number) => void;
  /** 7b: your scouts' assignments. */
  scouting: {
    summary: string;
    region: number | null;
    position: string | null;
    regions: readonly string[];
    positions: readonly string[];
    onRegion: (region: number | null) => void;
    onPosition: (pos: string | null) => void;
  };
}
/** 7d-2: one pick in the draft results. */
export interface DraftPickRow {
  pick: number;
  round: number;
  teamId: number;
  /** The team the pick came from, if it was traded. */
  from: number | null;
  playerId: number;
  name: string;
  pos: string;
  school: string;
  mine: boolean;
}
/** 7d-2: draft day. */
export interface DraftScreen {
  /** e.g. "SEASON 2 DRAFT". */
  title: string;
  over: boolean;
  /** e.g. "PICK 28 · ROUND 1 · CHI ON THE CLOCK". */
  clock: string;
  /** You're on the clock. */
  mine: boolean;
  /** e.g. "YOUR NEXT PICK: #46 (ROUND 2)". */
  next: string;
  /** e.g. "YOUR PICKS: R1 #28 · R2 #60 · R3 #92 · R4 #124". */
  picks: string;
  /** The assistant GM's needs line. */
  needs: string;
  /** The board is in your own order (else your scouts'). */
  custom: boolean;
  board: () => ProspectRow[];
  results: () => DraftPickRow[];
  onPick: (id: number) => void;
  onAuto: () => void;
  onSimToMine: () => void;
  onNext: () => void;
  onSimEnd: () => void;
  onMove: (id: number, other: number) => void;
  onReset: () => void;
  onProspect: (id: number) => void;
  onPlayer: (id: number) => void;
  /** 7d-3: a trade-up offer for your pick on the clock (null = none), trades made during the draft (newest first), the trade screen. */
  offer: { text: string; view: 'good' | 'fair' | 'bad'; words: string; onAccept: () => void; onDecline: () => void } | null;
  trades: string[];
  onTrades?: () => void;
  /** 7e: undrafted free agents (after the last pick): null reasons = can sign there. */
  undrafted?: { rows: () => (ProspectRow & { active: string | null; practice: string | null })[]; room: string; onSign: (id: number, practice: boolean) => void };
}

/** 7e: one player on the final cuts screen. */
export interface CutRow {
  id: number;
  name: string;
  pos: string;
  age: number;
  stars: number;
  /** Next season's cap hit and the dead money if he's cut. */
  hit: string;
  dead: string;
  rookie: boolean;
  /** The staff would cut him (what AUTO-CUT does). */
  staff: boolean;
  /** Null = he can move to the practice squad; else why not. */
  practice: string | null;
}
/** 7e: final cuts (the roster is over 31 before the season). */
export interface CutsScreen {
  size: number;
  max: number;
  rows: () => CutRow[];
  onCut: (id: number) => void;
  onPractice: (id: number) => void;
  onAuto: () => void;
  onProfile: (id: number) => void;
}
const UDFA_NOTE = 'EVERYONE LEFT AFTER THE DRAFT. THEY SIGN AT ONCE: 2 SEASONS AT THE MINIMUM. SIGN = YOUR ROSTER, PRAC = YOUR PRACTICE SQUAD (25 OR YOUNGER). ANYONE NOBODY SIGNS STAYS A FREE AGENT.';
/** 7d-2: the draft view's tab and filters (kept while the screen reopens). */
let dTab: 'board' | 'results' | 'undrafted' = 'board';
/** 7e: the player whose CUT is waiting for its second tap. */
let cutConfirm: number | null = null;
let dPos = 'ALL';
let dTeam = -1;

/** 7a: the prospects view's filter (kept while the screen reopens). */
let prPos = 'ALL';
const PR_POS = ['ALL', 'FOCUS', 'QB', 'RB', 'WR', 'TE', 'OL', 'DL', 'LB', 'CB', 'S', 'K/P'];
/** 7b: the scouts' assignment panel is open (kept while the screen reopens). */
let prAssign = false;

/** 6c-2: the free agents view's filter (kept while the screen reopens). */
let faPos = 'ALL';
const FA_POS = ['ALL', 'MINE', 'QB', 'RB', 'WR', 'TE', 'OL', 'DL', 'LB', 'CB', 'S', 'K/P'];
/** Most rows shown at once (the best first). */
const FA_SHOW = 80;

/** 5c: one line of the record book: a stat's single-game and single-season records. */
export interface RecordCell {
  value: string;
  who: string;
  when: string;
  playerId?: number;
  mine?: boolean;
}
export interface SeasonStatsData {
  records?: { label: string; game: RecordCell; season: RecordCell }[];
  /** teamId -1 = no team (6c-3c: shown with an FA tag). */
  leaders: { label: string; decimals?: boolean; rows: { id: number; name: string; pos: string; teamId: number; value: number }[] }[];
  teams: TeamTotals[];
}

type View = 'season' | 'inbox' | 'standings' | 'schedule' | 'stats' | 'playoffs' | 'fa' | 'prospects' | 'draft' | 'cuts';
type TeamSort = 'pf' | 'pa' | 'yds' | 'alw' | 'to' | 'sck';
function per(total: number, games: number) {
  return games ? total / games : 0;
}
/** Team table columns: the label, the value, and whether a LOWER number is better (sorted first). */
const TEAM_COLS: { key: TeamSort; label: string; value: (t: TeamTotals) => number; low?: boolean; text?: (v: number) => string }[] = [
  { key: 'pf', label: 'PTS/G', value: (t) => per(t.pointsFor, t.games) },
  { key: 'pa', label: 'OPP/G', value: (t) => per(t.pointsAgainst, t.games), low: true },
  { key: 'yds', label: 'YDS/G', value: (t) => per(t.yards, t.games) },
  { key: 'alw', label: 'ALW/G', value: (t) => per(t.yardsAllowed, t.games), low: true },
  { key: 'to', label: 'TO +/-', value: (t) => t.takeaways - t.giveaways, text: (v) => (v > 0 ? `+${v}` : `${v}`) },
  { key: 'sck', label: 'SACKS', value: (t) => t.sacks, text: (v) => `${v}` },
];

let close: (() => void) | null = null;
let setBusy: ((busy: boolean) => void) | null = null;

export function closeSeasonScreen() {
  close?.();
}

/** Greys out the buttons while a week is being simmed. */
export function seasonScreenBusy(busy: boolean) {
  setBusy?.(busy);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const starText = (n: number) => '*'.repeat(n) + '-'.repeat(5 - n);
/** "WEEK 7" in the regular season, the round's name in the playoffs (4e). */
export const weekName = (week: number) => (roundOfWeek(week) ? ROUND_NAMES[roundOfWeek(week) - 1] : `WEEK ${week}`);
const pctText = (p: number) => (p >= 1 ? '1.000' : p.toFixed(3).replace(/^0/, ''));

export function openSeasonScreen(o: SeasonScreenOptions) {
  closeSeasonScreen();
  const faOpen = o.fa?.phase === 'open' || o.fa?.phase === 'season';
  let view: View =
    o.startView === 'inbox' && o.news ? 'inbox' : o.startView === 'fa' && faOpen ? 'fa' : o.startView === 'prospects' && o.prospects ? 'prospects' : o.startView === 'draft' && o.draft ? 'draft' : o.startView === 'cuts' && o.cuts ? 'cuts' : 'season';
  let conf = o.teams[o.userTeamId].conference;
  let weekDetail: number | null = null;
  let busy = false;
  // STATS view (4c).
  let statsMode: 'players' | 'teams' | 'records' = 'players';
  let cat = 0;
  let teamSort: TeamSort = 'pf';
  let sortFlip = false;
  let statsData: SeasonStatsData | null = null;
  // INBOX (5a): the open message (null = the list).
  let newsItem: number | null = o.startView === 'inbox' && o.startNews !== undefined ? o.startNews : null;
  let news = o.news?.store ?? null;
  const s = o.season;
  const rows = standingRows(s, o.teams);
  const me = o.userTeamId;
  const t = (id: number) => o.teams[id];
  const logo = (id: number, size: number) => teamLogoHtml(t(id).abbr, t(id).color, size);
  const rec = (id: number) => recordText(rows[id]);

  /** One score line: AWY 17 @ HOM 24 (OT), ours highlighted, winner bright. */
  const scoreLine = (g: SeasonGame) => {
    const mine = g.home === me || g.away === me;
    const [hs, as] = g.score ?? [0, 0];
    const seed = (id: number) => {
      const i = g.round ? (s.seeds ?? []).findIndex((c) => c.includes(id)) : -1;
      return i >= 0 ? `<span class="ss-seed">${s.seeds![i].indexOf(id) + 1}</span>` : '';
    };
    const side = (id: number, pts: number, won: boolean) =>
      `<span class="ss-side${won ? ' won' : ''}">${seed(id)}${logo(id, 16)}<span class="ss-abbr">${esc(t(id).abbr)}</span><b>${g.score ? pts : ''}</b></span>`;
    const inner = `${side(g.away, as, as > hs)}<span class="ss-at">${g.neutral ? 'VS' : '@'}</span>${side(g.home, hs, hs > as)}${g.ot ? `<span class="ss-ot">${g.ot > 1 ? `${g.ot}OT` : 'OT'}</span>` : ''}`;
    // A played game with a box score: tap it for the box score (4b).
    return g.score && o.hasBox?.(g.id)
      ? `<button type="button" class="ss-score tap${mine ? ' mine' : ''}" data-game="${g.id}">${inner}<span class="ss-box">BOX &gt;</span></button>`
      : `<div class="ss-score${mine ? ' mine' : ''}">${inner}</div>`;
  };

  const weekScores = (week: number, title: string) => {
    const games = gamesInWeek(s, week);
    const byes = o.teams.map((_, id) => id).filter((id) => !games.some((g) => g.home === id || g.away === id));
    return `
      <div class="ss-h">${title}</div>
      <div class="ss-scores">${games.map(scoreLine).join('')}</div>
      ${byes.length && !roundOfWeek(week) ? `<div class="ss-note">BYE: ${byes.map((id) => esc(t(id).abbr)).join(' · ')}</div>` : ''}`;
  };

  /** 7e: START NEXT SEASON, or FINAL CUTS first while the roster is over the limit. */
  const startBtn = () =>
    o.cuts && o.cuts.size > o.cuts.max
      ? `<button type="button" class="ss-btn go" data-act="cuts">FINAL CUTS (${o.cuts.size - o.cuts.max} TO CUT) &gt;</button>`
      : '<button type="button" class="ss-btn go" data-act="next">START NEXT SEASON &gt;</button>';

  /** 7e: final cuts: your roster weakest first, CUT (tap twice) / MOVE TO PRACTICE, or AUTO-CUT. */
  const cutsView = () => {
    const c = o.cuts!;
    const over = c.size - c.max;
    const rows = c
      .rows()
      .map(
        (r) => `<div class="ss-dr ss-cut${r.staff ? ' staff' : ''}">
          <span class="ss-lpos">${esc(r.pos)}</span>
          <button type="button" class="ss-drname" data-cprofile="${r.id}">${esc(r.name)}<small>${r.age} · ${esc(r.hit)} · DEAD IF CUT ${esc(r.dead)}${r.rookie ? ' · ROOKIE' : ''}</small></button>
          <span class="ss-fastars">${starText(r.stars)}</span>
          <span class="ss-cuttag">${r.staff ? 'STAFF WOULD CUT' : ''}</span>
          ${r.practice === null ? `<button type="button" class="ss-dmove" data-cpractice="${r.id}">TO PRACTICE</button>` : '<span></span>'}
          ${over > 0 ? `<button type="button" class="ss-dpick red" data-ccut="${r.id}">${cutConfirm === r.id ? 'SURE?' : 'CUT'}</button>` : '<span></span>'}
        </div>`,
      )
      .join('');
    return `
      <div class="ss-head"><div class="ss-title">FINAL CUTS · ${c.size} PLAYERS (MAX ${c.max})</div></div>
      <div class="ss-dclock${over > 0 ? ' mine' : ''}">${over > 0 ? `CUT ${over} MORE TO START THE SEASON` : 'DONE: YOUR ROSTER IS AT THE LIMIT'}</div>
      <div class="ss-note">WEAKEST FIRST. CUT = RELEASED (TAP TWICE); HIS DEAD MONEY LANDS ON NEXT SEASON'S CAP. YOUNG PLAYERS ON CHEAP DEALS CAN MOVE TO THE PRACTICE SQUAD INSTEAD. TAP A NAME FOR HIS PROFILE.</div>
      <div class="ss-btns">${over > 0 ? '<button type="button" class="ss-btn sim" data-act="cauto">AUTO-CUT (STAFF PICKS)</button>' : '<button type="button" class="ss-btn go" data-act="next">START NEXT SEASON &gt;</button>'}</div>
      <div class="ss-falist">${rows}</div>`;
  };

  /** 6c-2: the offseason part of the champion card: the re-sign window, free agency, then the next season. */
  const faCard = () => {
    const fa = o.fa;
    if (fa?.phase === 'open') {
      const last = fa.day === fa.days;
      return `
          <div class="ss-fabar">
            <div class="ss-card-title">FREE AGENCY · DAY ${fa.day} OF ${fa.days}</div>
            <div class="ss-note">YOUR OFFERS OUT: ${fa.offers} · SIGNED WITH YOU: ${fa.signed} · CAP ROOM NEXT SEASON: ${esc(fa.room)}</div>
            <div class="ss-note">PLAYERS DECIDE AT THE END OF EACH DAY. STARS TAKE LONGER; ASKS DROP A LITTLE EACH DAY.</div>
            <div class="ss-btns"><button type="button" class="ss-btn sim" data-view="fa">FREE AGENTS</button><button type="button" class="ss-btn go" data-act="nextday">${last ? 'FINISH FREE AGENCY' : 'NEXT DAY'} &gt;</button></div>
          </div>`;
    }
    if (fa?.phase === 'over' && o.draft && !o.draft.over)
      return `
          <div class="ss-note">FREE AGENCY IS OVER (SIGNED WITH YOU: ${fa.signed}). NEXT: THE DRAFT.</div>
          <div class="ss-note">${esc(o.draft.picks)}</div>
          <div class="ss-btns"><button type="button" class="ss-btn go" data-act="draft">GO TO THE DRAFT &gt;</button></div>`;
    if (fa?.phase === 'over' && o.draft)
      return `
          <div class="ss-note">THE DRAFT IS DONE. TEAMS CUT BACK TO 31 PLAYERS AND FILL ANY GAPS WHEN THE SEASON STARTS.</div>
          <div class="ss-btns"><button type="button" class="ss-btn sim" data-act="draft">DRAFT RESULTS</button>${startBtn()}</div>`;
    if (fa?.phase === 'over')
      return `
          <div class="ss-note">FREE AGENCY IS OVER (SIGNED WITH YOU: ${fa.signed}). TEAMS FILL ANY GAPS WHEN THE SEASON STARTS.</div>
          <div class="ss-btns"><button type="button" class="ss-btn go" data-act="next">START NEXT SEASON &gt;</button></div>`;
    const unsigned = o.resign?.unsigned ?? 0;
    return `
          ${unsigned ? `<div class="ss-note warn">${unsigned} EXPIRING CONTRACT${unsigned === 1 ? '' : 'S'} NOT SIGNED: THEY JOIN THE FREE-AGENT POOL WHEN FREE AGENCY OPENS.</div>` : ''}
          <div class="ss-btns">${o.resign ? '<button type="button" class="ss-btn sim" data-act="resign">RE-SIGN PLAYERS</button>' : ''}<button type="button" class="ss-btn go" data-act="${fa ? 'openfa' : 'next'}">${fa ? 'OPEN FREE AGENCY' : 'START NEXT SEASON'} &gt;</button></div>`;
  };

  /** 6c-2: the free agents: best first, filters by position (or your offers), tap one to make an offer. */
  const faView = () => {
    const fa = o.fa!;
    const all = fa.rows();
    const list = all.filter((r) => faPos === 'ALL' || (faPos === 'MINE' ? r.mine !== null : faPos === 'K/P' ? r.pos === 'K' || r.pos === 'P' : r.pos === faPos));
    const rows = list
      .slice(0, FA_SHOW)
      .map(
        (r) => `<button type="button" class="ss-fa${r.mine ? ' mine' : ''}" data-fa="${r.id}">
          <span class="ss-lpos">${esc(r.pos)}</span>
          <span class="ss-faname">${esc(r.name)}<small>${r.age} · ${r.from ? `FROM ${esc(r.from)}` : 'NO TEAM'}</small></span>
          <span class="ss-fastars">${starText(r.stars)}</span>
          <span class="ss-faask">${esc(r.ask)}<small>${r.years} YR${r.years === 1 ? '' : 'S'}</small></span>
          <span class="ss-fagrade g-${r.gradeKey}">${esc(r.grade)}</span>
          <span class="ss-faint">${r.interest ? `${r.interest} TEAM${r.interest === 1 ? '' : 'S'}` : '-'}</span>
          <span class="ss-famine">${r.mine ? `YOU ${esc(r.mine)}` : fa.phase === 'season' ? 'SIGN &gt;' : 'OFFER &gt;'}</span>
        </button>`,
      )
      .join('');
    const more = list.length > FA_SHOW ? `<div class="ss-note">THE BEST ${FA_SHOW} OF ${list.length} SHOWN. PICK A POSITION TO SEE MORE.</div>` : '';
    return `
      <div class="ss-head">
        <div class="ss-title">FREE AGENTS · ${fa.label ? esc(fa.label) : `DAY ${fa.day} OF ${fa.days}`} · ROOM ${esc(fa.room)}</div>
      </div>
      <div class="ss-cats">${FA_POS.map((p) => `<button type="button" class="ss-chip${faPos === p ? ' on' : ''}" data-fapos="${p}">${p === 'MINE' ? 'YOUR OFFERS' : p}</button>`).join('')}</div>
      <div class="ss-note">${fa.note ? esc(fa.note) : "ASK = WHAT HE WANTS FROM YOU A SEASON. TEAMS = OTHER TEAMS WITH AN OFFER OUT (YOU DON'T SEE HOW MUCH)."}</div>
      <div class="ss-falist">${rows || '<div class="ss-note">NOBODY HERE.</div>'}</div>${more}
      ${fa.phase === 'open' ? `<div class="ss-btns"><button type="button" class="ss-btn go" data-act="nextday">${fa.day === fa.days ? 'FINISH FREE AGENCY' : 'NEXT DAY'} &gt;</button></div>` : ''}`;
  };

  /** 7a: the draft class, board order (what your scouts know), filter by position. */
  const prospectsView = () => {
    const pr = o.prospects!;
    const list = pr
      .rows()
      .filter((r) => prPos === 'ALL' || (prPos === 'FOCUS' ? r.focus : prPos === 'K/P' ? r.pos === 'K' || r.pos === 'P' : r.pos === prPos));
    const rowsHtml = list
      .slice(0, FA_SHOW)
      .map(
        (r) => `<button type="button" class="ss-pr${r.focus ? ' focus' : ''}" data-prospect="${r.id}">
          <span class="ss-rank">${r.rank}</span>
          <span class="ss-lpos">${esc(r.pos)}</span>
          <span class="ss-faname">${r.focus ? '<b class="ss-prstar">*</b> ' : ''}${esc(r.name)}<small>${r.age} · ${esc(r.school.toUpperCase())} · <span class="${r.known > 15 ? 'ss-prknown' : ''}">${r.known}%</span></small></span>
          <span class="ss-fastars">${r.grade ? `<span class="ss-prgrade g-${r.grade}">${r.grade}</span>` : `<span class="ss-prst">${starText(r.stars)}</span>`}</span>
          ${r.ranges.map((x) => `<span class="ss-prr">${esc(x)}</span>`).join('')}
          <span class="ss-prround">${esc(r.round)}</span>
        </button>`,
      )
      .join('');
    const more = list.length > FA_SHOW ? `<div class="ss-note">THE TOP ${FA_SHOW} OF ${list.length} SHOWN. PICK A POSITION TO SEE MORE.</div>` : '';
    const sc = pr.scouting;
    const chip = (attr: string, value: string, label: string, on: boolean) => `<button type="button" class="ss-chip${on ? ' on' : ''}" ${attr}="${value}">${label}</button>`;
    const assign = prAssign
      ? `<div class="ss-prassign">
          <div class="ss-h">REGION (ONE COLLEGE CONFERENCE)</div>
          <div class="ss-cats">${chip('data-scregion', 'none', 'NONE', sc.region === null)}${sc.regions.map((r, i) => chip('data-scregion', String(i), esc(r.toUpperCase()), sc.region === i)).join('')}</div>
          <div class="ss-h">POSITION (EVERY PLAYER THERE)</div>
          <div class="ss-cats">${chip('data-scpos', 'none', 'NONE', sc.position === null)}${sc.positions.map((p) => chip('data-scpos', p, p, sc.position === p)).join('')}</div>
          <div class="ss-note">FOCUS LIST: OPEN A PLAYER AND TAP ADD TO FOCUS LIST. THE POINTS ARE SHARED BETWEEN THE ASSIGNMENTS YOU USE, AND SPLIT BETWEEN THEIR PLAYERS: FEWER PLAYERS = FASTER. A REPORT OPENS AT 40%, A POTENTIAL GUESS AT 70%.</div>
        </div>`
      : '';
    return `
      <div class="ss-head"><div class="ss-title">DRAFT PROSPECTS · ${esc(pr.title)}</div></div>
      <div class="ss-note">${esc(pr.outlook)}</div>
      ${pr.picks ? `<div class="ss-note ss-dpicks">${esc(pr.picks)}</div>` : ''}
      <div class="ss-prscout"><span>YOUR SCOUTS: ${esc(sc.summary)}</span><button type="button" class="ss-chip${prAssign ? ' on' : ''}" data-act="scouts">${prAssign ? 'DONE' : 'ASSIGN SCOUTS'}</button></div>
      ${assign}
      <div class="ss-cats">${PR_POS.map((p) => `<button type="button" class="ss-chip${prPos === p ? ' on' : ''}" data-prpos="${p}">${p}</button>`).join('')}</div>
      <div class="ss-note">RATINGS ARE RANGES: WHAT YOUR SCOUTS KNOW, NOT THE TRUTH. THE BOARD AND ROUNDS ARE THEIR GUESS. TAP A PLAYER FOR HIS FULL REPORT.</div>
      <div class="ss-falist">${rowsHtml || '<div class="ss-note">NOBODY HERE.</div>'}</div>${more}`;
  };

  /** 7d-2: draft day: who's on the clock, your board (reorder, draft), and every pick so far. */
  const draftView = () => {
    const d = o.draft!;
    const tab = d.over ? (dTab === 'undrafted' && d.undrafted ? 'undrafted' : 'results') : dTab === 'undrafted' ? 'board' : dTab;
    const btns = d.over
      ? startBtn()
      : d.mine
        ? '<button type="button" class="ss-btn go" data-act="dauto">AUTO-PICK &gt;</button><button type="button" class="ss-btn sim" data-act="dend">SIM TO THE END</button>'
        : '<button type="button" class="ss-btn go" data-act="dmine">SIM TO MY PICK &gt;</button><button type="button" class="ss-btn sim" data-act="dnext">NEXT PICK</button><button type="button" class="ss-btn sim" data-act="dend">SIM TO THE END</button>';
    const tradeBtn = !d.over && d.onTrades ? '<button type="button" class="ss-btn sim" data-act="dtrades">TRADES</button>' : '';
    const offer = d.offer
      ? `<div class="ss-doffer">
          <div class="ss-card-title">TRADE OFFER</div>
          <div class="ss-note">${esc(d.offer.text)}</div>
          <div class="ss-offerview">ASSISTANT GM: <span class="ss-ov ${d.offer.view}">${esc(d.offer.words)}</span></div>
          <div class="ss-btns"><button type="button" class="ss-btn sim" data-act="daccept">ACCEPT</button><button type="button" class="ss-btn red" data-act="ddecline">DECLINE</button></div>
        </div>`
      : '';
    const all = d.results();
    const lastPicks = d.over ? '' : all.slice(-4).reverse().map((r) => `<span>${r.pick}. ${esc(t(r.teamId).abbr)}: ${esc(r.pos)} ${esc(r.name)}</span>`).join('');
    let body: string;
    if (tab === 'board') {
      const list = d.board().filter((r) => dPos === 'ALL' || (dPos === 'FOCUS' ? r.focus : dPos === 'K/P' ? r.pos === 'K' || r.pos === 'P' : r.pos === dPos));
      const shown = list.slice(0, FA_SHOW);
      const rowsHtml = shown
        .map(
          (r, i) => `<div class="ss-dr${r.focus ? ' focus' : ''}">
          <span class="ss-rank">${r.rank}</span>
          <span class="ss-lpos">${esc(r.pos)}</span>
          <button type="button" class="ss-drname" data-dprospect="${r.id}">${r.focus ? '<b class="ss-prstar">*</b> ' : ''}${esc(r.name)}<small>${r.age} · ${esc(r.school.toUpperCase())} · <span class="${r.known > 15 ? 'ss-prknown' : ''}">${r.known}%</span></small></button>
          <span class="ss-fastars">${r.grade ? `<span class="ss-prgrade g-${r.grade}">${r.grade}</span>` : `<span class="ss-prst">${starText(r.stars)}</span>`}</span>
          <span class="ss-prround">${esc(r.round)}</span>
          <button type="button" class="ss-dmove" data-dmove="${r.id}" data-other="${shown[i - 1]?.id ?? ''}"${i ? '' : ' disabled'}>UP</button>
          <button type="button" class="ss-dmove" data-dmove="${r.id}" data-other="${shown[i + 1]?.id ?? ''}"${i < shown.length - 1 ? '' : ' disabled'}>DN</button>
          ${d.mine ? `<button type="button" class="ss-dpick" data-dpick="${r.id}">DRAFT</button>` : ''}
        </div>`,
        )
        .join('');
      body = `
        <div class="ss-prscout"><span>YOUR BOARD: ${d.custom ? 'YOUR OWN ORDER' : "YOUR SCOUTS' ORDER"}. UP / DN MOVE A PLAYER; AUTO-PICKS TAKE THE TOP.</span>${d.custom ? '<button type="button" class="ss-chip" data-act="dreset">RESET TO SCOUTS</button>' : ''}</div>
        <div class="ss-cats">${PR_POS.map((p) => `<button type="button" class="ss-chip${dPos === p ? ' on' : ''}" data-dpos="${p}">${p}</button>`).join('')}</div>
        <div class="ss-falist">${rowsHtml || '<div class="ss-note">NOBODY LEFT HERE.</div>'}</div>
        ${list.length > FA_SHOW ? `<div class="ss-note">THE TOP ${FA_SHOW} OF ${list.length} SHOWN. PICK A POSITION TO SEE MORE.</div>` : ''}`;
    } else if (tab === 'undrafted' && d.undrafted) {
      const u = d.undrafted;
      const list = u.rows().filter((r) => dPos === 'ALL' || (dPos === 'FOCUS' ? r.focus : dPos === 'K/P' ? r.pos === 'K' || r.pos === 'P' : r.pos === dPos));
      const rowsHtml = list
        .slice(0, FA_SHOW)
        .map(
          (r) => `<div class="ss-dr${r.focus ? ' focus' : ''}">
          <span class="ss-rank">${r.rank}</span>
          <span class="ss-lpos">${esc(r.pos)}</span>
          <button type="button" class="ss-drname" data-dprospect="${r.id}">${esc(r.name)}<small>${r.age} · ${esc(r.school.toUpperCase())} · <span class="${r.known > 15 ? 'ss-prknown' : ''}">${r.known}%</span></small></button>
          <span class="ss-fastars">${r.grade ? `<span class="ss-prgrade g-${r.grade}">${r.grade}</span>` : `<span class="ss-prst">${starText(r.stars)}</span>`}</span>
          <span class="ss-prround"></span>
          <button type="button" class="ss-dmove" data-usign="${r.id}" data-practice="1"${r.practice === null ? '' : ` disabled title="${esc(r.practice)}"`}>PRAC</button>
          <span></span>
          <button type="button" class="ss-dpick" data-usign="${r.id}"${r.active === null ? '' : ` disabled title="${esc(r.active)}"`}>SIGN</button>
        </div>`,
        )
        .join('');
      body = `
        <div class="ss-prscout"><span>UNDRAFTED FREE AGENTS: ${UDFA_NOTE} ${esc(u.room)}</span></div>
        <div class="ss-cats">${PR_POS.map((p) => `<button type="button" class="ss-chip${dPos === p ? ' on' : ''}" data-dpos="${p}">${p}</button>`).join('')}</div>
        <div class="ss-falist">${rowsHtml || '<div class="ss-note">NOBODY LEFT HERE.</div>'}</div>`;
    } else {
      const list = all.filter((r) => dTeam < 0 || r.teamId === dTeam);
      const rowsHtml = list
        .map(
          (r) => `<button type="button" class="ss-dres${r.mine ? ' mine' : ''}" data-dplayer="${r.playerId}">
          <span class="ss-rank">${r.pick}</span>
          <span class="ss-dteam">${logo(r.teamId, 16)}<span>${esc(t(r.teamId).abbr)}${r.from !== null ? `<small>FROM ${esc(t(r.from).abbr)}</small>` : ''}</span></span>
          <span class="ss-lpos">${esc(r.pos)}</span>
          <span class="ss-faname">${esc(r.name)}<small>${esc(r.school.toUpperCase())}</small></span>
          <span class="ss-prround">R${r.round}</span>
        </button>`,
        )
        .join('');
      const opts = [`<option value="-1"${dTeam < 0 ? ' selected' : ''}>ALL TEAMS</option>`, ...o.teams.map((x, i) => `<option value="${i}"${dTeam === i ? ' selected' : ''}>${esc(x.abbr)}${i === me ? ' (YOU)' : ''}</option>`)].join('');
      body = `
        <div class="ss-prscout"><span>EVERY PICK SO FAR. TAP A PLAYER FOR HIS PROFILE.</span><select class="ss-dselect" data-dteam>${opts}</select></div>
        <div class="ss-falist">${rowsHtml || '<div class="ss-note">NO PICKS YET.</div>'}</div>`;
    }
    return `
      <div class="ss-head"><div class="ss-title">DRAFT DAY · ${esc(d.title)}</div></div>
      <div class="ss-dclock${d.mine ? ' mine' : ''}">${esc(d.clock)}</div>
      <div class="ss-note">${esc(d.picks)}</div>
      ${d.needs ? `<div class="ss-note ss-dneeds">${esc(d.needs)}</div>` : ''}
      ${lastPicks ? `<div class="ss-dlast">LAST PICKS: ${lastPicks}</div>` : ''}
      ${d.trades.length ? `<div class="ss-dlast">DRAFT TRADES: ${d.trades.slice(0, 3).map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
      ${offer}
      <div class="ss-btns">${btns}${tradeBtn}</div>
      <div class="ss-cats">${(d.over ? (d.undrafted ? (['results', 'undrafted'] as const) : []) : (['board', 'results'] as const)).map((x) => `<button type="button" class="ss-chip${tab === x ? ' on' : ''}" data-dtab="${x}">${x === 'board' ? 'YOUR BOARD' : x === 'results' ? 'RESULTS' : 'UNDRAFTED'}</button>`).join('')}</div>
      ${body}`;
  };

  const seasonView = () => {
    let card: string;
    const round = roundOfWeek(s.week);
    const champ = championOf(s);
    if (seasonDone(s) && champ) {
      // 4e: the season is finished: the champion, the final, and how our season went.
      const won = champ.champion === me;
      const sc = champ.game.score!;
      const [w, l] = champ.champion === champ.game.home ? sc : [sc[1], sc[0]];
      card = `
        <div class="ss-card${won ? ' champ' : ''}">
          <div class="ss-card-title">${won ? 'YOU WON THE CHAMPIONSHIP!' : `SEASON ${s.year} CHAMPIONS`}</div>
          <div class="ss-big">${logo(champ.champion, 48)}<span>${esc(t(champ.champion).city.toUpperCase())} ${esc(t(champ.champion).nickname.toUpperCase())}</span></div>
          <div class="ss-note">BEAT ${esc(t(champ.runnerUp).abbr)} ${w}-${l}${champ.game.ot ? ' (OT)' : ''} IN THE CHAMPIONSHIP</div>
          <div class="ss-note">YOUR SEASON: ${esc(t(me).abbr)} ${rec(me)} · ${resultWords(playoffResult(s, me))}</div>
          ${faCard()}
        </div>`;
    } else if (round && !teamGame(s, me)) {
      // 4e: playoffs, and we're not playing this round (a bye as a top-2 seed, knocked out, or missed).
      const res = playoffResult(s, me);
      const seed = (s.seeds ?? []).find((c) => c.includes(me))?.indexOf(me) ?? -1;
      const why =
        res === 'alive' ? `${seed + 1} SEED: A FIRST-ROUND BYE. YOU PLAY IN THE DIVISIONAL ROUND.` : `${esc(t(me).abbr)} ${rec(me)} · ${resultWords(res)}.`;
      card = `
        <div class="ss-card">
          <div class="ss-card-title">PLAYOFFS · ${ROUND_NAMES[round - 1]}</div>
          <div class="ss-big">${logo(me, 40)}<span>${res === 'alive' ? 'BYE WEEK' : 'SEASON OVER'}</span></div>
          <div class="ss-note">${why}</div>
          <div class="ss-btns"><button type="button" class="ss-btn go" data-act="simweek">SIM ${round === 4 ? 'THE CHAMPIONSHIP' : 'ROUND'} &gt;</button>
            <button type="button" class="ss-btn sim" data-view="playoffs">BRACKET</button></div>
        </div>`;
    } else if (o.deadline) {
      const d = o.deadline;
      card = `
        <div class="ss-card">
          <div class="ss-card-title">TRADE DEADLINE DAY · HOUR ${d.hour} OF ${d.hours}</div>
          <div class="ss-big">${logo(me, 40)}<span>DEADLINE DAY</span></div>
          <div class="ss-note">EACH HOUR TEAMS MAY TRADE AND SEND YOU OFFERS (THEY LAST ONE HOUR). TRADES CLOSE AFTER HOUR ${d.hours}, THEN WEEK 9 STARTS.</div>
          <div class="ss-btns">
            <button type="button" class="ss-btn sim" data-act="trades">TRADES</button>
            <button type="button" class="ss-btn go" data-act="nexthour">${d.hour === d.hours ? 'FINAL HOUR' : 'NEXT HOUR'} &gt;</button>
            <button type="button" class="ss-btn red" data-act="skipdeadline">SKIP TO THE END</button>
          </div>
        </div>`;
    } else {
      const g = teamGame(s, me);
      if (!g) {
        card = `
          <div class="ss-card">
            <div class="ss-card-title">WEEK ${s.week} OF ${SEASON_WEEKS}</div>
            <div class="ss-big">${logo(me, 40)}<span>BYE WEEK</span></div>
            <div class="ss-note">${esc(t(me).abbr)} ${rec(me)} · A WEEK OFF. THE REST OF THE LEAGUE PLAYS.</div>
            <div class="ss-btns"><button type="button" class="ss-btn go" data-act="simweek">SIM WEEK &gt;</button></div>
          </div>`;
      } else if (g.score) {
        // Our game is done (e.g. the app closed before the rest of the week was simmed).
        const home = g.home === me;
        const [mine, theirs] = home ? g.score : [g.score[1], g.score[0]];
        card = `
          <div class="ss-card">
            <div class="ss-card-title">${round ? `PLAYOFFS · ${ROUND_NAMES[round - 1]}` : `WEEK ${s.week} OF ${SEASON_WEEKS}`}</div>
            <div class="ss-big">${logo(me, 40)}<span>${mine > theirs ? 'WON' : mine < theirs ? 'LOST' : 'TIED'} ${mine}-${theirs}</span>${logo(home ? g.away : g.home, 40)}</div>
            <div class="ss-note">THE REST OF THE LEAGUE STILL HAS TO PLAY THIS WEEK.</div>
            <div class="ss-btns"><button type="button" class="ss-btn go" data-act="simweek">FINISH THE WEEK &gt;</button></div>
          </div>`;
      } else {
        const home = g.home === me;
        const opp = home ? g.away : g.home;
        const team = (id: number) => `
          <div class="ss-team">
            ${logo(id, 44)}
            <div class="ss-tname">${esc(t(id).abbr)}</div>
            <div class="ss-trec">${rec(id)}</div>
            <div class="ss-tstars">${starText(t(id).stars)}</div>
          </div>`;
        const where = g.neutral ? 'NEUTRAL FIELD' : home ? 'HOME' : 'AWAY';
        card = `
          <div class="ss-card">
            <div class="ss-card-title">${round ? `PLAYOFFS · ${ROUND_NAMES[round - 1]}` : `WEEK ${s.week} OF ${SEASON_WEEKS}`} · ${where}</div>
            <div class="ss-match">${team(me)}<div class="ss-vs">${home ? 'VS' : 'AT'}</div>${team(opp)}</div>
            <div class="ss-note">${esc(t(opp).city.toUpperCase())} ${esc(t(opp).nickname.toUpperCase())}</div>
            <div class="ss-btns">
              <button type="button" class="ss-btn go" data-act="play">PLAY GAME &gt;</button>
              <button type="button" class="ss-btn sim" data-act="sim">SIM GAME</button>
            </div>
          </div>`;
      }
    }
    const results = o.resultsWeek ? weekScores(o.resultsWeek, `${weekName(o.resultsWeek)} RESULTS`) : '';
    // 5a: news waiting (the latest message about us, else the latest).
    const latest = news ? ([...news.items].reverse().find((x) => !x.read && x.mine) ?? [...news.items].reverse().find((x) => !x.read)) : undefined;
    const nudge = latest
      ? `<button type="button" class="ss-inboxnote" data-news="${latest.id}"><span class="ss-dot"></span><span>${newsText(latest.title, false).toUpperCase()}</span><span class="ss-box">INBOX (${unread()}) &gt;</span></button>`
      : '';
    return `<div class="ss-title">SEASON ${s.year}${inPlayoffs(s) ? ' · PLAYOFFS' : ''}</div>${card}${nudge}${results}`;
  };

  const table = (c: number, d: number) => {
    const list: StandingRow[] = divisionStandings(s, o.teams, c, d, rows);
    return `
      <div class="ss-div">
        <div class="ss-h">${esc(o.divisions[c][d].toUpperCase())}</div>
        <table class="ss-table">
          <tr><th class="l">TEAM</th><th>W-L-T</th><th>PCT</th><th>PF</th><th>PA</th><th>DIV</th><th>STRK</th></tr>
          ${list
            .map(
              (r) => `<tr class="${r.teamId === me ? 'mine' : ''}">
                <td class="l">${logo(r.teamId, 16)}<span>${esc(t(r.teamId).abbr)}</span></td>
                <td>${r.w}-${r.l}-${r.t}</td><td>${pctText(r.pct)}</td><td>${r.pf}</td><td>${r.pa}</td><td>${recordText(r.div)}</td><td>${r.streak}</td>
              </tr>`,
            )
            .join('')}
        </table>
      </div>`;
  };

  const standingsView = () => `
    <div class="ss-head">
      <div class="ss-title">STANDINGS · AFTER WEEK ${Math.min(s.week - 1, SEASON_WEEKS)}</div>
      <div class="ss-chips">${o.conferences.map((name, c) => `<button type="button" class="ss-chip${conf === c ? ' on' : ''}" data-conf="${c}">${esc(name.split(' ')[0].toUpperCase())}</button>`).join('')}</div>
    </div>
    <div class="ss-divs">${[0, 1, 2, 3].map((d) => table(conf, d)).join('')}</div>`;

  const scheduleView = () => {
    if (weekDetail !== null) {
      return `<button class="ss-link" type="button" data-act="weeks">&lt; YOUR SCHEDULE</button>${weekScores(weekDetail, weekName(weekDetail))}`;
    }
    // The regular season, then any playoff weeks with a game of ours (4e).
    const weeks = [...Array.from({ length: SEASON_WEEKS }, (_, i) => i + 1), ...[19, 20, 21, 22].filter((w) => teamGame(s, me, w))];
    const lines = weeks.map((w) => {
      const g = teamGame(s, me, w);
      const now = w === s.week ? ' now' : '';
      if (!g) return `<button type="button" class="ss-week${now}" data-week="${w}"><span class="ss-wk">WK ${w}</span><span class="ss-bye">BYE</span></button>`;
      const home = g.home === me;
      const opp = home ? g.away : g.home;
      let res = '';
      if (g.score) {
        const [mine, theirs] = home ? g.score : [g.score[1], g.score[0]];
        const k = mine > theirs ? 'W' : mine < theirs ? 'L' : 'T';
        res = `<span class="ss-res r-${k}">${k} ${mine}-${theirs}${g.ot ? ' OT' : ''}</span>`;
      }
      const wk = roundOfWeek(w) ? ['WC', 'DIV', 'CONF', 'FINAL'][roundOfWeek(w) - 1] : `WK ${w}`;
      return `<button type="button" class="ss-week${now}" data-week="${w}"><span class="ss-wk">${wk}</span><span class="ss-opp">${home ? 'VS' : '@'} ${logo(opp, 16)}${esc(t(opp).abbr)}</span>${res}</button>`;
    }).join('');
    return `<div class="ss-title">${esc(t(me).abbr)} SCHEDULE · ${rec(me)}</div><div class="ss-weeks">${lines}</div>`;
  };

  const statsView = () => {
    statsData ??= o.stats?.() ?? { leaders: [], teams: [] };
    const d = statsData;
    const chip = (attr: string, value: string | number, label: string, on: boolean) => `<button type="button" class="ss-chip${on ? ' on' : ''}" ${attr}="${value}">${label}</button>`;
    const head = `
      <div class="ss-head">
        <div class="ss-title">STATS · SEASON ${s.year}</div>
        <div class="ss-chips">${chip('data-mode', 'players', 'PLAYERS', statsMode === 'players')}${chip('data-mode', 'teams', 'TEAMS', statsMode === 'teams')}${d.records ? chip('data-mode', 'records', 'RECORDS', statsMode === 'records') : ''}</div>
      </div>`;
    if (statsMode === 'records' && d.records) {
      const cell = (c: RecordCell) =>
        `<td class="ss-rec${c.mine ? ' mine' : ''}"><b>${esc(c.value)}</b><br>${c.playerId !== undefined ? `<button type="button" class="ss-ref" data-player="${c.playerId}">${esc(c.who)}</button>` : esc(c.who)}<br><span class="ss-recwhen">${esc(c.when)}</span></td>`;
      return `${head}
        <table class="ss-table ss-records">
          <tr><th class="l">RECORD</th><th>SINGLE GAME</th><th>SINGLE SEASON</th></tr>
          ${d.records.map((r) => `<tr><td class="l">${esc(r.label)}</td>${cell(r.game)}${cell(r.season)}</tr>`).join('')}
        </table>
        <div class="ss-note">THE OLD LEAGUE'S MARKS CARRIED OVER WHEN THE LEAGUE WAS REFORMED. BREAK ONE AND IT'S YOURS.</div>`;
    }
    if (statsMode === 'players') {
      const c = d.leaders[cat];
      const list = c?.rows.length
        ? c.rows
            .map(
              (r, i) => `<button type="button" class="ss-leader${r.teamId === me ? ' mine' : ''}" data-player="${r.id}">
                <span class="ss-rank">${i + 1}</span>${r.teamId >= 0 ? `${logo(r.teamId, 16)}<span class="ss-labbr">${esc(t(r.teamId).abbr)}</span>` : '<span class="ss-fatag">FA</span><span class="ss-labbr"></span>'}
                <span class="ss-lpos">${esc(r.pos)}</span><span class="ss-lname">${esc(r.name)}</span><b>${c.decimals ? r.value.toFixed(1) : r.value}</b></button>`,
            )
            .join('')
        : '<div class="ss-note">NO GAMES PLAYED YET.</div>';
      const note = c?.decimals ? '<div class="ss-note">PLAYERS RATED IN AT LEAST HALF OF THEIR TEAM\'S GAMES.</div>' : '';
      return `${head}
        <div class="ss-cats">${d.leaders.map((x, i) => chip('data-cat', i, x.label, i === cat)).join('')}</div>
        <div class="ss-leaders">${list}</div>${note}`;
    }
    const sortCol = TEAM_COLS.find((x) => x.key === teamSort)!;
    const dir = (sortCol.low ? 1 : -1) * (sortFlip ? -1 : 1);
    const teams = [...d.teams].sort((a, b) => dir * (sortCol.value(a) - sortCol.value(b)) || a.teamId - b.teamId);
    const fmt = (c: (typeof TEAM_COLS)[number], v: number) => (c.text ? c.text(v) : v.toFixed(1));
    return `${head}
      <table class="ss-table ss-teamstats">
        <tr><th class="l">TEAM</th>${TEAM_COLS.map((c) => `<th><button type="button" class="ss-sort${c.key === teamSort ? ' on' : ''}" data-sort="${c.key}">${c.label}</button></th>`).join('')}</tr>
        ${teams
          .map(
            (x) => `<tr class="${x.teamId === me ? 'mine' : ''}"><td class="l">${logo(x.teamId, 16)}<span>${esc(t(x.teamId).abbr)}</span></td>${TEAM_COLS.map((c) => `<td>${fmt(c, c.value(x))}</td>`).join('')}</tr>`,
          )
          .join('')}
      </table>
      <div class="ss-note">TAP A COLUMN TO SORT (AGAIN TO FLIP). ALW = YARDS ALLOWED. TO = TAKEAWAYS MINUS GIVEAWAYS.</div>`;
  };

  /** 4e: the playoff picture (during the season), or the bracket round by round; past champions below. */
  const playoffsView = () => {
    let body: string;
    if (!s.seeds && !s.games.some((g) => g.score)) {
      body = '<div class="ss-note">NO GAMES PLAYED YET. THE PLAYOFF PICTURE SHOWS UP AFTER WEEK 1: 6 TEAMS A CONFERENCE GET IN, THE TOP 2 SEEDS SKIP THE WILD CARD ROUND.</div>';
    } else if (!s.seeds) {
      const confs = playoffSeeds(s, o.teams);
      body = `<div class="ss-note">IF THE SEASON ENDED TODAY. DIVISION WINNERS ARE SEEDS 1-4; THE TOP 2 SEEDS SKIP THE WILD CARD ROUND.</div>
        <div class="ss-divs">${confs
          .map(
            (c, ci) => `<div class="ss-div">
              <div class="ss-h">${esc(o.conferences[ci].toUpperCase())}</div>
              <table class="ss-table">
                <tr><th class="l">SEED</th><th>W-L-T</th><th>PCT</th></tr>
                ${[...c.seeds, ...c.hunt]
                  .map(
                    (id, i) => `<tr class="${id === me ? 'mine' : ''}${i === 6 ? ' ss-cut' : ''}"><td class="l"><span class="ss-seed">${i < 6 ? i + 1 : '-'}</span>${logo(id, 16)}<span>${esc(t(id).abbr)}</span></td><td>${rows[id].w}-${rows[id].l}-${rows[id].t}</td><td>${pctText(rows[id].pct)}</td></tr>`,
                  )
                  .join('')}
              </table>
            </div>`,
          )
          .join('')}</div>`;
    } else {
      body = [1, 2, 3, 4]
        .map((r) => {
          const games = s.games.filter((g) => g.round === r);
          const todo = r === 1 ? '' : '<div class="ss-note">TO BE DECIDED.</div>';
          return `<div class="ss-h">${ROUND_NAMES[r - 1]}</div>${games.length ? `<div class="ss-scores">${games.map(scoreLine).join('')}</div>` : todo}`;
        })
        .join('');
    }
    const past = (o.pastSeasons ?? []).slice().reverse();
    const history = past.length
      ? `<div class="ss-h">PAST CHAMPIONS</div><div class="ss-scores">${past
          .map(
            (h) => `<div class="ss-score${h.champion === me ? ' mine' : ''}"><span class="ss-wk">SEASON ${h.year}</span>${logo(h.champion, 16)}<span class="ss-abbr">${esc(t(h.champion).abbr)}</span>
              <span class="ss-at">BEAT ${esc(t(h.runnerUp).abbr)} ${h.score[0]}-${h.score[1]}${h.ot ? ' OT' : ''}</span><span class="ss-box">YOU: ${esc(h.userRecord)}</span></div>`,
          )
          .join('')}</div>`
      : '';
    return `<div class="ss-title">PLAYOFFS · SEASON ${s.year}</div>${body}${history}`;
  };

  /** News text with its tokens: team / player names (tappable in a message, plain in the list). */
  const newsText = (line: string, links: boolean) =>
    parseNewsText(line)
      .map((part) => {
        if ('text' in part) return esc(part.text);
        const name = 'team' in part ? o.news!.teamName(part.team, part.full) : o.news!.playerName(part.player);
        if (!links) return esc(name);
        return 'team' in part ? `<button type="button" class="ss-ref" data-team="${part.team}">${esc(name)}</button>` : `<button type="button" class="ss-ref" data-player="${part.player}">${esc(name)}</button>`;
      })
      .join('');
  const newsWeek = (x: NewsItem) => (x.week === 0 ? 'PRE' : roundOfWeek(x.week) ? ['WC', 'DIV', 'CONF', 'FINAL'][roundOfWeek(x.week) - 1] : `WK ${x.week}`);
  const unread = () => (news ? unreadCount(news) : 0);

  /** 6d-3a: a trade offer's buttons (pending) or how it ended. */
  const offerHtml = (id: number) => {
    const info = o.offers?.info(id);
    if (!info) return '';
    if (info.state !== 'pending') {
      const words = { accepted: 'YOU ACCEPTED THIS TRADE.', declined: 'YOU DECLINED THIS OFFER.', expired: 'THIS OFFER HAS EXPIRED.' }[info.state];
      return `<div class="ss-offer done">${words}${info.problem ? ` ${esc(info.problem)}` : ''}</div>`;
    }
    return `<div class="ss-offer">
        ${info.view ? `<div class="ss-offerview">ASSISTANT GM: <span class="ss-ov ${esc(info.view.key)}">${esc(info.view.words)}</span></div>` : ''}
        ${info.expires ? `<div class="ss-offernote">${esc(info.expires)}</div>` : ''}
        ${info.problem ? `<div class="ss-note warn">${esc(info.problem)}</div>` : ''}
        <div class="ss-btns">
          <button type="button" class="ss-btn go" data-offer="accept" data-oid="${id}"${info.problem ? ' disabled' : ''}>ACCEPT</button>
          <button type="button" class="ss-btn sim" data-offer="open" data-oid="${id}">OPEN IN TRADE SCREEN</button>
          <button type="button" class="ss-btn red" data-offer="decline" data-oid="${id}">DECLINE</button>
        </div>
      </div>`;
  };

  const inboxView = () => {
    if (!news) return '<div class="ss-note">NO NEWS YET.</div>';
    const open = newsItem !== null ? news.items.find((x) => x.id === newsItem) : undefined;
    if (open) {
      const box = open.gameId !== undefined && o.hasBox?.(open.gameId) ? `<div class="ss-btns"><button type="button" class="ss-btn sim" data-game="${open.gameId}">BOX SCORE &gt;</button></div>` : '';
      return `<button class="ss-link" type="button" data-act="inbox">&lt; INBOX</button>
        <div class="ss-article${open.mine ? ' mine' : ''}">
          <div class="ss-meta">SEASON ${open.year} · ${open.week === 0 ? 'PRESEASON' : weekName(open.week)}</div>
          <div class="ss-title">${newsText(open.title, false).toUpperCase()}</div>
          ${open.body.map((b) => `<p>${newsText(b, true)}</p>`).join('')}
          ${box}${open.offerId !== undefined ? offerHtml(open.offerId) : ''}
          ${open.link === 'prospects' && o.prospects ? '<div class="ss-btns"><button type="button" class="ss-btn sim" data-view="prospects">PROSPECTS &gt;</button></div>' : ''}
        </div>`;
    }
    const list = [...news.items].reverse();
    const rowsHtml = list.length
      ? list
          .map(
            (x) => `<button type="button" class="ss-news${x.mine ? ' mine' : ''}${x.read ? '' : ' unread'}" data-news="${x.id}">
              <span class="ss-dot"></span><span class="ss-nwk">${newsWeek(x)}</span><span class="ss-ntitle">${newsText(x.title, false).toUpperCase()}</span></button>`,
          )
          .join('')
      : '<div class="ss-note">NO NEWS YET. IT ARRIVES AS THE WEEKS ARE PLAYED.</div>';
    return `<div class="ss-head"><div class="ss-title">INBOX${unread() ? ` · ${unread()} NEW` : ''}</div>
        ${unread() ? '<div class="ss-chips"><button type="button" class="ss-chip" data-act="allread">MARK ALL READ</button></div>' : ''}</div>
      <div class="ss-newslist">${rowsHtml}</div>`;
  };

  const el = document.createElement('div');
  el.id = 'season-screen';
  el.innerHTML = `
    <div class="ss-wrap" role="dialog" aria-label="Season">
      <nav class="ss-rail">
        <div class="ss-me">${logo(me, 44)}<span>${esc(t(me).abbr)} ${rec(me)}</span></div>
        <button type="button" class="ss-nav" data-view="season">SEASON</button>
        ${o.news ? '<button type="button" class="ss-nav" data-view="inbox">INBOX<span class="ss-badge"></span></button>' : ''}
        <button type="button" class="ss-nav" data-view="standings">STANDINGS</button>
        <button type="button" class="ss-nav" data-view="schedule">SCHEDULE</button>
        <button type="button" class="ss-nav" data-view="playoffs">PLAYOFFS</button>
        ${o.stats ? '<button type="button" class="ss-nav" data-view="stats">STATS</button>' : ''}
        ${faOpen ? '<button type="button" class="ss-nav" data-view="fa">FREE AGENTS</button>' : ''}
        ${o.onTrades ? '<button type="button" class="ss-nav" data-act="trades">TRADES</button>' : ''}
        ${o.prospects ? '<button type="button" class="ss-nav" data-view="prospects">PROSPECTS</button>' : ''}
        ${o.draft ? '<button type="button" class="ss-nav" data-view="draft">DRAFT</button>' : ''}
        <button type="button" class="ss-nav" data-act="team">TEAM</button>
      </nav>
      <main class="ss-main"></main>
    </div>`;
  const main = el.querySelector<HTMLElement>('.ss-main')!;
  const render = () => {
    el.querySelectorAll<HTMLButtonElement>('.ss-nav[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    const n = unread();
    const badge = el.querySelector<HTMLElement>('.ss-badge');
    if (badge) {
      badge.textContent = n ? String(n) : '';
      badge.hidden = !n;
    }
    main.innerHTML = view === 'inbox' ? inboxView() : view === 'season' ? seasonView() : view === 'standings' ? standingsView() : view === 'stats' ? statsView() : view === 'playoffs' ? playoffsView() : view === 'fa' ? faView() : view === 'prospects' ? prospectsView() : view === 'draft' ? draftView() : view === 'cuts' ? cutsView() : scheduleView();
    main.querySelectorAll<HTMLButtonElement>('.ss-btn').forEach((b) => (b.disabled = busy));
  };
  const act = (a: string | undefined) => {
    if (busy) return;
    if (a === 'play') o.onPlay();
    if (a === 'sim') o.onSim();
    if (a === 'simweek') o.onSimWeek();
    if (a === 'next') o.onNextSeason();
    if (a === 'team') o.onTeam();
    if (a === 'trades') o.onTrades?.();
    if (a === 'resign') o.resign?.onOpen();
    if (a === 'openfa') o.fa?.onOpen();
    if (a === 'nextday') o.fa?.onNextDay();
    if (a === 'nexthour') o.deadline?.onNextHour();
    if (a === 'skipdeadline') o.deadline?.onSkip();
    if (a === 'draft' && o.draft) {
      view = 'draft';
      render();
      main.scrollTop = 0;
    }
    if (a === 'dauto') o.draft?.onAuto();
    if (a === 'dmine') o.draft?.onSimToMine();
    if (a === 'dnext') o.draft?.onNext();
    if (a === 'dend') o.draft?.onSimEnd();
    if (a === 'dreset') o.draft?.onReset();
    if (a === 'dtrades') o.draft?.onTrades?.();
    if (a === 'cuts' && o.cuts) {
      view = 'cuts';
      cutConfirm = null;
      render();
      main.scrollTop = 0;
    }
    if (a === 'cauto') o.cuts?.onAuto();
    if (a === 'daccept') o.draft?.offer?.onAccept();
    if (a === 'ddecline') o.draft?.offer?.onDecline();
  };
  el.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const nav = target.closest<HTMLElement>('[data-view]');
    if (nav) {
      view = nav.dataset.view as View;
      if (view === 'prospects') prAssign = false; // the assignment panel only stays open while you change things
      weekDetail = null;
      newsItem = null;
      render();
      main.scrollTop = 0;
      return;
    }
    const offerBtn = target.closest<HTMLElement>('[data-offer]');
    if (offerBtn && o.offers && !(offerBtn as HTMLButtonElement).disabled) {
      const id = Number(offerBtn.dataset.oid);
      const k = offerBtn.dataset.offer;
      if (k === 'accept') o.offers.onAccept(id);
      else if (k === 'open') o.offers.onOpen(id);
      else o.offers.onDecline(id);
      return;
    }
    const item = target.closest<HTMLElement>('[data-news]');
    if (item && o.news && news) {
      const id = Number(item.dataset.news);
      newsItem = id;
      view = 'inbox';
      if (!news.items.find((x) => x.id === id)?.read) news = o.news.onRead(id);
      render();
      main.scrollTop = 0;
      return;
    }
    const teamRef = target.closest<HTMLElement>('[data-team]');
    if (teamRef) {
      o.news?.onTeam(Number(teamRef.dataset.team));
      return;
    }
    const mode = target.closest<HTMLElement>('[data-mode]');
    if (mode) {
      statsMode = mode.dataset.mode as 'players' | 'teams' | 'records';
      render();
      return;
    }
    const catBtn = target.closest<HTMLElement>('[data-cat]');
    if (catBtn) {
      cat = Number(catBtn.dataset.cat);
      render();
      return;
    }
    const sortBtn = target.closest<HTMLElement>('[data-sort]');
    if (sortBtn) {
      const k = sortBtn.dataset.sort as TeamSort;
      sortFlip = k === teamSort ? !sortFlip : false;
      teamSort = k;
      render();
      return;
    }
    const faBtn = target.closest<HTMLElement>('[data-fa]');
    if (faBtn) {
      o.fa?.onPlayer(Number(faBtn.dataset.fa));
      return;
    }
    // 7d-2: draft day.
    const dTabBtn = target.closest<HTMLElement>('[data-dtab]');
    if (dTabBtn) {
      dTab = dTabBtn.dataset.dtab as 'board' | 'results' | 'undrafted';
      render();
      return;
    }
    const dPosBtn = target.closest<HTMLElement>('[data-dpos]');
    if (dPosBtn) {
      dPos = dPosBtn.dataset.dpos!;
      render();
      return;
    }
    const dMove = target.closest<HTMLButtonElement>('[data-dmove]');
    if (dMove) {
      if (!dMove.disabled && dMove.dataset.other) o.draft?.onMove(Number(dMove.dataset.dmove), Number(dMove.dataset.other));
      return;
    }
    const dPick = target.closest<HTMLButtonElement>('[data-dpick]');
    if (dPick) {
      if (!busy) o.draft?.onPick(Number(dPick.dataset.dpick));
      return;
    }
    const uSign = target.closest<HTMLButtonElement>('[data-usign]');
    if (uSign) {
      if (!uSign.disabled && !busy) o.draft?.undrafted?.onSign(Number(uSign.dataset.usign), uSign.dataset.practice === '1');
      return;
    }
    const cCut = target.closest<HTMLElement>('[data-ccut]');
    if (cCut && o.cuts) {
      const id = Number(cCut.dataset.ccut);
      if (cutConfirm === id) {
        cutConfirm = null;
        o.cuts.onCut(id);
      } else {
        cutConfirm = id;
        render();
      }
      return;
    }
    const cPrac = target.closest<HTMLElement>('[data-cpractice]');
    if (cPrac && o.cuts) {
      o.cuts.onPractice(Number(cPrac.dataset.cpractice));
      return;
    }
    const cProf = target.closest<HTMLElement>('[data-cprofile]');
    if (cProf && o.cuts) {
      o.cuts.onProfile(Number(cProf.dataset.cprofile));
      return;
    }
    const dPro = target.closest<HTMLElement>('[data-dprospect]');
    if (dPro) {
      o.draft?.onProspect(Number(dPro.dataset.dprospect));
      return;
    }
    const dPl = target.closest<HTMLElement>('[data-dplayer]');
    if (dPl) {
      o.draft?.onPlayer(Number(dPl.dataset.dplayer));
      return;
    }
    if (target.closest('select')) return;
    const prBtn = target.closest<HTMLElement>('[data-prospect]');
    if (prBtn) {
      o.prospects?.onPlayer(Number(prBtn.dataset.prospect));
      return;
    }
    const scRegion = target.closest<HTMLElement>('[data-scregion]');
    if (scRegion) {
      const v = scRegion.dataset.scregion!;
      o.prospects?.scouting.onRegion(v === 'none' ? null : Number(v));
      return;
    }
    const scPos = target.closest<HTMLElement>('[data-scpos]');
    if (scPos) {
      const v = scPos.dataset.scpos!;
      o.prospects?.scouting.onPosition(v === 'none' ? null : v);
      return;
    }
    if (target.closest('[data-act="scouts"]')) {
      prAssign = !prAssign;
      render();
      return;
    }
    const prPosBtn = target.closest<HTMLElement>('[data-prpos]');
    if (prPosBtn) {
      prPos = prPosBtn.dataset.prpos!;
      render();
      return;
    }
    const posBtn = target.closest<HTMLElement>('[data-fapos]');
    if (posBtn) {
      faPos = posBtn.dataset.fapos!;
      render();
      return;
    }
    const who = target.closest<HTMLElement>('[data-player]');
    if (who) {
      o.onPlayer?.(Number(who.dataset.player));
      return;
    }
    const c = target.closest<HTMLElement>('[data-conf]');
    if (c) {
      conf = Number(c.dataset.conf);
      render();
      return;
    }
    const box = target.closest<HTMLElement>('[data-game]');
    if (box) {
      o.onBox?.(Number(box.dataset.game));
      return;
    }
    const wk = target.closest<HTMLElement>('[data-week]');
    if (wk) {
      weekDetail = Number(wk.dataset.week);
      render();
      main.scrollTop = 0;
      return;
    }
    const a = target.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (a === 'weeks') {
      weekDetail = null;
      render();
      return;
    }
    if (a === 'inbox') {
      newsItem = null;
      render();
      return;
    }
    if (a === 'allread' && o.news) {
      news = o.news.onRead('all');
      render();
      return;
    }
    act(a);
  });
  el.addEventListener('change', (e) => {
    const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('[data-dteam]');
    if (sel) {
      dTeam = Number(sel.value);
      render();
    }
  });
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  // Enter = the main button of the SEASON view (play this week / sim the bye week / next season).
  // No key reaches the game underneath while this is open.
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return; // ⚙ panel
    if (document.getElementById('team-screen') || document.getElementById('box-score') || document.getElementById('contract-sheet') || document.getElementById('prospect-card')) return; // a screen on top handles its own keys
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && e.key === 'Enter' && (view === 'season' || view === 'fa' || view === 'draft' || view === 'cuts')) {
      e.preventDefault();
      act(main.querySelector<HTMLElement>('.ss-btn.go')?.dataset.act);
    }
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  document.body.appendChild(el);
  render();
  setBusy = (b) => {
    busy = b;
    main.querySelectorAll<HTMLButtonElement>('.ss-btn').forEach((x) => (x.disabled = b));
  };
  close = () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    el.remove();
    close = null;
    setBusy = null;
  };
}
