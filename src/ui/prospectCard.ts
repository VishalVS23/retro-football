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
        <div class="pc-h">KEY FOR A ${esc(d.pos)}</div>
        ${d.key.map((a) => row(a, true)).join('')}
        ${d.other.map((g) => `<div class="pc-h">${esc(g.title)}</div>${g.rows.map((a) => row(a, false)).join('')}`).join('')}
        <div class="pc-h">PERSONALITY</div>
        <div class="pc-note">UNKNOWN. INTERVIEWS BEFORE THE DRAFT GIVE HINTS.</div>
        <div class="pc-h">POTENTIAL</div>
        <div class="pc-note">UNKNOWN. YOUR SCOUTS' REPORTS WILL GUESS AT IT.</div>
      </div>
    </div>`;
  const done = () => {
    closeProspectCard();
    d.onClose();
  };
  el.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-act="close"]')) done();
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
