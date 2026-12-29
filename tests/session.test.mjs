import test from 'node:test';
import assert from 'node:assert/strict';

import { BoxSession } from '../js/box.js';
import { buildFrame, parseFrame, asciiToBytes } from '../js/protocol.js';

/** 最小假传输层：记录写入的帧，可按需回包 */
class FakeTransport {
  constructor(responder) {
    this.responder = responder;
    this.onFrame = null;
    this.writes = [];
  }
  async write(bytes) {
    const arr = Array.from(bytes);
    this.writes.push(arr);
    if (this.responder) this.responder(parseFrame(arr), this);
  }
  emit(frame) {
    if (this.onFrame) this.onFrame(Uint8Array.from(frame));
  }
}

test('新表盘协议回包 → 读到版本', async () => {
  const transport = new FakeTransport((frame, tr) => {
    if (frame.cmd === 0xb0 && frame.sub === 0x04) {
      setTimeout(() => tr.emit(buildFrame(0xb0, 0x05, asciiToBytes('HUARN_20250612'))), 5);
    }
  });
  const session = new BoxSession(transport, { timeoutMs: 200, attempts: 2, retryDelayMs: 10 });
  session.setConnected(true);

  const res = await session.readDialVersion();
  assert.deepEqual(res, { protocol: 'new', version: 'HUARN_20250612' });
  assert.equal(session.dashboardOtaVersion, 'HUARN_20250612');
  // 新旧两种请求都写到了 DATA 特征
  assert.equal(transport.writes.length, 2);
});

test('只有旧表盘协议回包 → 读到版本', async () => {
  const transport = new FakeTransport((frame, tr) => {
    if (frame.cmd === 0xfe && frame.sub === 0x00 && frame.data[1] === 135) {
      const payload = [0x2e, 135, 0x00, ...asciiToBytes('HANCN_20250612'), 0x00];
      setTimeout(() => tr.emit(buildFrame(0xfe, 0x00, payload)), 5);
    }
  });
  const session = new BoxSession(transport, { timeoutMs: 200, attempts: 2, retryDelayMs: 10 });
  session.setConnected(true);

  const res = await session.readDialVersion();
  assert.deepEqual(res, { protocol: 'legacy', version: 'HANCN_20250612' });
});

test('表盘无应答 → 返回 null（重试后）', async () => {
  const transport = new FakeTransport();
  const session = new BoxSession(transport, { timeoutMs: 40, attempts: 2, retryDelayMs: 5 });
  session.setConnected(true);

  const res = await session.readDialVersion();
  assert.equal(res, null);
  assert.equal(session.dashboardOtaVersion, '');
  assert.equal(transport.writes.length, 4); // 2 次尝试 × 2 种协议
});

test('连接断开 → readDialVersion 抛 disconnected', async () => {
  const transport = new FakeTransport();
  const session = new BoxSession(transport, { timeoutMs: 40, attempts: 3, retryDelayMs: 5 });
  session.setConnected(false);

  await assert.rejects(() => session.readDialVersion(), /disconnected/);
});
