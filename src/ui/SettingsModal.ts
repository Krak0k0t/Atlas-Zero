import type {
  CameraMode,
  ControlScheme,
  GameSettings,
  QualityLevel,
  TimeOfDayPreset,
} from '../core/types';
import type { SettingsManager } from '../settings/SettingsManager';
import { createFullscreenButton } from './fullscreenControl';

export class SettingsModal {
  private readonly backdrop: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly settingsManager: SettingsManager;
  private readonly onClose: () => void;
  private openState = false;

  constructor(container: HTMLElement, settingsManager: SettingsManager, onClose: () => void) {
    this.settingsManager = settingsManager;
    this.onClose = onClose;

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop hidden';
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.onClose();
    });

    const modal = document.createElement('div');
    modal.className = 'rpg-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Настройки');

    const header = document.createElement('div');
    header.className = 'modal-header';
    header.innerHTML = `
      <div>
        <div class="modal-title">НАСТРОЙКИ</div>
        <div class="modal-subtitle">Графика, атмосфера, управление камерой и звук применяются мгновенно</div>
      </div>
    `;
    const headerActions = document.createElement('div');
    headerActions.className = 'modal-header-actions';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'modal-close-btn';
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => this.onClose());
    headerActions.append(createFullscreenButton('modal'), closeBtn);
    header.appendChild(headerActions);

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'modal-body';

    const footer = document.createElement('div');
    footer.className = 'modal-footer';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'rpg-btn rpg-btn-secondary';
    resetBtn.textContent = 'Сбросить по умолчанию';
    resetBtn.addEventListener('click', () => {
      this.settingsManager.resetToDefaults();
      this.render();
    });

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'rpg-btn rpg-btn-primary';
    doneBtn.textContent = 'Готово';
    doneBtn.addEventListener('click', () => this.onClose());

    footer.append(resetBtn, doneBtn);
    modal.append(header, this.bodyEl, footer);
    this.backdrop.appendChild(modal);
    container.appendChild(this.backdrop);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(): void {
    this.openState = true;
    this.backdrop.classList.remove('hidden');
    this.render();
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.classList.add('hidden');
  }

  public render(): void {
    const s = this.settingsManager.get();
    this.bodyEl.innerHTML = '';

    const group = document.createElement('div');
    group.className = 'settings-group';

    // 1. Graphics Quality (LOW / MEDIUM / HIGH / ULTRA)
    group.appendChild(
      this.createSegmentedRow<QualityLevel>(
        'Качество графики',
        'Тени, разрешение рендера, анизотропия, детализация волн и постобработка (Ультра)',
        s.quality,
        [
          { value: 'low', label: 'Низкое' },
          { value: 'medium', label: 'Среднее' },
          { value: 'high', label: 'Высокое' },
          { value: 'ultra', label: 'Ультра' },
        ],
        (val) => {
          this.settingsManager.update('quality', val);
          this.render();
        }
      )
    );

    // 2. Time of Day / Atmosphere Mood
    group.appendChild(
      this.createSegmentedRow<TimeOfDayPreset>(
        'Освещение и атмосфера',
        'Переключает положение солнца, рассеяние неба, отражения воды и огни',
        s.timeOfDay,
        [
          { value: 'golden_dusk', label: 'Золотой закат' },
          { value: 'misty_dawn', label: 'Рассветный туман' },
          { value: 'eydor_noon', label: 'Полдень Эйдора' },
        ],
        (val) => {
          this.settingsManager.update('timeOfDay', val);
          this.render();
        }
      )
    );

    // 3. Camera Mode (3rd Person / 1st Person / Hero Portrait Close-Up)
    group.appendChild(
      this.createSegmentedRow<CameraMode>(
        'Режим камеры (V / C)',
        'Обзор от 3-го лица, от 1-го лица или портретный осмотр главного героя',
        s.cameraMode,
        [
          { value: 'third_person', label: '3-е лицо' },
          { value: 'first_person', label: '1-е лицо' },
          { value: 'hero_closeup', label: 'Осмотр ГГ (C)' },
        ],
        (val) => {
          this.settingsManager.update('cameraMode', val);
          this.render();
        }
      )
    );

    // 3b. Control Scheme (WoW Mouse + Keyboard vs Classic Pointer Lock)
    group.appendChild(
      this.createSegmentedRow<ControlScheme>(
        'Управление мышью и клавиатурой',
        'WoW: ЛКМ — обзор, ПКМ — обзор и поворот героя, ЛКМ+ПКМ — автобег, A/D — поворот или стрейф с ПКМ',
        s.controlScheme,
        [
          { value: 'wow_mouse', label: 'Мышь + клавиатура (WoW)' },
          { value: 'classic', label: 'Классика' },
        ],
        (val) => {
          this.settingsManager.update('controlScheme', val);
          this.render();
        }
      )
    );

    // 4. Field of View
    group.appendChild(
      this.createRangeRow(
        'Угол обзора (FOV)',
        'Ширина панорамы камеры',
        s.fov,
        52,
        90,
        1,
        (v) => `${Math.round(v)}°`,
        (val) => this.settingsManager.update('fov', val)
      )
    );

    // 5. Mouse sensitivity
    group.appendChild(
      this.createRangeRow(
        'Чувствительность мыши',
        'Скорость вращения обзора',
        s.mouseSensitivity,
        0.3,
        2.5,
        0.1,
        (v) => `${v.toFixed(1)}×`,
        (val) => this.settingsManager.update('mouseSensitivity', val)
      )
    );

    // 6. Audio Volume
    group.appendChild(
      this.createRangeRow(
        'Громкость мира и звуков',
        'Процедурный шум океана, ветер в парусах, шаги и судовой колокол',
        s.audioVolume,
        0,
        1,
        0.05,
        (v) => `${Math.round(v * 100)}%`,
        (val) => this.settingsManager.update('audioVolume', val)
      )
    );

    // 7. Invert Y
    group.appendChild(
      this.createToggleRow(
        'Инверсия вертикальной оси мыши',
        'Меняет направление наклона камеры вверх и вниз',
        s.invertY,
        (val) => this.updateToggle('invertY', val)
      )
    );

    // 8. Ship Ocean Swell Motion
    group.appendChild(
      this.createToggleRow(
        'Покачивание «Меридиана» на волнах',
        'Плавное дыхание корпуса корабля на якорной стоянке',
        s.shipMotion,
        (val) => this.updateToggle('shipMotion', val)
      )
    );

    // 9. Controls Panel
    group.appendChild(
      this.createToggleRow(
        'Показывать подсказки управления (H)',
        'Компактная панель горячих клавиш в левом нижнем углу',
        s.showControls,
        (val) => this.updateToggle('showControls', val)
      )
    );

    // 10. Performance Telemetry
    group.appendChild(
      this.createToggleRow(
        'Показатели производительности (FPS)',
        'Выводит частоту кадров, время кадра и количество вызовов отрисовки',
        s.showPerformance,
        (val) => this.updateToggle('showPerformance', val)
      )
    );

    this.bodyEl.appendChild(group);
  }

  private updateToggle<K extends keyof GameSettings>(key: K, val: GameSettings[K]): void {
    this.settingsManager.update(key, val);
    this.render();
  }

  private createSegmentedRow<T extends string>(
    label: string,
    desc: string,
    current: T,
    options: Array<{ value: T; label: string }>,
    onChange: (val: T) => void
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'setting-row';
    row.innerHTML = `
      <div class="setting-label-wrap">
        <span class="setting-label">${label}</span>
        <span class="setting-desc">${desc}</span>
      </div>
    `;
    const control = document.createElement('div');
    control.className = 'setting-control';
    const seg = document.createElement('div');
    seg.className = 'segmented';

    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = opt.label;
      if (opt.value === current) btn.classList.add('active');
      btn.addEventListener('click', () => onChange(opt.value));
      seg.appendChild(btn);
    }

    control.appendChild(seg);
    row.appendChild(control);
    return row;
  }

  private createRangeRow(
    label: string,
    desc: string,
    current: number,
    min: number,
    max: number,
    step: number,
    format: (v: number) => string,
    onChange: (v: number) => void
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'setting-row';
    row.innerHTML = `
      <div class="setting-label-wrap">
        <span class="setting-label">${label}</span>
        <span class="setting-desc">${desc}</span>
      </div>
    `;
    const control = document.createElement('div');
    control.className = 'setting-control';

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'rpg-range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(current);

    const valLabel = document.createElement('span');
    valLabel.className = 'range-value';
    valLabel.textContent = format(current);

    input.addEventListener('input', () => {
      const num = parseFloat(input.value);
      valLabel.textContent = format(num);
      onChange(num);
    });

    control.append(input, valLabel);
    row.appendChild(control);
    return row;
  }

  private createToggleRow(
    label: string,
    desc: string,
    current: boolean,
    onChange: (val: boolean) => void
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'setting-row';
    row.innerHTML = `
      <div class="setting-label-wrap">
        <span class="setting-label">${label}</span>
        <span class="setting-desc">${desc}</span>
      </div>
    `;
    const control = document.createElement('div');
    control.className = 'setting-control';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rpg-toggle${current ? ' on' : ''}`;
    btn.setAttribute('aria-pressed', String(current));
    btn.addEventListener('click', () => onChange(!current));

    control.appendChild(btn);
    row.appendChild(control);
    return row;
  }
}
