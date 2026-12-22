import assert from 'node:assert/strict';
import {
  DEFAULT_FOG_ENABLED,
  reconcileLv999Fog,
  toggleFogChoice,
} from '../src/setup-fog.ts';
import {
  LV999_BACKEND_UNAVAILABLE_MESSAGE,
  LV999_EXPANDING_MESSAGE,
  LV999_READY_MESSAGE,
  LV999_UNSUPPORTED_MESSAGE,
  lv999NoticeFor,
} from '../src/lv999-notice.ts';
import { SETUP_REQUIRED_MESSAGE, canDismissSetup } from '../src/setup-dialog.ts';

let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

function choice(kind = 'ai', level = 1) {
  return { kind, level, fog: DEFAULT_FOG_ENABLED, fogEnabledByPlayer: false };
}

check('fog defaults to off and an untouched Lv999 draft stays collapsed', () => {
  assert.equal(DEFAULT_FOG_ENABLED, false);
  for (const [kind, level] of [['human', 1], ['ai', 1], ['ai', 999]]) {
    const draft = choice(kind, level);
    assert.equal(draft.fog, false);
    assert.equal(reconcileLv999Fog(draft), false);
    assert.equal(draft.fog, false);
    assert.equal(draft.fogEnabledByPlayer, false);
  }
});

check('enabling fog through another AI tier explains the forced switch to Lv999', () => {
  const draft = choice('ai', 1);
  toggleFogChoice(draft);
  assert.equal(draft.fog, true);
  assert.equal(draft.fogEnabledByPlayer, true);
  draft.level = 6;
  draft.level = 999;
  assert.equal(reconcileLv999Fog(draft), true);
  assert.equal(draft.fog, false);
  assert.equal(draft.fogEnabledByPlayer, false);
});

check('turning fog back off, or never enabling it, stays quiet on Lv999', () => {
  const draft = choice('ai', 2);
  toggleFogChoice(draft);
  toggleFogChoice(draft);
  assert.equal(draft.fog, false);
  assert.equal(draft.fogEnabledByPlayer, false);
  draft.level = 999;
  assert.equal(reconcileLv999Fog(draft), false);
});

check('fog enabled only as a human is not attributed to another AI tier', () => {
  const draft = choice('human', 1);
  toggleFogChoice(draft);
  assert.equal(draft.fog, true);
  assert.equal(draft.fogEnabledByPlayer, false);
  draft.kind = 'ai';
  draft.level = 999;
  assert.equal(reconcileLv999Fog(draft), false);
  assert.equal(draft.fog, false);
});

check('returning from Lv999 leaves fog off until a fresh activation on another AI tier', () => {
  const draft = choice('ai', 1);
  toggleFogChoice(draft);
  draft.level = 999;
  assert.equal(reconcileLv999Fog(draft), true);
  draft.level = 4;
  assert.equal(reconcileLv999Fog(draft), false);
  assert.equal(draft.fog, false);
  toggleFogChoice(draft);
  assert.equal(draft.fogEnabledByPlayer, true);
  draft.level = 999;
  assert.equal(reconcileLv999Fog(draft), true);
  toggleFogChoice(draft);
  assert.equal(draft.fog, false);
  assert.equal(draft.fogEnabledByPlayer, false);
});

check('initial setup is mandatory until a game has actually started', () => {
  assert.equal(canDismissSetup(false), false);
  assert.equal(canDismissSetup(true), true);
  assert.equal(SETUP_REQUIRED_MESSAGE, '请先完成对局设置并开始对局。');
});

check('availability copy distinguishes deployment state from a probed device gate', () => {
  assert.equal(LV999_BACKEND_UNAVAILABLE_MESSAGE, 'Lv999 未找到，请改用 Lv1–Lv8');
  assert.equal(LV999_UNSUPPORTED_MESSAGE, '当前设备性能不支持展开 Lv999，请改用 Lv1–Lv8');
  assert.equal(LV999_EXPANDING_MESSAGE, 'Lv999 正在展开，请稍候');
  assert.equal(LV999_READY_MESSAGE, 'Lv999 已就绪，可以开始对局');
  assert.equal(lv999NoticeFor({ available: true }), null);
  assert.equal(lv999NoticeFor({ available: true, notice: 'ignored when ready' }), null);
  assert.equal(lv999NoticeFor({ available: false, notice: '  在线演示未部署 Lv999 原生引擎。  ' }), '在线演示未部署 Lv999 原生引擎。');
  assert.equal(lv999NoticeFor({ available: false }), LV999_BACKEND_UNAVAILABLE_MESSAGE);
  assert.equal(lv999NoticeFor({ available: false, notice: '  ' }), LV999_BACKEND_UNAVAILABLE_MESSAGE);
  assert.doesNotMatch(LV999_BACKEND_UNAVAILABLE_MESSAGE, /设备不足/);
  assert.equal(lv999NoticeFor({ available: false, notice: '当前设备不足以支持 Lv999 展开' }), '当前设备不足以支持 Lv999 展开');
});

console.log(`\n${checks} setup-ui checks passed`);
