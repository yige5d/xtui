// protocol.js — 小特盒子 DATA 通道的帧协议与圆形表盘版本查询命令。
//
// 纯函数，不依赖浏览器（Node 单测可直接 import）。
// 依据 XiaoteBox 小程序：
//   - pages/bluetoothBox/xiaoteBox.js       DATA 帧：55 AA cmd sub lenHi lenLo payload… sum
//   - pages/bluetoothBox/xiaoteBoxDial.js   新表盘协议 0xB0 / 旧表盘协议 0xFE 隧道（dataType=135）

export const CMD_DIAL = 0xb0; // 新版表盘协议指令族
export const CMD_TUNNEL = 0xfe; // 旧版表盘协议隧道
export const DIAL_TUNNEL_MAGIC = 0x2e; // 旧协议载荷首字节
export const DIAL_DATA_TYPE_VERSION = 135; // 0x87：旧协议「查询表盘版本」
export const DIAL_SUB_VERSION_QUERY = 0x04; // 新协议：查询表盘版本
export const DIAL_SUB_VERSION_REPLY = 0x05; // 新协议：查询表盘版本的回包

/** 两个 Dial Variant：A 档华锐（版本串含 HUAR）、B 档瀚彩（含 HANC） */
export const DIAL_VARIANTS = {
  A: { key: 'A', brand: '华锐', hint: 'HUAR' },
  B: { key: 'B', brand: '瀚彩', hint: 'HANC' },
};

export function lowByte(n) {
  return n & 0xff;
}

export function bytesToAscii(bytes) {
  return String.fromCharCode(...bytes);
}

export function asciiToBytes(text) {
  const out = [];
  for (const ch of String(text)) out.push(ch.charCodeAt(0) & 0xff);
  return out;
}

/** DATA 帧：55 AA cmd sub lenHi lenLo payload… checksum（所有字节和的低 8 位） */
export function buildFrame(cmd, sub, payload = []) {
  const body = [
    0x55, 0xaa,
    cmd & 0xff, sub & 0xff,
    (payload.length >> 8) & 0xff, payload.length & 0xff,
    ...Array.from(payload, (b) => b & 0xff),
  ];
  body.push(lowByte(body.reduce((sum, b) => sum + b, 0)));
  return body;
}

/** 解析一帧；头不对或长度不够返回 null */
export function parseFrame(bytes) {
  const data = Array.from(bytes);
  if (data.length < 7 || data[0] !== 0x55 || data[1] !== 0xaa) return null;
  const len = (data[4] << 8) | data[5];
  const total = 6 + len + 1;
  if (data.length < total) return null;
  return {
    cmd: data[2],
    sub: data[3],
    data: data.slice(6, 6 + len),
    size: total,
  };
}

/** 从 BLE 通知字节流里按 55 AA 切帧（处理分包 / 粘包） */
export class FrameSplitter {
  constructor() {
    this.buffer = [];
  }

  push(chunk) {
    for (const b of chunk) this.buffer.push(b & 0xff);
    const frames = [];
    for (;;) {
      while (this.buffer.length >= 2 && !(this.buffer[0] === 0x55 && this.buffer[1] === 0xaa)) {
        this.buffer.shift();
      }
      if (this.buffer.length < 7) break;
      const len = (this.buffer[4] << 8) | this.buffer[5];
      const total = 6 + len + 1;
      if (this.buffer.length < total) break;
      const frame = parseFrame(this.buffer.slice(0, total));
      if (frame) frames.push(frame);
      this.buffer.splice(0, total);
    }
    return frames;
  }

  reset() {
    this.buffer = [];
  }
}

/** 新协议查询表盘版本：写 0xB0/0x04，等 0xB0/0x05 回包 */
export function newProtocolVersionRequest() {
  return buildFrame(CMD_DIAL, DIAL_SUB_VERSION_QUERY, []);
}

/** 旧协议查询表盘版本：0xFE 隧道，dataType=135，值 [0, 0] */
export function legacyDialVersionRequest() {
  const inner = [DIAL_DATA_TYPE_VERSION, 0x02, 0x00, 0x00];
  const checksum = lowByte(0xff ^ inner.reduce((sum, b) => sum + b, 0));
  const tunnel = [DIAL_TUNNEL_MAGIC, ...inner, checksum];
  return buildFrame(CMD_TUNNEL, 0x00, tunnel);
}

/** 构造表盘版本回包（mock 与测试用）：protocol = 'new' | 'legacy' */
export function buildVersionReply(version, protocol = 'new') {
  const bytes = asciiToBytes(version);
  if (protocol === 'legacy') {
    const payload = [DIAL_TUNNEL_MAGIC, DIAL_DATA_TYPE_VERSION, 0x00, ...bytes];
    payload.push(lowByte(0xff ^ payload.reduce((sum, b) => sum + b, 0)));
    return buildFrame(CMD_TUNNEL, 0x00, payload);
  }
  return buildFrame(CMD_DIAL, DIAL_SUB_VERSION_REPLY, bytes);
}

/** 从回包认出 Dial Version（新协议 / 旧协议都能认），认不出返回 null */
export function parseDialVersionFrame(frame) {
  if (!frame) return null;
  const { cmd, sub, data } = frame;

  if (cmd === CMD_DIAL && sub === DIAL_SUB_VERSION_REPLY) {
    return { protocol: 'new', version: bytesToAscii(data) };
  }

  if (
    cmd === CMD_TUNNEL &&
    sub === 0x00 &&
    data.length >= 4 &&
    data[0] === DIAL_TUNNEL_MAGIC &&
    data[1] === DIAL_DATA_TYPE_VERSION
  ) {
    return { protocol: 'legacy', version: bytesToAscii(data.slice(3, data.length - 1)) };
  }

  return null;
}

/** Dial Version → Dial Variant：含 HUAR 为华锐（A 档），含 HANC 为瀚彩（B 档），其余按华锐 */
export function dialVariant(version) {
  const v = String(version ?? '');
  for (const variant of Object.values(DIAL_VARIANTS)) {
    if (v.includes(variant.hint)) return variant.key;
  }
  return 'A';
}

/** Dial Variant 的展示名：A → 华锐，B → 瀚彩 */
export function dialVariantBrand(variant) {
  return (DIAL_VARIANTS[variant] || DIAL_VARIANTS.A).brand;
}

/** Upgrade Available：latest 与当前 Dial Version 去首尾空白后不相等 */
export function isUpgradeAvailable(current, latest) {
  return String(latest ?? '').trim() !== String(current ?? '').trim();
}
