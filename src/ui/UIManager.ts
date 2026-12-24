import type { EventBus } from '../core/EventBus';
import type { InspectContent, InteractableObject, PerformanceTelemetry } from '../core/types';
import type { SettingsManager } from '../settings/SettingsManager';
import type { JournalSystem } from '../systems/JournalSystem';
import type { ShipNavigationSnapshot } from '../systems/ShipNavigationSystem';
import type { StorySequenceSystem } from '../systems/StorySequenceSystem';
import { AtlasModal } from './AtlasModal';
import { DialogueModal } from './DialogueModal';
import { createFullscreenButton } from './fullscreenControl';
import { JournalModal } from './JournalModal';
import { LetterModal } from './LetterModal';
import { PauseModal } from './PauseModal';
import { SettingsModal } from './SettingsModal';

export interface UICallbacks {
  onOverlayStateChanged: (anyModalOpen: boolean) => void;
  onSaveGame: () => void;
  onToggleCameraMode: () => void;
  onResetPlayer: () => void;
  onResetProgress: () => void;
  onExitSpyglass: () => void;
  onOpenAtlasChart: () => void;
  onExitHelmMode: () => void;
  onSelectDialogueOption: (optionId: string) => void;
  onCloseDialogue: () => void;
}

export class UIManager {
  private readonly root: HTMLElement;
  private readonly bus: EventBus;
  private readonly journal: JournalSystem;
  private readonly story: StorySequenceSystem;
  private readonly settings: SettingsManager;
  private readonly callbacks: UICallbacks;

  private readonly brandLocationEl: HTMLDivElement;
  private readonly compassCardinalEl: HTMLSpanElement;
  private readonly compassDegEl: HTMLDivElement;
  private readonly reticleEl: HTMLDivElement;
  private readonly promptEl: HTMLDivElement;
  private readonly promptVerbEl: HTMLSpanElement;
  private readonly promptLabelEl: HTMLSpanElement;
  private readonly controlsPanelEl: HTMLElement;
  private readonly controlsGridEl: HTMLDivElement;
  private readonly lookHintEl: HTMLDivElement;
  private readonly telemetryEl: HTMLDivElement;
  private readonly objectiveTextEl: HTMLDivElement;
  private readonly objectiveStepsEl: HTMLDivElement;
  private readonly storyBannerEl: HTMLDivElement;
  private readonly storyBannerKickerEl: HTMLDivElement;
  private readonly storyBannerTextEl: HTMLDivElement;
  private readonly journalBadgeEl: HTMLSpanElement;
  private readonly toastStackEl: HTMLDivElement;
  private readonly spyglassOverlayEl: HTMLDivElement;
  private readonly inspectBackdropEl: HTMLDivElement;
  private readonly inspectTitleEl: HTMLDivElement;
  private readonly inspectSubEl: HTMLDivElement;
  private readonly inspectBodyEl: HTMLDivElement;
  private readonly helmNavPanelEl: HTMLElement;
  private readonly windArrowEl: SVGGElement;
  private readonly windSpeedEl: HTMLDivElement;
  private readonly windPointEl: HTMLDivElement;
  private readonly shipSpeedEl: HTMLDivElement;
  private readonly sailFillEl: HTMLDivElement;
  private readonly sailPctEl: HTMLSpanElement;
  private readonly rudderDotEl: HTMLDivElement;
  private readonly routeTargetEl: HTMLDivElement;
  private readonly routeDistEl: HTMLDivElement;
  private readonly helmModeBadgeEl: HTMLDivElement;
  private readonly harborGuideEl: HTMLDivElement;
  private readonly harborGuideTitleEl: HTMLSpanElement;
  private readonly harborGuideCueEl: HTMLSpanElement;
  private helmActive = false;
  private maritimeHudVisible = false;

  private readonly journalModal: JournalModal;
  private readonly settingsModal: SettingsModal;
  private readonly pauseModal: PauseModal;
  private readonly letterModal: LetterModal;
  private readonly atlasModal: AtlasModal;
  private readonly dialogueModal: DialogueModal;

  private inspectOpen = false;
  private spyglassActive = false;
  private pointerLocked = false;
  private bannerTimeoutId: number | null = null;
  private readonly unsubs: Array<() => void> = [];
  private readonly activeTimeouts = new Set<number>();

  constructor(
    root: HTMLElement,
    bus: EventBus,
    journal: JournalSystem,
    story: StorySequenceSystem,
    settings: SettingsManager,
    callbacks: UICallbacks
  ) {
    this.root = root;
    this.bus = bus;
    this.journal = journal;
    this.story = story;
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
      <div class="brand-location" id="hud-brand-location">Эйдор · Палуба «Меридиана»</div>
    `;
    this.brandLocationEl = brand.querySelector('#hud-brand-location') as HTMLDivElement;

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

    const atlasBtn = document.createElement('button');
    atlasBtn.type = 'button';
    atlasBtn.className = 'hud-btn';
    atlasBtn.innerHTML = `<span>Атлас</span><span class="hud-btn-key">M</span>`;
    atlasBtn.addEventListener('click', () => this.callbacks.onOpenAtlasChart());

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

    const fullscreenHudBtn = createFullscreenButton('hud');

    actions.append(atlasBtn, journalBtn, settingsBtn, pauseBtn, fullscreenHudBtn);
    hudTop.append(brand, compass, actions);
    this.root.appendChild(hudTop);

    this.compassCardinalEl = compass.querySelector('#hud-compass-cardinal') as HTMLSpanElement;
    this.compassDegEl = compass.querySelector('#hud-compass-deg') as HTMLDivElement;

    // --- ACTIVE OBJECTIVE TRACKER (Task 4 modular active quest + live sub-step checklist) ---
    const objTracker = document.createElement('aside');
    objTracker.className = 'objective-tracker';
    objTracker.innerHTML = `<div class="objective-kicker">Текущая задача</div>`;
    this.objectiveTextEl = document.createElement('div');
    this.objectiveTextEl.id = 'hud-objective-text';
    this.objectiveTextEl.className = 'objective-text';
    this.objectiveStepsEl = document.createElement('div');
    this.objectiveStepsEl.id = 'hud-objective-steps';
    this.objectiveStepsEl.className = 'objective-steps';
    objTracker.append(this.objectiveTextEl, this.objectiveStepsEl);
    this.root.appendChild(objTracker);

    // --- ATMOSPHERIC NON-BLOCKING STORY BANNER (Scene 1 Awakening & Scene 5 Finale) ---
    this.storyBannerEl = document.createElement('div');
    this.storyBannerEl.id = 'story-banner';
    this.storyBannerEl.className = 'story-banner hidden';
    this.storyBannerKickerEl = document.createElement('div');
    this.storyBannerKickerEl.className = 'story-banner-kicker';
    this.storyBannerTextEl = document.createElement('div');
    this.storyBannerTextEl.className = 'story-banner-text';
    this.storyBannerEl.append(this.storyBannerKickerEl, this.storyBannerTextEl);
    this.root.appendChild(this.storyBannerEl);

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
      <div class="controls-grid" id="hud-controls-grid"></div>
    `;
    this.controlsGridEl = this.controlsPanelEl.querySelector('#hud-controls-grid') as HTMLDivElement;
    this.root.appendChild(this.controlsPanelEl);

    // --- MOUSE LOOK HINT PILL ---
    this.lookHintEl = document.createElement('div');
    this.lookHintEl.className = 'look-hint';
    this.lookHintEl.textContent = 'Нажмите на экран для свободного обзора мышью (или зажмите ЛКМ и двигайте мышь)';
    this.root.appendChild(this.lookHintEl);

    // --- HISTORIC BRASS MARITIME NAVIGATION HUD (Task 5 Helm & Sailing Instrument Panel) ---
    this.helmNavPanelEl = document.createElement('section');
    this.helmNavPanelEl.id = 'helm-nav-panel';
    this.helmNavPanelEl.className = 'helm-nav-panel hidden';
    this.helmNavPanelEl.innerHTML = `
      <div id="hud-harbor-guide" class="helm-harbor-guide hidden">
        <span id="hud-harbor-title" class="helm-harbor-title">ГЛАВНЫЙ ПРИЧАЛ · 180 м</span>
        <span id="hud-harbor-cue" class="helm-harbor-cue">Вход в гавань между красным и изумрудным огнями</span>
      </div>
      <div class="helm-nav-top">
        <div class="helm-wind-box">
          <svg class="wind-rose-svg" viewBox="0 0 64 64" aria-label="Роза ветров">
            <circle cx="32" cy="32" r="28" fill="rgba(16,22,30,0.72)" stroke="#b89454" stroke-width="1.5" />
            <circle cx="32" cy="32" r="21" fill="none" stroke="rgba(210,176,112,0.28)" stroke-dasharray="2 2" />
            <text x="32" y="12" text-anchor="middle" fill="#d9be89" font-size="7" font-family="Georgia, serif">НОС</text>
            <g id="hud-wind-arrow" transform="rotate(0 32 32)">
              <line x1="32" y1="48" x2="32" y2="17" stroke="#f0c774" stroke-width="2.2" stroke-linecap="round" />
              <polygon points="32,12 37,22 32,19 27,22" fill="#f0c774" />
            </g>
            <circle cx="32" cy="32" r="3" fill="#e6c47e" />
          </svg>
          <div class="helm-wind-meta">
            <div class="helm-kicker">Ветер</div>
            <div id="hud-wind-speed" class="helm-val">11.0 уз.</div>
            <div id="hud-wind-point" class="helm-sub">Бакштаг</div>
          </div>
        </div>
        <div class="helm-gauges">
          <div class="helm-gauge-row">
            <div class="helm-stat">
              <span class="helm-kicker">Ход судна</span>
              <div id="hud-ship-speed" class="helm-val">0.0 уз.</div>
            </div>
            <div class="helm-stat">
              <span class="helm-kicker">Ориентир</span>
              <div id="hud-route-target" class="helm-route-name">Пролив Морвена</div>
              <div id="hud-route-dist" class="helm-sub">98 м · пеленг 347°</div>
            </div>
          </div>
          <div class="helm-bars">
            <div class="helm-bar-group">
              <div class="helm-bar-head"><span>Паруса (W / S)</span><span id="hud-sail-pct">0%</span></div>
              <div class="helm-bar-track"><div id="hud-sail-fill" class="helm-bar-fill"></div></div>
            </div>
            <div class="helm-bar-group">
              <div class="helm-bar-head"><span>Руль (A / D)</span><span>◄ Л · П ►</span></div>
              <div class="helm-rudder-track"><div class="helm-rudder-center"></div><div id="hud-rudder-dot" class="helm-rudder-dot"></div></div>
            </div>
          </div>
        </div>
      </div>
      <div class="helm-nav-footer">
        <div id="hud-helm-mode-badge" class="helm-mode-badge">ШТУРВАЛ «МЕРИДИАНА»</div>
        <div class="helm-hints"><span><b>W/S</b> Паруса</span><span><b>A/D</b> Курс</span><span><b>M</b> Карта</span><span><b>E / Esc</b> Сойти</span></div>
      </div>
    `;
    this.root.appendChild(this.helmNavPanelEl);

    this.windArrowEl = this.helmNavPanelEl.querySelector('#hud-wind-arrow') as unknown as SVGGElement;
    this.windSpeedEl = this.helmNavPanelEl.querySelector('#hud-wind-speed') as HTMLDivElement;
    this.windPointEl = this.helmNavPanelEl.querySelector('#hud-wind-point') as HTMLDivElement;
    this.shipSpeedEl = this.helmNavPanelEl.querySelector('#hud-ship-speed') as HTMLDivElement;
    this.sailFillEl = this.helmNavPanelEl.querySelector('#hud-sail-fill') as HTMLDivElement;
    this.sailPctEl = this.helmNavPanelEl.querySelector('#hud-sail-pct') as HTMLSpanElement;
    this.rudderDotEl = this.helmNavPanelEl.querySelector('#hud-rudder-dot') as HTMLDivElement;
    this.routeTargetEl = this.helmNavPanelEl.querySelector('#hud-route-target') as HTMLDivElement;
    this.routeDistEl = this.helmNavPanelEl.querySelector('#hud-route-dist') as HTMLDivElement;
    this.helmModeBadgeEl = this.helmNavPanelEl.querySelector('#hud-helm-mode-badge') as HTMLDivElement;
    this.harborGuideEl = this.helmNavPanelEl.querySelector('#hud-harbor-guide') as HTMLDivElement;
    this.harborGuideTitleEl = this.helmNavPanelEl.querySelector('#hud-harbor-title') as HTMLSpanElement;
    this.harborGuideCueEl = this.helmNavPanelEl.querySelector('#hud-harbor-cue') as HTMLSpanElement;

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
    const inspectHeaderActions = document.createElement('div');
    inspectHeaderActions.className = 'modal-header-actions';
    const inspectClose = document.createElement('button');
    inspectClose.type = 'button';
    inspectClose.className = 'modal-close-btn';
    inspectClose.textContent = '×';
    inspectClose.addEventListener('click', () => this.closeAllModals());
    inspectHeaderActions.append(createFullscreenButton('modal'), inspectClose);
    inspectHeader.append(inspectTitleWrap, inspectHeaderActions);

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
    this.journalModal = new JournalModal(this.root, this.journal, this.story, () => this.closeAllModals());
    this.settingsModal = new SettingsModal(this.root, this.settings, () => this.closeAllModals());
    this.letterModal = new LetterModal(this.root, {
      onReadAcknowledged: () => this.story.markCaptainLetterRead(),
      onClose: () => this.closeAllModals(),
    });
    this.atlasModal = new AtlasModal(this.root, {
      onIliarRevealed: () => this.story.markAtlasIliarRevealed(),
      onOwnerRecordRevealed: () => this.story.markAtlasOwnerRecordRevealed(),
      onOpenJournal: () => this.openJournal('objectives'),
      onClose: () => this.closeAllModals(),
    });
    this.dialogueModal = new DialogueModal(this.root, {
      onSelectOption: (optionId) => this.callbacks.onSelectDialogueOption(optionId),
      onClose: () => this.callbacks.onCloseDialogue(),
    });
    this.pauseModal = new PauseModal(this.root, {
      onResume: () => this.closeAllModals(),
      onSaveGame: () => this.callbacks.onSaveGame(),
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
      onResetProgress: () => {
        this.callbacks.onResetProgress();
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
      this.letterModal.isOpen() ||
      this.atlasModal.isOpen() ||
      this.dialogueModal.isOpen() ||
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
      return;
    }
    if (this.helmActive) {
      this.callbacks.onExitHelmMode();
      return;
    }
    this.openPause();
  }

  public toggleAtlas(): void {
    if (this.atlasModal.isOpen()) {
      this.closeAllModals();
    } else {
      this.callbacks.onOpenAtlasChart();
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

  public updateCompass(degrees: number, nav?: ShipNavigationSnapshot): void {
    const rounded = Math.round(degrees) % 360;
    const dirs = ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'];
    const idx = Math.round(rounded / 45) % 8;
    const dir = dirs[idx] ?? 'С';

    let landmark = 'Открытое море';
    if (nav && (nav.helmActive || nav.dockingActive)) {
      if (nav.dockingActive) {
        landmark = 'Швартовка у причала порта Кальдера';
      } else if (nav.activeWaypoint) {
        landmark = `${nav.activeWaypoint.shortLabel} · ${Math.round(nav.distanceToTargetMeters)} м · пеленг ${String(
          Math.round(nav.bearingToTargetDeg) % 360
        ).padStart(3, '0')}°`;
      } else {
        landmark = 'Порт Кальдера';
      }
    } else {
      if (rounded >= 340 || rounded <= 36) landmark = 'Берег Эйдора · Кальдера';
      else if (rounded > 36 && rounded <= 75) landmark = 'Восточные утёсы';
      else if (rounded >= 295 && rounded < 340) landmark = 'Западный маяк Морвена';
      else if (rounded >= 150 && rounded <= 210) landmark = 'Корма «Меридиана»';
    }

    this.compassCardinalEl.textContent = dir;
    this.compassDegEl.textContent = `${String(rounded).padStart(3, '0')}° · ${landmark}`;
  }

  public updateMaritimeHud(nav: ShipNavigationSnapshot): void {
    // Keep Atlas SVG chart synchronized whenever opened
    this.atlasModal.updateNavigation(nav);

    const showPanel = nav.helmActive || nav.dockingActive || Math.abs(nav.speedMps) > 0.35;
    if (showPanel !== this.maritimeHudVisible) {
      this.maritimeHudVisible = showPanel;
      this.updateLookHintVisibility();
      this.syncSettingsVisibility();
    }
    this.helmNavPanelEl.classList.toggle('hidden', !showPanel);
    if (!showPanel) return;

    // Wind arrow points in apparent wind direction relative to ship bow (0° = straight forward)
    const relWindDeg = (-nav.pointOfSail.localWindYaw * 180) / Math.PI;
    this.windArrowEl.setAttribute('transform', `rotate(${relWindDeg.toFixed(1)} 32 32)`);
    this.windSpeedEl.textContent = `${nav.wind.speedKnots.toFixed(1)} уз.`;
    this.windPointEl.textContent = `${nav.pointOfSail.labelRu} · ${Math.round(nav.pointOfSail.efficiency * 100)}%`;

    this.shipSpeedEl.textContent = `${nav.speedKnots.toFixed(1)} уз.`;
    const sailPct = Math.round(nav.sailTrim * 100);
    this.sailPctEl.textContent = `${sailPct}%`;
    this.sailFillEl.style.width = `${sailPct}%`;

    // Rudder dot moves from 12% (full port) to 88% (full starboard)
    const rudderPct = 50 + nav.rudderAngle * 38;
    this.rudderDotEl.style.left = `${rudderPct.toFixed(1)}%`;

    if (nav.dockingActive) {
      this.routeTargetEl.textContent = 'Швартовка в Кальдере';
      this.routeDistEl.textContent = `Причал: ${Math.round(nav.distanceToCalderaMeters)} м`;
      this.helmModeBadgeEl.textContent = 'ЛОЦМАНСКАЯ ШВАРТОВКА';
    } else if (nav.arrivedAtCaldera) {
      this.routeTargetEl.textContent = 'Порт Кальдера';
      this.routeDistEl.textContent = 'Прибытие завершено ✓';
      this.helmModeBadgeEl.textContent = nav.helmActive ? 'ШТУРВАЛ «МЕРИДИАНА»' : 'ГАВАНЬ КАЛЬДЕРЫ';
    } else if (nav.activeWaypoint) {
      this.routeTargetEl.textContent = nav.activeWaypoint.shortLabel;
      this.routeDistEl.textContent = `${Math.round(nav.distanceToTargetMeters)} м · пеленг ${Math.round(
        nav.bearingToTargetDeg
      )}°`;
      this.helmModeBadgeEl.textContent = nav.helmActive ? 'ШТУРВАЛ «МЕРИДИАНА»' : 'ПОД ПАРУСОМ';
    }

    this.updateHarborApproachGuide(nav);
  }

  private updateHarborApproachGuide(nav: ShipNavigationSnapshot): void {
    const dist = Math.round(nav.distanceToCalderaMeters);
    const showGuide = !nav.arrivedAtCaldera && (nav.dockingActive || dist <= 195);
    this.harborGuideEl.classList.toggle('hidden', !showGuide);
    if (!showGuide) return;

    this.harborGuideEl.classList.remove('guide-docking', 'guide-warn', 'guide-close');

    if (nav.dockingActive) {
      this.harborGuideEl.classList.add('guide-docking');
      this.harborGuideTitleEl.textContent = `АВТОШВАРТОВКА · ${dist} м`;
      this.harborGuideCueEl.textContent = 'Паруса убираются · подход правым бортом к главному причалу';
      return;
    }

    const relDeg = (((nav.bearingToCalderaDeg - nav.compassDeg + 540) % 360) - 180);
    const steerHint =
      relDeg > 20 ? ' · возьмите правее' : relDeg < -20 ? ' · возьмите левее' : '';

    if (dist <= 44) {
      if (!nav.onWatersideOfBerth) {
        this.harborGuideEl.classList.add('guide-warn');
        this.harborGuideTitleEl.textContent = `ПРИЧАЛ ПО ДРУГУЮ СТОРОНУ · ${dist} м`;
        this.harborGuideCueEl.textContent = 'Обойдите каменный пирс с запада — свободный борт со стороны гавани';
      } else {
        this.harborGuideEl.classList.add('guide-close');
        this.harborGuideTitleEl.textContent = `МЕСТО ШВАРТОВКИ ВПЕРЕДИ · ${dist} м`;
        this.harborGuideCueEl.textContent = `Свободный каменный причал справа (автошвартовка на 22 м)${steerHint}`;
      }
      return;
    }

    if (dist <= 95) {
      this.harborGuideEl.classList.add('guide-close');
      this.harborGuideTitleEl.textContent = `ВХОД В ГАВАНЬ · ${dist} м`;
      if (nav.x < -6) {
        this.harborGuideCueEl.textContent = 'Держитесь правее красного входного буя — чистый створ на причал';
      } else if (nav.x > 16) {
        this.harborGuideCueEl.textContent = 'Возьмите левее к воротам между буями — свободный причал за бастионом';
      } else {
        this.harborGuideCueEl.textContent = `Створ открыт · идите между буями к свободному причалу справа${steerHint}`;
      }
      return;
    }

    const brgStr = String(Math.round(nav.bearingToCalderaDeg) % 360).padStart(3, '0');
    this.harborGuideTitleEl.textContent = `ГЛАВНЫЙ ПРИЧАЛ · ${dist} м`;
    this.harborGuideCueEl.textContent = `Пеленг ${brgStr}° · вход между красным и изумрудным бастионами${steerHint}`;
  }

  private closeAllInternal(): void {
    // If closing LetterModal via Esc or backdrop, ensure the letter still registers as read
    if (this.letterModal.isOpen()) {
      this.story.markCaptainLetterRead();
    }
    if (this.dialogueModal.isOpen()) {
      this.callbacks.onCloseDialogue();
    }
    this.journalModal.close();
    this.settingsModal.close();
    this.pauseModal.close();
    this.letterModal.close();
    this.atlasModal.close();
    this.dialogueModal.render(null);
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
      this.bus.on('story:letterOpen', ({ alreadyRead }) => {
        this.closeAllInternal();
        this.letterModal.open(alreadyRead);
        this.notifyOverlayState();
      }),
      this.bus.on('story:atlasOpen', (payload) => {
        this.closeAllInternal();
        this.atlasModal.open(payload);
        this.notifyOverlayState();
      }),
      this.bus.on('dialogue:updated', ({ state }) => {
        if (state) {
          if (!this.dialogueModal.isOpen()) {
            this.closeAllInternal();
          }
          this.dialogueModal.render(state);
        } else {
          this.dialogueModal.render(null);
        }
        this.notifyOverlayState();
      }),
      this.bus.on('location:changed', ({ zoneLabel }) => {
        this.brandLocationEl.textContent = `Эйдор · ${zoneLabel}`;
        this.pauseModal.setLocationSubtitle(zoneLabel);
      }),
      this.bus.on('story:banner', ({ kicker, text, durationMs, kind }) => {
        this.showStoryBanner(kicker, text, durationMs ?? 7000, kind ?? 'prologue');
      }),
      this.bus.on('story:updated', () => {
        this.refreshObjectiveTracker();
        if (this.journalModal.isOpen()) {
          this.journalModal.render();
        }
      }),
      this.bus.on('spyglass:changed', ({ active }) => {
        this.spyglassActive = active;
        this.spyglassOverlayEl.classList.toggle('hidden', !active);
        this.reticleEl.classList.toggle('hidden', active || this.helmActive);
        if (active) {
          this.promptEl.classList.remove('visible');
        }
        this.updateLookHintVisibility();
      }),
      this.bus.on('helm:modeChanged', ({ active }) => {
        this.helmActive = active;
        this.reticleEl.classList.toggle('hidden', active || this.spyglassActive);
        if (active) {
          this.promptEl.classList.remove('visible');
        }
        this.syncSettingsVisibility();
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
    const hideControlsForHelm = this.helmActive || this.maritimeHudVisible;
    this.controlsPanelEl.classList.toggle('hidden', !s.showControls || hideControlsForHelm);
    this.telemetryEl.classList.toggle('hidden', !s.showPerformance);

    if (s.controlScheme === 'wow_mouse') {
      this.controlsGridEl.innerHTML = `
        <div class="control-row"><span class="control-kbd">WASD</span><span>Ход / Поворот</span></div>
        <div class="control-row"><span class="control-kbd">ЛКМ</span><span>Свободный обзор</span></div>
        <div class="control-row"><span class="control-kbd">ПКМ</span><span>Обзор + Поворот</span></div>
        <div class="control-row"><span class="control-kbd">ЛКМ+ПКМ</span><span>Автобег вперёд</span></div>
        <div class="control-row"><span class="control-kbd">Shift / Space</span><span>Бег / Прыжок</span></div>
        <div class="control-row"><span class="control-kbd">E · V / C</span><span>Действие · Камера</span></div>
      `;
      this.lookHintEl.textContent =
        'ЛКМ — обзор · ПКМ — поворот · ЛКМ+ПКМ — автобег · Колесо — зум';
    } else {
      this.controlsGridEl.innerHTML = `
        <div class="control-row"><span class="control-kbd">WASD</span><span>Ходьба</span></div>
        <div class="control-row"><span class="control-kbd">Мышь</span><span>Обзор / Зум</span></div>
        <div class="control-row"><span class="control-kbd">Shift</span><span>Ускорение</span></div>
        <div class="control-row"><span class="control-kbd">Space</span><span>Прыжок</span></div>
        <div class="control-row"><span class="control-kbd">E</span><span>Взаимодействие</span></div>
        <div class="control-row"><span class="control-kbd">V / C</span><span>Камера / Лицо ГГ</span></div>
      `;
      this.lookHintEl.textContent =
        'Нажмите на экран для свободного обзора мышью (или зажмите ЛКМ и двигайте мышь)';
    }
  }

  private updateLookHintVisibility(): void {
    const hide =
      this.pointerLocked ||
      this.isAnyModalOpen() ||
      this.spyglassActive ||
      this.helmActive ||
      this.maritimeHudVisible;
    this.lookHintEl.style.opacity = hide ? '0' : '1';
  }

  private refreshObjectiveTracker(): void {
    const primary = this.story.getPrimaryQuest();
    if (!primary) {
      this.objectiveTextEl.textContent =
        'Экспедиция готова. Координаты Атласа ждут проверки в открытом море.';
      this.objectiveStepsEl.innerHTML = '';
      return;
    }

    this.objectiveTextEl.textContent = primary.definition.title;
    if (primary.definition.steps.length > 0 && primary.definition.category !== 'mystery') {
      this.objectiveStepsEl.innerHTML = primary.definition.steps
        .map((st) => {
          const done = primary.completedStepIds.includes(st.id);
          return `<div class="objective-step-pill${done ? ' done' : ''}"><span>${done ? '✓' : '○'}</span><span>${st.label}</span></div>`;
        })
        .join('');
    } else {
      this.objectiveStepsEl.innerHTML = `<div class="objective-step-pill"><span>◆</span><span>${primary.definition.steps[0]?.label ?? ''}</span></div>`;
    }
  }

  private showStoryBanner(
    kicker: string,
    text: string,
    durationMs: number,
    kind: 'prologue' | 'finale'
  ): void {
    if (this.bannerTimeoutId !== null) {
      window.clearTimeout(this.bannerTimeoutId);
      this.bannerTimeoutId = null;
    }
    this.storyBannerKickerEl.textContent = kicker;
    this.storyBannerTextEl.textContent = text;
    this.storyBannerEl.classList.remove('hidden', 'fade-out', 'prologue', 'finale');
    this.storyBannerEl.classList.add(kind);

    this.bannerTimeoutId = window.setTimeout(() => {
      this.storyBannerEl.classList.add('fade-out');
      const hideId = window.setTimeout(() => {
        this.activeTimeouts.delete(hideId);
        this.storyBannerEl.classList.add('hidden');
      }, 650);
      this.activeTimeouts.add(hideId);
      this.bannerTimeoutId = null;
    }, durationMs);
  }

  public triggerAtlasRevealForTest(): void {
    this.atlasModal.triggerIliarInspection();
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
    if (this.bannerTimeoutId !== null) {
      window.clearTimeout(this.bannerTimeoutId);
      this.bannerTimeoutId = null;
    }
    this.atlasModal.dispose();
    for (const timer of this.activeTimeouts) {
      window.clearTimeout(timer);
    }
    this.activeTimeouts.clear();
    this.root.innerHTML = '';
  }
}
