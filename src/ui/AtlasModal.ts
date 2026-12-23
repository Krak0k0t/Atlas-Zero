export interface AtlasModalCallbacks {
  onIliarRevealed: () => void;
  onOwnerRecordRevealed: () => void;
  onOpenJournal: () => void;
  onClose: () => void;
}

export interface AtlasOpenPayload {
  iliarRevealed: boolean;
  ownerRecordRevealed: boolean;
  letterRead: boolean;
}

/**
 * Interactive historic cartographic folio for "Атлас Нуля" (Task 4 — Scene 4).
 * Displays an antique maritime map of Eydor with an anomalous "Илиар" marker,
 * checks geographic registries, autonomously inscribes the vanished city entry,
 * and after a brief dramatic pause reveals the personal archive line about the Atlas owner.
 */
export class AtlasModal {
  private readonly backdrop: HTMLDivElement;
  private readonly iliarPinBtn: HTMLButtonElement;
  private readonly inspectBtn: HTMLButtonElement;
  private readonly ledgerEl: HTMLDivElement;
  private readonly iliarContourGroup: SVGGElement;
  private readonly statusTagEl: HTMLSpanElement;
  private readonly callbacks: AtlasModalCallbacks;

  private openState = false;
  private iliarRevealed = false;
  private ownerRevealed = false;
  private revealTimerId: number | null = null;

  constructor(container: HTMLElement, callbacks: AtlasModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = document.createElement('div');
    this.backdrop.id = 'atlas-modal-backdrop';
    this.backdrop.className = 'modal-backdrop hidden';
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.handleClose();
    });

    const modal = document.createElement('div');
    modal.className = 'rpg-modal atlas-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Атлас Нуля');

    // Header
    const header = document.createElement('div');
    header.className = 'modal-header atlas-header';
    header.innerHTML = `
      <div>
        <div class="modal-title">АТЛАС НУЛЯ</div>
        <div class="modal-subtitle">Самопишущий картографический фолиант · Нулевой Меридиан Эйдора</div>
      </div>
    `;
    this.statusTagEl = document.createElement('span');
    this.statusTagEl.className = 'atlas-status-pill';
    this.statusTagEl.textContent = 'Аномалия на карте';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close-btn';
    closeBtn.textContent = '×';
    closeBtn.title = 'Закрыть (Esc)';
    closeBtn.addEventListener('click', () => this.handleClose());

    const headerRight = document.createElement('div');
    headerRight.className = 'atlas-header-right';
    headerRight.append(this.statusTagEl, closeBtn);
    header.appendChild(headerRight);

    // Two-page open folio body
    const folio = document.createElement('div');
    folio.className = 'atlas-folio';

    // --- LEFT PAGE: Antique Interactive Map of Eydor & Anomaly "Илиар" ---
    const mapPage = document.createElement('div');
    mapPage.className = 'atlas-page atlas-map-page';
    mapPage.innerHTML = `
      <div class="atlas-page-label">Лист IV · Восточный бассейн Морвена</div>
      <div class="atlas-map-stage">
        <svg class="atlas-svg" viewBox="0 0 540 360" xmlns="http://www.w3.org/2000/svg" aria-label="Карта Эйдора">
          <defs>
            <radialGradient id="parchGrad" cx="50%" cy="48%" r="65%">
              <stop offset="0%" stop-color="#f3e6c8" />
              <stop offset="72%" stop-color="#dcc394" />
              <stop offset="100%" stop-color="#b89862" />
            </radialGradient>
            <filter id="inkGlow" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <rect x="0" y="0" width="540" height="360" fill="url(#parchGrad)" />
          <!-- Cartographic border & coordinate grid -->
          <rect x="12" y="12" width="516" height="336" fill="none" stroke="#5c3e20" stroke-width="2" />
          <rect x="18" y="18" width="504" height="324" fill="none" stroke="#7d5830" stroke-width="0.9" stroke-dasharray="4 3" />
          <g stroke="rgba(105,72,36,0.22)" stroke-width="0.8">
            <line x1="135" y1="18" x2="135" y2="342" />
            <line x1="270" y1="18" x2="270" y2="342" />
            <line x1="405" y1="18" x2="405" y2="342" />
            <line x1="18" y1="110" x2="522" y2="110" />
            <line x1="18" y1="200" x2="522" y2="200" />
            <line x1="18" y1="290" x2="522" y2="290" />
          </g>
          <!-- Rhumb lines from ancient compass rose -->
          <g transform="translate(88,284)" stroke="rgba(116,78,36,0.34)" stroke-width="0.9">
            <circle cx="0" cy="0" r="28" fill="none" />
            <circle cx="0" cy="0" r="21" fill="none" stroke-dasharray="2 2" />
            <line x1="-34" y1="0" x2="34" y2="0" />
            <line x1="0" y1="-34" x2="0" y2="34" />
            <line x1="-22" y1="-22" x2="22" y2="22" />
            <line x1="-22" y1="22" x2="22" y2="-22" />
            <polygon points="0,-30 5,-6 0,-11 -5,-6" fill="#7c281c" stroke="none" />
            <text x="0" y="-35" text-anchor="middle" fill="#4f3216" font-size="10" font-family="Georgia, serif">С</text>
          </g>
          <!-- Known coastline: Western Morven & Caldera Bay -->
          <path d="M 18 195 C 58 175, 92 146, 128 138 C 160 130, 186 154, 214 148 C 238 143, 250 108, 224 88 C 194 66, 144 62, 114 44 L 18 44 Z"
                fill="rgba(148,114,68,0.34)" stroke="#5c3d1e" stroke-width="1.8" />
          <path d="M 18 185 C 54 167, 88 139, 124 132" fill="none" stroke="rgba(92,61,30,0.4)" stroke-width="1" stroke-dasharray="3 3" />
          <!-- Known landmarks -->
          <circle cx="158" cy="134" r="4" fill="#5c3d1e" />
          <text x="166" y="130" fill="#3e2610" font-size="11" font-weight="bold" font-family="Georgia, serif">Кальдера</text>
          <circle cx="102" cy="158" r="3" fill="#6b4825" />
          <text x="58" y="175" fill="#4c3117" font-size="9.5" font-family="Georgia, serif">Западный маяк</text>
          <text x="64" y="96" fill="#5c3d1e" font-size="12" letter-spacing="3" font-family="Georgia, serif">МОРВЕН</text>
          <!-- Meridian Ship current anchorage -->
          <circle cx="192" cy="176" r="4.5" fill="#b8842c" stroke="#3e2610" stroke-width="1.2" />
          <text x="199" y="180" fill="#4c3117" font-size="9.5" font-style="italic" font-family="Georgia, serif">«Меридиан» (рейд)</text>
          <!-- Anomalous dotted course line drifting east into uncharted ocean -->
          <path d="M 196 176 Q 290 198, 378 164" fill="none" stroke="#a63626" stroke-width="1.6" stroke-dasharray="5 4" />
          <!-- Uncharted sea label -->
          <text x="275" y="274" fill="rgba(92,61,30,0.45)" font-size="11" font-style="italic" letter-spacing="2" font-family="Georgia, serif">НЕИЗВЕДАННЫЕ ВОДЫ</text>
          <!-- Phantom self-inscribing silhouette of vanished city ILIAR -->
          <g id="atlas-iliar-contour" class="atlas-iliar-contour" filter="url(#inkGlow)">
            <path d="M 352 174 C 344 138, 374 114, 412 122 C 446 130, 456 168, 426 192 C 394 214, 360 202, 352 174 Z"
                  fill="rgba(196,136,46,0.28)" stroke="#9a2f1e" stroke-width="2" stroke-dasharray="4 2" />
            <circle cx="394" cy="158" r="24" fill="none" stroke="#c88c28" stroke-width="1.2" />
            <circle cx="394" cy="158" r="38" fill="none" stroke="rgba(182,118,32,0.55)" stroke-width="0.9" stroke-dasharray="3 3" />
            <text x="394" y="216" text-anchor="middle" fill="#7c2016" font-size="13" font-weight="bold" letter-spacing="2.5" font-family="Georgia, serif">ИЛИАР</text>
            <text x="394" y="230" text-anchor="middle" fill="#6b4118" font-size="9" font-style="italic" font-family="Georgia, serif">00°00′ · Аномалия Переписывания</text>
          </g>
        </svg>
        <button type="button" id="atlas-iliar-pin" class="atlas-map-pin" title="Изучить необычную отметку «Илиар»">
          <span class="pin-pulse"></span>
          <span class="pin-dot"></span>
          <span class="pin-tag">Илиар</span>
        </button>
      </div>
    `;

    this.iliarPinBtn = mapPage.querySelector('#atlas-iliar-pin') as HTMLButtonElement;
    this.iliarContourGroup = mapPage.querySelector('#atlas-iliar-contour') as unknown as SVGGElement;
    this.iliarPinBtn.addEventListener('click', () => this.triggerIliarInspection());

    // --- RIGHT PAGE: Registry Lookup & Self-Inscribing Atlas Ledger ---
    const ledgerPage = document.createElement('div');
    ledgerPage.className = 'atlas-page atlas-ledger-page';
    ledgerPage.innerHTML = `<div class="atlas-page-label">Реестр и самопишущие пометки</div>`;

    this.ledgerEl = document.createElement('div');
    this.ledgerEl.className = 'atlas-ledger-content';
    ledgerPage.appendChild(this.ledgerEl);

    this.inspectBtn = document.createElement('button');
    this.inspectBtn.id = 'atlas-inspect-iliar-btn';
    this.inspectBtn.type = 'button';
    this.inspectBtn.className = 'rpg-btn rpg-btn-primary atlas-action-btn';
    this.inspectBtn.textContent = 'Изучить отметку «Илиар»';
    this.inspectBtn.addEventListener('click', () => this.triggerIliarInspection());
    ledgerPage.appendChild(this.inspectBtn);

    folio.append(mapPage, ledgerPage);

    // Footer
    const footer = document.createElement('div');
    footer.className = 'modal-footer';

    const journalBtn = document.createElement('button');
    journalBtn.type = 'button';
    journalBtn.className = 'rpg-btn rpg-btn-secondary';
    journalBtn.textContent = 'Открыть судовой журнал';
    journalBtn.addEventListener('click', () => {
      this.clearRevealTimer();
      this.callbacks.onOpenJournal();
    });

    const closeFooterBtn = document.createElement('button');
    closeFooterBtn.id = 'atlas-close-btn';
    closeFooterBtn.type = 'button';
    closeFooterBtn.className = 'rpg-btn rpg-btn-primary';
    closeFooterBtn.textContent = 'Закрыть Атлас';
    closeFooterBtn.addEventListener('click', () => this.handleClose());

    footer.append(journalBtn, closeFooterBtn);
    modal.append(header, folio, footer);
    this.backdrop.appendChild(modal);
    container.appendChild(this.backdrop);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(state: AtlasOpenPayload): void {
    this.clearRevealTimer();
    this.openState = true;
    this.iliarRevealed = state.iliarRevealed;
    this.ownerRevealed = state.ownerRecordRevealed;
    this.backdrop.classList.remove('hidden');
    this.renderLedger();
  }

  public close(): void {
    this.clearRevealTimer();
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.classList.add('hidden');
  }

  public dispose(): void {
    this.clearRevealTimer();
  }

  /**
   * Executes Scene 4 interactive reveal:
   * 1) Marks Iliar discovered & displays registry absence + Atlas self-inscription.
   * 2) After a brief atmospheric pause (1.4s), inscribes the owner archive record & triggers Scene 5.
   */
  public triggerIliarInspection(): void {
    if (this.iliarRevealed && this.ownerRevealed) return;

    if (!this.iliarRevealed) {
      this.iliarRevealed = true;
      this.callbacks.onIliarRevealed();
      this.renderLedger();
    }

    if (!this.ownerRevealed && this.revealTimerId === null) {
      this.revealTimerId = window.setTimeout(() => {
        this.revealTimerId = null;
        this.ownerRevealed = true;
        this.callbacks.onOwnerRecordRevealed();
        this.renderLedger();
      }, 1400);
    }
  }

  private renderLedger(): void {
    this.iliarContourGroup.classList.toggle('revealed', this.iliarRevealed);
    this.iliarPinBtn.classList.toggle('discovered', this.iliarRevealed);

    if (!this.iliarRevealed) {
      this.statusTagEl.textContent = 'Обнаружена отметка';
      this.inspectBtn.classList.remove('hidden');
      this.inspectBtn.disabled = false;
      this.inspectBtn.textContent = 'Изучить отметку «Илиар»';
      this.ledgerEl.innerHTML = `
        <div class="atlas-note">
          <div class="atlas-note-kicker">Наблюдение на развороте</div>
          <p>К востоку от Кальдеры, посреди пустого моря, на пергаменте проступает тонкая пульсирующая отметка с подписью <strong>«Илиар»</strong>.</p>
          <p>Линии туши едва заметно шевелятся, словно карта дорисовывает саму себя.</p>
        </div>
      `;
      return;
    }

    if (!this.ownerRevealed) {
      this.statusTagEl.textContent = 'Атлас пишет запись…';
      this.inspectBtn.classList.add('hidden');
      this.ledgerEl.innerHTML = `
        <div class="atlas-registry-warn">
          Сверка с географическими реестрами Морвена, Аркхейма и Валериона: город <strong>«Илиар»</strong> отсутствует во всех известных географических реестрах.
        </div>
        <div class="atlas-inscription">
          <div class="atlas-note-kicker">Самостоятельная отметка Атласа</div>
          <p class="atlas-quote-strong">«Илиар. Население: 18 420 человек. Последнее подтверждённое существование: 412 лет назад».</p>
        </div>
        <div class="atlas-waiting-ink">Чернила на полях продолжают проступать…</div>
      `;
      return;
    }

    this.statusTagEl.textContent = 'Запись владельца открыта';
    this.inspectBtn.classList.add('hidden');
    this.ledgerEl.innerHTML = `
      <div class="atlas-registry-warn">
        Сверка с географическими реестрами: город <strong>«Илиар»</strong> отсутствует во всех известных географических реестрах.
      </div>
      <div class="atlas-inscription">
        <div class="atlas-note-kicker">Самостоятельная отметка Атласа</div>
        <p class="atlas-quote-strong">«Илиар. Население: 18 420 человек. Последнее подтверждённое существование: 412 лет назад».</p>
      </div>
      <div class="atlas-owner-reveal" id="atlas-owner-reveal">
        <div class="atlas-note-kicker">Архивная строка · Личное совпадение</div>
        <p class="atlas-owner-line">«В архиве обнаружена запись, относящаяся к владельцу Атласа».</p>
        <p class="atlas-owner-hint">Новое поручение занесено в журнал: подготовьте «Меридиан» к выходу в море, чтобы проверить эти координаты.</p>
      </div>
    `;
  }

  private clearRevealTimer(): void {
    if (this.revealTimerId !== null) {
      window.clearTimeout(this.revealTimerId);
      this.revealTimerId = null;
    }
  }

  private handleClose(): void {
    // If player closes while the 1.4s ink reveal timer is mid-flight, finish the reveal cleanly so state never stalls
    if (this.iliarRevealed && !this.ownerRevealed && this.revealTimerId !== null) {
      this.clearRevealTimer();
      this.ownerRevealed = true;
      this.callbacks.onOwnerRecordRevealed();
    }
    this.callbacks.onClose();
  }
}
