import type { EventBus } from '../core/EventBus';
import type { InspectContent } from '../core/types';
import type { CameraController } from '../player/CameraController';
import type { MeridianShip } from '../scene/MeridianShip';
import type { JournalSystem } from '../systems/JournalSystem';
import type { InteractionSystem } from './InteractionSystem';

/**
 * Wires the five lore-rich interactable objects on the Meridian deck
 * directly into the JournalSystem, CameraController (spyglass), AudioManager, and UI.
 */
export function registerMeridianInteractables(
  interactions: InteractionSystem,
  ship: MeridianShip,
  journal: JournalSystem,
  cameraController: CameraController,
  bus: EventBus
): void {
  const openInspect = (content: InspectContent, sfx: 'parchment' | 'bell' | 'click' = 'parchment') => {
    bus.emit('audio:sfx', { effect: sfx });
    const unlockedNew = journal.unlockDiscovery(content.journalEntryId, content.objectiveId);
    bus.emit('interaction:inspect', { content });
    if (unlockedNew) {
      bus.emit('toast:show', {
        title: 'Журнал экспедиции обновлён',
        message: content.title,
        kind: 'discovery',
      });
    }
  };

  // 1. ATLAS ZERO on the central Cartographer's Navigation Table
  interactions.register({
    id: 'atlas',
    label: 'Атлас Нуля',
    actionVerb: 'Изучить',
    object3D: ship.anchors.atlas,
    radius: 3.1,
    getWorldPosition: (target) => {
      ship.anchors.atlas.getWorldPosition(target);
      target.y += 1.05;
      return target;
    },
    setHighlighted: (active) => ship.setHighlight('atlas', active),
    onInteract: () => {
      openInspect({
        id: 'atlas',
        title: 'Атлас Нуля',
        subtitle: 'Картографический стол · Центр палубы',
        category: 'artifact',
        body: [
          'Тяжёлый фолиант в латунном переплёте раскрыт на развороте, которого ещё вчера не было в архиве. Тонкие золотистые линии туши сами проступают на пергаменте, очерчивая гавань, крепостные стены и древний купол.',
          'Подпись на краю листа гласит: «ИЛИАР». В архивах Аркхейма этот город официально считается исчезнувшим 412 лет назад. Но в аккуратном реестре его жителей выведена строка с вашим именем.',
          'Атлас показывает не обычную географию — он фиксирует свидетельства версий мира, которые были исключены во время Переписывания.',
        ],
        quote:
          '«Не пророчество и не приговор — лишь след, оставленный другой версией истории.»',
        journalEntryId: 'entry_atlas_zero',
        objectiveId: 'obj_inspect_atlas',
      });
    },
  });

  // 2. Captain Adrian Vale's Sealed Chest & Letter outside the cabin door
  interactions.register({
    id: 'captain_chest',
    label: 'Сундук капитана Вейла',
    actionVerb: 'Осмотреть',
    object3D: ship.anchors.captainChest,
    radius: 2.8,
    getWorldPosition: (target) => {
      ship.anchors.captainChest.getWorldPosition(target);
      target.y += 0.65;
      return target;
    },
    setHighlighted: (active) => ship.setHighlight('captain_chest', active),
    onInteract: () => {
      openInspect({
        id: 'captain_chest',
        title: 'Завещание капитана Эдриана Вейла',
        subtitle: 'Запечатанный сундук у капитанской каюты',
        category: 'document',
        body: [
          'Под сломанной алой печатью лежит короткое письмо на плотной морской бумаге и старая дагерротипная фотография экспедиционной группы.',
          'На снимке — пятеро человек, среди них сам Эдриан Вейл. Шестой участник стоит спиной к камере, но его дорожный плащ и перевязь в точности повторяют ваши. На обороте дата: «Илиар. 17 октября» — шесть лет назад.',
          'Никто из команды «Меридиана» не помнит, чтобы вы когда-либо выходили с ними в море.',
        ],
        quote:
          '«Не доверяй первой карте. И никогда не позволяй им узнать, что ты уже был в Илиаре.»',
        journalEntryId: 'entry_captain_chest',
        objectiveId: 'obj_captain_letter',
      });
    },
  });

  // 3. Brass Expedition Spyglass on the Forecastle
  interactions.register({
    id: 'spyglass',
    label: 'Подзорная труба на баке',
    actionVerb: 'Смотреть вдаль',
    object3D: ship.anchors.spyglass,
    radius: 2.9,
    getWorldPosition: (target) => {
      ship.anchors.spyglass.getWorldPosition(target);
      target.y += 1.2;
      return target;
    },
    setHighlighted: (active) => ship.setHighlight('spyglass', active),
    onInteract: () => {
      bus.emit('audio:sfx', { effect: 'spyglass' });
      const nextActive = !cameraController.isSpyglassActive();
      cameraController.setSpyglassActive(nextActive);
      if (nextActive) {
        const unlocked = journal.unlockDiscovery('entry_coast_vista', 'obj_spyglass_coast');
        if (unlocked) {
          bus.emit('toast:show', {
            title: 'Наблюдение записано',
            message: 'Берег Эйдора, маяк и башни Кальдеры занесены в журнал',
            kind: 'discovery',
          });
        }
      }
    },
  });

  // 4. Meridian's Helm & Anomalous Brass Compass on the Quarterdeck
  interactions.register({
    id: 'helm',
    label: 'Штурвал и компас «Меридиана»',
    actionVerb: 'Проверить курс',
    object3D: ship.anchors.helm,
    radius: 2.9,
    getWorldPosition: (target) => {
      ship.anchors.helm.getWorldPosition(target);
      target.y += 1.1;
      return target;
    },
    setHighlighted: (active) => ship.setHighlight('helm', active),
    onInteract: () => {
      openInspect(
        {
          id: 'helm',
          title: 'Штурвал и нактоуз «Меридиана»',
          subtitle: 'Квартердек · Судовой компас',
          category: 'navigation',
          body: [
            'Стрелка латунного компаса слегка дрожит и упорно отклоняется к востоку — в сторону координат, где на официальных морских картах Морвена обозначен лишь пустой океан.',
            'На деревянном планшире приколота записка штурмана Торвена: течение в заливе сменило направление за одну ночь, а старый маяк на западном мысу вновь зажёгся, хотя считался заброшенным.',
            '«Меридиан» полностью готов к выходу в море, как только вы соберёте команду в Кальдере и выберете первый маршрут.',
          ],
          quote:
            '«Я однажды пересёк океан, которого не существовало на обратном пути.» — Торвен',
          journalEntryId: 'entry_helm_compass',
          objectiveId: 'obj_check_helm',
        },
        'click'
      );
    },
  });

  // 5. Bronze Ship's Bell & Watch Log near the Mainmast
  interactions.register({
    id: 'ship_bell',
    label: 'Судовой колокол и вахтенный журнал',
    actionVerb: 'Ударить и прочесть',
    object3D: ship.anchors.shipBell,
    radius: 2.8,
    getWorldPosition: (target) => {
      ship.anchors.shipBell.getWorldPosition(target);
      target.y += 1.1;
      return target;
    },
    setHighlighted: (active) => ship.setHighlight('ship_bell', active),
    onInteract: () => {
      ship.triggerBellRing();
      openInspect(
        {
          id: 'ship_bell',
          title: 'Вахтенный журнал «Меридиана»',
          subtitle: 'Грот-мачта · Последняя запись перед рейдом',
          category: 'log',
          body: [
            'Над палубой разносится гулкий бронзовый звон судового колокола. На пюпитре раскрыта последняя страница вахтенной книги.',
            'Запись обрывается за сутки до возвращения в гавань Кальдеры: в безветренном тумане вахтенный слышал звон береговых колоколов с той стороны, где не было суши, а наутро каюта капитана Эдриана оказалась заперта изнутри — и пуста.',
            'На полях почерком картографа Элиры Восс добавлено: «Проверить подлинность всех лоций до рассвета».',
          ],
          journalEntryId: 'entry_watch_log',
          objectiveId: 'obj_ship_log',
        },
        'bell'
      );
    },
  });
}
