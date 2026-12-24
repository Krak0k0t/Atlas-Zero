import './styles/main.css';
import { GameEngine } from './core/GameEngine';
import { createFullscreenButton } from './ui/fullscreenControl';

let activeEngine: GameEngine | null = null;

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

function destroyActiveEngine(): void {
  if (!activeEngine) return;
  activeEngine.dispose();
  activeEngine = null;
}

async function bootstrap(): Promise<void> {
  // Prevent accidental double instantiation of the WebGL engine
  if (activeEngine) return;

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  const loadingScreen = document.getElementById('loading-screen');
  const loadingBarFill = document.getElementById('loading-bar-fill');
  const loadingStatus = document.getElementById('loading-status');
  const fatalScreen = document.getElementById('fatal-error');

  if (loadingScreen && !loadingScreen.querySelector('.overlay-fullscreen-btn')) {
    loadingScreen.appendChild(createFullscreenButton('overlay'));
  }
  if (fatalScreen && !fatalScreen.querySelector('.overlay-fullscreen-btn')) {
    fatalScreen.appendChild(createFullscreenButton('overlay'));
  }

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
    activeEngine = engine;

    await engine.init();
    if (activeEngine !== engine) return;

    engine.start();

    // Smoothly dissolve the loading curtain after first frames paint
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        loadingScreen?.classList.add('fade-out');
        window.setTimeout(() => loadingScreen?.classList.add('hidden'), 750);
      });
    });

    window.addEventListener('beforeunload', destroyActiveEngine, { once: true });
    window.addEventListener('pagehide', destroyActiveEngine, { once: true });
  } catch (err) {
    destroyActiveEngine();
    const message = err instanceof Error ? err.message : String(err);
    console.error('[ATLAS ZERO] Initialization error:', err);
    showFatalError(`Ошибка инициализации 3D-движка: ${message}`);
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    destroyActiveEngine();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
