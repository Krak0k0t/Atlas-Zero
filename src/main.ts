import './styles/main.css';
import { GameEngine } from './core/GameEngine';

function checkWebGLSupport(): boolean {
  try {
    const probe = document.createElement('canvas');
    const ctx = probe.getContext('webgl2') || probe.getContext('webgl');
    return Boolean(ctx);
  } catch {
    return false;
  }
}

function showFatalError(message: string): void {
  const loading = document.getElementById('loading-screen');
  const fatal = document.getElementById('fatal-error');
  const msgEl = document.getElementById('fatal-error-message');
  loading?.classList.add('hidden');
  if (msgEl) msgEl.textContent = message;
  fatal?.classList.remove('hidden');
}

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  const loadingScreen = document.getElementById('loading-screen');
  const loadingBarFill = document.getElementById('loading-bar-fill');
  const loadingStatus = document.getElementById('loading-status');

  if (!canvas || !uiRoot) {
    showFatalError('Не найдены обязательные DOM-контейнеры (#game-canvas или #ui-root).');
    return;
  }

  if (!checkWebGLSupport()) {
    showFatalError(
      'Браузер не смог создать WebGL-контекст. Включите аппаратное ускорение WebGL или откройте игру в современном браузере.'
    );
    return;
  }

  try {
    const engine = new GameEngine(canvas, uiRoot, ({ percent, label }) => {
      if (loadingBarFill) loadingBarFill.style.width = `${percent}%`;
      if (loadingStatus) loadingStatus.textContent = label;
    });

    engine.start();

    // Smoothly dissolve the loading curtain after first frame paints
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        loadingScreen?.classList.add('fade-out');
        window.setTimeout(() => loadingScreen?.classList.add('hidden'), 750);
      });
    });

    window.addEventListener('beforeunload', () => engine.dispose());
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[ATLAS ZERO] Initialization error:', err);
    showFatalError(`Ошибка инициализации 3D-движка: ${message}`);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
