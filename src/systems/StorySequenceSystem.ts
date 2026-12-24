import type { EventBus } from '../core/EventBus';
import type { LocationMode } from '../core/types';
import type { EngineExtensionRegistry } from './EngineExtensionRegistry';
import type { JournalSystem } from './JournalSystem';
import {
  CALDERA_SEA_ROUTE,
  type SerializedVoyageShipState,
} from './ShipNavigationSystem';

export type StoryStageId =
  | 'explore_ship'
  | 'inspect_atlas'
  | 'prepare_expedition'
  | 'voyage_to_caldera'
  | 'caldera_arrived';

export interface QuestStepDefinition {
  id: string;
  label: string;
  targetObjectId?: string;
}

export interface QuestDefinition {
  id: string;
  title: string;
  summary: string;
  category: 'main' | 'expedition' | 'mystery';
  steps: QuestStepDefinition[];
}

export interface QuestRuntimeView {
  definition: QuestDefinition;
  status: 'locked' | 'active' | 'completed';
  completedStepIds: string[];
}

export interface StorySnapshot {
  stage: StoryStageId;
  introShown: boolean;
  finaleShown: boolean;
  hasDisembarked: boolean;
  calderaRegistryRevealed: boolean;
  readDocuments: string[];
  atlasIliarRevealed: boolean;
  atlasOwnerRecordRevealed: boolean;
  inspectedObjects: string[];
  completedStepIds: string[];
  completedQuestIds: string[];
  activeQuestIds: string[];
  triggeredVoyageEvents: string[];
  primaryQuest: QuestRuntimeView | null;
  allQuests: QuestRuntimeView[];
}

export interface VoyagePersistenceHooks {
  exportShipState: () => SerializedVoyageShipState;
  restoreShipState: (state: Partial<SerializedVoyageShipState> | undefined) => void;
  resetShipState: () => void;
  getLocationMode: () => LocationMode;
  getPlayerHeading: () => number;
  restoreLandPosition: (pos: [number, number, number], heading?: number) => void;
  exportDialogueState: () => { flags: string[]; visitedOptions: string[] };
  restoreDialogueState: (flags: string[], visitedOptions: string[]) => void;
  resetDialogueState: () => void;
}

const AUTOSAVE_SLOT_ID = 'autosave';

/**
 * Modular, data-driven quest & Act I story sequence engine for ATLAS ZERO (Task 4).
 *
 * Drives the complete 10-20 minute opening sequence on board the Meridian:
 * - Scene 1: Awakening (atmospheric prologue banner, fast control handoff)
 * - Scene 2: Ship exploration ("Осмотрите корабль. Капитан оставил кое-что для вас")
 * - Scene 3: Captain Adrian Vale's Letter (key story document -> directs to Atlas Zero)
 * - Scene 4: Atlas Zero interactive chart (Iliar anomaly -> registry check -> owner archive reveal)
 * - Scene 5: First mystery goal ("Разобраться, почему Атлас знает ваше имя")
 *            + Expedition readiness checklist (nav_instruments, helm, supply_crates -> finale)
 *
 * Persists automatically via EngineExtensionRegistry's localStorage SaveSlot system
 * and guarantees zero duplicate event triggers across repeated interactions or reloads.
 */
export class StorySequenceSystem {
  private readonly bus: EventBus;
  private readonly journal: JournalSystem;
  private readonly extensions: EngineExtensionRegistry;
  private readonly getPlayerPos: () => [number, number, number];
  private readonly setPlayerPos: (pos: [number, number, number]) => void;
  private readonly voyageHooks?: VoyagePersistenceHooks;
  private readonly unsubs: Array<() => void> = [];

  private readonly questDefinitions: QuestDefinition[] = [
    {
      id: 'quest_explore_meridian',
      title: 'Осмотрите корабль. Капитан оставил кое-что для вас',
      summary:
        'Пройдитесь по палубе «Меридиана», осмотрите судовой журнал и найдите послание капитана Эдриана Вейла у капитанской каюты.',
      category: 'main',
      steps: [
        {
          id: 'step_read_vale_letter',
          label: 'Найти и прочесть письмо капитана Эдриана Вейла',
          targetObjectId: 'captain_chest',
        },
      ],
    },
    {
      id: 'quest_study_atlas',
      title: 'Изучить «Атлас Нуля» на картографическом столе',
      summary:
        'Письмо капитана предупреждает не доверять первой карте. Откройте «Атлас Нуля» в центре палубы и проверьте аномальную отметку.',
      category: 'main',
      steps: [
        {
          id: 'step_atlas_iliar',
          label: 'Изучить отметку «Илиар» и запись Атласа',
          targetObjectId: 'atlas',
        },
      ],
    },
    {
      id: 'quest_prepare_meridian',
      title: 'Подготовить «Меридиан» к выходу в море',
      summary:
        'Проверьте ключевые системы корабля перед отплытием: навигационные приборы, штурвал с компасом и экспедиционные ящики на правом борту.',
      category: 'expedition',
      steps: [
        {
          id: 'step_prep_nav',
          label: 'Осмотреть навигационные приборы',
          targetObjectId: 'nav_instruments',
        },
        {
          id: 'step_prep_helm',
          label: 'Проверить штурвал и компас',
          targetObjectId: 'helm',
        },
        {
          id: 'step_prep_crates',
          label: 'Проверить экспедиционные ящики',
          targetObjectId: 'supply_crates',
        },
      ],
    },
    {
      id: 'quest_sail_caldera',
      title: 'Выведите «Меридиан» в море',
      summary:
        'Координаты подтверждены. Встаньте за штурвал «Меридиана», проведите корабль через Пролив Морвена мимо Западного маяка и прибудьте в торговый порт Кальдера.',
      category: 'main',
      steps: [
        {
          id: 'step_take_helm',
          label: 'Встать за штурвал «Меридиана» (E на квартердеке)',
          targetObjectId: 'helm',
        },
        {
          id: 'step_wp_channel',
          label: 'Пройти Пролив Морвена',
        },
        {
          id: 'step_wp_lighthouse',
          label: 'Обогнуть Западный маяк',
        },
        {
          id: 'step_arrive_caldera',
          label: 'Войти в гавань и прибыть в порт Кальдера',
        },
      ],
    },
    {
      id: 'quest_foreign_entry',
      title: 'Чужая запись',
      summary:
        'Смотритель причала Лоренц Келл упомянул загадочную запись в четвёртом томе старого портового реестра: «Меридиан» значится прибывшим в Кальдеру задолго до своей постройки. Проверьте Портовый архив на площади.',
      category: 'main',
      steps: [
        {
          id: 'step_disembark_caldera',
          label: 'Сойти по трапу с «Меридиана» на Главный причал Кальдеры',
          targetObjectId: 'gangway_to_land',
        },
        {
          id: 'step_meet_clerk',
          label: 'Поговорить со смотрителем причала Лоренцем Келлом о реестре',
          targetObjectId: 'npc_harbor_clerk',
        },
        {
          id: 'step_read_old_registry',
          label: 'Найти Портовый архив и изучить «Старый портовый реестр (Том IV)»',
          targetObjectId: 'old_port_registry',
        },
        {
          id: 'step_report_clerk_registry',
          label: 'Вернуться к Лоренцу Келлу и сверить найденную запись',
          targetObjectId: 'npc_harbor_clerk',
        },
      ],
    },
    {
      id: 'quest_atlas_mystery',
      title: 'Разобраться, почему Атлас знает ваше имя',
      summary:
        'В архиве Атласа Нуля обнаружена запись о его владельце, связанная с исчезнувшим 412 лет назад городом Илиар. Ответ ждёт за горизонтом Эйдора.',
      category: 'mystery',
      steps: [
        {
          id: 'step_mystery_coordinates',
          label: 'Сверить новые координаты Атласа и подняться к Старой Обсерватории Кальдеры',
        },
      ],
    },
  ];

  private stage: StoryStageId = 'explore_ship';
  private introShown = false;
  private finaleShown = false;
  private hasDisembarked = false;
  private calderaRegistryRevealed = false;
  private atlasIliarRevealed = false;
  private atlasOwnerRecordRevealed = false;

  private readonly readDocuments = new Set<string>();
  private readonly inspectedObjects = new Set<string>();
  private readonly completedStepIds = new Set<string>();
  private readonly completedQuestIds = new Set<string>();
  private readonly activeQuestIds = new Set<string>(['quest_explore_meridian']);
  private readonly triggeredVoyageEvents = new Set<string>();

  private loadedFromSave = false;

  constructor(
    bus: EventBus,
    journal: JournalSystem,
    extensions: EngineExtensionRegistry,
    getPlayerPos: () => [number, number, number],
    setPlayerPos: (pos: [number, number, number]) => void,
    voyageHooks?: VoyagePersistenceHooks
  ) {
    this.bus = bus;
    this.journal = journal;
    this.extensions = extensions;
    this.getPlayerPos = getPlayerPos;
    this.setPlayerPos = setPlayerPos;
    this.voyageHooks = voyageHooks;

    this.loadedFromSave = this.tryRestoreFromAutosave();

    this.unsubs.push(
      bus.on('helm:modeChanged', ({ active }) => {
        if (active) this.handleHelmTaken();
      }),
      bus.on('voyage:waypointReached', ({ waypointId }) => {
        this.handleWaypointReached(waypointId);
      }),
      bus.on('voyage:arrived', () => {
        this.handlePortCalderaArrived();
      }),
      bus.on('voyage:stateChanged', () => {
        this.persistProgress();
      })
    );
  }

  public dispose(): void {
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
  }

  public isLoadedFromSave(): boolean {
    return this.loadedFromSave;
  }

  /**
   * Starts Scene 1 (Awakening) on a brand-new journey or quietly resumes from saved progress.
   */
  public startOrResume(): void {
    if (!this.introShown) {
      this.introShown = true;
      this.bus.emit('story:banner', {
        kicker: 'Акт I · Палуба «Меридиана»',
        text: 'Море было спокойным уже три дня. Слишком спокойным для этого времени года.',
        durationMs: 6500,
        kind: 'prologue',
      });
      this.bus.emit('toast:show', {
        title: 'Новая задача',
        message: 'Осмотрите корабль. Капитан оставил кое-что для вас',
        kind: 'info',
      });
      this.persistProgress();
    } else if (this.loadedFromSave) {
      const active = this.getPrimaryQuest();
      this.bus.emit('toast:show', {
        title: 'Прогресс восстановлен',
        message: active ? active.definition.title : 'Экспедиция «Меридиана» готова к отплытию',
        kind: 'info',
      });
    }
    this.emitUpdated();
  }

  /**
   * Called when the player interacts with Captain Vale's Chest / Letter.
   */
  public openCaptainLetter(): void {
    this.inspectedObjects.add('captain_chest');
    const alreadyRead = this.readDocuments.has('letter_adrian_vale');
    this.bus.emit('audio:sfx', { effect: 'parchment' });
    this.bus.emit('story:letterOpen', { alreadyRead });
  }

  /**
   * Called once the player reads / acknowledges Captain Adrian Vale's letter inside LetterModal.
   * Idempotent: repeated reads never re-award notifications or overwrite later stages.
   */
  public markCaptainLetterRead(): boolean {
    if (this.readDocuments.has('letter_adrian_vale')) {
      return false;
    }

    this.readDocuments.add('letter_adrian_vale');
    this.completedStepIds.add('step_read_vale_letter');
    this.completedQuestIds.add('quest_explore_meridian');
    this.activeQuestIds.delete('quest_explore_meridian');

    this.journal.unlockDiscovery('entry_captain_chest', 'obj_captain_letter');

    if (this.stage === 'explore_ship') {
      this.stage = 'inspect_atlas';
      this.activeQuestIds.add('quest_study_atlas');
      this.bus.emit('toast:show', {
        title: 'Найден сюжетный документ',
        message: 'Письмо Эдриана Вейла сохранено. Изучите «Атлас Нуля» на картографическом столе',
        kind: 'discovery',
      });
    }

    this.persistProgress();
    this.emitUpdated();
    return true;
  }

  /**
   * Called when the player interacts with the Atlas Zero on the Cartographer's Table.
   */
  public openAtlasZero(): void {
    this.inspectedObjects.add('atlas');
    this.bus.emit('audio:sfx', { effect: 'parchment' });
    this.bus.emit('story:atlasOpen', {
      iliarRevealed: this.atlasIliarRevealed,
      ownerRecordRevealed: this.atlasOwnerRecordRevealed,
      letterRead: this.readDocuments.has('letter_adrian_vale'),
      calderaRegistryRevealed: this.calderaRegistryRevealed,
    });
  }

  /**
   * Task 6: Called when the player crosses the gangway from the berthed Meridian onto Port Caldera.
   */
  public markDisembarked(): boolean {
    const firstTime = !this.hasDisembarked;
    this.hasDisembarked = true;
    this.completedStepIds.add('step_disembark_caldera');
    if (!this.completedQuestIds.has('quest_foreign_entry')) {
      this.activeQuestIds.add('quest_foreign_entry');
    }

    if (firstTime) {
      this.journal.unlockDiscovery('entry_caldera_disembark');
      this.bus.emit('story:banner', {
        kicker: 'Первая высадка · Порт Кальдера',
        text: 'После нескольких дней в море земля под ногами кажется непривычно неподвижной.',
        durationMs: 6200,
        kind: 'prologue',
      });
      this.bus.emit('toast:show', {
        title: 'Вы сошли на берег Кальдеры',
        message: 'Поговорите со смотрителем Главного причала Лоренцем Келлом',
        kind: 'discovery',
      });
    }

    this.persistProgress();
    this.emitUpdated();
    return firstTime;
  }

  public startForeignEntryQuest(): void {
    this.completedStepIds.add('step_disembark_caldera');
    this.completedStepIds.add('step_meet_clerk');
    if (!this.completedQuestIds.has('quest_foreign_entry')) {
      const wasActive = this.activeQuestIds.has('quest_foreign_entry');
      this.activeQuestIds.add('quest_foreign_entry');
      this.bus.emit('toast:show', {
        title: wasActive ? 'Задание обновлено: «Чужая запись»' : 'Новое задание: «Чужая запись»',
        message: 'Найдите Портовый архив на Портовой площади и изучите четвёртый том реестра',
        kind: 'discovery',
      });
    }
    this.persistProgress();
    this.emitUpdated();
  }

  public markOldPortRegistryRead(): boolean {
    const firstTime = !this.calderaRegistryRevealed;
    this.calderaRegistryRevealed = true;
    this.readDocuments.add('doc_old_port_registry');
    this.inspectedObjects.add('old_port_registry');
    this.completedStepIds.add('step_disembark_caldera');
    this.completedStepIds.add('step_meet_clerk');
    this.completedStepIds.add('step_read_old_registry');
    if (!this.completedQuestIds.has('quest_foreign_entry')) {
      this.activeQuestIds.add('quest_foreign_entry');
    }

    if (firstTime) {
      this.journal.unlockDiscovery('entry_foreign_registry_record');
      this.bus.emit('toast:show', {
        title: 'Атлас и Журнал обновлены',
        message: 'Обнаружена аномальная запись «Меридиана»! Вернитесь к Лоренцу Келлу на причал',
        kind: 'discovery',
      });
    }

    this.persistProgress();
    this.emitUpdated();
    return firstTime;
  }

  public completeForeignEntryQuest(): boolean {
    if (this.completedQuestIds.has('quest_foreign_entry')) return false;
    this.calderaRegistryRevealed = true;
    this.completedStepIds.add('step_disembark_caldera');
    this.completedStepIds.add('step_meet_clerk');
    this.completedStepIds.add('step_read_old_registry');
    this.completedStepIds.add('step_report_clerk_registry');
    this.completedQuestIds.add('quest_foreign_entry');
    this.activeQuestIds.delete('quest_foreign_entry');
    this.activeQuestIds.add('quest_atlas_mystery');

    this.journal.unlockDiscovery('entry_foreign_registry_record');
    this.journal.unlockDiscovery('entry_caldera_observatory_lead');

    this.bus.emit('story:banner', {
      kicker: 'Расследование в порту завершено',
      text: 'Чужая запись в портовом реестре подлинна. След капитана Эдриана Вейла ведёт к Старой Обсерватории на верхнем утёсе Кальдеры.',
      durationMs: 7800,
      kind: 'finale',
    });
    this.bus.emit('toast:show', {
      title: 'Задание «Чужая запись» выполнено',
      message: 'Журнал и Атлас обновлены новой зацепкой экспедиции',
      kind: 'discovery',
    });

    this.persistProgress();
    this.emitUpdated();
    return true;
  }

  /**
   * Step 4a: Player clicks the anomalous "Илиар" pin inside AtlasModal.
   */
  public markAtlasIliarRevealed(): boolean {
    if (this.atlasIliarRevealed) return false;
    this.atlasIliarRevealed = true;
    this.readDocuments.add('atlas_iliar_entry');
    this.journal.unlockDiscovery('entry_atlas_zero', 'obj_inspect_atlas');
    this.persistProgress();
    this.emitUpdated();
    return true;
  }

  /**
   * Step 4b -> Scene 5: Atlas reveals the mysterious archive line about its owner,
   * unlocking the mystery goal and the Meridian departure preparation checklist.
   */
  public markAtlasOwnerRecordRevealed(): boolean {
    if (this.atlasOwnerRecordRevealed) return false;
    this.atlasIliarRevealed = true;
    this.atlasOwnerRecordRevealed = true;
    this.readDocuments.add('atlas_owner_record');

    this.completedStepIds.add('step_atlas_iliar');
    this.completedQuestIds.add('quest_study_atlas');
    this.activeQuestIds.delete('quest_study_atlas');

    // If the player opened Atlas before reading the letter, also advance smoothly into Scene 5
    this.journal.unlockDiscovery('entry_atlas_zero', 'obj_inspect_atlas');
    this.journal.unlockDiscovery('entry_atlas_owner_mystery');

    if (this.stage === 'explore_ship' || this.stage === 'inspect_atlas') {
      this.stage = 'prepare_expedition';
      this.activeQuestIds.add('quest_prepare_meridian');
      this.activeQuestIds.add('quest_atlas_mystery');

      this.bus.emit('toast:show', {
        title: 'Новое поручение',
        message: 'Подготовить «Меридиан» к выходу в море (приборы, штурвал, ящики)',
        kind: 'discovery',
      });
    }

    this.persistProgress();
    this.emitUpdated();
    return true;
  }

  /**
   * Called whenever the player inspects any ship object (nav_instruments, helm, supply_crates,
   * ship_bell, spyglass, anchor_capstan). Drives Scene 5 readiness steps idempotently.
   */
  public recordObjectInteraction(objectId: string): void {
    const firstTimeEver = !this.inspectedObjects.has(objectId);
    this.inspectedObjects.add(objectId);

    let progressed = firstTimeEver;

    // During Scene 5 (prepare_expedition), tick off the three departure readiness stations
    if (this.stage === 'prepare_expedition') {
      const prepQuest = this.questDefinitions.find((q) => q.id === 'quest_prepare_meridian');
      const matchingStep = prepQuest?.steps.find((s) => s.targetObjectId === objectId);
      if (matchingStep && !this.completedStepIds.has(matchingStep.id)) {
        this.completedStepIds.add(matchingStep.id);
        progressed = true;

        const doneCount = prepQuest!.steps.filter((s) => this.completedStepIds.has(s.id)).length;
        const totalCount = prepQuest!.steps.length;

        if (doneCount < totalCount) {
          this.bus.emit('toast:show', {
            title: `Подготовка судна (${doneCount}/${totalCount})`,
            message: `${matchingStep.label} — выполнено`,
            kind: 'discovery',
          });
        } else {
          this.completeExpeditionPreparation();
        }
      }
    }

    if (progressed) {
      this.persistProgress();
      this.emitUpdated();
    }
  }

  private completeExpeditionPreparation(): void {
    if (this.finaleShown) return;
    this.finaleShown = true;
    this.stage = 'voyage_to_caldera';
    this.completedQuestIds.add('quest_prepare_meridian');
    this.activeQuestIds.delete('quest_prepare_meridian');
    this.activeQuestIds.add('quest_sail_caldera');
    this.activeQuestIds.add('quest_atlas_mystery');

    this.journal.unlockDiscovery('entry_expedition_ready');

    this.bus.emit('story:banner', {
      kicker: 'Этап 2 · Выход в море',
      text: 'Координаты подтверждены. Кальдера остаётся последним известным ориентиром перед началом экспедиции.',
      durationMs: 8500,
      kind: 'finale',
    });

    this.bus.emit('toast:show', {
      title: 'Новая задача: морской переход',
      message: 'Выведите «Меридиан» в море — подойдите к штурвалу на квартердеке (E)',
      kind: 'discovery',
    });
  }

  private handleHelmTaken(): void {
    this.inspectedObjects.add('helm');
    // Also activate voyage smoothly if player takes the helm directly after reading/exploring
    if (this.stage === 'voyage_to_caldera' || this.activeQuestIds.has('quest_sail_caldera')) {
      if (!this.completedStepIds.has('step_take_helm')) {
        this.completedStepIds.add('step_take_helm');
        this.journal.unlockDiscovery('entry_voyage_departed');
        this.bus.emit('toast:show', {
          title: 'За штурвалом «Меридиана»',
          message: 'W/S — парусная тяга, A/D — руль. Держите курс по буям на порт Кальдера',
          kind: 'discovery',
        });
        this.persistProgress();
        this.emitUpdated();
      }
    } else if (this.stage !== 'caldera_arrived' && !this.triggeredVoyageEvents.has('early_helm_hint')) {
      this.triggeredVoyageEvents.add('early_helm_hint');
      this.journal.unlockDiscovery('entry_voyage_departed');
      this.bus.emit('toast:show', {
        title: 'Штурвал «Меридиана»',
        message: 'W/S — паруса, A/D — курс, E/Esc — сойти со штурвала',
        kind: 'info',
      });
      this.persistProgress();
    }
  }

  private handleWaypointReached(waypointId: string): void {
    const wp = CALDERA_SEA_ROUTE.find((w) => w.id === waypointId);
    if (!wp) return;

    const eventKey = `wp_${waypointId}`;
    const firstTime = !this.triggeredVoyageEvents.has(eventKey);
    if (firstTime) {
      this.triggeredVoyageEvents.add(eventKey);
      this.bus.emit('story:banner', {
        kicker: wp.eventKicker,
        text: wp.eventText,
        durationMs: 6500,
        kind: 'prologue',
      });
      this.bus.emit('toast:show', {
        title: `Ориентир пройден: ${wp.name}`,
        message: 'Курс обновлён на следующий буй маршрута',
        kind: 'discovery',
      });
    }

    if (waypointId === 'wp_channel') {
      this.completedStepIds.add('step_take_helm');
      this.completedStepIds.add('step_wp_channel');
    } else if (waypointId === 'wp_lighthouse') {
      this.completedStepIds.add('step_take_helm');
      this.completedStepIds.add('step_wp_channel');
      this.completedStepIds.add('step_wp_lighthouse');
    }

    this.persistProgress();
    this.emitUpdated();
  }

  private handlePortCalderaArrived(): void {
    if (this.stage === 'caldera_arrived') return;

    this.stage = 'caldera_arrived';
    this.extensions.setActiveRegionId('port_caldera');
    this.completedStepIds.add('step_take_helm');
    this.completedStepIds.add('step_wp_channel');
    this.completedStepIds.add('step_wp_lighthouse');
    this.completedStepIds.add('step_arrive_caldera');
    this.completedQuestIds.add('quest_sail_caldera');
    this.activeQuestIds.delete('quest_sail_caldera');
    if (!this.completedQuestIds.has('quest_foreign_entry')) {
      this.activeQuestIds.add('quest_foreign_entry');
    }
    this.activeQuestIds.add('quest_atlas_mystery');

    this.journal.unlockDiscovery('entry_voyage_departed');
    this.journal.unlockDiscovery('entry_caldera_arrival');

    if (!this.triggeredVoyageEvents.has('caldera_arrived_banner')) {
      this.triggeredVoyageEvents.add('caldera_arrived_banner');
      this.bus.emit('story:banner', {
        kicker: 'Прибытие · Торговый порт Кальдера',
        text: '«Меридиан» ошвартован у каменного причала Кальдеры. Первый морской переход завершён — город древних архивов открыт перед экспедицией.',
        durationMs: 9500,
        kind: 'finale',
      });
      this.bus.emit('toast:show', {
        title: 'Прибытие в порт Кальдера',
        message: 'Задание «Выведите „Меридиан“ в море» выполнено',
        kind: 'discovery',
      });
    }

    this.persistProgress();
    this.emitUpdated();
  }

  public getPrimaryQuest(): QuestRuntimeView | null {
    // Prioritize immediate active deck/sea quest over long-term overarching mystery
    const priorityOrder = [
      'quest_explore_meridian',
      'quest_study_atlas',
      'quest_prepare_meridian',
      'quest_sail_caldera',
      'quest_foreign_entry',
      'quest_atlas_mystery',
    ];
    for (const qid of priorityOrder) {
      if (this.activeQuestIds.has(qid)) {
        return this.buildQuestView(qid);
      }
    }
    return null;
  }

  public getAllQuests(): QuestRuntimeView[] {
    return this.questDefinitions
      .map((def) => this.buildQuestView(def.id))
      .filter((v): v is QuestRuntimeView => v !== null);
  }

  private buildQuestView(questId: string): QuestRuntimeView | null {
    const def = this.questDefinitions.find((q) => q.id === questId);
    if (!def) return null;
    const status = this.completedQuestIds.has(def.id)
      ? 'completed'
      : this.activeQuestIds.has(def.id)
      ? 'active'
      : 'locked';
    const completedStepIds = def.steps
      .filter((s) => this.completedStepIds.has(s.id))
      .map((s) => s.id);
    return { definition: def, status, completedStepIds };
  }

  public getSnapshot(): StorySnapshot {
    return {
      stage: this.stage,
      introShown: this.introShown,
      finaleShown: this.finaleShown,
      hasDisembarked: this.hasDisembarked,
      calderaRegistryRevealed: this.calderaRegistryRevealed,
      readDocuments: [...this.readDocuments],
      atlasIliarRevealed: this.atlasIliarRevealed,
      atlasOwnerRecordRevealed: this.atlasOwnerRecordRevealed,
      inspectedObjects: [...this.inspectedObjects],
      completedStepIds: [...this.completedStepIds],
      completedQuestIds: [...this.completedQuestIds],
      activeQuestIds: [...this.activeQuestIds],
      triggeredVoyageEvents: [...this.triggeredVoyageEvents],
      primaryQuest: this.getPrimaryQuest(),
      allQuests: this.getAllQuests(),
    };
  }

  public persistProgress(): boolean {
    const journalState = this.journal.exportState();
    const pos = this.getPlayerPos();
    const shipState = this.voyageHooks?.exportShipState();
    const locationMode = this.voyageHooks?.getLocationMode() ?? 'ship';
    const playerHeading = this.voyageHooks?.getPlayerHeading() ?? 0;
    const dialogueState = this.voyageHooks?.exportDialogueState() ?? { flags: [], visitedOptions: [] };
    return this.extensions.saveSlot(AUTOSAVE_SLOT_ID, {
      activeRegionId: this.stage === 'caldera_arrived' ? 'port_caldera' : this.extensions.getActiveRegionId(),
      playerPosition: pos,
      unlockedEntryIds: journalState.unlockedEntryIds,
      completedObjectiveIds: journalState.completedObjectiveIds,
      worldFlags: {
        storyStage: this.stage,
        introShown: this.introShown,
        finaleShown: this.finaleShown,
        hasDisembarked: this.hasDisembarked,
        calderaRegistryRevealed: this.calderaRegistryRevealed,
        locationMode,
        playerHeading: Number(playerHeading.toFixed(4)),
        atlasIliarRevealed: this.atlasIliarRevealed,
        atlasOwnerRecordRevealed: this.atlasOwnerRecordRevealed,
        readDocumentsJson: JSON.stringify([...this.readDocuments]),
        inspectedObjectsJson: JSON.stringify([...this.inspectedObjects]),
        completedStepIdsJson: JSON.stringify([...this.completedStepIds]),
        completedQuestIdsJson: JSON.stringify([...this.completedQuestIds]),
        activeQuestIdsJson: JSON.stringify([...this.activeQuestIds]),
        triggeredVoyageEventsJson: JSON.stringify([...this.triggeredVoyageEvents]),
        dialogueFlagsJson: JSON.stringify(dialogueState.flags),
        dialogueVisitedJson: JSON.stringify(dialogueState.visitedOptions),
        voyageShipJson: shipState ? JSON.stringify(shipState) : '',
      },
      rewriteSnapshot: {
        versionId: this.calderaRegistryRevealed
          ? 'caldera_registry_v2'
          : this.atlasIliarRevealed
          ? 'iliar_detected_v1'
          : 'baseline_v0',
        activeRegionIds: [this.stage === 'caldera_arrived' ? 'port_caldera' : this.extensions.getActiveRegionId()],
        alteredLandmarks: {
          ...(this.atlasIliarRevealed ? { iliar: 'shifted' as const } : {}),
          ...(this.calderaRegistryRevealed ? { caldera_archive: 'shifted' as const } : {}),
        },
        evidenceScore: journalState.unlockedEntryIds.length,
      },
    });
  }

  private tryRestoreFromAutosave(): boolean {
    const saved = this.extensions.loadSlot(AUTOSAVE_SLOT_ID);
    if (!saved) return false;

    const flags = saved.worldFlags ?? {};
    const parseList = (key: string): string[] => {
      const raw = flags[key];
      if (typeof raw !== 'string') return [];
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
      } catch {
        return [];
      }
    };

    const savedStage = flags.storyStage;
    if (
      savedStage === 'explore_ship' ||
      savedStage === 'inspect_atlas' ||
      savedStage === 'prepare_expedition' ||
      savedStage === 'voyage_to_caldera' ||
      savedStage === 'caldera_arrived'
    ) {
      this.stage = savedStage;
    } else if (savedStage === 'sequence_complete') {
      // Smoothly upgrade pre-Task-5 completed saves into the new Sea Voyage stage!
      this.stage = 'voyage_to_caldera';
    }

    this.introShown = Boolean(flags.introShown);
    this.finaleShown = Boolean(flags.finaleShown);
    this.hasDisembarked = Boolean(flags.hasDisembarked);
    this.calderaRegistryRevealed = Boolean(flags.calderaRegistryRevealed);
    this.atlasIliarRevealed = Boolean(flags.atlasIliarRevealed);
    this.atlasOwnerRecordRevealed = Boolean(flags.atlasOwnerRecordRevealed);

    this.readDocuments.clear();
    for (const id of parseList('readDocumentsJson')) this.readDocuments.add(id);

    this.inspectedObjects.clear();
    for (const id of parseList('inspectedObjectsJson')) this.inspectedObjects.add(id);

    this.completedStepIds.clear();
    for (const id of parseList('completedStepIdsJson')) this.completedStepIds.add(id);

    this.completedQuestIds.clear();
    for (const id of parseList('completedQuestIdsJson')) this.completedQuestIds.add(id);

    this.triggeredVoyageEvents.clear();
    for (const id of parseList('triggeredVoyageEventsJson')) this.triggeredVoyageEvents.add(id);

    const savedActive = parseList('activeQuestIdsJson');
    if (savedActive.length > 0) {
      this.activeQuestIds.clear();
      for (const id of savedActive) this.activeQuestIds.add(id);
    }
    if (this.stage === 'voyage_to_caldera' && !this.completedQuestIds.has('quest_sail_caldera')) {
      this.activeQuestIds.add('quest_sail_caldera');
    }
    // Seamlessly activate Task 6 "Чужая запись" when restoring a Task 5 caldera_arrived save!
    if (this.stage === 'caldera_arrived' && !this.completedQuestIds.has('quest_foreign_entry')) {
      this.activeQuestIds.add('quest_foreign_entry');
    }

    this.journal.restoreState(saved.unlockedEntryIds ?? [], saved.completedObjectiveIds ?? []);

    // Restore ship coordinates, heading, sail trim, and reached waypoints FIRST so gangway & land align
    if (this.voyageHooks && typeof flags.voyageShipJson === 'string' && flags.voyageShipJson.length > 2) {
      try {
        const parsedShip = JSON.parse(flags.voyageShipJson) as Partial<SerializedVoyageShipState>;
        this.voyageHooks.restoreShipState(parsedShip);
      } catch {
        // Ignore malformed voyageShipJson gracefully
      }
    }

    // Restore dialogue flags
    this.voyageHooks?.restoreDialogueState(
      parseList('dialogueFlagsJson'),
      parseList('dialogueVisitedJson')
    );

    const savedLocMode: LocationMode = flags.locationMode === 'land' ? 'land' : 'ship';
    const savedHeading = typeof flags.playerHeading === 'number' && Number.isFinite(flags.playerHeading)
      ? flags.playerHeading
      : undefined;

    if (
      Array.isArray(saved.playerPosition) &&
      saved.playerPosition.length === 3 &&
      saved.playerPosition.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      if (savedLocMode === 'land' && this.voyageHooks) {
        this.voyageHooks.restoreLandPosition(saved.playerPosition, savedHeading);
      } else {
        this.setPlayerPos(saved.playerPosition);
      }
    }

    if (this.stage === 'caldera_arrived' || saved.activeRegionId === 'port_caldera') {
      this.extensions.setActiveRegionId('port_caldera');
    } else {
      this.extensions.setActiveRegionId('meridian_anchorage');
    }

    return true;
  }

  /**
   * Resets Act I + Sea Voyage + Port Caldera progression & clears autosave so the player can replay cleanly.
   */
  public resetProgress(): void {
    this.extensions.clearSlot(AUTOSAVE_SLOT_ID);
    this.stage = 'explore_ship';
    this.introShown = false;
    this.finaleShown = false;
    this.hasDisembarked = false;
    this.calderaRegistryRevealed = false;
    this.atlasIliarRevealed = false;
    this.atlasOwnerRecordRevealed = false;
    this.readDocuments.clear();
    this.inspectedObjects.clear();
    this.completedStepIds.clear();
    this.completedQuestIds.clear();
    this.triggeredVoyageEvents.clear();
    this.activeQuestIds.clear();
    this.activeQuestIds.add('quest_explore_meridian');
    this.loadedFromSave = false;
    this.extensions.setActiveRegionId('meridian_anchorage');
    this.voyageHooks?.resetShipState();
    this.voyageHooks?.resetDialogueState();
    this.journal.resetState();
    this.startOrResume();
  }

  private emitUpdated(): void {
    this.bus.emit('story:updated', { stage: this.stage });
  }
}
