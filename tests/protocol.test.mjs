import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildFrame,
  buildVersionReply,
  parseFrame,
  FrameSplitter,
  newProtocolVersionRequest,
  legacyDialVersionRequest,
  parseDialVersionFrame,
  dialVariant,
  dialVariantBrand,
  isUpgradeAvailable,
  asciiToBytes,
  DIAL_VARIANTS,
} from '../js/protocol.js';

test('新协议查询表盘版本：写 0xB0/0x04 的完整帧', () => {
  assert.deepEqual(newProtocolVersionRequest(), [0x55, 0xaa, 0xb0, 0x04, 0x00, 0x00, 0xb3]);
});

test('旧协议查询表盘版本：0xFE 隧道 + dataType=135 的完整帧', () => {
  assert.deepEqual(
    legacyDialVersionRequest(),
    [0x55, 0xaa, 0xfe, 0x00, 0x00, 0x06, 0x2e, 0x87, 0x02, 0x00, 0x00, 0x76, 0x30]
  );
});

test('新协议回包 → Dial Version', () => {
  const frame = buildVersionReply('HUARN_20250612', 'new');
  const parsed = parseFrame(frame);
  assert.deepEqual(parseDialVersionFrame(parsed), { protocol: 'new', version: 'HUARN_20250612' });
});

test('旧协议回包 → Dial Version', () => {
  const frame = buildVersionReply('HANCN_20250612', 'legacy');
  const parsed = parseFrame(frame);
  assert.deepEqual(parseDialVersionFrame(parsed), { protocol: 'legacy', version: 'HANCN_20250612' });
});

test('无关回包不识别为 Dial Version', () => {
  assert.equal(parseDialVersionFrame(parseFrame(buildFrame(0xb0, 0x03, [1, 2]))), null);
  assert.equal(parseDialVersionFrame(parseFrame(buildFrame(0xfe, 0x00, [0x2e, 134, 0, 0, 0]))), null);
  assert.equal(parseDialVersionFrame(null), null);
});

test('FrameSplitter：分包与粘包都能切出完整帧', () => {
  const f1 = buildFrame(0xb0, 0x05, asciiToBytes('HUARN_20250612'));
  const f2 = buildFrame(0xb0, 0x05, asciiToBytes('HANCN_20250612'));

  const splitter = new FrameSplitter();
  assert.deepEqual(splitter.push(f1.slice(0, 5)), []);
  const mid = splitter.push([...f1.slice(5), ...f2]);
  assert.equal(mid.length, 2);
  assert.equal(parseDialVersionFrame(mid[0]).version, 'HUARN_20250612');
  assert.equal(parseDialVersionFrame(mid[1]).version, 'HANCN_20250612');
});

test('FrameSplitter：忽略帧前噪声', () => {
  const f = buildFrame(0xb0, 0x05, asciiToBytes('HUARN_20250612'));
  const splitter = new FrameSplitter();
  const frames = splitter.push([0x00, 0x11, 0x22, ...f]);
  assert.equal(frames.length, 1);
  assert.equal(parseDialVersionFrame(frames[0]).version, 'HUARN_20250612');
});

test('Dial Variant：HUAR→A，HANC→B，其余→A', () => {
  assert.equal(dialVariant('HUARN_20250612'), 'A');
  assert.equal(dialVariant('HANCN_20250612'), 'B');
  assert.equal(dialVariant('SOMETHING_ELSE'), 'A');
  assert.equal(dialVariant(''), 'A');
});

test('Dial Variant 展示名：A → 华锐，B → 瀚彩', () => {
  assert.equal(dialVariantBrand('A'), '华锐');
  assert.equal(dialVariantBrand('B'), '瀚彩');
  assert.equal(dialVariantBrand('?'), '华锐');
});

test('Dial Variant 定义：华锐含 HUAR、瀚彩含 HANC', () => {
  assert.deepEqual(
    Object.values(DIAL_VARIANTS).map((v) => [v.key, v.brand, v.hint]),
    [
      ['A', '华锐', 'HUAR'],
      ['B', '瀚彩', 'HANC'],
    ]
  );
});

test('Upgrade Available：去首尾空白后比较', () => {
  assert.equal(isUpgradeAvailable('HUARN_20250612 ', 'HUARN_20250612'), false);
  assert.equal(isUpgradeAvailable('HUARN_20250611', 'HUARN_20250612'), true);
  assert.equal(isUpgradeAvailable('HUARN_20250612', ''), true);
});
