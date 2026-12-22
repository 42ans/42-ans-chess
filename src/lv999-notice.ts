/** User-facing Lv999 availability copy, kept free of browser globals for tests. */

/** A reachable backend probed its runtime and the device misses the CPU/RAM gate. */
export const LV999_UNSUPPORTED_MESSAGE = '当前设备性能不支持展开 Lv999，请改用 Lv1–Lv8';

/** No usable native API or engine was found. */
export const LV999_BACKEND_UNAVAILABLE_MESSAGE = 'Lv999 未找到，请改用 Lv1–Lv8';

/** Spoken once when the browser begins downloading and initialising Lv999. */
export const LV999_EXPANDING_MESSAGE = 'Lv999 正在展开，请稍候';

/** Spoken once when the browser engine is ready and Start is enabled. */
export const LV999_READY_MESSAGE = 'Lv999 已就绪，可以开始对局';

/**
 * Visible loading progress. The percentage reflects downloaded bytes and is
 * held to 99 while WASM initialises; only readiness enables Start and hides it.
 */
export function lv999WebLoadingMessage(percent: number): string {
  const bounded = Number.isFinite(percent) ? Math.min(99, Math.max(0, Math.floor(percent))) : 0;
  return `加载中：Lv999 正在展开...${bounded}%`;
}

/**
 * Prefer the deployment's own public notice when it supplies one. Missing
 * native support still gets the approved short wording.
 */
export function lv999NoticeFor(status: { available: boolean; notice?: string | null }): string | null {
  if (status.available) return null;
  return status.notice?.trim() || LV999_BACKEND_UNAVAILABLE_MESSAGE;
}
