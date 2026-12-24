import type { EventBus } from '../core/EventBus';
import type { DialogueViewState } from '../core/types';

export interface DialogueOptionDef {
  id: string;
  label: string;
  nextNodeId?: string; // Omit to close dialogue
  requiresFlags?: string[];
  forbidsFlags?: string[];
  setsFlags?: string[];
  actionId?: string;
}

export interface DialogueNodeDef {
  id: string;
  paragraphs: string[];
  note?: string;
  options: DialogueOptionDef[];
}

export interface NpcDialogueScript {
  npcId: string;
  npcName: string;
  npcRole: string;
  accentColor: string;
  resolveEntryNodeId: (flags: ReadonlySet<string>) => string;
  nodes: Record<string, DialogueNodeDef>;
}

export interface DialogueActionContext {
  npcId: string;
  optionId: string;
  actionId: string;
}

/**
 * Universal data-driven dialogue engine for Port Caldera NPCs (Task 6 — Sections 6, 7 & 8).
 * Tracks persistent conversation flags, visited options, conditional branches, and story hooks.
 */
export class DialogueSystem {
  private readonly bus: EventBus;
  private readonly scripts = new Map<string, NpcDialogueScript>();
  private readonly flags = new Set<string>();
  private readonly visitedOptions = new Set<string>();
  private readonly onAction: (ctx: DialogueActionContext) => void;
  private readonly onFlagsChanged: () => void;

  private activeNpcId: string | null = null;
  private activeNodeId: string | null = null;

  constructor(
    bus: EventBus,
    onAction: (ctx: DialogueActionContext) => void,
    onFlagsChanged: () => void
  ) {
    this.bus = bus;
    this.onAction = onAction;
    this.onFlagsChanged = onFlagsChanged;

    for (const script of buildPortCalderaDialogues()) {
      this.scripts.set(script.npcId, script);
    }
  }

  public isOpen(): boolean {
    return this.activeNpcId !== null && this.activeNodeId !== null;
  }

  public getActiveNpcId(): string | null {
    return this.activeNpcId;
  }

  public hasFlag(flag: string): boolean {
    return this.flags.has(flag);
  }

  public setFlag(flag: string): void {
    if (this.flags.has(flag)) return;
    this.flags.add(flag);
    this.onFlagsChanged();
  }

  public startDialogue(npcId: string): boolean {
    const script = this.scripts.get(npcId);
    if (!script) return false;
    this.activeNpcId = npcId;
    this.activeNodeId = script.resolveEntryNodeId(this.flags);
    this.flags.add(`met_${npcId}`);
    this.bus.emit('audio:sfx', { effect: 'dialogue' });
    this.emitState();
    this.onFlagsChanged();
    return true;
  }

  public chooseOption(optionId: string): boolean {
    if (!this.activeNpcId || !this.activeNodeId) return false;
    const script = this.scripts.get(this.activeNpcId);
    const node = script?.nodes[this.activeNodeId];
    if (!script || !node) return false;

    const option = node.options.find((o) => o.id === optionId && this.isOptionVisible(o));
    if (!option) return false;

    this.visitedOptions.add(`${this.activeNpcId}:${option.id}`);
    if (option.setsFlags) {
      for (const f of option.setsFlags) this.flags.add(f);
    }

    this.bus.emit('audio:sfx', { effect: 'click' });

    if (option.actionId) {
      this.onAction({
        npcId: this.activeNpcId,
        optionId: option.id,
        actionId: option.actionId,
      });
    }

    if (option.nextNodeId && script.nodes[option.nextNodeId]) {
      this.activeNodeId = option.nextNodeId;
      this.emitState();
    } else {
      this.close();
    }

    this.onFlagsChanged();
    return true;
  }

  public chooseOptionByIndex(index: number): boolean {
    const view = this.getViewState();
    if (!view) return false;
    const opt = view.options[index];
    if (!opt) return false;
    return this.chooseOption(opt.id);
  }

  public close(): void {
    if (!this.activeNpcId) return;
    this.activeNpcId = null;
    this.activeNodeId = null;
    this.emitState();
  }

  public getViewState(): DialogueViewState | null {
    if (!this.activeNpcId || !this.activeNodeId) return null;
    const script = this.scripts.get(this.activeNpcId);
    const node = script?.nodes[this.activeNodeId];
    if (!script || !node) return null;

    return {
      npcId: script.npcId,
      npcName: script.npcName,
      npcRole: script.npcRole,
      accentColor: script.accentColor,
      nodeId: node.id,
      paragraphs: node.paragraphs,
      note: node.note,
      options: node.options
        .filter((o) => this.isOptionVisible(o))
        .map((o) => ({
          id: o.id,
          label: o.label,
          visited: this.visitedOptions.has(`${script.npcId}:${o.id}`),
        })),
    };
  }

  public exportState(): { flags: string[]; visitedOptions: string[] } {
    return {
      flags: [...this.flags],
      visitedOptions: [...this.visitedOptions],
    };
  }

  public restoreState(flags: string[], visitedOptions: string[] = []): void {
    this.flags.clear();
    for (const f of flags) this.flags.add(f);
    this.visitedOptions.clear();
    for (const v of visitedOptions) this.visitedOptions.add(v);
  }

  public resetState(): void {
    this.close();
    this.flags.clear();
    this.visitedOptions.clear();
  }

  private isOptionVisible(opt: DialogueOptionDef): boolean {
    if (opt.requiresFlags && opt.requiresFlags.some((f) => !this.flags.has(f))) {
      return false;
    }
    if (opt.forbidsFlags && opt.forbidsFlags.some((f) => this.flags.has(f))) {
      return false;
    }
    return true;
  }

  private emitState(): void {
    this.bus.emit('dialogue:updated', { state: this.getViewState() });
  }
}

function buildPortCalderaDialogues(): NpcDialogueScript[] {
  return [
    // 1. KEY NPC — Harbor Clerk Лоренц Келл (Sections 7 & 8)
    {
      npcId: 'npc_harbor_clerk',
      npcName: 'Лоренц Келл',
      npcRole: 'Смотритель Главного причала Кальдеры',
      accentColor: '#e4b862',
      resolveEntryNodeId: (flags) => {
        if (flags.has('quest_foreign_entry_completed')) return 'post_quest_greeting';
        if (flags.has('read_old_port_registry')) return 'registry_found_return';
        if (flags.has('met_npc_harbor_clerk')) return 'repeat_greeting';
        return 'first_meeting';
      },
      nodes: {
        first_meeting: {
          id: 'first_meeting',
          paragraphs: [
            'Смотритель поднимает взгляд от причальной книги, сверяет силуэт брига у кнехтов и на мгновение задерживает перо над строкой.',
            '«„Меридиан“... Давно его не видели у Главного причала. Судно записано на имя капитана Эдриана Вейла, но на палубе его нет. В Кальдере уже шепчутся, что последний поход Вейла оборвался не просто из-за шторма.»',
          ],
          note: 'Лоренц аккуратно ставит отметку о заходе судна в свежий портовый реестр.',
          options: [
            {
              id: 'ask_vale',
              label: 'Вы знали капитана Вейла?',
              nextNodeId: 'about_vale',
              setsFlags: ['clerk_asked_vale'],
              actionId: 'clerk_met',
            },
            {
              id: 'ask_archive',
              label: 'Мне нужно найти местный архив.',
              nextNodeId: 'about_archive',
              setsFlags: ['clerk_asked_archive', 'clerk_mentioned_registry'],
              actionId: 'start_foreign_entry_quest',
            },
            {
              id: 'ask_caldera',
              label: 'Что произошло в Кальдере за время моего отсутствия?',
              nextNodeId: 'about_caldera',
              setsFlags: ['clerk_asked_caldera'],
              actionId: 'clerk_met',
            },
          ],
        },
        repeat_greeting: {
          id: 'repeat_greeting',
          paragraphs: [
            '«„Меридиан“ стоит надёжно, швартовы проверены. Если ищете след капитана Вейла — советую не откладывать визит в Портовый архив на площади.»',
          ],
          options: [
            {
              id: 'ask_vale_rep',
              label: 'Вы знали капитана Вейла?',
              nextNodeId: 'about_vale',
              setsFlags: ['clerk_asked_vale'],
            },
            {
              id: 'ask_archive_rep',
              label: 'Расскажите подробнее о старом портовом реестре и архиве.',
              nextNodeId: 'about_archive',
              setsFlags: ['clerk_asked_archive', 'clerk_mentioned_registry'],
              actionId: 'start_foreign_entry_quest',
            },
            {
              id: 'ask_caldera_rep',
              label: 'Что произошло в Кальдере за последнее время?',
              nextNodeId: 'about_caldera',
              setsFlags: ['clerk_asked_caldera'],
            },
            {
              id: 'leave_clerk',
              label: 'Спасибо, я осмотрюсь в порту.',
            },
          ],
        },
        about_vale: {
          id: 'about_vale',
          paragraphs: [
            '«Лично — лишь по судовым бумагам. Вейл всегда приходил тихо, платил портовый сбор вперёд и подолгу задерживался у окна выдачи нашего архива. Перед последним отплытием он просил поднять том старого реестра — и ушёл бледнее мела.»',
            '«Кстати, в том самом реестре до сих пор лежит странная запись о вашем судне. Датирована годами, когда „Меридиана“ в нашем порту ещё не существовало. Ошибкой писца это не объяснишь.»',
          ],
          options: [
            {
              id: 'vale_to_archive',
              label: 'Где я могу увидеть этот старый реестр?',
              nextNodeId: 'about_archive',
              setsFlags: ['clerk_mentioned_registry'],
              actionId: 'start_foreign_entry_quest',
            },
            {
              id: 'vale_to_caldera',
              label: 'А что ещё изменилось в Кальдере?',
              nextNodeId: 'about_caldera',
              setsFlags: ['clerk_asked_caldera'],
            },
          ],
        },
        about_caldera: {
          id: 'about_caldera',
          paragraphs: [
            '«Торговля идёт, как всегда, но лоцманы нервничают: за Проливом Морвена течения дважды сместились за сезон. А недели две назад в гавани появились наблюдатели, которые расспрашивали про старые лоции Вейла и просили не трогать четвёртый том реестра.»',
            '«Люди в порту говорят мало, но если пройдётесь по площади и к складам — услышите больше, чем пишут в официальных бюллетенях.»',
          ],
          options: [
            {
              id: 'caldera_to_archive',
              label: 'Значит, мне нужен именно этот четвёртый том в архиве.',
              nextNodeId: 'about_archive',
              setsFlags: ['clerk_mentioned_registry'],
              actionId: 'start_foreign_entry_quest',
            },
            {
              id: 'caldera_to_vale',
              label: 'Вы лично знали капитана Вейла?',
              nextNodeId: 'about_vale',
              setsFlags: ['clerk_asked_vale'],
            },
          ],
        },
        about_archive: {
          id: 'about_archive',
          paragraphs: [
            '«Поднимитесь по каменным ступеням с Главного причала прямо на Портовую площадь — здание Портового архива стоит слева за колодцем, его легко узнать по окну выдачи документов и латунной табличке.»',
            '«Читальный пролёт сейчас открыт для капитанов: четвёртый том старого портового реестра лежит на пюпитре внутри. Проверьте запись о „Меридиане“ сами — и обязательно загляните обратно, когда прочтёте дату.»',
          ],
          note: 'Задание «Чужая запись» добавлено в Журнал экспедиции.',
          options: [
            {
              id: 'accept_archive_quest',
              label: 'Я найду Портовый архив и проверю реестр.',
              setsFlags: ['clerk_mentioned_registry'],
              actionId: 'start_foreign_entry_quest',
            },
          ],
        },
        registry_found_return: {
          id: 'registry_found_return',
          paragraphs: [
            'Лоренц понижает голос, увидев, что вы вернулись из архива: «Значит, строка всё ещё там? Прибытие „Меридиана“ за четырнадцать лет до того, как заложили его киль — и приписка о береговой линии Илиара.»',
            '«Я не картограф, капитан, но почерк на полях тома совпадает с тем, что Эдриан Вейл оставил в квитанции склада №1. Если в Атласе проступила отметка Кальдеры — следующая нить ведёт наверх, к Старой Обсерватории над городом.»',
          ],
          note: 'Задание «Чужая запись» выполнено. Получена новая зацепка для экспедиции.',
          options: [
            {
              id: 'complete_foreign_entry',
              label: 'Спасибо, Лоренц. Я сверю эти координаты в Атласе.',
              setsFlags: ['quest_foreign_entry_completed'],
              actionId: 'complete_foreign_entry_quest',
            },
          ],
        },
        post_quest_greeting: {
          id: 'post_quest_greeting',
          paragraphs: [
            '«Причал закреплён за „Меридианом“, пока вы в Кальдере. Когда соберётесь снова выйти в море или подняться к Старой Обсерватории — просто дайте знать.»',
          ],
          options: [
            {
              id: 'post_close',
              label: 'До встречи, смотритель.',
            },
          ],
        },
      },
    },

    // 2. Old Fisherman — Старый Томас
    {
      npcId: 'npc_fisherman',
      npcName: 'Старый Томас',
      npcRole: 'Портовый рыбак · Рыбацкий угол',
      accentColor: '#6db5aa',
      resolveEntryNodeId: () => 'greeting',
      nodes: {
        greeting: {
          id: 'greeting',
          paragraphs: [
            'Томас неторопливо перебирает влажную снасть, косясь на тёмные арки акведука: «Хорошо ты вписал бриг в ворота гавани. Не всякий рулевой нынче держит чистый створ.»',
          ],
          options: [
            {
              id: 'ask_currents',
              label: 'В заливе и правда изменились течения?',
              nextNodeId: 'currents',
              setsFlags: ['thomas_currents'],
            },
            {
              id: 'ask_weird_coast',
              label: 'Замечали у берега что-то необычное в последние недели?',
              nextNodeId: 'coast',
            },
            {
              id: 'bye_thomas',
              label: 'Удачного улова, Томас.',
            },
          ],
        },
        currents: {
          id: 'currents',
          paragraphs: [
            '«Ещё как. У Западного маяка вода идёт теплее обычного, а сети порой выносят обломки глазурованной черепицы, какой в Морвене не обжигали лет триста. Старики называют это Переписыванием — море помнит старые берега дольше людей.»',
          ],
          options: [
            { id: 'back_t', label: 'Интересно. Буду держать глаза открытыми.' },
          ],
        },
        coast: {
          id: 'coast',
          paragraphs: [
            '«Позавчера на рассвете маяк выхватил в тумане силуэт пристани, которой с утра уже не было. А вскоре после этого на площади появилась та женщина в тёмном плаще у Архива — стоит, смотрит на воду через латунное кольцо и ничего не покупает.»',
          ],
          options: [
            { id: 'close_t2', label: 'Спасибо за наводку, Томас.' },
          ],
        },
      },
    },

    // 3. Dockworker — Брам
    {
      npcId: 'npc_dockworker',
      npcName: 'Брам',
      npcRole: 'Портовый грузчик',
      accentColor: '#c9884a',
      resolveEntryNodeId: () => 'greeting',
      nodes: {
        greeting: {
          id: 'greeting',
          paragraphs: [
            'Брам придерживает тяжёлый дубовый ящик и переводит дух: «С прибытием, капитан. С Первого пирса сегодня таскаем тюки пряностей и тубусы для торгового дома — руки гудят.»',
          ],
          options: [
            {
              id: 'ask_cargo',
              label: 'Не встречал ящиков с печатью экспедиции Вейла?',
              nextNodeId: 'cargo',
            },
            {
              id: 'bye_bram',
              label: 'Не буду задерживать — хорошей смены.',
            },
          ],
        },
        cargo: {
          id: 'cargo',
          paragraphs: [
            '«Попадались! Два кованых короба с латунной биркой „MERIDIAN · IV“. Олвин убрал их внутрь Торгового склада №1 — пролёт открыт, можешь заглянуть и сам спросить у кладовщика.»',
          ],
          options: [
            { id: 'bram_done', label: 'Обязательно проверю склад. Спасибо.' },
          ],
        },
      },
    },

    // 4. Merchant — Марта Соль
    {
      npcId: 'npc_merchant',
      npcName: 'Марта Соль',
      npcRole: 'Торговка пряностями и парусиной · Портовая площадь',
      accentColor: '#d96b52',
      resolveEntryNodeId: () => 'greeting',
      nodes: {
        greeting: {
          id: 'greeting',
          paragraphs: [
            '«Свежая парусина из Морвена, гвоздика, смола для швов! О, да вы с „Меридиана“? Капитан Вейл всегда брал у меня вощёную ткань для тубусов с картами.»',
          ],
          options: [
            {
              id: 'ask_martha_rumors',
              label: 'Кто-нибудь интересовался картами Вейла в последнее время?',
              nextNodeId: 'rumors',
            },
            {
              id: 'ask_martha_archive',
              label: 'Что это за здание с окном выдачи напротив вашей лавки?',
              nextNodeId: 'archive_tip',
            },
            {
              id: 'bye_martha',
              label: 'Загляну позже, Марта.',
            },
          ],
        },
        rumors: {
          id: 'rumors',
          paragraphs: [
            '«Двое приезжих в серых камзолах спрашивали у меня о судовых поставках Вейла, а потом долго стояли у Портового архива. И ещё вон та Серафина Ворн — говорит загадками, но платит старинным золотом чистой чеканки.»',
          ],
          options: [{ id: 'martha_ok', label: 'Запомню. Благодарю за новости.' }],
        },
        archive_tip: {
          id: 'archive_tip',
          paragraphs: [
            '«Это наш Портовый архив. Через левое окно выдают выписки купцам, а широкий проём справа ведёт прямо в читальный зал, где лежат открытые портовые реестры прошлых десятилетий.»',
          ],
          options: [{ id: 'martha_ok2', label: 'Очень кстати, спасибо.' }],
        },
      },
    },

    // 5. Sailor — Хенрик
    {
      npcId: 'npc_sailor',
      npcName: 'Хенрик',
      npcRole: 'Матрос с каракки «Северный Ветер»',
      accentColor: '#5d98ba',
      resolveEntryNodeId: () => 'greeting',
      nodes: {
        greeting: {
          id: 'greeting',
          paragraphs: [
            'Хенрик опирается на кнехт Первого пирса, глядя на высокий ют каракки: «Крепкий у вас бриг. На нашем „Северном Ветре“ на подходе к Кальдере стрелка нактоуза на целых семь градусов ушла к востоку — будто под водой лежит железная гора.»',
          ],
          options: [
            {
              id: 'ask_compass',
              label: 'На «Меридиане» компас ведёт себя точно так же.',
              nextNodeId: 'compass_reply',
            },
            {
              id: 'bye_henrik',
              label: 'Попутного ветра, Хенрик.',
            },
          ],
        },
        compass_reply: {
          id: 'compass_reply',
          paragraphs: [
            '«Значит, наш боцман не выдумывал. Он клялся, что старые лоции Кальдеры ведут куда-то к несуществующему проливу. Держитесь проверенных огней входа, капитан.»',
          ],
          options: [{ id: 'henrik_end', label: 'Учту. Спасибо, моряк.' }],
        },
      },
    },

    // 6. Warehouse Clerk — Олвин
    {
      npcId: 'npc_warehouse_worker',
      npcName: 'Олвин',
      npcRole: 'Кладовщик Торгового склада №1',
      accentColor: '#b89b62',
      resolveEntryNodeId: () => 'greeting',
      nodes: {
        greeting: {
          id: 'greeting',
          paragraphs: [
            'Олвин сверяет накладные в открытом пролёте склада: «Если вы по грузу „Меридиана“ — опись лежит на конторке внутри. Можете посмотреть, печать цела.»',
          ],
          options: [
            {
              id: 'ask_olwin_vale',
              label: 'Капитан Вейл оставлял здесь какие-то поручения?',
              nextNodeId: 'olwin_vale',
              setsFlags: ['olwin_vale_hint'],
            },
            {
              id: 'bye_olwin',
              label: 'Спасибо, я проверю конторку.',
            },
          ],
        },
        olwin_vale: {
          id: 'olwin_vale',
          paragraphs: [
            '«Сказал лишь одно: „Если я не вернусь к новолунию, передай новому капитану, чтобы начал с четвёртого тома портового реестра“. Я ещё удивился — зачем кому-то бумаги четырнадцатилетней давности?»',
          ],
          options: [{ id: 'olwin_end', label: 'Теперь многое встаёт на свои места. Спасибо.' }],
        },
      },
    },

    // 7. Unusual Character — Серафина Ворн
    {
      npcId: 'npc_mysterious_cartographer',
      npcName: 'Серафина Ворн',
      npcRole: 'Неизвестный картограф у Портового архива',
      accentColor: '#5ae0bd',
      resolveEntryNodeId: (flags) =>
        flags.has('read_old_port_registry') ? 'after_registry' : 'before_registry',
      nodes: {
        before_registry: {
          id: 'before_registry',
          paragraphs: [
            'Женщина в тёмном дорожном плаще медленно вращает в пальцах латунную астролябию. Она смотрит на вас так, будто сверяет лицо со старым эскизом.',
            '«Прибытие „Меридиана“ опоздало на три дня — или опередило время на четырнадцать лет. Всё зависит от того, какой странице реестра вы решите поверить.»',
          ],
          options: [
            {
              id: 'who_are_you',
              label: 'Кто вы и откуда знаете о старой записи в реестре?',
              nextNodeId: 'identity',
              setsFlags: ['met_seraphina_asked'],
            },
            {
              id: 'ask_astrolabe',
              label: 'Ваша астролябия размечена не по современной сетке Эйдора.',
              nextNodeId: 'astrolabe',
            },
            {
              id: 'bye_sera',
              label: 'Я сначала сам взгляну на архив.',
            },
          ],
        },
        identity: {
          id: 'identity',
          paragraphs: [
            '«Просто собирательница несовпадений. Когда города стираются из памяти, портовые книги стираются последними — чернила причальных писцов упрямее имперских хроник. Зайдите в читальный зал за моей спиной.»',
          ],
          options: [{ id: 'sera_done1', label: 'Мы ещё поговорим после архива.' }],
        },
        astrolabe: {
          id: 'astrolabe',
          paragraphs: [
            'Она чуть улыбается: «Наблюдательность, достойная владельца самопишущего фолианта. Эта дуга калибрована по Нулевому Меридиану. Берегите то, что лежит у вас на картографическом столе, капитан.»',
          ],
          options: [{ id: 'sera_done2', label: 'Откуда вам известно об Атласе?..' }],
        },
        after_registry: {
          id: 'after_registry',
          paragraphs: [
            '«Теперь вы видели её своими глазами. Дата старше самого корабля, но печать порта Кальдера подлинна. Это не подделка — это шов Переписывания.»',
            '«Не показывайте свой Атлас посланникам Ордена. Когда будете готовы идти дальше — истинный ключ хранит верхняя Обсерватория Кальдеры.»',
          ],
          options: [
            {
              id: 'sera_ack',
              label: 'Я запомню ваше предупреждение, Серафина.',
              setsFlags: ['seraphina_observatory_hint'],
            },
          ],
        },
      },
    },
  ];
}
