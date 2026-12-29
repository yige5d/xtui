// web-ble.js — Web Bluetooth 传输层：选盒子、连 GATT、订阅 DATA 通知、写 DATA 特征。
// 真实 128-bit UUID 来自设备 ATT 表（与 xt-web-clone 实测一致）。

export const DATA_SERVICE = '3fc5b87c-bcc1-11ee-a506-0242ac120002';
export const DATA_WRITE = '3fc5b4a0-bcc1-11ee-a506-0242ac120002';
export const DATA_NOTIFY = '3fc5b5c2-bcc1-11ee-a506-0242ac120002';

// 设备的广播名以 XiaoteBox 开头；大小写变体一并兜住
const NAME_FILTERS = [
  { namePrefix: 'XiaoteBox' },
  { namePrefix: 'xiaotebox' },
  { namePrefix: 'Xiaotebox' },
  { namePrefix: 'XiaoteBO' },
];

export function webBluetoothSupported() {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.bluetooth &&
    typeof navigator.bluetooth.requestDevice === 'function'
  );
}

function isPickerCancel(err) {
  const msg = String((err && err.message) || err || '');
  return (err && err.name === 'NotFoundError') || /cancel|user dismissed/i.test(msg) || /用户取消/i.test(msg);
}

/** 弹出系统蓝牙选择器（必须在用户手势里同步调用） */
export async function requestBoxDevice() {
  const options = { filters: NAME_FILTERS, optionalServices: [DATA_SERVICE] };
  try {
    return await navigator.bluetooth.requestDevice(options);
  } catch (err) {
    if (isPickerCancel(err)) throw err;
    if (/filter|unsupported|not implemented/i.test(String(err && err.message))) {
      return navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: [DATA_SERVICE] });
    }
    throw err;
  }
}

/** 本来源已授权过的设备（快捷重连） */
export async function getGrantedBoxDevices() {
  if (typeof navigator === 'undefined' || !navigator.bluetooth?.getDevices) return [];
  try {
    return await navigator.bluetooth.getDevices();
  } catch {
    return [];
  }
}

export class WebBluetoothBox {
  constructor(device) {
    this.device = device;
    this.name = (device && device.name) || 'XiaoteBox';
    this.onFrame = null;
    this.onDisconnect = null;
    this._writeChar = null;
    this._notifyChar = null;

    this._handleValue = (event) => {
      const dv = event.target.value;
      if (!dv) return;
      const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
      if (this.onFrame) this.onFrame(bytes);
    };
    this._handleDisconnect = () => {
      if (this.onDisconnect) this.onDisconnect();
    };
  }

  async connect() {
    if (!this.device || !this.device.gatt) throw new Error('设备不支持 GATT');
    const server = await this.device.gatt.connect();
    this.device.addEventListener('gattserverdisconnected', this._handleDisconnect);

    const service = await server.getPrimaryService(DATA_SERVICE);
    this._writeChar = await service.getCharacteristic(DATA_WRITE);
    this._notifyChar = await service.getCharacteristic(DATA_NOTIFY);

    this._notifyChar.addEventListener('characteristicvaluechanged', this._handleValue);
    await this._notifyChar.startNotifications();
  }

  async write(bytes) {
    if (!this._writeChar) throw new Error('未连接');
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const props = this._writeChar.properties || {};
    try {
      await this._writeOnce(u8, props);
    } catch (err) {
      if (/already in progress|GATT operation/i.test(String(err && err.message))) {
        await new Promise((r) => setTimeout(r, 120));
        await this._writeOnce(u8, props);
      } else {
        throw err;
      }
    }
  }

  async _writeOnce(u8, props) {
    const ch = this._writeChar;
    if (props.write && typeof ch.writeValueWithResponse === 'function') return ch.writeValueWithResponse(u8);
    if (props.writeWithoutResponse && typeof ch.writeValueWithoutResponse === 'function') {
      return ch.writeValueWithoutResponse(u8);
    }
    if (typeof ch.writeValueWithResponse === 'function') return ch.writeValueWithResponse(u8);
    if (typeof ch.writeValueWithoutResponse === 'function') return ch.writeValueWithoutResponse(u8);
    return ch.writeValue(u8);
  }

  disconnect() {
    try {
      if (this._notifyChar) this._notifyChar.removeEventListener('characteristicvaluechanged', this._handleValue);
    } catch {}
    try {
      if (this.device) this.device.removeEventListener('gattserverdisconnected', this._handleDisconnect);
    } catch {}
    try {
      if (this.device && this.device.gatt && this.device.gatt.connected) this.device.gatt.disconnect();
    } catch {}
  }
}
