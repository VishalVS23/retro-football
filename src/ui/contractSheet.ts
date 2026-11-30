/**
 * The contract sheet (Stage 6b-2): a paper contract on a clipboard. Salary per season, seasons,
 * guaranteed share, the role you promise and a milestone incentive; SEND OFFER. In the re-sign
 * window he answers at once (a SIGNED stamp when he accepts); in the season the offer is sent and
 * he answers after the next week, in the inbox. Look only: the caller judges offers.
 */
import '@fontsource/press-start-2p/latin-400.css';
import './contractSheet.css';
import { money } from '../finance/contracts';
import type { Ask } from '../finance/agents';
import { GRADE_WORDS, moneyStep, ROLE_IDS, ROLE_NAMES, TERMS, type Grade, type RoleId, type SheetOffer } from '../finance/negotiation';

export type SheetResult =
  | { kind: 'accept'; message: string }
  | { kind: 'counter' | 'reject'; message: string; ask: Ask }
  | { kind: 'walk' | 'pending' | 'blocked'; message: string };

export interface ContractSheetOptions {
  name: string;
  pos: string;
  age: number;
  agent: string;
  agentStyle: string;
  priority: string;
  /** The season the deal would start in. */
  start: number;
  ask: Ask;
  range: [number, number];
  /** The role he expects (the sheet starts on it). */
  expected: RoleId;
  milestone: string;
  /** He answers at once (the re-sign window) or after the next week (in the season). */
  instant: boolean;
  /** His last answer, and whether he still talks / has an offer waiting. */
  status: string | null;
  walked: boolean;
  pending: boolean;
  /** Next season's cap and what's already committed (without him). */
  nextCap: number;
  nextCommitted: number;
  /** 6b: the assistant GM's view of the offer as it stands. */
  advise: (offer: SheetOffer) => { grade: Grade; worth: number; warnings: string[] };
  onSend: (offer: SheetOffer) => SheetResult;
  onClose: () => void;
  /** 6c-2 (free agency): the send button's text, an offer already out (the sheet starts on it), and taking it back. */
  sendLabel?: string;
  current?: SheetOffer;
  onWithdraw?: () => string;
  /** 6c-2: the title (default PLAYER CONTRACT). */
  title?: string;
  /** 6c-3c: the deal's length can't change (in-season signings: 1 season). */
  fixedYears?: number;
  /** 6c-3c: a second way to sign (SIGN TO PRACTICE SQUAD). */
  extra?: { label: string; onClick: () => SheetResult };
  /** 6c-3c: the line under the title about what he wants (default: HE WANTS range, seasons, guarantee). */
  wantsLine?: string;
}

let close: (() => void) | null = null;
export function closeContractSheet() {
  close?.();
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function openContractSheet(o: ContractSheetOptions) {
  closeContractSheet();
  let ask = o.ask;
  let range = o.range;
  const offer: SheetOffer = o.current ? { ...o.current } : {
    years: o.fixedYears ?? Math.min(5, Math.max(1, ask.years)),
    perYear: Math.round(ask.perYear / moneyStep(ask.perYear)) * moneyStep(ask.perYear),
    guarantee: Math.round(ask.guarantee * 20) / 20,
    role: o.expected,
    incentive: 0,
  };
  let message = o.status;
  let tone: 'good' | 'bad' | 'note' = 'note';
  let done = o.walked || o.pending;
  let withdrawn = !o.current;
  let signed = false;

  const el = document.createElement('div');
  el.id = 'contract-sheet';
  const render = () => {
    const space = o.nextCap - o.nextCommitted - offer.perYear;
    const adv = o.advise(offer);
    const btn = (attr: string, label: string, on: boolean) => `<button type="button" class="cs-opt${on ? ' on' : ''}" ${attr}>${label}</button>`;
    el.innerHTML = `
      <div class="cs-board" role="dialog" aria-label="Contract">
        <div class="cs-clip"></div>
        <div class="cs-paper">
          <div class="cs-title">${o.title ?? 'PLAYER CONTRACT'} · FROM SEASON ${o.start}</div>
          <div class="cs-who"><b>${esc(o.name.toUpperCase())}</b> · ${o.pos} · AGE ${o.age}</div>
          <div class="cs-line">AGENT: ${esc(o.agent.toUpperCase())} (${o.agentStyle}) · CARES MOST ABOUT ${o.priority}</div>
          <div class="cs-line">${o.wantsLine ? esc(o.wantsLine) : `HE WANTS: ${money(range[0])} - ${money(range[1])} A SEASON, ${ask.years} SEASON${ask.years === 1 ? '' : 'S'}, ~${Math.round(ask.guarantee * 100)}% GUARANTEED`}</div>
          <div class="cs-grid">
            <span class="cs-label">SALARY</span>
            <span class="cs-step"><button type="button" class="cs-pm" data-money="-1">-</button><b>${money(offer.perYear)}</b><button type="button" class="cs-pm" data-money="1">+</button> A SEASON</span>
            <span class="cs-label">SEASONS</span>
            <span class="cs-opts">${(o.fixedYears ? [o.fixedYears] : [1, 2, 3, 4, 5]).map((y) => btn(`data-years="${y}"`, `${y} YR`, offer.years === y)).join('')}${o.fixedYears ? '<span class="cs-small">IN-SEASON DEALS RUN TO THE END OF THIS SEASON</span>' : ''}</span>
            <span class="cs-label">GUARANTEED</span>
            <span class="cs-step"><button type="button" class="cs-pm" data-g="-1">-</button><b>${Math.round(offer.guarantee * 100)}%</b><button type="button" class="cs-pm" data-g="1">+</button> ${money(Math.round(offer.perYear * offer.years * offer.guarantee))}</span>
            <span class="cs-label">ROLE</span>
            <span class="cs-opts">${ROLE_IDS.map((r) => btn(`data-role="${r}"`, ROLE_NAMES[r], offer.role === r)).join('')}</span>
            <span class="cs-label">INCENTIVE</span>
            <span class="cs-opts">${TERMS.incentiveAmounts.map((a) => btn(`data-inc="${a}"`, a ? money(a) : 'NONE', offer.incentive === a)).join('')}<span class="cs-small">FOR ${o.milestone} IN A SEASON</span></span>
          </div>
          <div class="cs-line">TOTAL ${money(offer.perYear * offer.years)} OVER ${offer.years} SEASON${offer.years === 1 ? '' : 'S'} · CAP SPACE IN SEASON ${o.start} AFTER: <span class="${space < 0 ? 'cs-bad' : 'cs-good'}">${money(space)}</span></div>
          <div class="cs-gm"><span class="cs-grade g-${adv.grade}">${GRADE_WORDS[adv.grade]}</span> ASSISTANT GM: HE&#39;S WORTH ABOUT ${money(adv.worth)} A SEASON OVER THIS DEAL.${adv.warnings.map((w) => ` ${esc(w)}.`).join('')}</div>
          ${message ? `<div class="cs-msg ${tone}">${esc(message)}</div>` : ''}
          <div class="cs-btns">
            <button type="button" class="cs-send" data-act="send" ${done ? 'disabled' : ''}>${o.sendLabel ?? (o.instant ? 'SEND OFFER' : 'SEND OFFER (ANSWER AFTER THIS WEEK)')}</button>
            ${o.onWithdraw && !withdrawn ? '<button type="button" class="cs-close" data-act="withdraw">WITHDRAW</button>' : ''}
            ${o.extra ? `<button type="button" class="cs-extra" data-act="extra" ${done ? 'disabled' : ''}>${esc(o.extra.label)}</button>` : ''}
            <button type="button" class="cs-close" data-act="close">CLOSE</button>
          </div>
          ${signed ? `<div class="cs-stamp">SIGNED</div>` : ''}
        </div>
      </div>`;
  };
  el.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.dataset.act === 'close') {
      closeContractSheet();
      o.onClose();
      return;
    }
    if (t.dataset.act === 'withdraw' && o.onWithdraw) {
      message = o.onWithdraw();
      tone = 'note';
      withdrawn = true;
      render();
      return;
    }
    if (done && t.dataset.act !== 'close') return;
    if (t.dataset.act === 'extra' && o.extra) {
      const r = o.extra.onClick();
      message = r.message;
      tone = r.kind === 'accept' ? 'good' : 'bad';
      if (r.kind === 'accept') {
        signed = true;
        done = true;
      }
      render();
      return;
    }
    if (t.dataset.money) {
      const step = moneyStep(offer.perYear + (t.dataset.money === '-1' ? -1 : 0));
      offer.perYear = Math.max(step, offer.perYear + Number(t.dataset.money) * step);
    }
    if (t.dataset.g) offer.guarantee = Math.min(1, Math.max(0, Math.round((offer.guarantee + Number(t.dataset.g) * 0.05) * 20) / 20));
    if (t.dataset.years) offer.years = Number(t.dataset.years);
    if (t.dataset.role) offer.role = t.dataset.role as RoleId;
    if (t.dataset.inc) offer.incentive = Number(t.dataset.inc);
    if (t.dataset.act === 'send') {
      const r = o.onSend({ ...offer });
      message = r.message;
      tone = r.kind === 'accept' || r.kind === 'pending' ? 'good' : r.kind === 'counter' ? 'note' : 'bad';
      if (r.kind === 'counter' || r.kind === 'reject') {
        ask = r.ask;
        range = [Math.round((ask.perYear * 0.94) / 100) * 100, Math.round((ask.perYear * 1.04) / 100) * 100];
      }
      if (r.kind === 'accept') signed = true;
      // 6c-2: a free agency bid can be changed until he decides.
      if (r.kind === 'pending' && o.onWithdraw) withdrawn = false;
      else if (r.kind === 'accept' || r.kind === 'walk' || r.kind === 'pending') done = true;
    }
    render();
  });
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && e.key === 'Escape') {
      e.preventDefault();
      closeContractSheet();
      o.onClose();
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
