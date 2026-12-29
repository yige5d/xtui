// box.js — 已连接盒子的会话：帧收发 + 查询 Dial Version。
// 新表盘协议与旧表盘协议同时写、谁先回包用谁；整轮失败后按 app 的节奏重试。

import {
  FrameSplitter,
  newProtocolVersionRequest,
  legacyDialVersionRequest,
  parseDialVersionFrame,
} from './protocol.js';

export const VERSION_TIMEOUT_MS = 3000;
export const VERSION_ATTEMPTS = 3;
export const VERSION_RETRY_DELAY_MS = 500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class BoxSession {
  constructor(transport, options = {}) {
    this.transport = transport;
    this.timeoutMs = options.timeoutMs ?? VERSION_TIMEOUT_MS;
    this.attempts = options.attempts ?? VERSION_ATTEMPTS;
    this.retryDelayMs = options.retryDelayMs ?? VERSION_RETRY_DELAY_MS;

    this.connected = false;
    this.dashboardOtaVersion = '';
    this._splitter = new FrameSplitter();
    this._waiters = new Set();
    this._writeChain = Promise.resolve();

    // transport 把收到的通知字节交给会话切帧
    transport.onFrame = (chunk) => this.handleChunk(chunk);
  }

  setConnected(value) {
    this.connected = !!value;
  }

  handleChunk(chunk) {
    for (const frame of this._splitter.push(chunk)) this._dispatch(frame);
  }

  _dispatch(frame) {
    for (const waiter of Array.from(this._waiters)) {
      if (waiter.match(frame)) {
        this._finish(waiter);
        waiter.resolve(waiter.map ? waiter.map(frame) : frame);
      }
    }
  }

  _finish(waiter) {
    clearTimeout(waiter.timer);
    this._waiters.delete(waiter);
  }

  _wait(match, timeoutMs, map) {
    let waiter;
    const promise = new Promise((resolve, reject) => {
      waiter = { match, map, resolve, reject, timer: 0 };
      waiter.timer = setTimeout(() => {
        this._waiters.delete(waiter);
        reject(new Error('timeout'));
      }, timeoutMs);
    });
    this._waiters.add(waiter);
    return {
      promise,
      cancel: () => this._finish(waiter),
    };
  }

  /** 同一特征上的写必须串行，否则浏览器会抛 "GATT operation already in progress" */
  _write(bytes) {
    const task = this._writeChain.then(() => this.transport.write(Uint8Array.from(bytes)));
    this._writeChain = task.catch(() => {});
    return task;
  }

  /** 一次尝试：新旧协议并发出手，等任一协议的回包 */
  async _attemptVersion() {
    const match = (frame) => parseDialVersionFrame(frame) !== null;
    const map = (frame) => parseDialVersionFrame(frame);

    const a = this._wait(match, this.timeoutMs, map);
    const b = this._wait(match, this.timeoutMs, map);

    const writes = Promise.allSettled([
      this._write(newProtocolVersionRequest()),
      this._write(legacyDialVersionRequest()),
    ]);
    const writeFailed = writes.then((results) => {
      if (results.every((r) => r.status === 'rejected')) throw results[0].reason;
      return new Promise(() => {}); // 至少一次写成功：继续等回包
    });

    try {
      return await Promise.race([a.promise, b.promise, writeFailed]);
    } finally {
      a.cancel();
      b.cancel();
      a.promise.catch(() => {});
      b.promise.catch(() => {});
      writeFailed.catch(() => {});
    }
  }

  /**
   * 查询 Dial Version。
   * 返回 { protocol: 'new' | 'legacy', version }；读不到（表盘没通电 / 没应答）返回 null。
   * 连接中途断开时抛错。
   */
  async readDialVersion() {
    for (let attempt = 1; attempt <= this.attempts; attempt++) {
      if (!this.connected) throw new Error('disconnected');
      try {
        const result = await this._attemptVersion();
        if (result && result.version) {
          this.dashboardOtaVersion = result.version;
          return result;
        }
      } catch (err) {
        if (!this.connected) throw new Error('disconnected');
      }
      if (attempt < this.attempts) await sleep(this.retryDelayMs);
    }
    this.dashboardOtaVersion = '';
    return null;
  }
}
