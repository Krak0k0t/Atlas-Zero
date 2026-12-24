import { createFullscreenButton } from './fullscreenControl';

export interface LetterModalCallbacks {
  onReadAcknowledged: () => void;
  onClose: () => void;
}

/**
 * Dedicated aged-parchment modal for Captain Adrian Vale's Letter (Task 4 — Scene 3).
 * Styled in historical expedition parchment, crimson wax seal, sepia ink, and antique brass.
 */
export class LetterModal {
  private readonly backdrop: HTMLDivElement;
  private readonly actionBtn: HTMLButtonElement;
  private readonly callbacks: LetterModalCallbacks;
  private openState = false;

  constructor(container: HTMLElement, callbacks: LetterModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = document.createElement('div');
    this.backdrop.id = 'letter-modal-backdrop';
    this.backdrop.className = 'modal-backdrop hidden';
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.handleFinish();
    });

    const frame = document.createElement('div');
    frame.className = 'rpg-modal letter-modal';
    frame.setAttribute('role', 'dialog');
    frame.setAttribute('aria-modal', 'true');
    frame.setAttribute('aria-label', 'Письмо капитана Эдриана Вейла');

    const topControls = document.createElement('div');
    topControls.className = 'letter-top-controls';
    const fsBtn = createFullscreenButton('modal');
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close-btn';
    closeBtn.textContent = '×';
    closeBtn.title = 'Закрыть (Esc)';
    closeBtn.addEventListener('click', () => this.handleFinish());
    topControls.append(fsBtn, closeBtn);

    const parchment = document.createElement('article');
    parchment.className = 'parchment-sheet';
    parchment.innerHTML = `
      <div class="parchment-header">
        <div class="parchment-kicker">Запечатанное послание · Каюта «Меридиана»</div>
        <h2 class="parchment-title">Письмо Эдриана Вейла</h2>
        <div class="parchment-ornament"><span>✦</span></div>
      </div>
      <div class="parchment-body">
        <p>«Если ты читаешь это письмо, значит, меня больше нет на борту.</p>
        <p>Корабль, команда и архив теперь твои. Но есть одна вещь, которую я не успел тебе объяснить.</p>
        <p class="parchment-emphasis">Не доверяй первой карте.</p>
        <p class="parchment-emphasis">И никогда не позволяй им узнать, что ты уже был в Илиаре.»</p>
      </div>
      <div class="parchment-footer-sign">
        <div class="wax-seal" aria-hidden="true"><span>A·V</span></div>
        <div class="parchment-signature">
          <div class="signature-name">Эдриан Вейл</div>
          <div class="signature-sub">Капитан экспедиционного брига «Меридиан»</div>
        </div>
      </div>
    `;

    const actions = document.createElement('div');
    actions.className = 'letter-actions';

    this.actionBtn = document.createElement('button');
    this.actionBtn.id = 'letter-confirm-btn';
    this.actionBtn.type = 'button';
    this.actionBtn.className = 'rpg-btn rpg-btn-primary';
    this.actionBtn.textContent = 'Сохранить письмо и изучить Атлас';
    this.actionBtn.addEventListener('click', () => this.handleFinish());

    actions.appendChild(this.actionBtn);
    frame.append(topControls, parchment, actions);
    this.backdrop.appendChild(frame);
    container.appendChild(this.backdrop);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(alreadyRead: boolean): void {
    this.openState = true;
    this.actionBtn.textContent = alreadyRead
      ? 'Вернуться на палубу'
      : 'Сохранить письмо и изучить Атлас';
    this.backdrop.classList.remove('hidden');
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.classList.add('hidden');
  }

  private handleFinish(): void {
    this.callbacks.onReadAcknowledged();
    this.callbacks.onClose();
  }
}
