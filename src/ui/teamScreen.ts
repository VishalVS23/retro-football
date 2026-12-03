/**
 * TEAM screen (Stage 3c): a side rail (ROSTER / PRACTICE / BACK) and, on the right, the roster as
 * cards in depth-chart order, or one player's profile (tabs OVERVIEW / RATINGS / STATS). Look only.
 * Opened from the play calling or season screen; BACK (or Esc) returns to it. 4c: can open straight on
 * one player (any team's, from the league leaders); BACK then closes it.
 */
import '@fontsource/press-start-2p/latin-400.css';
import './teamScreen.css';
import { ATTRIBUTE_NAMES, MENTAL, PHYSICAL, TECHNICAL, type AttributeKey } from '../players/attributes';
import { ATTR_SHORT, band, keyAttributes, otherPositions, potentialText, stars, unitOf } from '../players/display';
import { PERSONALITY_TEXT } from '../players/personality';
import { collegeText } from '../league/colleges';
import { currentAbility, fullName, playerPersonality, ratingWords, type Player } from '../players/player';
import { POSITION_NAMES, POSITIONS, STARTERS, type Position } from '../players/positions';
import { TRAITS } from '../players/traits';
import type { RosterRow } from '../league/rosterView';
import { teamLogoHtml } from './teamLogo';
import { PROFILE_COLUMNS } from '../league/leaders';
import { ratingBand } from '../league/gameRatings';
import type { PlayerLine } from '../league/playerStats';
import type { CapView, ContractView } from '../finance/capView';
import { money } from '../finance/contracts';
import { GRADE_SHORT, GRADE_WORDS, type Grade } from '../finance/negotiation';

export interface TeamScreenOptions {
  team: { abbr: string; city: string; nickname: string; color: string; plan?: string };
  roster: RosterRow[];
  practice: RosterRow[];
  onClose: () => void;
  /** 4c: a player's stats for the STATS tab (missing = no tab). */
  statsFor?: (playerId: number) => PlayerStatsInfo;
  /** 4c: open on this player's profile (BACK then closes the screen). */
  startPlayerId?: number;
  /** Start on this tab of that profile. */
  startTab?: 'overview' | 'ratings' | 'stats' | 'contract';
  /** 6a: open on the CAP view. */
  startView?: 'cap';
  /** The user's depth chart (your team, from the season screen): rows in order, and moving / resetting a position. */
  depth?: {
    rows: () => RosterRow[];
    manual: (pos: Position) => boolean;
    onMove: (playerId: number, pos: Position, dir: -1 | 1) => void;
    onReset: (pos: Position) => void;
  };
  /** 6d-2: another team's player: open the trade screen with him in it (missing = no button). */
  onTradeFor?: (playerId: number) => void;
  /** 6a: contracts and the cap (missing = no CAP view / CONTRACT tab). */
  finance?: {
    cap: () => CapView;
    contract: (playerId: number) => ContractView | null;
    /** Releases him (the screen is then opened again by the caller). */
    onRelease: (playerId: number) => void;
    /** 6b-2: opens the contract sheet for him (call `refreshTeamScreen` when it closes). */
    onNegotiate?: (playerId: number) => void;
    /** 6b-3: franchise-tags him (the screen is then drawn again). */
    onTag?: (playerId: number) => void;
    /** 6b: signs these players at their asking price; returns a line for the screen. */
    onSignAsks?: (playerIds: number[]) => string;
    /** 6c-3a: moves him up from / down to the practice squad (the screen is then opened again by the caller). */
    onMove?: (playerId: number, kind: 'promote' | 'demote') => void;
    /** 6d-3a: puts him on / takes him off the trade block (the screen is then drawn again). */
    onBlock?: (playerId: number) => void;
  };
}

export interface PlayerStatsInfo {
  year: number;
  /** This season's totals (null = no stats yet) and the games he has a line in. */
  season: PlayerLine | null;
  games: number;
  /** 4d: his average game rating ("7.1"), null = never rated. */
  rating: string | null;
  log: { week: number; opponent: string; home: boolean; line: PlayerLine | null; rating: string | null }[];
  past: { year: number; line: PlayerLine }[];
}

type View = 'roster' | 'practice' | 'cap' | 'depth';
type Filter = 'all' | 'offense' | 'defense' | 'special';
type Tab = 'overview' | 'ratings' | 'stats' | 'contract';

let close: (() => void) | null = null;
let refresh: (() => void) | null = null;

export function closeTeamScreen() {
  close?.();
}

/** 6b-2: draws the open TEAM screen again (after the contract sheet closes). */
export function refreshTeamScreen() {
  refresh?.();
}

/** Text from our own data still goes through this before landing in HTML. */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STAR =
  '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 0.6l1.3 2.9 3.1.3-2.4 2.1.7 3.1L5 7.4 2.3 9l.7-3.1L.6 3.8l3.1-.3z"/></svg>';
function starsHtml(n: number, total = 5): string {
  let s = '';
  for (let i = 0; i < total; i++) s += `<span class="ts-star${i < n ? ' on' : ''}">${STAR}</span>`;
  return `<span class="ts-stars" role="img" aria-label="${n} of ${total} stars">${s}</span>`;
}

/** A segmented bar: `segments` blocks, filled in proportion to a 1-20 value, coloured by band. */
function barHtml(v: number, segments: number): string {
  const filled = Math.round((v / 20) * segments);
  let s = '';
  for (let i = 0; i < segments; i++) s += `<i${i < filled ? ' class="on"' : ''}></i>`;
  return `<span class="ts-bar b-${band(v)}">${s}</span>`;
}

function cardHtml(r: RosterRow): string {
  const attrs = r.card
    .map((a) => `<span class="ts-attr"><span class="ts-attr-l">${ATTR_SHORT[a.key]}</span>${barHtml(a.value, 10)}<span class="ts-attr-v v-${band(a.value)}">${a.value}</span></span>`)
    .join('');
  return `
    <button class="ts-card${r.starter ? ' starter' : ''}" type="button" data-id="${r.player.id}">
      <span class="ts-card-top">
        <span class="ts-pos pos-${r.position}">${r.slot}</span>
        <span class="ts-name">${esc(r.name)}</span>
        <span class="ts-age">${r.age}</span>
        ${starsHtml(r.stars)}
      </span>
      <span class="ts-card-attrs">${attrs}</span>
    </button>`;
}

/** The DEPTH CHART view: every position in playing order, starters above the BENCH line, UP / DN to move. */
function depthHtml(rows: RosterRow[], manual: (pos: Position) => boolean): string {
  return POSITIONS.map((pos) => {
    const list = rows.filter((r) => r.position === pos);
    if (!list.length) return '';
    const n = STARTERS[pos];
    const items = list
      .map((r, i) => {
        const up = `<button type="button" class="ts-dbtn" data-move="-1" data-id="${r.player.id}" data-pos="${pos}" ${i === 0 ? 'disabled' : ''}>UP</button>`;
        const dn = `<button type="button" class="ts-dbtn" data-move="1" data-id="${r.player.id}" data-pos="${pos}" ${i === list.length - 1 ? 'disabled' : ''}>DN</button>`;
        const line = i === n - 1 && list.length > n ? '<div class="ts-dline">BENCH</div>' : '';
        return `<div class="ts-drow">${cardHtml(r)}<span class="ts-darrows">${up}${dn}</span></div>${line}`;
      })
      .join('');
    const mode = manual(pos)
      ? `<span class="ts-dmode">YOUR ORDER</span><button type="button" class="ts-chip" data-reset="${pos}">RESET TO BEST</button>`
      : '<span class="ts-dmode">AUTO: BEST FIRST</span>';
    return `<div class="ts-section"><div class="ts-dhead"><span class="ts-h">${pos} · ${n} STARTER${n === 1 ? '' : 'S'}</span>${mode}</div>${items}</div>`;
  }).join('');
}

function attrRow(p: Player, k: AttributeKey, big: boolean): string {
  const v = p.attributes[k];
  return `<div class="ts-arow${big ? ' big' : ''}"><span class="ts-aname">${ATTRIBUTE_NAMES[k]}</span>${big ? barHtml(v, 20) : ''}<span class="ts-aval v-${band(v)}">${v}</span></div>`;
}

/** The STATS tab (4c): this season, the game log and past seasons, in the columns that fit his position. */
function statsHtml(p: Player, info: PlayerStatsInfo): string {
  const cols = PROFILE_COLUMNS[p.position];
  const pill = (r: string | null) => (r === null ? '-' : `<span class="ts-rtg ${ratingBand(Number(r))}">${r}</span>`);
  // Season / game rows lead with the rating (4d); linemen have only that.
  const head = (first: string, rtg = true) => `<tr><th class="l">${first}</th>${rtg ? '<th>RTG</th>' : ''}${cols.map((c) => `<th>${c.label}</th>`).join('')}</tr>`;
  const cells = (l: PlayerLine | null) => cols.map((c) => `<td>${l ? c.value(l) : '-'}</td>`).join('');
  const season =
    info.season || info.rating
      ? `<table class="ts-stable">${head('GP')}<tr><td class="l">${info.games}</td><td>${pill(info.rating)}</td>${cells(info.season)}</tr></table>`
      : '<div class="ts-text">NO STATS THIS SEASON YET.</div>';
  const log = info.log.length
    ? `<table class="ts-stable">${head('WEEK')}${info.log
        .map((g) => `<tr class="${g.line || g.rating ? '' : 'dim'}"><td class="l">${g.week > 18 ? ['WC', 'DIV', 'CONF', 'FINAL'][g.week - 19] : g.week} ${g.home ? 'VS' : '@'} ${esc(g.opponent)}</td><td>${pill(g.rating)}</td>${cells(g.line)}</tr>`)
        .join('')}</table>`
    : '<div class="ts-text">NO GAMES PLAYED YET.</div>';
  const past = info.past.length
    ? `<div class="ts-section"><div class="ts-h">PAST SEASONS</div><table class="ts-stable">${head('SEASON', false)}${info.past
        .map((h) => `<tr><td class="l">${h.year}</td>${cells(h.line)}</tr>`)
        .join('')}</table></div>`
    : '';
  const lineman = !cols.length ? '<div class="ts-text">LINEMEN HAVE NO COUNTING STATS: THEIR GAME RATING COMES FROM THE LINE\'S RESULTS.</div>' : '';
  return `
    <div class="ts-section"><div class="ts-h">SEASON ${info.year}</div>${season}${lineman}</div>
    <div class="ts-section"><div class="ts-h">GAME LOG</div>${log}</div>
    ${past}`;
}

/** 6b: a deal grade as a small coloured tag. */
function gradeTag(g: Grade | null): string {
  return g ? `<span class="ts-grade g-${g}">${GRADE_SHORT[g]}</span>` : '-';
}

/** 6a: the CAP view: this season's cap, payroll, dead money and space, then every contract. */
function capHtml(v: CapView, picked: ReadonlySet<number>, note: string | null, canSign: boolean): string {
  const s = v.sheet;
  const box = (label: string, value: string, cls = '') => `<div class="ts-capbox ${cls}"><span>${label}</span><b>${value}</b></div>`;
  const floor =
    s.payroll < s.floor
      ? `<div class="ts-text warn">UNDER THE MINIMUM SPEND (${money(s.floor)}) BY ${money(s.floor - s.payroll)}.</div>`
      : `<div class="ts-text">MINIMUM SPEND ${money(s.floor)}. NEXT SEASON: ${money(s.nextCommitted)} ALREADY COMMITTED (CAP ${money(s.nextCap)}).</div>`;
  const rows = v.rows
    .map(
      (r) =>
        `<tr data-id="${r.id}" class="ts-caprow"><td class="l name">${esc(r.name)}</td><td class="l"><span class="ts-pos pos-${r.pos}">${r.practice ? 'PS' : r.pos}</span></td><td>${r.age}</td><td>${money(r.capHit)}</td><td>${r.yearsLeft}</td><td>${r.dead ? money(r.dead) : '-'}</td><td>${gradeTag(r.grade)}</td></tr>`,
    )
    .join('');
  const dead = v.dead.length
    ? `<div class="ts-section"><div class="ts-h">DEAD MONEY THIS SEASON</div><table class="ts-stable">${v.dead
        .map((d) => `<tr class="dim"><td class="l">${esc(d.name)}</td><td>${money(d.amount)}</td></tr>`)
        .join('')}</table></div>`
    : '';
  const chosen = v.expiring.filter((r) => r.selectable && picked.has(r.id));
  const total = chosen.reduce((a, r) => a + (r.ask?.perYear ?? 0), 0);
  const left = s.nextCap - s.nextCommitted - total;
  const anySelectable = canSign && v.expiring.some((r) => r.selectable);
  const expiring = v.expiring.length
    ? `<div class="ts-section"><div class="ts-h">EXPIRING CONTRACTS (RE-SIGN OR THEY LEAVE AT SEASON END)</div><table class="ts-stable ts-captable">
        <tr>${anySelectable ? '<th></th>' : ''}<th class="l">NAME</th><th class="l">POS</th><th class="l">STATUS</th><th>ASKS</th><th>VALUE</th></tr>
        ${v.expiring
          .map(
            (r) =>
              `<tr data-id="${r.id}" class="ts-caprow">${anySelectable ? `<td>${r.selectable ? `<button type="button" class="ts-pick${picked.has(r.id) ? ' on' : ''}" data-pick="${r.id}" aria-label="Select">${picked.has(r.id) ? 'X' : ''}</button>` : ''}</td>` : ''}<td class="l name">${esc(r.name)}</td><td class="l"><span class="ts-pos pos-${r.pos}">${r.pos}</span></td><td class="l">${esc(r.status)}</td><td>${r.ask ? `${money(r.ask.perYear)} X${r.ask.years}` : '-'}</td><td>${gradeTag(r.grade)}</td></tr>`,
          )
          .join('')}</table>
        ${
          anySelectable
            ? `<div class="ts-signbar"><button type="button" class="ts-pickall" data-act="pickall">${chosen.length === v.expiring.filter((r) => r.selectable).length ? 'CLEAR' : 'SELECT ALL'}</button>
               <button type="button" class="ts-signasks" data-act="signasks" ${chosen.length && left >= 0 ? '' : 'disabled'}>SIGN ${chosen.length || ''} AT THEIR ASKING PRICE</button>
               <span class="ts-text ${left < 0 ? 'warn' : ''}">${chosen.length ? `${money(total)} A SEASON · SPACE IN SEASON ${s.year + 1} AFTER: ${money(left)}` : 'PICK PLAYERS TO SIGN AT WHAT THEY ASK.'}</span></div>`
            : ''
        }
        ${note ? `<div class="ts-text good">${esc(note)}</div>` : ''}
      </div>`
    : '';
  return `
    ${expiring}
    <div class="ts-capboxes">
      ${box('CAP', money(s.cap))}${box('PAYROLL', money(s.payroll))}${box('DEAD MONEY', money(s.dead))}${box('SPACE', money(s.space), s.space < 0 ? 'bad' : 'good')}
    </div>
    ${floor}
    <div class="ts-section"><div class="ts-h">CONTRACTS (TAP ONE)</div>
      <table class="ts-stable ts-captable"><tr><th class="l">NAME</th><th class="l">POS</th><th>AGE</th><th>CAP HIT</th><th>YRS</th><th>DEAD IF CUT</th><th>VALUE</th></tr>${rows}</table>
    </div>
    ${dead}
    ${v.picks.length ? `<div class="ts-section"><div class="ts-h">DRAFT PICKS (${v.picks.length})</div>${v.picks.map((p) => `<div class="ts-text">${esc(p)}</div>`).join('')}<div class="ts-text">THE DRAFT ARRIVES IN STAGE 7: PICKS CAN BE TRADED NOW.</div></div>` : ''}`;
}

/** 6a: the CONTRACT tab: each season left, what releasing him would do, and the RELEASE button. */
function contractHtml(c: ContractView | null, confirm: boolean, tagConfirm = false): string {
  if (!c) return '<div class="ts-section"><div class="ts-text">NO CONTRACT: A FREE AGENT.</div></div>';
  const rows = c.rows
    .map((r) => `<tr><td class="l">SEASON ${r.year}</td><td>${money(r.salary)}</td><td>${money(r.bonus)}</td><td>${money(r.capHit)}</td><td>${r.guaranteed ? money(r.guaranteed) : '-'}</td></tr>`)
    .join('');
  const saved = c.saved >= 0 ? `SAVES ${money(c.saved)}` : `COSTS ${money(-c.saved)} MORE`;
  let release = '';
  if (c.release) {
    release = c.release.ok
      ? `<button type="button" class="ts-release${confirm ? ' confirm' : ''}" data-act="release">${confirm ? 'TAP AGAIN TO RELEASE' : 'RELEASE'}</button>`
      : `<div class="ts-text">CAN NOT RELEASE: ${esc(c.release.reason)}.</div>`;
  }
  return `
    <div class="ts-section">
      <div class="ts-h">CONTRACT</div>
      ${c.grade ? `<div class="ts-text">ASSISTANT GM: <span class="ts-grade g-${c.grade.grade}">${GRADE_WORDS[c.grade.grade]}</span>. HE&#39;S WORTH ABOUT ${money(c.grade.worth)} A SEASON OVER WHAT&#39;S LEFT OF IT.</div>` : ''}
      <div class="ts-text">${c.years}-SEASON DEAL ${c.signed >= 1 ? `STARTING IN SEASON ${c.signed}` : `SIGNED BEFORE SEASON 1`}. ${c.yearsLeft} SEASON${c.yearsLeft === 1 ? '' : 'S'} LEFT (THROUGH SEASON ${c.through}).</div>
      <div class="ts-text">STILL TO COME ${money(c.remaining)}, OF IT GUARANTEED ${money(c.guaranteedLeft)}. MARKET VALUE ABOUT ${money(c.market)} A SEASON.</div>
      <table class="ts-stable"><tr><th class="l">SEASON</th><th>SALARY</th><th>BONUS</th><th>CAP HIT</th><th>GUAR.</th></tr>${rows}</table>
    </div>
    <div class="ts-section">
      <div class="ts-h">AGENT</div>
      <div class="ts-text">${esc(c.agent.toUpperCase())} (${c.agentStyle}). CARES MOST ABOUT: ${c.priority}.</div>
      ${c.ask ? `<div class="ts-text">IN HIS LAST SEASON. TO STAY HE WOULD ASK ABOUT ${money(c.ask.perYear)} A SEASON FOR ${c.ask.years} SEASON${c.ask.years === 1 ? '' : 'S'}, ${Math.round(c.ask.guarantee * 100)}% GUARANTEED.</div>` : ''}
      ${
        c.extension
          ? c.extension.tag
            ? `<div class="ts-text good">FRANCHISE TAG: ${money(c.extension.perYear)} FOR SEASON ${c.extension.start}, ALL GUARANTEED.</div>`
            : `<div class="ts-text good">NEW DEAL AGREED: ${c.extension.years} SEASON${c.extension.years === 1 ? '' : 'S'} FROM SEASON ${c.extension.start}, ${money(c.extension.perYear)} A SEASON${c.extension.incentive ? ` + ${money(c.extension.incentive)} INCENTIVE` : ''}.</div>`
          : ''
      }
      ${c.demand ? '<div class="ts-text warn">AFTER HIS BIG SEASON HE WANTS A NEW DEAL. A NEW DEAL REPLACES THE REST OF HIS CURRENT ONE.</div>' : ''}
      ${c.status && !c.extension ? `<div class="ts-text">TALKS: ${esc(c.status)}.</div>` : ''}
      ${c.negotiable ? '<button type="button" class="ts-negotiate" data-act="negotiate">NEGOTIATE &gt;</button>' : ''}
      ${
        c.tag
          ? c.tag.ok
            ? `<button type="button" class="ts-tag${tagConfirm ? ' confirm' : ''}" data-act="tag">${tagConfirm ? `TAP AGAIN: TAG FOR ${money(c.tag.price)}` : `FRANCHISE TAG (${money(c.tag.price)}, 1 SEASON)`}</button>`
            : `<div class="ts-text">FRANCHISE TAG (${money(c.tag.price)}): ${esc(c.tag.reason)}.</div>`
          : ''
      }
    </div>
    ${blockHtml(c)}
    ${moveHtml(c)}
    <div class="ts-section">
      <div class="ts-h">IF RELEASED NOW</div>
      <div class="ts-text">DEAD MONEY ${money(c.dead)} ON THIS SEASON&#39;S CAP. THIS SEASON IT ${saved}.</div>
      ${release}
    </div>`;
}

/** 6d-3a: the trade block switch (your active players). */
function blockHtml(c: ContractView): string {
  if (c.block === null) return '';
  const note = c.block
    ? 'HE IS ON THE TRADE BLOCK. TEAMS THAT WANT HIM MAY SEND OFFERS TO YOUR INBOX AFTER EACH WEEK (WHILE TRADING IS OPEN).'
    : 'PUT HIM ON THE TRADE BLOCK AND TEAMS THAT WANT HIM MAY SEND OFFERS TO YOUR INBOX AFTER EACH WEEK (WHILE TRADING IS OPEN).';
  return `<div class="ts-section"><div class="ts-h">TRADE BLOCK</div><div class="ts-text">${note}</div>
    <button type="button" class="ts-negotiate" data-act="block">${c.block ? 'TAKE OFF THE TRADE BLOCK' : 'PUT ON THE TRADE BLOCK'}</button></div>`;
}

/** 6c-3a: PROMOTE (practice squad -> active) / MOVE TO PRACTICE (active -> practice squad). */
function moveHtml(c: ContractView): string {
  const one = (check: ContractView['promote'], act: string, label: string, note: string) =>
    !check ? '' : check.ok ? `<div class="ts-text">${note}</div><button type="button" class="ts-negotiate" data-act="${act}">${label}</button>` : `<div class="ts-text">${label}: ${esc(check.reason)}.</div>`;
  const html =
    one(c.promote, 'promote', 'PROMOTE TO THE ACTIVE ROSTER', 'HE MOVES UP TO THE ACTIVE ROSTER ON THE ACTIVE MINIMUM SALARY FOR THE SEASONS HE HAS LEFT.') +
    one(c.demote, 'demote', 'MOVE TO PRACTICE SQUAD', 'HE MOVES DOWN TO THE PRACTICE SQUAD ON THE PRACTICE SALARY FOR THE SEASONS HE HAS LEFT.');
  return html ? `<div class="ts-section"><div class="ts-h">ROSTER MOVE</div>${html}</div>` : '';
}

/** 8a-2: his rating at the end of each season he played, then now (a small line graph). */
export function historyHtml(p: Player): string {
  const now = currentAbility(p);
  const pts: { label: string; r: number }[] = [...(p.history ?? [])].sort((a, b) => a[0] - b[0]).slice(-11).map(([y, r]) => ({ label: `S${y}`, r }));
  pts.push({ label: 'NOW', r: now });
  const head = '<div class="ts-h">RATING HISTORY</div>';
  if (pts.length < 2) return `<div class="ts-section">${head}<div class="ts-text">NOW ${now.toFixed(1)}. A POINT IS ADDED AT THE END OF EVERY SEASON HE PLAYS.</div></div>`;
  const W = 300;
  const H = 96;
  const left = 22;
  const right = 10;
  const top = 8;
  const bottom = 18;
  const rs = pts.map((x) => x.r);
  const lo = Math.max(1, Math.floor(Math.min(...rs) - 1));
  const hi = Math.min(20, Math.ceil(Math.max(...rs) + 1));
  const xAt = (i: number) => left + ((W - left - right) * i) / (pts.length - 1);
  const yAt = (r: number) => top + ((H - top - bottom) * (hi - r)) / Math.max(1, hi - lo);
  const line = pts.map((x, i) => `${xAt(i).toFixed(1)},${yAt(x.r).toFixed(1)}`).join(' ');
  const dots = pts
    .map((x, i) => `<rect x="${(xAt(i) - 3).toFixed(1)}" y="${(yAt(x.r) - 3).toFixed(1)}" width="6" height="6" class="${i === pts.length - 1 ? 'now' : ''}"><title>${x.label}: ${x.r.toFixed(1)}</title></rect>`)
    .join('');
  const labels = pts.map((x, i) => `<text x="${xAt(i).toFixed(1)}" y="${H - 4}" text-anchor="middle">${x.label}</text>`).join('');
  const grid = [lo, Math.round((lo + hi) / 2), hi].map((v) => `<line x1="${left}" x2="${W - right}" y1="${yAt(v).toFixed(1)}" y2="${yAt(v).toFixed(1)}"/><text x="${left - 4}" y="${(yAt(v) + 3).toFixed(1)}" text-anchor="end">${v}</text>`).join('');
  const last = pts[pts.length - 2].r;
  const d = now - last;
  const change = `${pts[pts.length - 2].label} ${last.toFixed(1)} · NOW ${now.toFixed(1)} (<span class="${d > 0.05 ? 'up' : d < -0.05 ? 'down' : ''}">${d >= 0 ? '+' : ''}${d.toFixed(1)}</span>)`;
  return `<div class="ts-section">${head}<div class="ts-text ts-histline">${change}</div>
    <svg class="ts-hist" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rating history"><g class="grid">${grid}</g><polyline points="${line}"/>${dots}<g class="lab">${labels}</g></svg></div>`;
}

function profileHtml(r: RosterRow, tab: Tab, backLabel: string, stats?: PlayerStatsInfo, contract?: { view: ContractView | null; confirm: boolean; tagConfirm?: boolean }): string {
  const p = r.player;
  const ca = currentAbility(p);
  const persona = playerPersonality(p);
  const keys = keyAttributes(p.position);
  const traits = p.traits.length ? p.traits.map((t) => `<li>${esc(TRAITS[t].label)}</li>`).join('') : '<li class="ts-none">None</li>';
  const others = otherPositions(p);
  const also = others.length
    ? others.map((o) => `<li><span class="ts-pos pos-${o.pos}">${o.pos}</span> ${o.level.toUpperCase()}</li>`).join('')
    : `<li class="ts-none">Only ${POSITION_NAMES[p.position].toLowerCase()}</li>`;
  const overview = `
    <div class="ts-section">
      <div class="ts-h">PERSONALITY</div>
      <div class="ts-persona">${esc(persona.toUpperCase())}</div>
      <div class="ts-text">${esc(PERSONALITY_TEXT[persona])}</div>
    </div>
    <div class="ts-cols">
      <div class="ts-section"><div class="ts-h">TRAITS</div><ul class="ts-list">${traits}</ul></div>
      <div class="ts-section"><div class="ts-h">CAN ALSO PLAY</div><ul class="ts-list">${also}</ul></div>
    </div>
    <div class="ts-section">
      <div class="ts-h">BEST RATINGS FOR A ${p.position}</div>
      ${keys
        .slice(0, 5)
        .map((k) => attrRow(p, k, true))
        .join('')}
    </div>`;
  const group = (title: string, list: readonly AttributeKey[]) => {
    const rest = list.filter((k) => !keys.includes(k));
    return rest.length ? `<div class="ts-section"><div class="ts-h">${title}</div>${rest.map((k) => attrRow(p, k, false)).join('')}</div>` : '';
  };
  const ratings = `
    ${historyHtml(p)}
    <div class="ts-section">
      <div class="ts-h">KEY FOR A ${p.position}</div>
      ${keys.map((k) => attrRow(p, k, true)).join('')}
    </div>
    <div class="ts-sub-h">OTHER RATINGS</div>
    <div class="ts-cols three">
      ${group('TECHNICAL', TECHNICAL)}${group('MENTAL', MENTAL)}${group('PHYSICAL', PHYSICAL)}
    </div>`;
  return `
    <div class="ts-profile">
      <button class="ts-link" type="button" data-act="list">&lt; ${backLabel}</button>
      <div class="ts-phead">
        <div class="ts-pinfo">
          <div class="ts-pname">${esc(fullName(p).toUpperCase())}</div>
          <div class="ts-pmeta"><span class="ts-pos pos-${p.position}">${r.slot}</span> ${esc(POSITION_NAMES[p.position].toUpperCase())} · AGE ${p.age}</div>
          <div class="ts-plevel">${starsHtml(stars(ca))}<span>${ratingWords(ca).toUpperCase()}</span></div>
          <div class="ts-pot">POTENTIAL: ${potentialText(p).toUpperCase()} <span>(ROUGH GUESS, NO SCOUTS YET)</span></div>
          ${p.drafted ? `<div class="ts-pot">DRAFTED: ROUND ${p.drafted.round}, PICK ${p.drafted.pick} · SEASON ${p.drafted.year} <span>(${esc(collegeText(p.college).school.toUpperCase())})</span></div>` : p.college !== undefined ? `<div class="ts-pot">UNDRAFTED <span>(${esc(collegeText(p.college).school.toUpperCase())})</span></div>` : ''}
        </div>
      </div>
      <div class="ts-tabs" role="tablist">
        <button type="button" role="tab" data-tab="overview" class="${tab === 'overview' ? 'on' : ''}">OVERVIEW</button>
        <button type="button" role="tab" data-tab="ratings" class="${tab === 'ratings' ? 'on' : ''}">RATINGS</button>
        ${stats ? `<button type="button" role="tab" data-tab="stats" class="${tab === 'stats' ? 'on' : ''}">STATS</button>` : ''}
        ${contract ? `<button type="button" role="tab" data-tab="contract" class="${tab === 'contract' ? 'on' : ''}">CONTRACT</button>` : ''}
      </div>
      <div class="ts-tabbody">${tab === 'contract' && contract ? contractHtml(contract.view, contract.confirm, contract.tagConfirm) : tab === 'stats' && stats ? statsHtml(p, stats) : tab === 'ratings' ? ratings : overview}</div>
    </div>`;
}

export function openTeamScreen(o: TeamScreenOptions) {
  closeTeamScreen();
  let view: View = o.startView && o.finance ? o.startView : 'roster';
  // The roster as it stands (redrawn after a depth chart move).
  let roster = o.roster;
  let filter: Filter = 'all';
  let tab: Tab = o.startTab ?? 'overview';
  let player: RosterRow | null = null;
  /** 6a: RELEASE was tapped once (the next tap releases). */
  let confirm = false;
  /** 6b: expiring players picked for SIGN AT THEIR ASKING PRICE, and the line after signing. */
  const picked = new Set<number>();
  let signNote: string | null = null;
  /** 6b-3: FRANCHISE TAG was tapped once. */
  let tagConfirm = false;
  let keepScroll = false;
  const findRow = (id: number) => roster.find((r) => r.player.id === id) ?? o.practice.find((r) => r.player.id === id) ?? null;
  if (o.startPlayerId !== undefined) {
    player = o.roster.find((r) => r.player.id === o.startPlayerId) ?? null;
    if (!player) {
      player = o.practice.find((r) => r.player.id === o.startPlayerId) ?? null;
      if (player) view = 'practice';
    }
  }

  const el = document.createElement('div');
  el.id = 'team-screen';
  el.innerHTML = `
    <div class="ts-wrap" role="dialog" aria-label="Team">
      <nav class="ts-rail">
        <div class="ts-team">${teamLogoHtml(o.team.abbr, o.team.color, 44)}<span>${esc(o.team.abbr)}</span>${o.team.plan ? `<small class="ts-plan">${esc(o.team.plan)}</small>` : ''}</div>
        <button type="button" class="ts-nav" data-view="roster">ROSTER</button>
        <button type="button" class="ts-nav" data-view="practice">PRACTICE</button>
        ${o.finance ? '<button type="button" class="ts-nav" data-view="cap">CAP</button>' : ''}
        ${o.depth ? '<button type="button" class="ts-nav" data-view="depth">DEPTH CHART</button>' : ''}
        <button type="button" class="ts-back" data-act="close">&lt; BACK</button>
      </nav>
      <main class="ts-main"></main>
    </div>`;
  const main = el.querySelector<HTMLElement>('.ts-main')!;

  const rows = () => (view === 'practice' ? o.practice : roster);
  const render = () => {
    el.querySelectorAll<HTMLButtonElement>('.ts-nav').forEach((b) => b.classList.toggle('on', b.dataset.view === view && !player));
    if (player) {
      const backLabel = o.startPlayerId !== undefined ? 'BACK' : view === 'roster' ? 'ROSTER' : view === 'cap' ? 'CAP' : view === 'depth' ? 'DEPTH CHART' : 'PRACTICE SQUAD';
      const contract = o.finance ? { view: o.finance.contract(player.player.id), confirm, tagConfirm } : undefined;
      const top = main.scrollTop;
      main.innerHTML =
        profileHtml(player, tab, backLabel, o.statsFor?.(player.player.id), contract) +
        (o.onTradeFor && o.roster.some((r) => r.player.id === player!.player.id) ? '<div class="ts-section"><button type="button" class="ts-negotiate" data-act="tradefor">TRADE FOR HIM &gt;</button></div>' : '');
      main.scrollTop = confirm || tagConfirm || keepScroll ? top : 0;
      keepScroll = false;
      return;
    }
    if (view === 'cap' && o.finance) {
      const cap = o.finance.cap();
      const top = main.scrollTop;
      main.innerHTML = `<div class="ts-head"><div class="ts-title">SALARY CAP · ${esc(o.team.abbr)} · SEASON ${cap.sheet.year}</div></div>${capHtml(cap, picked, signNote, !!o.finance.onSignAsks)}`;
      main.scrollTop = top;
      return;
    }
    if (view === 'depth' && o.depth) {
      const top = main.scrollTop;
      main.innerHTML = `<div class="ts-head"><div class="ts-title">DEPTH CHART · ${esc(o.team.abbr)}</div></div>
        <div class="ts-note">STARTERS ARE ABOVE EACH BENCH LINE. UP / DN CHANGES WHO PLAYS, IN YOUR GAMES AND THE SIMS. NEW PLAYERS JOIN THE BOTTOM OF A POSITION YOU'VE ORDERED.</div>
        ${depthHtml(roster, o.depth.manual)}`;
      main.scrollTop = keepScroll ? top : 0;
      keepScroll = false;
      return;
    }
    const list = rows().filter((r) => view !== 'roster' || filter === 'all' || unitOf(r.position) === filter);
    const chip = (f: Filter, label: string) => `<button type="button" class="ts-chip${filter === f ? ' on' : ''}" data-filter="${f}">${label}</button>`;
    const title =
      view === 'roster'
        ? `${esc(o.team.city.toUpperCase())} ${esc(o.team.nickname.toUpperCase())} · ${roster.length} PLAYERS`
        : `PRACTICE SQUAD · ${o.practice.length} PLAYERS`;
    main.innerHTML = `
      <div class="ts-head">
        <div class="ts-title">${title}</div>
        ${view === 'roster' ? `<div class="ts-chips">${chip('all', 'ALL')}${chip('offense', 'OFF')}${chip('defense', 'DEF')}${chip('special', 'K/P')}</div>` : '<div class="ts-note">Young players learning the game. Not on the game-day roster.</div>'}
      </div>
      <div class="ts-cards">${list.map(cardHtml).join('')}</div>`;
  };
  const back = () => {
    confirm = false;
    tagConfirm = false;
    if (player && o.startPlayerId === undefined) {
      player = null;
      render();
    } else {
      closeTeamScreen();
      o.onClose();
    }
  };

  el.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const nav = t.closest<HTMLElement>('[data-view]');
    if (nav) {
      view = nav.dataset.view as View;
      player = null;
      render();
      main.scrollTop = 0;
      return;
    }
    const mv = t.closest<HTMLElement>('[data-move]');
    if (mv && o.depth) {
      o.depth.onMove(Number(mv.dataset.id), mv.dataset.pos as Position, Number(mv.dataset.move) as -1 | 1);
      roster = o.depth.rows();
      keepScroll = true;
      render();
      return;
    }
    const rs = t.closest<HTMLElement>('[data-reset]');
    if (rs && o.depth) {
      o.depth.onReset(rs.dataset.reset as Position);
      roster = o.depth.rows();
      keepScroll = true;
      render();
      return;
    }
    const f = t.closest<HTMLElement>('[data-filter]');
    if (f) {
      filter = f.dataset.filter as Filter;
      render();
      return;
    }
    const tb = t.closest<HTMLElement>('[data-tab]');
    if (tb) {
      tab = tb.dataset.tab as Tab;
      confirm = false;
      render();
      return;
    }
    const pick = t.closest<HTMLElement>('[data-pick]');
    if (pick) {
      const id = Number(pick.dataset.pick);
      if (picked.has(id)) picked.delete(id);
      else picked.add(id);
      signNote = null;
      render();
      return;
    }
    const capAct = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (capAct === 'pickall' && o.finance) {
      const ids = o.finance.cap().expiring.filter((r) => r.selectable).map((r) => r.id);
      const all = ids.every((id) => picked.has(id));
      picked.clear();
      if (!all) ids.forEach((id) => picked.add(id));
      render();
      return;
    }
    if (capAct === 'signasks' && o.finance?.onSignAsks) {
      signNote = o.finance.onSignAsks([...picked]);
      picked.clear();
      render();
      return;
    }
    const capRow = t.closest<HTMLElement>('.ts-caprow');
    if (capRow) {
      player = findRow(Number(capRow.dataset.id));
      tab = 'contract';
      confirm = false;
      render();
      return;
    }
    const card = t.closest<HTMLElement>('.ts-card');
    if (card) {
      player = rows().find((r) => r.player.id === Number(card.dataset.id)) ?? null;
      tab = 'overview';
      render();
      return;
    }
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'tag' && player && o.finance?.onTag) {
      if (!tagConfirm) {
        tagConfirm = true;
        render();
        return;
      }
      tagConfirm = false;
      keepScroll = true;
      o.finance.onTag(player.player.id);
      render();
      return;
    }
    if (act === 'block' && player && o.finance?.onBlock) {
      keepScroll = true;
      o.finance.onBlock(player.player.id);
      render();
      return;
    }
    if (act === 'tradefor' && player && o.onTradeFor) {
      const id = player.player.id;
      closeTeamScreen();
      o.onTradeFor(id);
      return;
    }
    if ((act === 'promote' || act === 'demote') && player && o.finance?.onMove) {
      const id = player.player.id;
      closeTeamScreen();
      o.finance.onMove(id, act);
      return;
    }
    if (act === 'negotiate' && player && o.finance?.onNegotiate) {
      o.finance.onNegotiate(player.player.id);
      return;
    }
    if (act === 'release' && player && o.finance) {
      if (!confirm) {
        confirm = true;
        render();
        return;
      }
      const id = player.player.id;
      closeTeamScreen();
      o.finance.onRelease(id);
      return;
    }
    if (act === 'list') back();
    if (act === 'close') {
      player = null;
      back();
    }
  });
  // Taps never reach the play calling screen or the field underneath.
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  // Esc = back. No key reaches the game while this is open (capture phase, runs first).
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return; // ⚙ panel
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && (e.key === 'Escape' || e.key === 'Backspace')) {
      e.preventDefault();
      back();
    }
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  document.body.appendChild(el);
  render();
  refresh = () => {
    const top = main.scrollTop;
    render();
    main.scrollTop = top;
  };
  close = () => {
    refresh = null;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    el.remove();
    close = null;
  };
}
