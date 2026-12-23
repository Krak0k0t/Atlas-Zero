import type { EventBus } from '../core/EventBus';
import type { InspectContent, InteractableObject, PerformanceTelemetry } from '../core/types';
import type { SettingsManager } from '../settings/SettingsManager';
import type { JournalSystem } from '../systems/JournalSystem';
import { JournalModal } from './JournalModal';
import { PauseModal } from './PauseModal';
import { SettingsModal } from './SettingsModal';

export interface UICallbacks {
  onOverlayStateChanged: (anyModalOpen: boolean) => void;
  onToggleCameraMode: () => void;
  onResetPlayer: () => void;
  onExitSpyglass: () => void;
}

export class UIManager {
  private readonly root: HTMLElement;
  private readonly bus: EventBus;
  private readonly journal: JournalSystem;
  private readonly settings: SettingsManager;
  private readonly callbacks: UICallbacks;

  private readonly compassCardinalEl: HTMLSpanElement;
  private readonly compassDegEl: HTMLDivElement;
  private readonly reticleEl: HTMLDivElement;
  private readonly promptEl: HTMLDivElement;
  private readonly promptVerbEl: HTMLSpanElement;
  private readonly promptLabelEl: HTMLSpanElement;
  private readonly controlsPanelEl: HTMLElement;
  private readonly lookHintEl: HTMLDivElement;
  private readonly telemetryEl: HTMLDivElement;
  private readonly objectiveTextEl: HTMLDivElement;
  private readonly journalBadgeEl: HTMLSpanElement;
  private readonly toastStackEl: HTMLDivElement;
  private readonly spyglassOverlayEl: HTMLDivElement;
  private readonly inspectBackdropEl: HTMLDivElement;
  private readonly inspectTitleEl: HTMLDivElement;
  private readonly inspectSubEl: HTMLDivElement;
  private readonly inspectBodyEl: HTMLDivElement;

  private readonly journalModal: JournalModal;
  private readonly settingsModal: SettingsModal;
  private readonly pauseModal: PauseModal;

  private inspectOpen = false;
  private spyglassActive = false;
  private pointerLocked = false;
  private readonly unsubs: Array<() => void> = [];
  private readonly activeTimeouts = new Set<number>();

  constructor(
    root: HTMLElement,
    bus: EventBus,
    journal: JournalSystem,
    settings: SettingsManager,
    callbacks: UICallbacks
  ) {
    this.root = root;
    this.bus = bus;
    this.journal = journal;
    this.settings = settings;
    this.callbacks = callbacks;

    this.root.innerHTML = '';

    // Subtle atmospheric screen-edge framing vignette
    const vignette = document.createElement('div');
    vignette.className = 'cinematic-vignette';
    this.root.appendChild(vignette);

    // --- TOP HUD BAR ---
    const hudTop = document.createElement('header');
    hudTop.className = 'hud-top';

    const brand = document.createElement('div');
    brand.className = 'brand-crest';
    brand.innerHTML = `
      <div class="brand-name">ATLAS ZERO</div>
      <div class="brand-location">Эйдор · Палуба «Меридиана»</div>
    `;

    const compass = document.createElement('div');
    compass.className = 'compass-bar';
    compass.innerHTML = `
      <div class="compass-strip">
        <span>З</span>
        <span>·</span>
        <span class="compass-cardinal" id="hud-compass-cardinal">С</span>
        <span>·</span>
        <span>В</span>
      </div>
      <div class="compass-degree" id="hud-compass-deg">000° · Курс на берег</div>
    `;

    const actions = document.createElement('div');
    actions.className = 'hud-actions';

    const journalBtn = document.createElement('button');
    journalBtn.type = 'button';
    journalBtn.className = 'hud-btn';
    journalBtn.innerHTML = `<span>Журнал</span><span class="hud-btn-key">J</span>`;
    this.journalBadgeEl = document.createElement('span');
    this.journalBadgeEl.className = 'hud-badge hidden';
    journalBtn.appendChild(this.journalBadgeEl);
    journalBtn.addEventListener('click', () => this.openJournal());

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'hud-btn';
    settingsBtn.innerHTML = `<span>Настройки</span>`;
    settingsBtn.addEventListener('click', () => this.openSettings());

    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'hud-btn';
    pauseBtn.innerHTML = `<span>Пауза</span><span class="hud-btn-key">Esc</span>`;
    pauseBtn.addEventListener('click', () => this.openPause());

    actions.append(journalBtn, settingsBtn, pauseBtn);
    hudTop.append(brand, compass, actions);
    this.root.appendChild(hudTop);

    this.compassCardinalEl = compass.querySelector('#hud-compass-cardinal') as HTMLSpanElement;
    this.compassDegEl = compass.querySelector('#hud-compass-deg') as HTMLDivElement;

    // --- ACTIVE OBJECTIVE TRACKER ---
    const objTracker = document.createElement('aside');
    objTracker.className = 'objective-tracker';
    objTracker.innerHTML = `<div class="objective-kicker">Текущая задача</div>`;
    this.objectiveTextEl = document.createElement('div');
    this.objectiveTextEl.className = 'objective-text';
    objTracker.appendChild(this.objectiveTextEl);
    this.root.appendChild(objTracker);

    // --- CENTER RETICLE & INTERACTION PROMPT ---
    this.reticleEl = document.createElement('div');
    this.reticleEl.className = 'center-reticle';
    this.root.appendChild(this.reticleEl);

    this.promptEl = document.createElement('div');
    this.promptEl.className = 'interaction-prompt';
    this.promptEl.innerHTML = `<span class="prompt-key">E</span>`;
    const promptCopy = document.createElement('div');
    promptCopy.className = 'prompt-copy';
    this.promptVerbEl = document.createElement('span');
    this.promptVerbEl.className = 'prompt-verb';
    this.promptLabelEl = document.createElement('span');
    this.promptLabelEl.className = 'prompt-label';
    promptCopy.append(this.promptVerbEl, this.promptLabelEl);
    this.promptEl.appendChild(promptCopy);
    this.root.appendChild(this.promptEl);

    // --- SPYGLASS OPTICAL OVERLAY ---
    this.spyglassOverlayEl = document.createElement('div');
    this.spyglassOverlayEl.className = 'spyglass-overlay hidden';
    this.spyglassOverlayEl.innerHTML = `
      <div class="spyglass-ring"></div>
      <div class="spyglass-header">
        <div class="spyglass-title">ПОДЗОРНАЯ ТРУБА «МЕРИДИАНА»</div>
        <div class="spyglass-sub">Кальдера · Башня Обсерватории · Западный маяк Морвена</div>
      </div>
      <div class="spyglass-exit-hint">Двигайте мышью для обзора берега · Нажмите <strong>E</strong> или <strong>Esc</strong>, чтобы отойти</div>
    `;
    this.root.appendChild(this.spyglassOverlayEl);

    // --- BOTTOM CONTROLS HINT PANEL ---
    this.controlsPanelEl = document.createElement('section');
    this.controlsPanelEl.className = 'controls-panel';
    this.controlsPanelEl.innerHTML = `
      <div class="controls-header">
        <span>Управление</span>
        <span>H — скрыть</span>
      </div>
      <div class="controls-grid">
        <div class="control-row"><span class="control-kbd">WASD</span><span>Ходьба</span></div>
        <div class="control-row"><span class="control-kbd">Мышь</span><span>Обзор / Зум</span></div>
        <div class="control-row"><span class="control-kbd">Shift</span><span>Ускорение</span></div>
        <div class="control-row"><span class="control-kbd">Space</span><span>Прыжок</span></div>
        <div class="control-row"><span class="control-kbd">E</span><span>Взаимодействие</span></div>
        <div class="control-row"><span class="control-kbd">V / C</span><span>Камера / Лицо ГГ</span></div>
      </div>
    `;
    this.root.appendChild(this.controlsPanelEl);

    // --- MOUSE LOOK HINT PILL ---
    this.lookHintEl = document.createElement('div');
    this.lookHintEl.className = 'look-hint';
    this.lookHintEl.textContent = 'Нажмите на экран для свободного обзора мышью (или зажмите ЛКМ и двигайте мышь)';
    this.root.appendChild(this.lookHintEl);

    // --- FPS / PERFORMANCE TELEMETRY ---
    this.telemetryEl = document.createElement('div');
    this.telemetryEl.className = 'telemetry-panel hidden';
    this.root.appendChild(this.telemetryEl);

    // --- TOAST NOTIFICATIONS ---
    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'toast-stack';
    this.root.appendChild(this.toastStackEl);

    // --- INSPECT ARTIFACT / DOCUMENT MODAL ---
    this.inspectBackdropEl = document.createElement('div');
    this.inspectBackdropEl.className = 'modal-backdrop hidden';
    this.inspectBackdropEl.addEventListener('click', (e) => {
      if (e.target === this.inspectBackdropEl) this.closeAllModals();
    });
    const inspectCard = document.createElement('div');
    inspectCard.className = 'rpg-modal inspect';
    const inspectHeader = document.createElement('div');
    inspectHeader.className = 'modal-header';
    const inspectTitleWrap = document.createElement('div');
    this.inspectTitleEl = document.createElement('div');
    this.inspectTitleEl.className = 'modal-title';
    this.inspectSubEl = document.createElement('div');
    this.inspectSubEl.className = 'modal-subtitle';
    inspectTitleWrap.append(this.inspectTitleEl, this.inspectSubEl);
    const inspectClose = document.createElement('button');
    inspectClose.type = 'button';
    inspectClose.className = 'modal-close-btn';
    inspectClose.textContent = '×';
    inspectClose.addEventListener('click', () => this.closeAllModals());
    inspectHeader.append(inspectTitleWrap, inspectClose);

    this.inspectBodyEl = document.createElement('div');
    this.inspectBodyEl.className = 'modal-body';

    const inspectFooter = document.createElement('div');
    inspectFooter.className = 'modal-footer';
    const openJournalFromInspect = document.createElement('button');
    openJournalFromInspect.type = 'button';
    openJournalFromInspect.className = 'rpg-btn rpg-btn-secondary';
    openJournalFromInspect.textContent = 'Открыть журнал';
    openJournalFromInspect.addEventListener('click', () => this.openJournal('entries'));

    const closeInspectBtn = document.createElement('button');
    closeInspectBtn.type = 'button';
    closeInspectBtn.className = 'rpg-btn rpg-btn-primary';
    closeInspectBtn.textContent = 'Продолжить';
    closeInspectBtn.addEventListener('click', () => this.closeAllModals());

    inspectFooter.append(openJournalFromInspect, closeInspectBtn);
    inspectCard.append(inspectHeader, this.inspectBodyEl, inspectFooter);
    this.inspectBackdropEl.appendChild(inspectCard);
    this.root.appendChild(this.inspectBackdropEl);

    // --- MODALS ---
    this.journalModal = new JournalModal(this.root, this.journal, () => this.closeAllModals());
    this.settingsModal = new SettingsModal(this.root, this.settings, () => this.closeAllModals());
    this.pauseModal = new PauseModal(this.root, {
      onResume: () => this.closeAllModals(),
      onOpenJournal: () => this.openJournal(),
      onOpenSettings: () => this.openSettings(),
      onToggleCamera: () => {
        this.callbacks.onToggleCameraMode();
        this.closeAllModals();
      },
      onResetPosition: () => {
        this.callbacks.onResetPlayer();
        this.closeAllModals();
      },
    });

    this.syncSettingsVisibility();
    this.refreshObjectiveTracker();
    this.bindEvents();
  }

  public isAnyModalOpen(): boolean {
    return (
      this.journalModal.isOpen() ||
      this.settingsModal.isOpen() ||
      this.pauseModal.isOpen() ||
      this.inspectOpen
    );
  }

  public handleEscapeKey(): void {
    if (this.spyglassActive) {
      this.callbacks.onExitSpyglass();
      return;
    }
    if (this.isAnyModalOpen()) {
      this.closeAllModals();
    } else {
      this.openPause();
    }
  }

  public toggleJournal(): void {
    if (this.journalModal.isOpen()) {
      this.closeAllModals();
    } else {
      this.openJournal();
    }
  }

  public openJournal(tab?: 'objectives' | 'entries' | 'codex'): void {
    this.bus.emit('audio:sfx', { effect: 'parchment' });
    this.closeAllInternal();
    this.journalModal.open(tab);
    this.notifyOverlayState();
  }

  public openSettings(): void {
    this.bus.emit('audio:sfx', { effect: 'click' });
    this.closeAllInternal();
    this.settingsModal.open();
    this.notifyOverlayState();
  }

  public openPause(): void {
    this.bus.emit('audio:sfx', { effect: 'click' });
    this.closeAllInternal();
    this.pauseModal.open();
    this.notifyOverlayState();
  }

  public openInspect(content: InspectContent): void {
    this.closeAllInternal();
    this.inspectOpen = true;
    this.inspectTitleEl.textContent = content.title;
    this.inspectSubEl.textContent = content.subtitle;

    const paragraphs = content.body.map((line) => `<p>${line}</p>`).join('');
    const quoteHtml = content.quote ? `<blockquote class="lore-quote">${content.quote}</blockquote>` : '';
    this.inspectBodyEl.innerHTML = `<div class="entry-body">${paragraphs}</div>${quoteHtml}`;

    this.inspectBackdropEl.classList.remove('hidden');
    this.notifyOverlayState();
  }

  public closeAllModals(): void {
    if (!this.isAnyModalOpen()) return;
    this.closeAllInternal();
    this.notifyOverlayState();
  }

  public updateCompass(degrees: number): void {
    const rounded = Math.round(degrees) % 360;
    const dirs = ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'];
    const idx = Math.round(rounded / 45) % 8;
    const dir = dirs[idx] ?? 'С';

    let landmark = 'Открытое море';
    if (rounded >= 340 || rounded <= 36) landmark = 'Берег Эйдора · Кальдера';
    else if (rounded > 36 && rounded <= 75) landmark = 'Восточные утёсы';
    else if (rounded >= 295 && rounded < 340) landmark = 'Западный маяк Морвена';
    else if (rounded >= 150 && rounded <= 210) landmark = 'Корма «Меридиана»';

    this.compassCardinalEl.textContent = dir;
    this.compassDegEl.textContent = `${String(rounded).padStart(3, '0')}° · ${landmark}`;
  }

  private closeAllInternal(): void {
    this.journalModal.close();
    this.settingsModal.close();
    this.pauseModal.close();
    this.inspectOpen = false;
    this.inspectBackdropEl.classList.add('hidden');
  }

  private notifyOverlayState(): void {
    const open = this.isAnyModalOpen();
    this.callbacks.onOverlayStateChanged(open);
    this.updateLookHintVisibility();
  }

  private bindEvents(): void {
    this.unsubs.push(
      this.bus.on('interaction:focus', ({ target }) => this.renderPrompt(target)),
      this.bus.on('interaction:inspect', ({ content }) => this.openInspect(content)),
      this.bus.on('spyglass:changed', ({ active }) => {
        this.spyglassActive = active;
        this.spyglassOverlayEl.classList.toggle('hidden', !active);
        this.reticleEl.classList.toggle('hidden', active);
        if (active) {
          this.promptEl.classList.remove('visible');
        }
        this.updateLookHintVisibility();
      }),
      this.bus.on('pointerlock:changed', ({ locked }) => {
        this.pointerLocked = locked;
        this.updateLookHintVisibility();
      }),
      this.bus.on('settings:changed', () => this.syncSettingsVisibility()),
      this.bus.on('journal:updated', ({ unreadCount }) => {
        if (unreadCount > 0) {
          this.journalBadgeEl.textContent = String(unreadCount);
          this.journalBadgeEl.classList.remove('hidden');
        } else {
          this.journalBadgeEl.classList.add('hidden');
        }
        this.refreshObjectiveTracker();
        if (this.journalModal.isOpen()) {
          this.journalModal.render();
        }
      }),
      this.bus.on('toast:show', ({ title, message }) => this.showToast(title, message)),
      this.bus.on('telemetry:updated', (stats) => this.renderTelemetry(stats))
    );
  }

  private renderPrompt(target: InteractableObject | null): void {
    if (!target || this.spyglassActive) {
      this.promptEl.classList.remove('visible');
      this.reticleEl.classList.remove('active');
      return;
    }
    this.promptVerbEl.textContent = target.actionVerb;
    this.promptLabelEl.textContent = target.label;
    this.promptEl.classList.add('visible');
    this.reticleEl.classList.add('active');
  }

  private syncSettingsVisibility(): void {
    const s = this.settings.get();
    this.controlsPanelEl.classList.toggle('hidden', !s.showControls);
    this.telemetryEl.classList.toggle('hidden', !s.showPerformance);
  }

  private updateLookHintVisibility(): void {
    const hide = this.pointerLocked || this.isAnyModalOpen() || this.spyglassActive;
    this.lookHintEl.style.opacity = hide ? '0' : '1';
  }

  private refreshObjectiveTracker(): void {
    const next = this.journal.getObjectives().find((o) => !o.completed);
    if (next) {
      this.objectiveTextEl.textContent = next.title;
    } else {
      this.objectiveTextEl.textContent =
        'Палуба «Меридиана» осмотрена. Все первичные улики внесены в журнал экспедиции.';
    }
  }

  private renderTelemetry(stats: PerformanceTelemetry): void {
    this.telemetryEl.textContent =
      `FPS: ${stats.fps} (${stats.frameMs.toFixed(1)} ms)\n` +
      `Draw: ${stats.drawCalls} · Tris: ${(stats.triangles / 1000).toFixed(1)}k\n` +
      `GPU Geo: ${stats.geometries} · Tex: ${stats.textures}`;
  }

  private showToast(title: string, message: string): void {
    const item = document.createElement('div');
    item.className = 'toast-item';
    item.innerHTML = `
      <div class="toast-title">${title}</div>
      <div class="toast-msg">${message}</div>
    `;
    this.toastStackEl.appendChild(item);

    const t1 = window.setTimeout(() => {
      this.activeTimeouts.delete(t1);
      item.style.opacity = '0';
      item.style.transition = 'opacity 0.35s ease';
      const t2 = window.setTimeout(() => {
        this.activeTimeouts.delete(t2);
        item.remove();
      }, 380);
      this.activeTimeouts.add(t2);
    }, 4200);
    this.activeTimeouts.add(t1);
  }

  public dispose(): void {
    for (const unsub of this.unsubs) unsub();
    this.unsubs.length = 0;
    for (const timer of this.activeTimeouts) {
      window.clearTimeout(timer);
    }
    this.activeTimeouts.clear();
    this.root.innerHTML = '';
  }
}
