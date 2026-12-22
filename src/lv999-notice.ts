/** User-facing Lv999 availability copy, kept free of browser globals for tests. */

/** A reachable backend probed its runtime and the device misses the CPU/RAM gate. */
export const LV999_UNSUPPORTED_MESSAGE = '当前设备未达到 Lv999 的 CPU 或内存要求，请改用 Lv1–Lv8。';

/** No usable API response was received; this is not a verdict on the visitor's hardware. */
export const LV999_BACKEND_UNAVAILABLE_MESSAGE = 'Lv999 后端当前不可用，请改用 Lv1–Lv8。';

/**
 * The full Stockfish.js build is downloading/initialising in the browser.
 * The percentage reflects downloaded bytes and is held below completion until
 * the worker has finished initialising and is actually ready for a move.
 */
export function lv999WebLoadingMessage(percent: number): string {
  const bounded = Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.floor(percent))) : 0;
  return `加载中：Lv999 正在展开...${bounded}%`;
}

/**
 * Prefer the deployment's own public notice. A backend that reports itself
 * unavailable without one still must not be presented as a device-capability
 * verdict about the visitor.
 */
export function lv999NoticeFor(status: { available: boolean; notice?: string | null }): string | null {
  if (status.available) return null;
  return status.notice?.trim() || LV999_BACKEND_UNAVAILABLE_MESSAGE;
}
