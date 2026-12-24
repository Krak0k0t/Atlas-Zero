/**
 * Unified Fullscreen toggle controller shared across HUD, every modal window,
 * dialogue panel, and loading/error screens.
 * Keeps all mounted buttons synchronized via `fullscreenchange`.
 */

const EXPAND_ICON_SVG = `<svg class="fs-icon" viewBox="0 0 18 18" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.5V2.5h4M15.5 6.5V2.5h-4M2.5 11.5v4h4M15.5 11.5v4h-4"/></svg>`;
const COMPRESS_ICON_SVG = `<svg class="fs-icon" viewBox="0 0 18 18" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 2.5v4h-4M11.5 2.5v4h4M6.5 15.5v-4h-4M11.5 15.5v-4h4"/></svg>`;

interface FullscreenDoc extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenEl extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

const trackedButtons = new Set<HTMLButtonElement>();
let listenerBound = false;

export function isFullscreenActive(): boolean {
  const doc = document as FullscreenDoc;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export async function toggleFullscreen(): Promise<boolean> {
  const doc = document as FullscreenDoc;
  const root = document.documentElement as FullscreenEl;
  try {
    if (isFullscreenActive()) {
      if (doc.exitFullscreen) {
        await doc.exitFullscreen();
      } else if (doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
      return false;
    }
    if (root.requestFullscreen) {
      await root.requestFullscreen();
    } else if (root.webkitRequestFullscreen) {
      await root.webkitRequestFullscreen();
    }
    return true;
  } catch {
    // Fullscreen may be blocked by sandboxed iframe / automated headless browser — degrade gracefully
    syncAllFullscreenButtons();
    return isFullscreenActive();
  }
}

function syncButton(btn: HTMLButtonElement, active: boolean): void {
  const variant = btn.dataset.fsVariant ?? 'modal';
  btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  btn.classList.toggle('is-fullscreen', active);
  const label = active ? 'Оконный режим' : 'Полный экран';
  btn.title = active ? 'Выйти из полноэкранного режима' : 'Открыть на весь экран';
  btn.setAttribute('aria-label', btn.title);

  if (variant === 'hud' || variant === 'pause') {
    btn.innerHTML = `${active ? COMPRESS_ICON_SVG : EXPAND_ICON_SVG}<span>${label}</span>`;
  } else if (variant === 'overlay') {
    btn.innerHTML = `${active ? COMPRESS_ICON_SVG : EXPAND_ICON_SVG}<span>${label}</span>`;
  } else {
    btn.innerHTML = `${active ? COMPRESS_ICON_SVG : EXPAND_ICON_SVG}`;
  }
}

export function syncAllFullscreenButtons(): void {
  const active = isFullscreenActive();
  for (const btn of trackedButtons) {
    if (!btn.isConnected) {
      trackedButtons.delete(btn);
      continue;
    }
    syncButton(btn, active);
  }
}

function ensureGlobalListener(): void {
  if (listenerBound) return;
  listenerBound = true;
  document.addEventListener('fullscreenchange', syncAllFullscreenButtons);
  document.addEventListener('webkitfullscreenchange', syncAllFullscreenButtons);
}

export function createFullscreenButton(
  variant: 'hud' | 'modal' | 'pause' | 'overlay' = 'modal'
): HTMLButtonElement {
  ensureGlobalListener();
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.fsVariant = variant;
  btn.className =
    variant === 'hud'
      ? 'hud-btn hud-btn-fullscreen'
      : variant === 'pause'
      ? 'rpg-btn rpg-btn-secondary btn-fullscreen-row'
      : variant === 'overlay'
      ? 'hud-btn overlay-fullscreen-btn'
      : 'modal-fullscreen-btn';

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    void toggleFullscreen();
  });

  trackedButtons.add(btn);
  syncButton(btn, isFullscreenActive());
  return btn;
}
