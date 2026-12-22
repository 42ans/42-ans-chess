/**
 * Pure configuration and capability checks for Lv999's full browser engine.
 * Kept free of imports so Node's built-in test runner can execute this module
 * directly without browser globals or a bundler.
 */

export const WEB_LV999_CONFIG = {
  engineLabel: 'Stockfish 19 完整网页版',
  detectedName: 'Stockfish 19 WASM Multithreaded',
  threads: 20,
  hashMiB: 4096,
  skillLevel: 20,
  uciLimitStrength: false,
  multiPv: 1,
  moveTimeMs: 4950,
} as const;

export const WEB_LV999_HARDWARE_REQUIREMENT = {
  minLogicalProcessors: 20,
  minMemoryGiB: 16,
} as const;

export interface WebLv999Environment {
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  webAssembly: boolean;
  workers: boolean;
  logicalProcessors: number;
  /** Chromium's coarse total-memory estimate in GiB; null when unavailable. */
  deviceMemoryGiB: number | null;
}

export interface WebLv999DownloadProgress {
  readonly loadedBytes: number;
  readonly totalBytes: number;
  /** Integer from 0 to 100, rounded down from the upstream byte fraction. */
  readonly percent: number;
}

/**
 * Stockfish.js reports download progress over a dedicated MessagePort as
 * `{ loaded, total, percent, ... }`, where its percentage is a 0..1 fraction.
 * Keep only finite byte counts and clamp a pre-release to a valid display value.
 */
export function parseWebLv999DownloadProgress(payload: unknown): WebLv999DownloadProgress | null {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  const loadedBytes = record.loaded;
  const totalBytes = record.total;
  const fraction = record.percent;
  if (
    typeof loadedBytes !== 'number'
    || typeof totalBytes !== 'number'
    || typeof fraction !== 'number'
    || !Number.isFinite(loadedBytes)
    || !Number.isFinite(totalBytes)
    || !Number.isFinite(fraction)
    || loadedBytes < 0
    || totalBytes <= 0
  ) {
    return null;
  }
  const bounded = Math.min(1, Math.max(0, fraction));
  return {
    loadedBytes: Math.min(loadedBytes, totalBytes),
    totalBytes,
    percent: Math.floor(bounded * 100),
  };
}

export type WebLv999Support =
  | { eligible: true }
  | { eligible: false; notice: string };

export const WEB_LV999_UNSUPPORTED_MESSAGE =
  '当前浏览器版本不支持展开 Lv999 所需的多线程引擎，请使用新版桌面 Chrome 或 Edge，或改用 Lv1–Lv8';

export const WEB_LV999_LOAD_FAILED_MESSAGE =
  'Lv999 展开失败，请检查网络后刷新页面重试，或改用 Lv1–Lv8';

export const WEB_LV999_DEVICE_UNSUPPORTED_MESSAGE =
  '当前设备性能不支持展开 Lv999，请改用 Lv1–Lv8';

export const WEB_LV999_CPU_UNSUPPORTED_MESSAGE =
  '当前浏览器逻辑处理器不足，不支持展开 Lv999，请改用 Lv1–Lv8';

export const WEB_LV999_PERFORMANCE_UNKNOWN_MESSAGE =
  '当前浏览器无法检测设备性能，请改用 Lv1–Lv8';

export const WEB_LV999_LOAD_TIMEOUT_MESSAGE =
  'Lv999 展开超时，请检查网络后刷新页面重试';

/**
 * Check the resources a browser exposes before downloading the 95 MB engine.
 * The native backend checks actual free RAM; browsers intentionally do not
 * expose that, so a failed 4096 MiB allocation remains the final memory gate.
 */
export function checkWebLv999Support(environment: WebLv999Environment): WebLv999Support {
  if (
    !environment.webAssembly
    || !environment.workers
    || !environment.sharedArrayBuffer
    || !environment.crossOriginIsolated
  ) {
    return { eligible: false, notice: WEB_LV999_UNSUPPORTED_MESSAGE };
  }

  const processors = Number.isFinite(environment.logicalProcessors)
    ? Math.floor(environment.logicalProcessors)
    : 0;
  if (processors < WEB_LV999_HARDWARE_REQUIREMENT.minLogicalProcessors) {
    return { eligible: false, notice: WEB_LV999_CPU_UNSUPPORTED_MESSAGE };
  }

  if (environment.deviceMemoryGiB === null) {
    return { eligible: false, notice: WEB_LV999_PERFORMANCE_UNKNOWN_MESSAGE };
  }
  if (environment.deviceMemoryGiB < WEB_LV999_HARDWARE_REQUIREMENT.minMemoryGiB) {
    return { eligible: false, notice: WEB_LV999_DEVICE_UNSUPPORTED_MESSAGE };
  }
  return { eligible: true };
}

/** Keep our specific Chinese diagnostics; hide browser/worker internals. */
export function webLv999FailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  return /[\u3400-\u9fff]/.test(message) ? message : WEB_LV999_LOAD_FAILED_MESSAGE;
}
