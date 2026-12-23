import type { EventBus } from '../core/EventBus';
import type { EngineExtensionRegistry } from './EngineExtensionRegistry';
import type { JournalSystem } from './JournalSystem';

export type StoryStageId =
  | 'explore_ship'
  | 'inspect_atlas'
  | 'prepare_expedition'
  | 'sequence_complete';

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
  readDocuments: string[];
  atlasIliarRevealed: boolean;
  atlasOwnerRecordRevealed: boolean;
  inspectedObjects: string[];
  completedStepIds: string[];
  completedQuestIds: string[];
  activeQuestIds: string[];
  primaryQuest: QuestRuntimeView | null;
  allQuests: QuestRuntimeView[];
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
      id: 'quest_atlas_mystery',
      title: 'Разобраться, почему Атлас знает ваше имя',
      summary:
        'В архиве Атласа Нуля обнаружена запись о его владельце, связанная с исчезнувшим 412 лет назад городом Илиар. Ответ ждёт за горизонтом Эйдора.',
      category: 'mystery',
      steps: [
        {
          id: 'step_mystery_coordinates',
          label: 'Сверить новые координаты Атласа после выхода в море (продолжение истории)',
        },
      ],
    },
  ];

  private stage: StoryStageId = 'explore_ship';
  private introShown = false;
  private finaleShown = false;
  private atlasIliarRevealed = false;
  private atlasOwnerRecordRevealed = false;

  private readonly readDocuments = new Set<string>();
  private readonly inspectedObjects = new Set<string>();
  private readonly completedStepIds = new Set<string>();
  private readonly completedQuestIds = new Set<string>();
  private readonly activeQuestIds = new Set<string>(['quest_explore_meridian']);

  private loadedFromSave = false;

  constructor(
    bus: EventBus,
    journal: JournalSystem,
    extensions: EngineExtensionRegistry,
    getPlayerPos: () => [number, number, number],
    setPlayerPos: (pos: [number, number, number]) => void
  ) {
    this.bus = bus;
    this.journal = journal;
    this.extensions = extensions;
    this.getPlayerPos = getPlayerPos;
    this.setPlayerPos = setPlayerPos;

    this.loadedFromSave = this.tryRestoreFromAutosave();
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
    });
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
    this.stage = 'sequence_complete';
    this.completedQuestIds.add('quest_prepare_meridian');
    this.activeQuestIds.delete('quest_prepare_meridian');
    this.activeQuestIds.add('quest_atlas_mystery');

    this.journal.unlockDiscovery('entry_expedition_ready');

    this.bus.emit('story:banner', {
      kicker: 'Первая последовательность завершена',
      text: 'Экспедиция готова. Но координаты, появившиеся в Атласе, не соответствуют ни одной известной карте.',
      durationMs: 9000,
      kind: 'finale',
    });

    this.bus.emit('toast:show', {
      title: '«Меридиан» готов к выходу в море',
      message: 'Запись добавлена в судовой журнал',
      kind: 'discovery',
    });
  }

  public getPrimaryQuest(): QuestRuntimeView | null {
    // Prioritize immediate active deck quest over long-term overarching mystery
    const priorityOrder = [
      'quest_explore_meridian',
      'quest_study_atlas',
      'quest_prepare_meridian',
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
      readDocuments: [...this.readDocuments],
      atlasIliarRevealed: this.atlasIliarRevealed,
      atlasOwnerRecordRevealed: this.atlasOwnerRecordRevealed,
      inspectedObjects: [...this.inspectedObjects],
      completedStepIds: [...this.completedStepIds],
      completedQuestIds: [...this.completedQuestIds],
      activeQuestIds: [...this.activeQuestIds],
      primaryQuest: this.getPrimaryQuest(),
      allQuests: this.getAllQuests(),
    };
  }

  public persistProgress(): boolean {
    const journalState = this.journal.exportState();
    const pos = this.getPlayerPos();
    return this.extensions.saveSlot(AUTOSAVE_SLOT_ID, {
      activeRegionId: this.extensions.getActiveRegionId(),
      playerPosition: pos,
      unlockedEntryIds: journalState.unlockedEntryIds,
      completedObjectiveIds: journalState.completedObjectiveIds,
      worldFlags: {
        storyStage: this.stage,
        introShown: this.introShown,
        finaleShown: this.finaleShown,
        atlasIliarRevealed: this.atlasIliarRevealed,
        atlasOwnerRecordRevealed: this.atlasOwnerRecordRevealed,
        readDocumentsJson: JSON.stringify([...this.readDocuments]),
        inspectedObjectsJson: JSON.stringify([...this.inspectedObjects]),
        completedStepIdsJson: JSON.stringify([...this.completedStepIds]),
        completedQuestIdsJson: JSON.stringify([...this.completedQuestIds]),
        activeQuestIdsJson: JSON.stringify([...this.activeQuestIds]),
      },
      rewriteSnapshot: {
        versionId: this.atlasIliarRevealed ? 'iliar_detected_v1' : 'baseline_v0',
        activeRegionIds: [this.extensions.getActiveRegionId()],
        alteredLandmarks: this.atlasIliarRevealed ? { iliar: 'shifted' } : {},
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
      savedStage === 'sequence_complete'
    ) {
      this.stage = savedStage;
    }

    this.introShown = Boolean(flags.introShown);
    this.finaleShown = Boolean(flags.finaleShown);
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

    const savedActive = parseList('activeQuestIdsJson');
    if (savedActive.length > 0) {
      this.activeQuestIds.clear();
      for (const id of savedActive) this.activeQuestIds.add(id);
    }

    this.journal.restoreState(saved.unlockedEntryIds ?? [], saved.completedObjectiveIds ?? []);

    if (
      Array.isArray(saved.playerPosition) &&
      saved.playerPosition.length === 3 &&
      saved.playerPosition.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      this.setPlayerPos(saved.playerPosition);
    }

    return true;
  }

  /**
   * Resets Act I progression & clears autosave so the player can replay from Scene 1 cleanly.
   */
  public resetProgress(): void {
    this.extensions.clearSlot(AUTOSAVE_SLOT_ID);
    this.stage = 'explore_ship';
    this.introShown = false;
    this.finaleShown = false;
    this.atlasIliarRevealed = false;
    this.atlasOwnerRecordRevealed = false;
    this.readDocuments.clear();
    this.inspectedObjects.clear();
    this.completedStepIds.clear();
    this.completedQuestIds.clear();
    this.activeQuestIds.clear();
    this.activeQuestIds.add('quest_explore_meridian');
    this.loadedFromSave = false;
    this.journal.resetState();
    this.startOrResume();
  }

  private emitUpdated(): void {
    this.bus.emit('story:updated', { stage: this.stage });
  }
}
