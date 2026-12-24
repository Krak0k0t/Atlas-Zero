import type { DialogueViewState } from '../core/types';
import { createFullscreenButton } from './fullscreenControl';

export interface DialogueModalCallbacks {
  onSelectOption: (optionId: string) => void;
  onClose: () => void;
}

/**
 * In-world historical RPG dialogue window integrated with the existing DOM UI.
 * Matches the dark-oak, antique-brass, and parchment aesthetic of ATLAS ZERO.
 */
export class DialogueModal {
  private readonly backdrop: HTMLDivElement;
  private readonly emblemEl: HTMLDivElement;
  private readonly nameEl: HTMLDivElement;
  private readonly roleEl: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly noteEl: HTMLDivElement;
  private readonly optionsEl: HTMLDivElement;
  private readonly callbacks: DialogueModalCallbacks;
  private openState = false;

  constructor(container: HTMLElement, callbacks: DialogueModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = document.createElement('div');
    this.backdrop.id = 'dialogue-modal-backdrop';
    this.backdrop.className = 'modal-backdrop dialogue-backdrop hidden';
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.callbacks.onClose();
    });

    const modal = document.createElement('div');
    modal.className = 'rpg-modal dialogue-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Диалог');

    const header = document.createElement('div');
    header.className = 'modal-header dialogue-header';

    const speakerWrap = document.createElement('div');
    speakerWrap.className = 'dialogue-speaker-wrap';

    this.emblemEl = document.createElement('div');
    this.emblemEl.className = 'dialogue-emblem';
    this.emblemEl.setAttribute('aria-hidden', 'true');

    const meta = document.createElement('div');
    this.nameEl = document.createElement('div');
    this.nameEl.className = 'modal-title dialogue-name';
    this.roleEl = document.createElement('div');
    this.roleEl.className = 'modal-subtitle dialogue-role';
    meta.append(this.nameEl, this.roleEl);
    speakerWrap.append(this.emblemEl, meta);

    const headerActions = document.createElement('div');
    headerActions.className = 'modal-header-actions';
    const fsBtn = createFullscreenButton('modal');
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close-btn';
    closeBtn.textContent = '×';
    closeBtn.title = 'Завершить разговор (Esc)';
    closeBtn.addEventListener('click', () => this.callbacks.onClose());
    headerActions.append(fsBtn, closeBtn);

    header.append(speakerWrap, headerActions);

    const content = document.createElement('div');
    content.className = 'modal-body dialogue-body';

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'dialogue-paragraphs';

    this.noteEl = document.createElement('div');
    this.noteEl.className = 'dialogue-note hidden';

    this.optionsEl = document.createElement('div');
    this.optionsEl.className = 'dialogue-options';

    content.append(this.bodyEl, this.noteEl, this.optionsEl);

    const footer = document.createElement('div');
    footer.className = 'modal-footer dialogue-footer';
    const hint = document.createElement('span');
    hint.className = 'dialogue-key-hint';
    hint.textContent = 'Клавиши 1–4 — выбор реплики · Esc — завершить разговор';
    const endBtn = document.createElement('button');
    endBtn.type = 'button';
    endBtn.className = 'rpg-btn rpg-btn-secondary';
    endBtn.textContent = 'Завершить разговор';
    endBtn.addEventListener('click', () => this.callbacks.onClose());
    footer.append(hint, endBtn);

    modal.append(header, content, footer);
    this.backdrop.appendChild(modal);
    container.appendChild(this.backdrop);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public render(state: DialogueViewState | null): void {
    if (!state) {
      this.openState = false;
      this.backdrop.classList.add('hidden');
      return;
    }

    this.openState = true;
    this.backdrop.classList.remove('hidden');

    const initials = state.npcName
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('');
    this.emblemEl.textContent = initials || '✦';
    this.emblemEl.style.borderColor = state.accentColor;
    this.emblemEl.style.color = state.accentColor;

    this.nameEl.textContent = state.npcName;
    this.roleEl.textContent = state.npcRole;

    this.bodyEl.innerHTML = state.paragraphs.map((p) => `<p>${p}</p>`).join('');

    if (state.note) {
      this.noteEl.textContent = state.note;
      this.noteEl.classList.remove('hidden');
    } else {
      this.noteEl.classList.add('hidden');
    }

    this.optionsEl.innerHTML = '';
    state.options.forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `dialogue-option-btn${opt.visited ? ' visited' : ''}`;
      btn.dataset.optionId = opt.id;
      btn.innerHTML = `<span class="dialogue-opt-num">${idx + 1}</span><span class="dialogue-opt-text">${opt.label}</span>`;
      btn.addEventListener('click', () => this.callbacks.onSelectOption(opt.id));
      this.optionsEl.appendChild(btn);
    });
  }
}
