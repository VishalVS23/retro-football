/**
 * The TRADE screen (Stage 6d-2): pick a team, put players and picks on both sides (YOU GIVE / YOU GET),
 * see how their GM sees it (fairness meter, words only) and whether it's allowed, ENQUIRE (their GM
 * fills in what he'd want from you) or PROPOSE (answered at once: a deal, a counter, or no with a reason).
 * Look only: the game scene judges and makes the trades through the callbacks.
 */
import '@fontsource/press-start-2p/latin-400.css';
import './tradeScreen.css';
import { teamLogoHtml } from './teamLogo';

export interface TradeTeamInfo {
  id: number;
  abbr: string;
  name: string;
  color: string;
  record: string;
  plan: string;
}

/** One player or pick that can go in a trade. `id` = 'p<player id>' or 'k<pick id>'. */
export interface TradeItem {
  id: string;
  label: string;
  sub: string;
  starter?: boolean;
  /** 6d-3a: on your trade block. */
  block?: boolean;
  /** A few season stats (players). */
  stats?: string;
}

export interface TradeDraft {
  team: number;
  give: string[];
  get: string[];
}

export interface TradeLook {
  /** Fairness meter: words, class key, bar fill (0..1). */
  meter: { words: string; key: string; fill: number } | null;
  /** Why it isn't allowed (null = allowed). */
  problem: string | null;
  /** Cap room and roster lines. */
  lines: string[];
}

export type TradeReply =
  | { kind: 'accept'; message: string }
  | { kind: 'counter'; message: string; add: string[] }
  | { kind: 'reject'; message: string };

export interface TradeScreenOptions {
  teams: TradeTeamInfo[];
  userTeamId: number;
  /** A note under the title (when the window closes). */
  note: string;
  /** 6d-3a: your trade block, as a line on the team list (null = empty). */
  block?: string | null;
  start?: { team: number; get?: string[]; give?: string[] };
  /** A player's profile (tap his row); the scene reopens the trade screen with this draft afterwards. */
  onPlayer?: (playerId: number, draft: TradeDraft) => void;
  assets: (team: number) => { players: TradeItem[]; picks: TradeItem[] };
  look: (d: TradeDraft) => TradeLook;
  onEnquire: (d: TradeDraft) => { give: string[] } | { message: string };
  onPropose: (d: TradeDraft) => TradeReply;
  onClose: () => void;
}

let close: (() => void) | null = null;
export function closeTradeScreen() {
  close?.();
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function openTradeScreen(o: TradeScreenOptions) {
  closeTradeScreen();
  let team: number | null = o.start?.team ?? null;
  let give: string[] = o.start?.give ?? [];
  let get: string[] = o.start?.get ?? [];
  let picker: 'give' | 'get' | null = null;
  let message: { text: string; tone: 'good' | 'bad' | 'note' } | null = null;
  let counter: string[] | null = null;
  let stamp = false;
  const me = o.userTeamId;
  const info = (id: number) => o.teams.find((t) => t.id === id)!;
  const logo = (id: number, size: number) => teamLogoHtml(info(id).abbr, info(id).color, size);

  const el = document.createElement('div');
  el.id = 'trade-screen';
  const itemsOf = (side: 'give' | 'get') => {
    const a = o.assets(side === 'give' ? me : team!);
    return [...a.players, ...a.picks];
  };
  const findItem = (side: 'give' | 'get', id: string) => itemsOf(side).find((x) => x.id === id);
  /**
   * One row: the player / pick (a player's opens his profile; a pick's does the same as the box) and,
   * on the right, the box that adds (+) / takes out (X) / shows he's in (IN).
   */
  const itemRow = (x: TradeItem, box: string, act: string, on: boolean) => {
    const player = x.id[0] === 'p' && !!o.onPlayer;
    const body = `<span class="tr-ilabel">${esc(x.label)}${x.starter ? ' <b>STARTER</b>' : ''}${x.block ? ' <i class="tr-block">BLOCK</i>' : ''}</span><span class="tr-isub">${esc(x.sub)}</span>${x.stats ? `<span class="tr-istats">${esc(x.stats)}</span>` : ''}`;
    return `<div class="tr-item${on ? ' on' : ''}">
      <button type="button" class="tr-ibody" ${player ? `data-info="${x.id.slice(1)}"` : act}>${body}${player ? '<span class="tr-more">PROFILE &gt;</span>' : ''}</button>
      <button type="button" class="tr-x" ${act}>${box}</button></div>`;
  };

  const teamList = () => `
    <div class="tr-head"><div class="tr-title">TRADES · PICK A TEAM</div><button type="button" class="tr-btn red" data-act="close">&lt; BACK</button></div>
    <div class="tr-note">${esc(o.note)}</div>
    <div class="tr-note">${o.block ? `YOUR TRADE BLOCK: ${esc(o.block)}` : "YOUR TRADE BLOCK IS EMPTY (PUT PLAYERS ON IT FROM THEIR CONTRACT TAB: TEAMS MAY SEND OFFERS)."}</div>
    <div class="tr-teams">${o.teams
      .filter((t) => t.id !== me)
      .map(
        (t) => `<button type="button" class="tr-team" data-team="${t.id}">${logo(t.id, 22)}<span class="tr-tabbr">${esc(t.abbr)}</span>
          <span class="tr-tsub">${esc(t.record)}<br>${esc(t.plan)}</span></button>`,
      )
      .join('')}</div>`;

  const column = (side: 'give' | 'get') => {
    const ids = side === 'give' ? give : get;
    const rows = ids
      .map((id) => findItem(side, id))
      .filter((x): x is TradeItem => !!x)
      .map((x) => itemRow(x, 'X', `data-remove="${side}:${x.id}"`, true))
      .join('');
    const who = side === 'give' ? 'YOU GIVE' : `YOU GET (${esc(info(team!).abbr)})`;
    return `<div class="tr-col"><div class="tr-h">${who}</div>${rows || '<div class="tr-empty">NOTHING YET</div>'}
      <button type="button" class="tr-add" data-pick="${side}">+ ADD</button></div>`;
  };

  const pickerView = () => {
    const side = picker!;
    const chosen = new Set(side === 'give' ? give : get);
    const a = o.assets(side === 'give' ? me : team!);
    const row = (x: TradeItem) => itemRow(x, chosen.has(x.id) ? 'IN' : '+', `data-toggle="${x.id}"`, chosen.has(x.id));
    return `
      <div class="tr-head"><div class="tr-title">${side === 'give' ? 'ADD FROM YOUR TEAM' : `ADD FROM ${esc(info(team!).abbr)}`}</div><button type="button" class="tr-btn go" data-act="donepick">DONE</button></div>
      <div class="tr-h">PLAYERS</div><div class="tr-list">${a.players.map(row).join('') || '<div class="tr-empty">NONE</div>'}</div>
      <div class="tr-h">DRAFT PICKS</div><div class="tr-list">${a.picks.map(row).join('') || '<div class="tr-empty">NONE</div>'}</div>`;
  };

  const tradeView = () => {
    const t = info(team!);
    const look = o.look({ team: team!, give, get });
    const meter = look.meter
      ? `<div class="tr-meter"><span class="tr-mlabel">${esc(t.abbr)}'S GM:</span><span class="tr-bar"><i class="m-${look.meter.key}" style="width:${Math.round(look.meter.fill * 100)}%"></i></span><b class="m-${look.meter.key}">${esc(look.meter.words)}</b></div>`
      : '';
    return `
      <div class="tr-head">
        <div class="tr-title">${logo(team!, 18)} TRADE WITH ${esc(t.abbr)} · ${esc(t.plan)}</div>
        <button type="button" class="tr-btn" data-act="teams">CHANGE TEAM</button>
        <button type="button" class="tr-btn red" data-act="close">&lt; BACK</button>
      </div>
      <div class="tr-cols">${column('give')}${column('get')}</div>
      ${meter}
      ${look.problem ? `<div class="tr-msg bad">${esc(look.problem)}</div>` : ''}
      ${look.lines.map((l) => `<div class="tr-note">${esc(l)}</div>`).join('')}
      ${message ? `<div class="tr-msg ${message.tone}">${esc(message.text)}</div>` : ''}
      <div class="tr-btns">
        ${counter ? '<button type="button" class="tr-btn go" data-act="counter">ACCEPT COUNTER</button>' : ''}
        <button type="button" class="tr-btn go" data-act="propose" ${look.problem ? 'disabled' : ''}>PROPOSE</button>
        <button type="button" class="tr-btn" data-act="enquire">ENQUIRE</button>
        <button type="button" class="tr-btn red" data-act="clear">CLEAR</button>
      </div>
      ${stamp ? '<div class="tr-stamp">TRADE COMPLETE</div>' : ''}`;
  };

  el.innerHTML = '<div class="tr-wrap" role="dialog" aria-label="Trades"><main class="tr-main"></main></div>';
  const main = el.querySelector<HTMLElement>('.tr-main')!;
  const render = (keep = false) => {
    const top = main.scrollTop;
    main.innerHTML = team === null ? teamList() : picker ? pickerView() : tradeView();
    main.scrollTop = keep ? top : 0;
  };
  const changed = () => {
    message = null;
    counter = null;
    stamp = false;
  };

  el.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const inf = t.closest<HTMLElement>('[data-info]');
    if (inf && o.onPlayer && team !== null) {
      const d = { team, give, get };
      closeTradeScreen();
      o.onPlayer(Number(inf.dataset.info), d);
      return;
    }
    const tm = t.closest<HTMLElement>('[data-team]');
    if (tm) {
      team = Number(tm.dataset.team);
      give = [];
      get = [];
      changed();
      render();
      return;
    }
    const pk = t.closest<HTMLElement>('[data-pick]');
    if (pk) {
      picker = pk.dataset.pick as 'give' | 'get';
      render();
      return;
    }
    const tg = t.closest<HTMLElement>('[data-toggle]');
    if (tg && picker) {
      const id = tg.dataset.toggle!;
      const list = picker === 'give' ? give : get;
      const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      if (picker === 'give') give = next;
      else get = next;
      changed();
      render(true);
      return;
    }
    const rm = t.closest<HTMLElement>('[data-remove]');
    if (rm) {
      const [side, id] = [rm.dataset.remove!.slice(0, rm.dataset.remove!.indexOf(':')), rm.dataset.remove!.slice(rm.dataset.remove!.indexOf(':') + 1)];
      if (side === 'give') give = give.filter((x) => x !== id);
      else get = get.filter((x) => x !== id);
      changed();
      render(true);
      return;
    }
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'close') {
      closeTradeScreen();
      o.onClose();
      return;
    }
    if (act === 'teams') {
      team = null;
      changed();
      render();
      return;
    }
    if (act === 'donepick') {
      picker = null;
      render();
      return;
    }
    if (act === 'clear') {
      give = [];
      get = [];
      changed();
      render();
      return;
    }
    if (act === 'enquire' && team !== null) {
      const r = o.onEnquire({ team, give, get });
      changed();
      if ('give' in r) {
        give = r.give;
        message = { text: `${info(team).abbr}'S GM: "THAT'S WHAT IT WOULD TAKE." EDIT IT OR PROPOSE.`, tone: 'note' };
      } else message = { text: r.message, tone: 'bad' };
      render(true);
      return;
    }
    if ((act === 'propose' || act === 'counter') && team !== null) {
      if (act === 'counter' && counter) {
        for (const id of counter) if (!give.includes(id)) give = [...give, id];
      }
      const r = o.onPropose({ team, give, get });
      counter = null;
      if (r.kind === 'accept') {
        message = { text: r.message, tone: 'good' };
        stamp = true;
        give = [];
        get = [];
      } else if (r.kind === 'counter') {
        message = { text: r.message, tone: 'note' };
        counter = r.add;
      } else message = { text: r.message, tone: 'bad' };
      render(true);
    }
  });
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && e.key === 'Escape') {
      e.preventDefault();
      if (picker) {
        picker = null;
        render();
      } else {
        closeTradeScreen();
        o.onClose();
      }
    }
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  document.body.appendChild(el);
  render();
  close = () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    el.remove();
    close = null;
  };
}
