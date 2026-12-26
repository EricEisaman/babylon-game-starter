// ============================================================================
// FULLSCREEN BUTTON (bottom-right stack, above inventory, opposite chat)
// ============================================================================

import { CONFIG } from '../config/game_config';

import {
  applyOverlayButtonBaseStyles,
  bindOverlayPressFeedback,
  bindOverlayToggle,
  bindPreventTextSelection,
  repositionOverlayButton
} from './overlay_button_utils';

import type { OverlayToggleBinding } from './overlay_button_utils';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const ENTER_FULLSCREEN_PATHS = [
  'M8 3H5a2 2 0 0 0-2 2v3',
  'M21 8V5a2 2 0 0 0-2-2h-3',
  'M3 16v3a2 2 0 0 0 2 2h3',
  'M16 21h3a2 2 0 0 0 2-2v-3'
];

const EXIT_FULLSCREEN_PATHS = [
  'M8 3v3a2 2 0 0 1-2 2H3',
  'M21 8h-3a2 2 0 0 1-2-2V3',
  'M3 16h3a2 2 0 0 1 2 2v3',
  'M16 21v-3a2 2 0 0 1 2-2h3'
];

const createFullscreenIcon = (paths: string[]): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.style.pointerEvents = 'none';
  svg.style.userSelect = 'none';
  for (const d of paths) {
    const path = document.createElementNS(SVG_NAMESPACE, 'path');
    path.setAttribute('d', d);
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
  }
  return svg;
};

export class FullscreenUI {
  private static fullscreenButton: HTMLDivElement | null = null;
  private static toggleBinding: OverlayToggleBinding | null = null;
  private static pressBinding: OverlayToggleBinding | null = null;
  private static selectionBinding: OverlayToggleBinding | null = null;

  public static initialize(): void {
    this.cleanup();
    this.createFullscreenButton();
    this.setupEventListeners();
    const reposition = (): void => {
      if (this.fullscreenButton) {
        repositionOverlayButton(this.fullscreenButton, 'bottom-right', 'fullscreen');
      }
    };
    requestAnimationFrame(() => {
      requestAnimationFrame(reposition);
    });
  }

  private static createFullscreenButton(): void {
    this.fullscreenButton = document.createElement('div');
    this.fullscreenButton.id = 'fullscreen-button';
    this.updateButtonIcon();
    applyOverlayButtonBaseStyles(this.fullscreenButton, {
      corner: 'bottom-right',
      slot: 'fullscreen',
      zIndex: CONFIG.INVENTORY.BUTTON_Z_INDEX
    });
    this.fullscreenButton.style.background = 'rgba(0, 0, 0, 0.7)';
    this.fullscreenButton.style.border = '2px solid rgba(255, 255, 255, 0.3)';
    this.fullscreenButton.style.color = 'white';
    this.fullscreenButton.style.backdropFilter = 'blur(10px)';
    document.body.appendChild(this.fullscreenButton);
  }

  private static setupEventListeners(): void {
    if (!this.fullscreenButton) {
      return;
    }
    this.selectionBinding = bindPreventTextSelection(this.fullscreenButton);
    this.pressBinding = bindOverlayPressFeedback(this.fullscreenButton);
    this.toggleBinding = bindOverlayToggle(this.fullscreenButton, () => {
      this.toggleFullscreen();
    });
    document.addEventListener('fullscreenchange', this.handleFullscreenChange);
    window.addEventListener('resize', this.handleWindowResize);
  }

  private static toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    void document.documentElement.requestFullscreen().catch(() => undefined);
  }

  private static updateButtonIcon(): void {
    if (!this.fullscreenButton) {
      return;
    }
    const isFullscreen = document.fullscreenElement != null;
    this.fullscreenButton.setAttribute(
      'aria-label',
      isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'
    );
    this.fullscreenButton.replaceChildren(
      createFullscreenIcon(isFullscreen ? EXIT_FULLSCREEN_PATHS : ENTER_FULLSCREEN_PATHS)
    );
  }

  private static handleFullscreenChange = (): void => {
    this.updateButtonIcon();
  };

  private static handleWindowResize = (): void => {
    if (this.fullscreenButton) {
      repositionOverlayButton(this.fullscreenButton, 'bottom-right', 'fullscreen');
    }
  };

  public static cleanup(): void {
    this.toggleBinding?.remove();
    this.pressBinding?.remove();
    this.selectionBinding?.remove();
    this.toggleBinding = null;
    this.pressBinding = null;
    this.selectionBinding = null;
    document.removeEventListener('fullscreenchange', this.handleFullscreenChange);
    window.removeEventListener('resize', this.handleWindowResize);
    if (this.fullscreenButton) {
      this.fullscreenButton.remove();
      this.fullscreenButton = null;
    }
  }
}
