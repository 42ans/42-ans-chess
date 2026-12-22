/** User-facing Lv999 availability copy, kept free of browser globals for tests. */

/** A reachable backend probed its runtime and cannot run the BT4-only tier. */
export const LV999_UNSUPPORTED_MESSAGE = '当前设备不足以支持 Lv999 展开';

/** No usable API response was received; this is not a verdict on the visitor's GPU. */
export const LV999_BACKEND_UNAVAILABLE_MESSAGE = 'Lv999 后端当前不可用，请改用 Lv1–Lv8。';

/**
 * Prefer the deployment's own public notice. A backend that reports itself
 * unavailable without one still must not be presented as a device-capability
 * verdict about the visitor.
 */
export function lv999NoticeFor(status: { available: boolean; notice?: string | null }): string | null {
  if (status.available) return null;
  return status.notice?.trim() || LV999_BACKEND_UNAVAILABLE_MESSAGE;
}
