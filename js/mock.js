// mock.js — ?mock=1 的模拟盒子：不碰蓝牙，但走同一套协议帧与 BoxSession。
//
//   ?mock=1         可更新（默认）
//   ?mock=latest    已是最新
//   ?mock=nodial    表盘无应答（未检测到圆形表盘）
//   ?mock=legacy    只有旧表盘协议应答
//   ?mock=cloudfail 云端版本配置请求失败

import {
  buildVersionReply,
  parseFrame,
  CMD_DIAL,
  CMD_TUNNEL,
  DIAL_TUNNEL_MAGIC,
  DIAL_DATA_TYPE_VERSION,
  DIAL_SUB_VERSION_QUERY,
} from './protocol.js';
import { dialConfigFor } from './cloud.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MOCK_CASES = ['update', 'latest', 'nodial', 'legacy', 'cloudfail'];

function latestOf(cloud) {
  const conf = dialConfigFor(cloud && cloud.conf, 'A');
  return conf ? conf.latest : '';
}

/** 每个 mock case 的行为：版本从哪来、超时、是否等云端、云端是否失败 */
export const MOCK_SPECS = {
  update: { version: () => 'HUARN_20250611' },
  latest: { waitCloud: true, version: (cloud) => latestOf(cloud) || 'HUARN_20250612' },
  nodial: { mode: 'nodial', session: { timeoutMs: 600, attempts: 3, retryDelayMs: 120 } },
  legacy: { legacyOnly: true, version: () => 'HUARN_20250611' },
  cloudfail: { cloudFail: true, version: () => 'HUARN_20250611' },
};

export function mockSpec(name) {
  return Object.prototype.hasOwnProperty.call(MOCK_SPECS, name) ? MOCK_SPECS[name] : MOCK_SPECS.update;
}

export function mockCaseFromUrl(search = typeof location !== 'undefined' ? location.search : '') {
  const params = new URLSearchParams(search);
  if (!params.has('mock')) return null;
  const value = params.get('mock');
  if (value === '1' || !value) return 'update';
  return MOCK_CASES.includes(value) ? value : 'update';
}

export function createMockBox(name, { cloud } = {}) {
  const spec = mockSpec(name);
  return new MockBox({
    mode: spec.mode,
    legacyOnly: spec.legacyOnly,
    getVersion: () => (spec.version ? String(spec.version(cloud)) : ''),
  });
}

export class MockBox {
  constructor(options = {}) {
    this.name = 'XiaoteBox（模拟）';
    this.onFrame = null;
    this.onDisconnect = null;

    this._getVersion = options.getVersion || (() => 'HUARN_20250611');
    this._mode = options.mode || 'dial'; // 'dial' | 'nodial'
    this._legacyOnly = !!options.legacyOnly;

    this.connected = false;
    this._timers = new Set();
  }

  async connect() {
    await delay(420);
    this.connected = true;
  }

  disconnect() {
    this.connected = false;
    for (const t of this._timers) clearTimeout(t);
    this._timers.clear();
    if (this.onDisconnect) this.onDisconnect();
  }

  async write(bytes) {
    if (!this.connected) throw new Error('未连接');
    const frame = parseFrame(bytes);
    if (!frame || this._mode === 'nodial') return;

    const wantsNew = frame.cmd === CMD_DIAL && frame.sub === DIAL_SUB_VERSION_QUERY;
    const wantsLegacy =
      frame.cmd === CMD_TUNNEL &&
      frame.sub === 0x00 &&
      frame.data.length >= 2 &&
      frame.data[0] === DIAL_TUNNEL_MAGIC &&
      frame.data[1] === DIAL_DATA_TYPE_VERSION;

    if (!this._legacyOnly && wantsNew) {
      this._later(140, () => buildVersionReply(this._getVersion(), 'new'));
    }
    if (wantsLegacy) {
      this._later(210, () => buildVersionReply(this._getVersion(), 'legacy'));
    }
  }

  _later(ms, makeFrame) {
    const timer = setTimeout(() => {
      this._timers.delete(timer);
      if (!this.connected) return;
      if (this.onFrame) this.onFrame(Uint8Array.from(makeFrame()));
    }, ms);
    this._timers.add(timer);
  }
}
