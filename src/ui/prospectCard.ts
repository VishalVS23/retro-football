/**
 * PROSPECT card (Stage 7a): one draft prospect as your scouts see him. Every rating is a range (the
 * lit part of the bar), never the true number, until he's fully scouted. Opens on top of the
 * season screen; BACK (or Esc) closes it. Look only: the scene works out the numbers.
 */
import '@fontsource/press-start-2p/latin-400.css';
import './prospectCard.css';
import { band } from '../players/display';

export interface ProspectAttr {
  label: string;
  lo: number;
  hi: number;
}

export interface ProspectCardData {
  name: string;
  pos: string;
  posName: string;
  age: number;
  school: string;
  conference: string;
  region: string;
  /** e.g. "SEASON 2 DRAFT". */
  draft: string;
  /** Board rank (1 = first) and the round it projects to. */
  rank: number;
  round: string;
  stars: { stars: number; lo: number; hi: number };
  rating: { lo: number; hi: number };
  knowledge: number;
  knowledgeWords: string;
  key: ProspectAttr[];
  other: { title: string; rows: ProspectAttr[] }[];
  /** 7b: the focus list (on it, why he can't be added) and the button. */
  focus: { on: boolean; problem: string | null; onToggle: () => void };
  /** 7c: combine / pro day numbers (null = not held yet). */
  combine: { where: string; drills: { label: string; value: string }[] } | null;
  /** 7c: the interview: done (what it showed), open (a button), or closed until the combine. */
  interview:
    | { state: 'done'; personality: string; text: string; concerns: string[] }
    | { state: 'open'; left: number; onInterview: () => void }
    | { state: 'closed' };
  /** 7b: points a week he gets from your assignments. */
  weekly: number;
  /** 7b: the scout report (null = not scouted enough yet). */
  report: { grade: string; strengths: string[]; weaknesses: string[]; role: string; comparable: string | null; potential: string | null } | null;
  onClose: () => void;
}

let close: (() => void) | null = null;

export function closeProspectCard() {
  close?.();
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const starText = (n: number) => '*'.repeat(n) + '-'.repeat(5 - n);

/** A 20-block bar with the range lit; the colour is the band of the range's middle. */
function rangeBar(lo: number, hi: number): string {
  let s = '';
  for (let i = 1; i <= 20; i++) s += `<i${i >= lo && i <= hi ? ' class="on"' : ''}></i>`;
  return `<span class="pc-bar b-${band((lo + hi) / 2)}">${s}</span>`;
}

const row = (a: ProspectAttr, big: boolean) =>
  `<div class="pc-row${big ? ' big' : ''}"><span class="pc-name">${esc(a.label)}</span>${rangeBar(a.lo, a.hi)}<span class="pc-val">${a.lo === a.hi ? a.lo : `${a.lo}-${a.hi}`}</span></div>`;

/** 7b: the scout report, or what it takes to get one; the potential guess. */
function reportHtml(d: ProspectCardData): string {
  const r = d.report;
  if (!r)
    return `<div class="pc-h">SCOUT REPORT</div><div class="pc-note">NOT YET: SCOUT HIM TO 40% FOR A REPORT (STRENGTHS, WEAKNESSES, A PLAYER HE COMPARES TO, A GRADE).</div>
      <div class="pc-h">POTENTIAL</div><div class="pc-note">UNKNOWN: YOUR SCOUTS GUESS AT IT ONCE HE'S 70% SCOUTED.</div>`;
  return `
    <div class="pc-h">SCOUT REPORT</div>
    <div class="pc-report">
      <div class="pc-grade g-${esc(r.grade)}">${esc(r.grade)}</div>
      <div>
        <div class="pc-line"><span>LOOKS LIKE</span> ${esc(r.role)} RIGHT NOW</div>
        <div class="pc-line"><span>STRENGTHS</span> ${r.strengths.map(esc).join(', ')}</div>
        <div class="pc-line"><span>WEAKNESSES</span> ${r.weaknesses.map(esc).join(', ')}</div>
        ${r.comparable ? `<div class="pc-line"><span>PLAYS LIKE</span> ${esc(r.comparable)}</div>` : ''}
      </div>
    </div>
    <div class="pc-h">POTENTIAL</div>
    <div class="pc-note">${r.potential ? `YOUR SCOUTS' GUESS: ${esc(r.potential)}. A GUESS CAN BE WRONG; PLAYERS START TO DEVELOP IN A LATER UPDATE.` : "UNKNOWN: YOUR SCOUTS GUESS AT IT ONCE HE'S 70% SCOUTED."}</div>`;
}

/** 7c: personality from an interview, the INTERVIEW button, or when interviews open. */
function interviewHtml(d: ProspectCardData): string {
  const i = d.interview;
  const head = '<div class="pc-h">PERSONALITY</div>';
  if (i.state === 'closed') return `${head}<div class="pc-note">UNKNOWN. YOU CAN INTERVIEW ${10} PROSPECTS AT THE COMBINE, RIGHT AFTER THE SEASON.</div>`;
  if (i.state === 'open')
    return `${head}<div class="pc-note">UNKNOWN UNTIL YOU INTERVIEW HIM. INTERVIEWS LEFT THIS CLASS: ${i.left}.</div>
      <div class="pc-btns"><button type="button" class="pc-focus" data-act="interview"${i.left ? '' : ' disabled'}>INTERVIEW HIM</button></div>`;
  return `${head}
    <div class="pc-report"><div>
      <div class="pc-line"><span>INTERVIEW:</span> ${esc(i.personality)}</div>
      <div class="pc-line">${esc(i.text.toUpperCase())}</div>
      <div class="pc-line ${i.concerns.length ? 'pc-warn' : 'pc-ok'}">${i.concerns.length ? `CHARACTER CONCERNS: ${i.concerns.map(esc).join(', ')}` : 'NO CHARACTER CONCERNS'}</div>
    </div></div>`;
}

/** 7c: the combine / pro day numbers. */
function combineHtml(d: ProspectCardData): string {
  const c = d.combine;
  if (!c) return '<div class="pc-h">COMBINE</div><div class="pc-note">THE COMBINE IS RIGHT AFTER THE SEASON: ITS DRILLS PIN DOWN SPEED, ACCELERATION, STRENGTH, JUMPING AND AGILITY.</div>';
  return `<div class="pc-h">COMBINE · ${esc(c.where)}</div>
    <div class="pc-facts">${c.drills.map((x) => `<div><span>${esc(x.label)}</span><b>${esc(x.value)}</b></div>`).join('')}</div>`;
}

export function openProspectCard(d: ProspectCardData) {
  closeProspectCard();
  const el = document.createElement('div');
  el.id = 'prospect-card';
  const starsLine = d.stars.lo === d.stars.hi ? `${d.stars.lo} STARS` : `COULD BE ${d.stars.lo}-${d.stars.hi} STARS`;
  el.innerHTML = `
    <div class="pc-wrap" role="dialog" aria-label="Draft prospect">
      <div class="pc-top">
        <button type="button" class="pc-back" data-act="close">&lt; BACK</button>
        <div class="pc-title">DRAFT PROSPECT · ${esc(d.draft)}</div>
      </div>
      <div class="pc-body">
        <div class="pc-head">
          <span class="pc-pos">${esc(d.pos)}</span>
          <div>
            <div class="pc-player">${esc(d.name.toUpperCase())}</div>
            <div class="pc-sub">${esc(d.posName.toUpperCase())} · AGE ${d.age}</div>
            <div class="pc-sub">${esc(d.school.toUpperCase())} · ${esc(d.conference.toUpperCase())} (${esc(d.region.toUpperCase())})</div>
          </div>
        </div>
        <div class="pc-facts">
          <div><span>BOARD</span><b>#${d.rank}</b></div>
          <div><span>PROJECTED</span><b>${esc(d.round)}</b></div>
          <div><span>ESTIMATE</span><b class="pc-stars">${starText(d.stars.stars)}</b></div>
          <div><span>RATING</span><b>${d.rating.lo.toFixed(1)}-${d.rating.hi.toFixed(1)}</b></div>
        </div>
        <div class="pc-note">SCOUTED: ${Math.round(d.knowledge)}% · ${esc(d.knowledgeWords)}. ${esc(starsLine)}. THE LIT PART OF EACH BAR IS WHERE HIS TRUE RATING IS; SCOUTING HIM NARROWS IT.</div>
        <div class="pc-note">${d.weekly > 0 ? `YOUR SCOUTS GIVE HIM ${d.weekly.toFixed(1)} POINTS A WEEK.` : 'NONE OF YOUR SCOUTING ASSIGNMENTS COVER HIM.'}${d.focus.problem ? ` ${esc(d.focus.problem)}.` : ''}</div>
        <div class="pc-btns"><button type="button" class="pc-focus${d.focus.on ? ' on' : ''}" data-act="focus"${!d.focus.on && d.focus.problem ? ' disabled' : ''}>${d.focus.on ? 'REMOVE FROM FOCUS LIST' : 'ADD TO FOCUS LIST'}</button></div>
        ${reportHtml(d)}
        ${interviewHtml(d)}
        ${combineHtml(d)}
        <div class="pc-h">KEY FOR A ${esc(d.pos)}</div>
        ${d.key.map((a) => row(a, true)).join('')}
        ${d.other.map((g) => `<div class="pc-h">${esc(g.title)}</div>${g.rows.map((a) => row(a, false)).join('')}`).join('')}
      </div>
    </div>`;
  const done = () => {
    closeProspectCard();
    d.onClose();
  };
  el.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-act="close"]')) done();
    const f = t.closest<HTMLButtonElement>('[data-act="focus"]');
    if (f && !f.disabled) d.focus.onToggle();
    const iv = t.closest<HTMLButtonElement>('[data-act="interview"]');
    if (iv && !iv.disabled && d.interview.state === 'open') d.interview.onInterview();
  });
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && (e.key === 'Escape' || e.key === 'Backspace')) {
      e.preventDefault();
      done();
    }
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  document.body.appendChild(el);
  close = () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    el.remove();
    close = null;
  };
}
