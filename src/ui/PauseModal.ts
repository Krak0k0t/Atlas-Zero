import { createFullscreenButton } from './fullscreenControl';

export interface PauseModalActions {
  onResume: () => void;
  onSaveGame: () => void;
  onOpenJournal: () => void;
  onOpenSettings: () => void;
  onToggleCamera: () => void;
  onResetPosition: () => void;
  onResetProgress: () => void;
}

export class PauseModal {
  private readonly backdrop: HTMLDivElement;
  private readonly subtitleEl: HTMLDivElement;
  private openState = false;

  constructor(container: HTMLElement, actions: PauseModalActions) {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop hidden';

    const modal = document.createElement('div');
    modal.className = 'rpg-modal narrow';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Пауза');

    const header = document.createElement('div');
    header.className = 'modal-header';
    const titleWrap = document.createElement('div');
    titleWrap.innerHTML = `<div class="modal-title">ATLAS ZERO</div>`;
    this.subtitleEl = document.createElement('div');
    this.subtitleEl.className = 'modal-subtitle';
    this.subtitleEl.textContent = 'Пауза · Палуба экспедиционного судна «Меридиан»';
    titleWrap.appendChild(this.subtitleEl);

    const headerActions = document.createElement('div');
    headerActions.className = 'modal-header-actions';
    headerActions.appendChild(createFullscreenButton('modal'));
    header.append(titleWrap, headerActions);

    const body = document.createElement('div');
    body.className = 'modal-body';

    const stack = document.createElement('div');
    stack.className = 'pause-stack';

    const addButton = (label: string, primary: boolean, onClick: () => void) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `rpg-btn ${primary ? 'rpg-btn-primary' : 'rpg-btn-secondary'}`;
      btn.textContent = label;
      btn.addEventListener('click', onClick);
      stack.appendChild(btn);
    };

    addButton('Продолжить экспедицию', true, actions.onResume);
    addButton('Сохранить игру', false, actions.onSaveGame);
    addButton('Журнал экспедиции (J)', false, actions.onOpenJournal);
    addButton('Настройки графики и управления', false, actions.onOpenSettings);
    stack.appendChild(createFullscreenButton('pause'));
    addButton('Переключить вид камеры (3-е / 1-е лицо)', false, actions.onToggleCamera);
    addButton('Вернуться в исходную точку локации', false, actions.onResetPosition);
    addButton('Начать последовательность заново (сброс сохранения)', false, actions.onResetProgress);

    body.appendChild(stack);
    modal.append(header, body);
    this.backdrop.appendChild(modal);
    container.appendChild(this.backdrop);
  }

  public setLocationSubtitle(zoneLabel: string): void {
    this.subtitleEl.textContent = `Пауза · ${zoneLabel}`;
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(): void {
    this.openState = true;
    this.backdrop.classList.remove('hidden');
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.classList.add('hidden');
  }
}
