// mock.js — ?mock=1 的模拟盒子：不碰蓝牙，但走同一套协议帧与 BoxSession。
//
//   ?mock=1         可更新（默认）
//   ?mock=latest    已是最新
//   ?mock=nodial    表盘无应答（未检测到圆形表盘）
//   ?mock=legacy    只有旧表盘协议应答
//   ?mock=cloudfail 云端版本配置请求失败

import { parseFrame, buildFrame, asciiToBytes, DIAL_TUNNEL_MAGIC, DIAL_DATA_TYPE_VERSION } from './protocol.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const MOCK_CASES = ['update', 'latest', 'nodial', 'legacy', 'cloudfail'];

export function mockCaseFromUrl(search = typeof location !== 'undefined' ? location.search : '') {
  const params = new URLSearchParams(search);
  if (!params.has('mock')) return null;
  const value = params.get('mock');
  if (value === '1' || !value) return 'update';
  return MOCK_CASES.includes(value) ? value : 'update';
}

export class MockBox {
  constructor(options = {}) {
    this.name = 'XiaoteBox（模拟）';
    this.onFrame = null;
    this.onDisconnect = null;

    this._getVersion = options.getVersion || (() => 'HUARN_20250611');
    this._mode = options.mode || 'dial'; // 'dial' | 'nodial'
    this._protocol = options.protocol || 'both'; // 'both' | 'new' | 'legacy'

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

    const wantsNew = frame.cmd === 0xb0 && frame.sub === 0x04;
    const wantsLegacy =
      frame.cmd === 0xfe &&
      frame.sub === 0x00 &&
      frame.data.length >= 2 &&
      frame.data[0] === DIAL_TUNNEL_MAGIC &&
      frame.data[1] === DIAL_DATA_TYPE_VERSION;

    if (this._protocol !== 'legacy' && wantsNew) {
      this._later(140, () => buildFrame(0xb0, 0x05, asciiToBytes(this._getVersion())));
    }
    if (this._protocol !== 'new' && wantsLegacy) {
      const payload = [DIAL_TUNNEL_MAGIC, DIAL_DATA_TYPE_VERSION, 0x00, ...asciiToBytes(this._getVersion())];
      payload.push((0xff ^ payload.reduce((sum, b) => sum + b, 0)) & 0xff);
      this._later(210, () => buildFrame(0xfe, 0x00, payload));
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
