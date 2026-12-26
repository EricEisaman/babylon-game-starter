// ============================================================================
// OVERLAY BUTTON UTILITIES (corner controls)
// ============================================================================

import { MOBILE_CONTROLS } from '../config/mobile_controls';
import { DeviceDetector } from '../utils/device_detector';

const DESKTOP_CORNER_INSET = 20;
const OVERLAY_BUTTON_SIZE = 50;
const ACTIVATION_DEBOUNCE_MS = 400;

export type OverlayCorner = 'bottom-left' | 'bottom-right';

/** Bottom-left stack: chat above settings. */
export type OverlayBottomLeftSlot = 'chat' | 'settings';

/** Bottom-right stack: fullscreen above inventory. */
export type OverlayBottomRightSlot = 'fullscreen' | 'inventory';

export type OverlaySlot = OverlayBottomLeftSlot | OverlayBottomRightSlot;

export interface OverlayButtonStyleOptions {
  corner: OverlayCorner;
  zIndex: number;
  /** Stack slot within the corner. Defaults to settings (bottom-left) or inventory (bottom-right). */
  slot?: OverlaySlot;
}

export interface OverlayButtonLayout {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

export interface OverlayToggleBinding {
  remove: () => void;
}

export interface OutsideCloseBinding {
  remove: () => void;
}

let outsideCloseMutedUntil = 0;

/** Ignore outside-close briefly after opening (avoids same-tap ghost close on mobile). */
export function muteOutsideClose(ms = 450): void {
  outsideCloseMutedUntil = Date.now() + ms;
}

export function shouldUseMobileOverlayLayout(): boolean {
  return DeviceDetector.isMobileDevice() || document.getElementById('mobile-joystick') != null;
}

/** Match fixed overlay panel height to the visible viewport (iPad Safari 100vh fix). */
export function syncOverlayPanelViewport(panel: HTMLElement): void {
  const vv = window.visualViewport;
  const height = vv?.height ?? window.innerHeight;
  const top = vv?.offsetTop ?? 0;
  panel.style.height = `${height}px`;
  panel.style.top = `${top}px`;
}

/** Keep overlay panel sized to visualViewport on resize, scroll, and keyboard open. */
export function bindOverlayPanelViewport(panel: HTMLElement): () => void {
  const sync = (): void => {
    syncOverlayPanelViewport(panel);
  };
  sync();
  window.addEventListener('resize', sync);
  window.visualViewport?.addEventListener('resize', sync);
  window.visualViewport?.addEventListener('scroll', sync);
  return () => {
    window.removeEventListener('resize', sync);
    window.visualViewport?.removeEventListener('resize', sync);
    window.visualViewport?.removeEventListener('scroll', sync);
  };
}

export function getOverlayButtonLayout(
  corner: OverlayCorner,
  slot?: OverlaySlot
): OverlayButtonLayout {
  const margin = DESKTOP_CORNER_INSET;
  const resolvedSlot = slot ?? (corner === 'bottom-left' ? 'settings' : 'inventory');
  const stackedOffset =
    resolvedSlot === 'chat' || resolvedSlot === 'fullscreen' ? OVERLAY_BUTTON_SIZE + 12 : 0;

  if (shouldUseMobileOverlayLayout()) {
    if (corner === 'bottom-left') {
      const mobileSlot =
        resolvedSlot === 'chat' ? MOBILE_CONTROLS.OVERLAY.CHAT : MOBILE_CONTROLS.OVERLAY.SETTINGS;
      return {
        bottom: mobileSlot.BOTTOM,
        left: mobileSlot.LEFT
      };
    }
    const mobileSlot =
      resolvedSlot === 'fullscreen'
        ? MOBILE_CONTROLS.OVERLAY.FULLSCREEN
        : MOBILE_CONTROLS.OVERLAY.INVENTORY;
    return {
      bottom: mobileSlot.BOTTOM,
      right: mobileSlot.RIGHT
    };
  }

  if (corner === 'bottom-left') {
    return { bottom: margin + stackedOffset, left: margin };
  }
  return { bottom: margin + stackedOffset, right: margin };
}

function layoutToCss(layout: OverlayButtonLayout): string {
  const parts: string[] = [];
  if (layout.top != null) {
    parts.push(`top: ${layout.top}px`);
  }
  if (layout.bottom != null) {
    parts.push(`bottom: ${layout.bottom}px`);
  }
  if (layout.left != null) {
    parts.push(`left: ${layout.left}px`);
  }
  if (layout.right != null) {
    parts.push(`right: ${layout.right}px`);
  }
  return parts.join('; ');
}

export function applyOverlayButtonBaseStyles(
  el: HTMLElement,
  options: OverlayButtonStyleOptions
): void {
  const layout = getOverlayButtonLayout(options.corner, options.slot);
  const positionCss = layoutToCss(layout);
  const zIndex = shouldUseMobileOverlayLayout() ? MOBILE_CONTROLS.OVERLAY_Z_INDEX : options.zIndex;

  el.style.cssText = `
    position: fixed;
    ${positionCss};
    width: ${OVERLAY_BUTTON_SIZE}px;
    height: ${OVERLAY_BUTTON_SIZE}px;
    z-index: ${zIndex};
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
    -webkit-touch-callout: none;
    user-select: none;
    -webkit-user-select: none;
    -moz-user-select: none;
    -ms-user-select: none;
    pointer-events: auto;
    border-radius: 50%;
    box-sizing: border-box;
    transition: background-color 0.2s ease, border-color 0.2s ease, transform 0.2s ease;
  `;
}

export function repositionOverlayButton(
  el: HTMLElement,
  corner: OverlayCorner,
  slot?: OverlaySlot
): void {
  const layout = getOverlayButtonLayout(corner, slot);
  el.style.top = '';
  el.style.bottom = layout.bottom != null ? `${layout.bottom}px` : '';
  el.style.left = layout.left != null ? `${layout.left}px` : '';
  el.style.right = layout.right != null ? `${layout.right}px` : '';
}

let settingsPanelOpen = false;
let inventoryPanelOpen = false;
let chatPanelOpen = false;

/** Hide corner trigger so it does not cover controls. */
export function setOverlayTriggerVisible(el: HTMLElement | null, visible: boolean): void {
  if (!el) {
    return;
  }
  el.style.visibility = visible ? 'visible' : 'hidden';
  el.style.pointerEvents = visible ? 'auto' : 'none';
}

function syncCornerOverlayTriggers(): void {
  const showTriggers = !settingsPanelOpen && !inventoryPanelOpen && !chatPanelOpen;
  const settings = document.getElementById('settings-button');
  const chat = document.getElementById('chat-button');
  const fullscreen = document.getElementById('fullscreen-button');
  const inventory = document.getElementById('inventory-button');
  setOverlayTriggerVisible(settings instanceof HTMLElement ? settings : null, showTriggers);
  setOverlayTriggerVisible(chat instanceof HTMLElement ? chat : null, showTriggers);
  setOverlayTriggerVisible(fullscreen instanceof HTMLElement ? fullscreen : null, showTriggers);
  setOverlayTriggerVisible(inventory instanceof HTMLElement ? inventory : null, showTriggers);
  if (showTriggers) {
    repositionAllOverlayButtons();
  }
}

export type OverlayPanelId = 'settings' | 'inventory' | 'chat';

const OVERLAY_PANEL_OPEN_EVENT = 'overlay-panel-open';

/** Settings / inventory listen and close themselves when the other opens. */
export function notifyOverlayPanelOpening(opened: OverlayPanelId): void {
  window.dispatchEvent(new CustomEvent(OVERLAY_PANEL_OPEN_EVENT, { detail: opened }));
}

export function onOtherOverlayPanelOpening(
  self: OverlayPanelId,
  closeSelf: () => void
): OverlayToggleBinding {
  const handler = (e: Event): void => {
    if (!(e instanceof CustomEvent)) {
      return;
    }
    const opened = e.detail;
    if (opened !== self) {
      closeSelf();
    }
  };
  window.addEventListener(OVERLAY_PANEL_OPEN_EVENT, handler);
  return {
    remove: () => {
      window.removeEventListener(OVERLAY_PANEL_OPEN_EVENT, handler);
    }
  };
}

/** Call when settings panel opens or closes. Hides corner triggers while any panel is open. */
export function setSettingsPanelOpen(open: boolean): void {
  settingsPanelOpen = open;
  syncCornerOverlayTriggers();
}

/** Call when inventory panel opens or closes. */
export function setInventoryPanelOpen(open: boolean): void {
  inventoryPanelOpen = open;
  syncCornerOverlayTriggers();
}

/** Call when chat panel opens or closes. */
export function setChatPanelOpen(open: boolean): void {
  chatPanelOpen = open;
  syncCornerOverlayTriggers();
}

export function repositionAllOverlayButtons(): void {
  const settings = document.getElementById('settings-button');
  const chat = document.getElementById('chat-button');
  const fullscreen = document.getElementById('fullscreen-button');
  const inventory = document.getElementById('inventory-button');
  if (chat instanceof HTMLElement) {
    repositionOverlayButton(chat, 'bottom-left', 'chat');
  }
  if (settings instanceof HTMLElement) {
    repositionOverlayButton(settings, 'bottom-left', 'settings');
  }
  if (fullscreen instanceof HTMLElement) {
    repositionOverlayButton(fullscreen, 'bottom-right', 'fullscreen');
  }
  if (inventory instanceof HTMLElement) {
    repositionOverlayButton(inventory, 'bottom-right', 'inventory');
  }
}

const PRESS_BACKGROUND = 'rgba(0, 0, 0, 0.9)';
const PRESS_BORDER = 'rgba(255, 255, 255, 0.6)';
const DEFAULT_BACKGROUND = 'rgba(0, 0, 0, 0.7)';
const DEFAULT_BORDER = 'rgba(255, 255, 255, 0.3)';

export function bindPreventTextSelection(el: HTMLElement): OverlayToggleBinding {
  const preventSelection = (e: Event): void => {
    e.preventDefault();
  };

  el.addEventListener('selectstart', preventSelection);

  return {
    remove: () => {
      el.removeEventListener('selectstart', preventSelection);
    }
  };
}

export function bindOverlayPressFeedback(el: HTMLElement): OverlayToggleBinding {
  const onPress = (): void => {
    el.style.background = PRESS_BACKGROUND;
    el.style.borderColor = PRESS_BORDER;
    el.style.transform = 'scale(1.05)';
  };

  const onRelease = (): void => {
    if (el.dataset.panelOpen === 'true') {
      el.style.background = PRESS_BACKGROUND;
      el.style.borderColor = PRESS_BORDER;
    } else {
      el.style.background = DEFAULT_BACKGROUND;
      el.style.borderColor = DEFAULT_BORDER;
    }
    el.style.transform = 'scale(1)';
  };

  el.addEventListener('pointerdown', onPress);
  el.addEventListener('pointerup', onRelease);
  el.addEventListener('pointercancel', onRelease);
  el.addEventListener('pointerleave', onRelease);

  return {
    remove: () => {
      el.removeEventListener('pointerdown', onPress);
      el.removeEventListener('pointerup', onRelease);
      el.removeEventListener('pointercancel', onRelease);
      el.removeEventListener('pointerleave', onRelease);
    }
  };
}

/**
 * Reliable tap/click activation for corner buttons (debounced touchend + click).
 */
export function bindOverlayToggle(el: HTMLElement, onToggle: () => void): OverlayToggleBinding {
  let lastActivation = 0;

  const activate = (e: Event): void => {
    e.stopPropagation();
    const now = Date.now();
    if (now - lastActivation < ACTIVATION_DEBOUNCE_MS) {
      return;
    }
    lastActivation = now;
    onToggle();
  };

  el.addEventListener('touchend', activate, { passive: false });
  el.addEventListener('click', activate);

  return {
    remove: () => {
      el.removeEventListener('touchend', activate);
      el.removeEventListener('click', activate);
    }
  };
}

/** After children handle events, stop bubbling so canvas / document handlers do not run. */
export function isolatePanelPointerEvents(panel: HTMLElement): OverlayToggleBinding {
  const stopBubble = (e: Event): void => {
    e.stopPropagation();
  };

  panel.addEventListener('click', stopBubble);
  panel.addEventListener('touchend', stopBubble);

  return {
    remove: () => {
      panel.removeEventListener('click', stopBubble);
      panel.removeEventListener('touchend', stopBubble);
    }
  };
}

export interface OutsideCloseOptions {
  panel: HTMLElement;
  trigger: HTMLElement;
  isOpen: () => boolean;
  onClose: () => void;
}

export function bindOutsideClose(options: OutsideCloseOptions): OutsideCloseBinding {
  const handleClickOutside = (e: MouseEvent): void => {
    if (Date.now() < outsideCloseMutedUntil) {
      return;
    }
    if (!options.isOpen()) {
      return;
    }

    const target = e.target;
    if (!(target instanceof Node)) {
      return;
    }

    if (options.panel.contains(target) || options.trigger.contains(target)) {
      return;
    }

    options.onClose();
  };

  document.addEventListener('click', handleClickOutside);

  return {
    remove: () => {
      document.removeEventListener('click', handleClickOutside);
    }
  };
}
