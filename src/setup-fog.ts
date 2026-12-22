/**
 * Side-specific fog controls in the game-setup draft.
 *
 * Fog defaults to off. `fogEnabledByPlayer` records an explicit off-to-on
 * switch while another AI tier is selected. That lets Lv999 explain a forced
 * shutdown only when it overrides a rule the player deliberately enabled.
 */

export const DEFAULT_FOG_ENABLED = false;

export interface FogChoice {
  kind: 'human' | 'ai';
  level: number;
  fog: boolean;
  fogEnabledByPlayer: boolean;
}

/** Apply a user toggle. Lv999 has its own explanation path and never toggles on. */
export function toggleFogChoice(choice: FogChoice): void {
  if (choice.kind === 'ai' && choice.level === 999) return;
  choice.fog = !choice.fog;
  choice.fogEnabledByPlayer = choice.fog && choice.kind === 'ai' && choice.level !== 999;
}

/**
 * Lv999 always disables fog. Return true only when this transition overrides
 * fog the player explicitly enabled through another AI tier, so the caller can
 * open the rules panel and explain the change in that case alone.
 */
export function reconcileLv999Fog(choice: FogChoice): boolean {
  if (choice.kind !== 'ai' || choice.level !== 999) return false;
  const explainForcedOff = choice.fog && choice.fogEnabledByPlayer;
  choice.fog = false;
  choice.fogEnabledByPlayer = false;
  return explainForcedOff;
}
