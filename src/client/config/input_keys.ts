// ============================================================================
// INPUT KEYS CONFIGURATION
// ============================================================================

export const INPUT_KEYS = {
  FORWARD: ['w', 'arrowup'],
  BACKWARD: ['s', 'arrowdown'],
  LEFT: ['a', 'arrowleft'],
  RIGHT: ['d', 'arrowright'],
  STRAFE_LEFT: ['q'],
  STRAFE_RIGHT: ['e'],
  JUMP: [' '],
  BOOST: ['shift'],
  /**
   * Shared binding: simulation hold-F label-urge and vehicle possession.
   * No separate possession binding exists; possession input gates on lake
   * environment plus proximity state in E2 so the simulation hold is not
   * stolen outside the enter radius.
   */
  INTERACT: ['f'],
  DEBUG: ['0'],
  HUD_TOGGLE: ['h'],
  HUD_POSITION: ['p'],
  RESET_CAMERA: ['1'],
  /** Cycle camera view (third person <-> top down) when the environment's cameraMode is 'cycle'. */
  CAMERA_MODE: ['2']
} as const;

export type InputAction = keyof typeof INPUT_KEYS;

/** Prompt label derived from the binding, never a hardcoded key letter. */
export function inputPromptLabel(action: InputAction, text: string): string {
  const key = INPUT_KEYS[action][0];
  const label = key === ' ' ? 'Space' : key.toUpperCase();
  return `[${label}] ${text}`;
}
