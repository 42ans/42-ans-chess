/** User-facing Lv999 availability copy, kept free of browser globals for tests. */

/** A reachable backend probed its runtime and the device misses the CPU/RAM gate. */
export const LV999_UNSUPPORTED_MESSAGE = '当前设备未达到 Lv999 的 CPU 或内存要求，请改用 Lv1–Lv8。';

/** No usable API response was received; this is not a verdict on the visitor's hardware. */
export const LV999_BACKEND_UNAVAILABLE_MESSAGE = 'Lv999 后端当前不可用，请改用 Lv1–Lv8。';

/** The browser is fetching/initialising the full Stockfish.js build. */
export const LV999_WEB_LOADING_MESSAGE =
  '加载中：Lv999 完整网页引擎，首次约 95 MB，就绪后即可开始对局。';

/**
 * Prefer the deployment's own public notice. A backend that reports itself
 * unavailable without one still must not be presented as a device-capability
 * verdict about the visitor.
 */
export function lv999NoticeFor(status: { available: boolean; notice?: string | null }): string | null {
  if (status.available) return null;
  return status.notice?.trim() || LV999_BACKEND_UNAVAILABLE_MESSAGE;
}
