import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { CameraController } from '../player/CameraController';
import type { CharacterController } from '../player/CharacterController';
import type { MeridianShip } from '../scene/MeridianShip';
import { PortCalderaDistrict } from '../scene/PortCalderaDistrict';
import type { PortNpcSystem } from '../scene/PortNpcSystem';
import type { DialogueSystem } from '../systems/DialogueSystem';
import type { ShipNavigationSystem } from '../systems/ShipNavigationSystem';
import type { StorySequenceSystem } from '../systems/StorySequenceSystem';
import type { InteractionSystem } from './InteractionSystem';

/**
 * Registers Task 6 Port Caldera disembarkation/re-boarding gangways,
 * all 7 living port NPCs, the Port Archive Registry ("Чужая запись"),
 * Document Issue Window, Harbor Noticeboard, and Warehouse Manifest.
 */
export function registerPortCalderaInteractables(
  interactions: InteractionSystem,
  ship: MeridianShip,
  district: PortCalderaDistrict,
  npcSystem: PortNpcSystem,
  character: CharacterController,
  cameraController: CameraController,
  shipNav: ShipNavigationSystem,
  dialogue: DialogueSystem,
  story: StorySequenceSystem,
  bus: EventBus,
  onLocationChanged: () => void
): void {
  // 1. Ship -> Pier Disembarkation Gangway (starboard waist of berthed Meridian)
  const shipGangwayMarker = new THREE.Object3D();
  shipGangwayMarker.position.copy(PortCalderaDistrict.SHIP_GANGWAY_LOCAL);
  ship.root.add(shipGangwayMarker);

  interactions.register({
    id: 'gangway_to_land',
    label: 'Сходни на Главный причал Кальдеры',
    actionVerb: 'Сойти на берег',
    object3D: shipGangwayMarker,
    radius: 3.6,
    isAvailable: () =>
      character.getLocationMode() === 'ship' &&
      !character.isTransitioning() &&
      shipNav.getSnapshot().arrivedAtCaldera &&
      !shipNav.isHelmActive(),
    getWorldPosition: (target) => {
      shipGangwayMarker.getWorldPosition(target);
      target.y += 0.9;
      return target;
    },
    onInteract: () => {
      if (character.isTransitioning()) return;
      interactions.clearFocus();
      character.beginGangwayTransition(true, () => {
        cameraController.alignBehindCharacter(3.55);
        story.markDisembarked();
        onLocationChanged();
      });
    },
  });

  // 2. Pier -> Ship Re-boarding Gangway (beside Main Berth oak boarding arch)
  interactions.register({
    id: 'gangway_to_ship',
    label: 'Трап на палубу «Меридиана»',
    actionVerb: 'Подняться на борт',
    object3D: district.anchors.pierGangwayPoint,
    radius: 3.5,
    isAvailable: () => character.getLocationMode() === 'land' && !character.isTransitioning(),
    getWorldPosition: (target) => {
      district.anchors.pierGangwayPoint.getWorldPosition(target);
      target.y += 0.85;
      return target;
    },
    onInteract: () => {
      if (character.isTransitioning()) return;
      interactions.clearFocus();
      character.beginGangwayTransition(false, () => {
        cameraController.alignBehindCharacter(3.25);
        story.persistProgress();
        onLocationChanged();
        bus.emit('toast:show', {
          title: 'На борту «Меридиана»',
          message: 'Вы вернулись на палубу. Сойти на берег можно в любой момент у трапа',
          kind: 'info',
        });
      });
    },
  });

  // 3. All 7 Living Port Caldera Residents (NPCs)
  for (const npc of npcSystem.npcs) {
    interactions.register({
      id: npc.def.id,
      label: `${npc.def.name} · ${npc.def.role}`,
      actionVerb: 'Поговорить',
      object3D: npc.model.root,
      radius: 3.2,
      isAvailable: () => character.getLocationMode() === 'land' && !character.isTransitioning(),
      getWorldPosition: (target) => {
        npc.model.root.getWorldPosition(target);
        target.y += 1.45;
        return target;
      },
      setHighlighted: (active) => npc.model.setHighlighted(active),
      onInteract: () => {
        character.setTarget(npc.model.root);
        npcSystem.setConversingNpc(npc.def.id);
        dialogue.startDialogue(npc.def.id);
      },
    });
  }

  // 4. Old Port Registry Volume IV inside Port Archive Reading Vestibule (Quest "Чужая запись")
  interactions.register({
    id: 'old_port_registry',
    label: 'Старый портовый реестр · Том IV',
    actionVerb: 'Изучить реестр',
    object3D: district.anchors.oldRegistryLedger,
    radius: 3.0,
    isAvailable: () => character.getLocationMode() === 'land' && !character.isTransitioning(),
    getWorldPosition: (target) => district.anchors.oldRegistryLedger.getWorldPosition(target),
    setHighlighted: (active) => district.setHighlight('old_port_registry', active),
    onInteract: () => {
      bus.emit('audio:sfx', { effect: 'parchment' });
      dialogue.setFlag('read_old_port_registry');
      story.markOldPortRegistryRead();
      bus.emit('interaction:inspect', {
        content: {
          id: 'old_port_registry',
          title: 'Старый портовый реестр Кальдеры · Том IV',
          subtitle: 'Портовый архив · Запись №418-М (подлинная печать гавани)',
          category: 'document',
          body: [
            'Вы переворачиваете плотные, пахнущие морской солью и сургучом листы четвёртого тома. Между заходами торговых каракк Морвена проступает строка, обведённая тонким карандашом:',
            '«17 октября · Запись №418-М · Двухмачтовый экспедиционный бриг „Меридиан“, порт выхода: Илиар (00°00′). Швартовка у Главного каменного причала. Капитан: А. В. Сбор уплачен в золоте старой чеканки.»',
            'Дата на корешке страницы относится к году за четырнадцать лет до того, как «Меридиан» был официально заложен на верфях Морвена. Печать гавани Кальдеры подлинна, а на полях знакомым почерком Эдриана Вейла приписано: «Проверь квитанцию склада №1 и сверь лист Атласа — город помнит то, что стёрли карты».',
          ],
          quote:
            '«„Меридиан“ прибыл в Кальдеру за 14 лет до своей постройки. На листе Атласа проступила новая алая отметка у гавани.»',
        },
      });
    },
  });

  // 5. Exterior Document Issue Window of the Port Archive
  interactions.register({
    id: 'archive_window',
    label: 'Окно выдачи документов Портового архива',
    actionVerb: 'Осмотреть окно выдачи',
    object3D: district.anchors.archiveWindow,
    radius: 3.1,
    isAvailable: () => character.getLocationMode() === 'land' && !character.isTransitioning(),
    getWorldPosition: (target) => district.anchors.archiveWindow.getWorldPosition(target),
    onInteract: () => {
      bus.emit('audio:sfx', { effect: 'click' });
      bus.emit('interaction:inspect', {
        content: {
          id: 'archive_window',
          title: 'Окно выдачи Портового архива',
          subtitle: 'Портовая управа Морвена · Реестры судоходства',
          category: 'document',
          body: [
            'На дубовой полке под латунной решёткой закреплена табличка с расписанием выдачи судовых выписок и портовых патентов.',
            'Свежая записка смотрителя гласит: «Капитанам и штурманам открыт свободный вход в соседний читальный пролёт справа. Четвёртый том старого реестра оставлен на пюпитре для сверки лоций».',
          ],
        },
      });
    },
  });

  // 6. Harbor Master's Noticeboard on Harbor Square
  interactions.register({
    id: 'harbor_noticeboard',
    label: 'Доска объявлений гавани Кальдеры',
    actionVerb: 'Прочесть объявления',
    object3D: district.anchors.harborNoticeboard,
    radius: 2.9,
    isAvailable: () => character.getLocationMode() === 'land' && !character.isTransitioning(),
    getWorldPosition: (target) => district.anchors.harborNoticeboard.getWorldPosition(target),
    setHighlighted: (active) => district.setHighlight('harbor_noticeboard', active),
    onInteract: () => {
      bus.emit('audio:sfx', { effect: 'parchment' });
      bus.emit('interaction:inspect', {
        content: {
          id: 'harbor_noticeboard',
          title: 'Портовые извещения Кальдеры',
          subtitle: 'Портовая площадь · Распоряжения лоцманской службы',
          category: 'log',
          body: [
            '1. «Главный каменный причал закреплён за исследовательскими судами. Вход в гавань держать строго в створе между красным и изумрудным входными буями.»',
            '2. «Внимание мореходам: у Западного маяка зафиксировано повторное смещение глубин и аномальное отклонение компаса на 7° к востоку.»',
            '3. «Распоряжение по архиву: вынос томов старше тридцати лет запрещён; ознакомление с реестрами допускается исключительно в читальном пролёте.»',
          ],
        },
      });
    },
  });

  // 7. Warehouse #1 Expedition Cargo Manifest inside enterable Loading Bay
  interactions.register({
    id: 'warehouse_manifest',
    label: 'Квитанция склада №1 · «MERIDIAN · IV»',
    actionVerb: 'Проверить опись',
    object3D: district.anchors.warehouseManifest,
    radius: 2.9,
    isAvailable: () => character.getLocationMode() === 'land' && !character.isTransitioning(),
    getWorldPosition: (target) => district.anchors.warehouseManifest.getWorldPosition(target),
    setHighlighted: (active) => district.setHighlight('warehouse_manifest', active),
    onInteract: () => {
      bus.emit('audio:sfx', { effect: 'parchment' });
      dialogue.setFlag('read_warehouse_manifest');
      bus.emit('interaction:inspect', {
        content: {
          id: 'warehouse_manifest',
          title: 'Складская квитанция «MERIDIAN · IV»',
          subtitle: 'Торговый склад №1 · Личная подпись капитана Вейла',
          category: 'document',
          body: [
            'На дубовой конторке открыта опись хранения экспедиционных ящиков. Внизу листа стоит уверенный росчерк Эдриана Вейла — точно такой же наклон пера, как на полях старого портового реестра.',
            '«Ящики с реактивами и старой лоцией оставить до востребования новым капитаном „Меридиана“. Если Орден проявит интерес — ключи от верхней Обсерватории в Кальдере всё ещё у старого хранителя.»',
          ],
        },
      });
    },
  });
}
