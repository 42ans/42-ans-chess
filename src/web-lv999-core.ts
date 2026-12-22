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

export type WebLv999Support =
  | { eligible: true }
  | { eligible: false; notice: string };

export const WEB_LV999_UNSUPPORTED_MESSAGE =
  '当前浏览器不支持 Lv999 完整网页引擎所需的多线程 WebAssembly，请使用新版桌面 Chrome 或 Edge，或改用 Lv1–Lv8。';

export const WEB_LV999_LOAD_FAILED_MESSAGE =
  'Lv999 完整网页引擎加载失败，请检查网络后刷新页面重试，或改用 Lv1–Lv8。';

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
    return {
      eligible: false,
      notice: `当前浏览器仅报告 ${processors} 个逻辑处理器，Lv999 完整网页引擎需要至少 ${WEB_LV999_HARDWARE_REQUIREMENT.minLogicalProcessors} 个。请改用 Lv1–Lv8。`,
    };
  }

  if (environment.deviceMemoryGiB === null) {
    return {
      eligible: false,
      notice: `当前浏览器无法确认是否具备 Lv999 完整网页引擎所需的 ${WEB_LV999_HARDWARE_REQUIREMENT.minMemoryGiB} GiB 内存。请使用新版桌面 Chrome 或 Edge，或改用 Lv1–Lv8。`,
    };
  }
  if (environment.deviceMemoryGiB < WEB_LV999_HARDWARE_REQUIREMENT.minMemoryGiB) {
    return {
      eligible: false,
      notice: `当前浏览器报告的内存低于 Lv999 完整网页引擎所需的 ${WEB_LV999_HARDWARE_REQUIREMENT.minMemoryGiB} GiB。请关闭占用内存的标签页后重试，或改用 Lv1–Lv8。`,
    };
  }
  return { eligible: true };
}

/** Keep our specific Chinese diagnostics; hide browser/worker internals. */
export function webLv999FailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  return /[\u3400-\u9fff]/.test(message) ? message : WEB_LV999_LOAD_FAILED_MESSAGE;
}
