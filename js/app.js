// app.js — 界面状态机与交互接线（纯 DOM，无框架）。
//
// 流程：连接小特盒子（BLE）→ 读 Dial Version → 云端比对 → 更新弹层 → 下载 update.bin。

import { BoxSession } from './box.js';
import { dialVariant, dialVariantBrand, isUpgradeAvailable } from './protocol.js';
import { fetchCloudVersions, dialConfigFor } from './cloud.js';
import {
  webBluetoothSupported,
  requestBoxDevice,
  getGrantedBoxDevices,
  WebBluetoothBox,
} from './web-ble.js';
import { MockBox, mockCaseFromUrl } from './mock.js';
import { fetchFirmwareBlob, saveBlob } from './download.js';
import { Sheet } from './sheet.js';

const $ = (id) => document.getElementById(id);

const els = {
  dial: $('dial'),
  dialTicks: $('dialTicks'),
  dialArc: $('dialArc'),
  dialTitle: $('dialTitle'),
  dialSub: $('dialSub'),

  statusSpinner: $('statusSpinner'),
  statusText: $('statusText'),

  connectActions: $('connectActions'),
  connectBtn: $('connectBtn'),
  reconnectBtn: $('reconnectBtn'),

  unsupportedNotice: $('unsupportedNotice'),
  unsupportedText: $('unsupportedText'),

  noBoxEntryWrap: $('noBoxEntryWrap'),
  noBoxEntry: $('noBoxEntry'),
  noBoxPickCard: $('noBoxPickCard'),
  pickVariantA: $('pickVariantA'),
  pickVariantB: $('pickVariantB'),
  latestA: $('latestA'),
  latestB: $('latestB'),
  noBoxBackBtn: $('noBoxBackBtn'),

  dialCard: $('dialCard'),
  cardEyebrow: $('cardEyebrow'),
  dialPill: $('dialPill'),
  versions: $('versions'),
  currentVersionBlock: $('currentVersionBlock'),
  versionArrow: $('versionArrow'),
  currentVersion: $('currentVersion'),
  latestVersion: $('latestVersion'),
  changelog: $('changelog'),
  updateBtn: $('updateBtn'),
  latestNote: $('latestNote'),
  switchVariantBtn: $('switchVariantBtn'),

  problemCard: $('problemCard'),
  problemTitle: $('problemTitle'),
  problemBody: $('problemBody'),
  problemRetryBtn: $('problemRetryBtn'),

  disconnectBtn: $('disconnectBtn'),
  mockBadge: $('mockBadge'),

  scrim: $('scrim'),
  updateSheet: $('updateSheet'),

  sheetIdle: $('sheetIdle'),
  sheetProgress: $('sheetProgress'),
  sheetDone: $('sheetDone'),
  sheetError: $('sheetError'),

  downloadBtn: $('downloadBtn'),
  progressPct: $('progressPct'),
  progressTrack: $('progressTrack'),
  progressFill: $('progressFill'),

  redownloadBtn: $('redownloadBtn'),
  shareBtn: $('shareBtn'),
  doneBtn: $('doneBtn'),
  retryDownloadBtn: $('retryDownloadBtn'),

  toast: $('toast'),
};

const ARC_LENGTH = 2 * Math.PI * 116;

const state = {
  mockCase: null,
  supported: true,
  phase: 'idle', // idle | connecting | reading | connected
  box: null, // { transport, session, name }
  dial: { status: 'idle', version: '', protocol: '' }, // idle | reading | ok | none
  cloud: { status: 'idle', data: null, error: null }, // idle | loading | ready | error
  noBox: null, // null | { step: 'pick' | 'selected', variant: 'A' | 'B' | null }
  grantedDevices: [],
  lastDevice: null,
  problemAction: null,
  download: { status: 'idle', progress: null, loaded: 0, total: 0, blob: null, file: null },
};

const sheet = new Sheet(els.updateSheet, els.scrim, {
  canDismiss: () => state.download.status !== 'downloading',
  onClose: () => resetSheet(),
});

/* ------------------------------------------------------------------ */
/* 派生状态                                                            */
/* ------------------------------------------------------------------ */

function currentDialInfo() {
  if (state.cloud.status !== 'ready' || !state.cloud.data) return null;

  // No-Box Download：用户选的 Dial Variant，没有当前版本可比，直接给该档最新版
  if (!state.box && state.noBox && state.noBox.step === 'selected' && state.noBox.variant) {
    const variant = state.noBox.variant;
    const conf = dialConfigFor(state.cloud.data.conf, variant);
    if (!conf || !conf.latest) return null;
    return { variant, conf, upgrade: true, noBox: true };
  }

  if (!state.box || state.dial.status !== 'ok') return null;
  const variant = dialVariant(state.dial.version);
  const conf = dialConfigFor(state.cloud.data.conf, variant);
  if (!conf || !conf.latest) return null;
  return { variant, conf, upgrade: isUpgradeAvailable(state.dial.version, conf.latest), noBox: false };
}

function shortVersion(version) {
  const tail = String(version || '').split('_').pop();
  return tail || String(version || '');
}

function pickReconnectDevice() {
  if (state.mockCase) return null;
  if (state.lastDevice) return state.lastDevice;
  return state.grantedDevices[0] || null;
}

function unsupportedText() {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return '请通过 HTTPS（或 localhost）打开本页：Web Bluetooth 只在安全上下文中可用。';
  }
  const ua = navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return 'Safari 不支持 Web Bluetooth。请改用 Bluefy 浏览器打开本页。';
  if (/Android/i.test(ua)) return '请使用 Android 上的 Chrome 或 Edge 浏览器打开本页。';
  return '请使用桌面版 Chrome 或 Edge 浏览器打开本页。';
}

/* ------------------------------------------------------------------ */
/* 渲染                                                                */
/* ------------------------------------------------------------------ */

function render() {
  const connected = !!state.box;
  const noBox = state.noBox;
  const noBoxActive = !connected && !!noBox;
  const idle = state.phase === 'idle' && !connected && !noBoxActive;
  const busy =
    state.phase === 'connecting' ||
    state.phase === 'reading' ||
    (connected && state.dial.status === 'reading');
  const dialOk = connected && state.dial.status === 'ok';
  const cloudReady = state.cloud.status === 'ready' && !!state.cloud.data;
  const info = currentDialInfo();

  // 顶栏
  els.disconnectBtn.hidden = !connected;
  els.mockBadge.hidden = !state.mockCase;

  // 连接区
  const showConnect = idle && state.supported;
  els.connectActions.hidden = !showConnect;
  els.connectBtn.hidden = !showConnect;
  const reconnect = showConnect ? pickReconnectDevice() : null;
  els.reconnectBtn.hidden = !reconnect;
  if (reconnect) els.reconnectBtn.textContent = `连接上次设备 · ${reconnect.name || 'XiaoteBox'}`;
  els.unsupportedNotice.hidden = !(idle && !state.supported);
  if (idle && !state.supported) els.unsupportedText.textContent = unsupportedText();

  // 无盒子入口：未连接时始终可点（不支持蓝牙时也能用）
  els.noBoxEntryWrap.hidden = !idle;

  // 状态条
  let strip = '';
  let spinning = false;
  if (state.phase === 'connecting') {
    strip = '正在连接小特盒子…';
    spinning = true;
  } else if (state.phase === 'reading' || (connected && state.dial.status === 'reading')) {
    strip = '正在读取表盘版本…';
    spinning = true;
  } else if (connected && dialOk && (state.cloud.status === 'loading' || state.cloud.status === 'idle')) {
    strip = '正在检查更新…';
    spinning = true;
  } else if (connected) {
    strip = `已连接 · ${state.box.name}`;
  } else if (noBoxActive) {
    if (noBox.step === 'pick') {
      strip = '选择表盘档位，直接下载最新固件';
    } else if (state.cloud.status === 'loading' || state.cloud.status === 'idle') {
      strip = '正在检查更新…';
      spinning = true;
    } else if (state.cloud.status === 'ready' && info) {
      strip = `无盒子下载 · ${dialVariantBrand(info.variant)}`;
    } else {
      strip = '无盒子下载 · 直接下载固件';
    }
  } else if (idle && state.supported) {
    strip = '连接小特盒子，读取表盘版本并检查更新';
  } else if (idle && !state.supported) {
    strip = '当前环境无法连接蓝牙';
  }
  els.statusText.textContent = strip;
  els.statusSpinner.hidden = !spinning;

  // 问题卡片
  let problem = null;
  if (connected && !busy) {
    if (state.dial.status === 'none') {
      problem = {
        title: '未检测到圆形表盘',
        body: '请将表盘通电开机后，再次尝试读取。',
        action: 'retry-dial',
      };
    } else if (dialOk) {
      if (state.cloud.status === 'error') {
        problem = {
          title: '获取版本信息失败',
          body: '请检查网络连接后重试。',
          action: 'retry-cloud',
        };
      } else if (cloudReady && !info) {
        problem = {
          title: '暂无表盘版本配置',
          body: '云端没有返回该表盘的版本信息，请稍后重试。',
          action: 'retry-cloud',
        };
      }
    }
  } else if (noBoxActive) {
    if (state.cloud.status === 'error') {
      problem = {
        title: '获取版本信息失败',
        body: '请检查网络连接后重试。',
        action: 'retry-cloud',
      };
    } else if (noBox.step === 'selected' && cloudReady && !info) {
      problem = {
        title: '暂无表盘版本配置',
        body: '云端没有返回该档位的版本信息，请稍后重试。',
        action: 'retry-cloud',
      };
    }
  }
  state.problemAction = problem ? problem.action : null;

  els.problemCard.hidden = !problem;
  if (problem) {
    els.problemTitle.textContent = problem.title;
    els.problemBody.textContent = problem.body;
  }

  // 无盒子：选档位卡片
  const showPick = noBoxActive && noBox.step === 'pick' && !problem;
  els.noBoxPickCard.hidden = !showPick;
  if (showPick) renderNoBoxPicker();

  // 无盒子：返回链接
  els.noBoxBackBtn.hidden = !noBoxActive;
  if (noBoxActive) els.noBoxBackBtn.textContent = state.supported ? '← 连接小特盒子' : '← 返回';

  // 表盘卡片
  const showDialCard =
    !!info && !busy && !problem && (connected ? dialOk && cloudReady : noBoxActive && noBox.step === 'selected');
  els.dialCard.hidden = !showDialCard;
  if (showDialCard) renderDialCard(info);

  renderDialHero();
}

function renderNoBoxPicker() {
  const conf = state.cloud.status === 'ready' && state.cloud.data ? state.cloud.data.conf : null;
  const pending = state.cloud.status === 'loading' || state.cloud.status === 'idle';
  for (const [variant, el] of [
    ['A', els.latestA],
    ['B', els.latestB],
  ]) {
    const c = conf ? dialConfigFor(conf, variant) : null;
    el.textContent = c && c.latest ? c.latest : pending ? '…' : '—';
  }
}

function renderDialCard(info) {
  const { variant, conf, upgrade, noBox } = info;
  const brand = dialVariantBrand(variant);

  els.cardEyebrow.textContent = noBox ? 'XIAOTE 圆形表盘' : `XIAOTE 圆形表盘 · ${brand}`;
  els.dialPill.textContent = noBox ? brand : upgrade ? '可更新' : '已是最新';
  els.dialPill.dataset.kind = noBox ? 'brand' : upgrade ? 'update' : 'latest';

  els.currentVersionBlock.hidden = noBox;
  els.versionArrow.hidden = noBox;
  els.versions.classList.toggle('versions--single', noBox);
  els.currentVersion.textContent = noBox ? '' : state.dial.version;
  els.latestVersion.textContent = conf.latest;

  els.changelog.innerHTML = '';
  for (const line of conf.content) {
    const li = document.createElement('li');
    li.textContent = line;
    els.changelog.appendChild(li);
  }
  els.changelog.hidden = conf.content.length === 0;

  els.updateBtn.hidden = noBox ? false : !upgrade;
  els.latestNote.hidden = noBox ? true : upgrade;
  els.switchVariantBtn.hidden = !noBox;
}

function renderDialHero() {
  const connected = !!state.box;
  const noBox = state.noBox;
  const noBoxActive = !connected && !!noBox;
  const dialOk = connected && state.dial.status === 'ok';
  const info = currentDialInfo();

  let key = 'idle';
  let title = '未连接';
  let sub = '等待连接';
  let arc = 0; // null = 交给 CSS 的扫描动画

  if (state.phase === 'connecting') {
    key = 'connecting';
    title = '连接中';
    sub = '小特盒子';
    arc = null;
  } else if (state.phase === 'reading' || (connected && state.dial.status === 'reading')) {
    key = 'reading';
    title = '读取中';
    sub = '表盘版本';
    arc = null;
  } else if (connected) {
    if (state.dial.status === 'none') {
      key = 'nodial';
      title = '未检测到';
      sub = '表盘';
    } else if (dialOk) {
      if (state.cloud.status === 'loading' || state.cloud.status === 'idle') {
        key = 'checking';
        title = '检查中';
        sub = '版本比对';
        arc = null;
      } else if (state.cloud.status === 'error') {
        key = 'error';
        title = '获取失败';
        sub = '请重试';
      } else if (info) {
        const short = shortVersion(state.dial.version);
        if (info.upgrade) {
          key = 'update';
          title = '可更新';
          sub = short;
          arc = 0.72;
        } else {
          key = 'latest';
          title = '已是最新';
          sub = short;
          arc = 1;
        }
      } else {
        key = 'error';
        title = '暂无配置';
        sub = '请重试';
      }
    }
  } else if (noBoxActive) {
    if (noBox.step === 'pick') {
      key = 'noBox';
      title = '直接下载';
      sub = '选择档位';
    } else if (state.cloud.status === 'loading' || state.cloud.status === 'idle') {
      key = 'checking';
      title = '检查中';
      sub = '版本比对';
      arc = null;
    } else if (state.cloud.status === 'error') {
      key = 'error';
      title = '获取失败';
      sub = '请重试';
    } else if (info) {
      key = 'update';
      title = '可下载';
      sub = shortVersion(info.conf.latest);
      arc = 0.72;
    } else {
      key = 'error';
      title = '暂无配置';
      sub = '请重试';
    }
  }

  els.dial.dataset.state = key;
  els.dialTitle.textContent = title;
  els.dialSub.textContent = sub;

  if (arc === null) {
    els.dialArc.style.strokeDasharray = '';
    els.dialArc.style.opacity = '';
  } else {
    els.dialArc.style.strokeDasharray = `${(arc * ARC_LENGTH).toFixed(1)} ${ARC_LENGTH.toFixed(1)}`;
    els.dialArc.style.opacity = arc > 0 ? '1' : '0';
  }
}

/* ------------------------------------------------------------------ */
/* 云端                                                                */
/* ------------------------------------------------------------------ */

async function loadCloud() {
  if (state.mockCase === 'cloudfail') {
    state.cloud = { status: 'error', data: null, error: new Error('mock: cloudfail') };
    render();
    return;
  }
  if (state.cloud.status === 'loading') return;

  state.cloud = { ...state.cloud, status: 'loading', error: null };
  render();

  try {
    const data = await fetchCloudVersions();
    state.cloud = { status: 'ready', data, error: null };
  } catch (err) {
    console.warn('云端版本配置请求失败', err);
    state.cloud = { status: 'error', data: null, error: err };
  }
  render();
}

/* ------------------------------------------------------------------ */
/* 连接                                                                */
/* ------------------------------------------------------------------ */

function sessionOptions() {
  // mock 的「表盘无应答」缩短超时，别让演示等 10 秒
  if (state.mockCase === 'nodial') return { timeoutMs: 700, attempts: 2, retryDelayMs: 150 };
  return {};
}

function createMockTransport() {
  const c = state.mockCase;
  if (c === 'nodial') return new MockBox({ mode: 'nodial' });
  if (c === 'latest') {
    return new MockBox({
      getVersion: () => {
        const conf = state.cloud.data && state.cloud.data.conf && state.cloud.data.conf['A'];
        return (conf && conf.latest) || 'HUARN_20250612';
      },
    });
  }
  if (c === 'legacy') return new MockBox({ getVersion: () => 'HUARN_20250611', protocol: 'legacy' });
  return new MockBox({ getVersion: () => 'HUARN_20250611' });
}

function isPickerCancel(err) {
  const msg = String((err && err.message) || err || '');
  return (err && err.name === 'NotFoundError') || /cancel|user dismissed|canceled/i.test(msg);
}

function connectErrorMessage(err) {
  const msg = String((err && err.message) || '');
  if (/permission|not allowed|denied/i.test(msg)) return '蓝牙权限被拒绝，请在浏览器设置中允许';
  if (/adapter|powered|off/i.test(msg)) return '蓝牙未开启，请打开手机蓝牙后重试';
  return '连接小特盒子失败，请重试';
}

async function connectNew() {
  if (state.phase === 'connecting' || state.phase === 'reading') return;

  if (state.mockCase) {
    await connectTransport(createMockTransport());
    return;
  }

  if (!state.supported) return;

  let device;
  try {
    device = await requestBoxDevice();
  } catch (err) {
    if (isPickerCancel(err)) return;
    console.warn('选择蓝牙设备失败', err);
    toast('无法打开蓝牙设备选择');
    return;
  }
  if (!device) return;

  await connectTransport(new WebBluetoothBox(device));
}

async function reconnectLast() {
  const device = pickReconnectDevice();
  if (!device) return;
  if (state.phase === 'connecting' || state.phase === 'reading') return;
  await connectTransport(new WebBluetoothBox(device));
}

async function connectTransport(transport) {
  if (state.box) disconnect({ silent: true });

  state.noBox = null;
  state.phase = 'connecting';
  state.dial = { status: 'idle', version: '', protocol: '' };
  render();

  const session = new BoxSession(transport, sessionOptions());
  transport.onDisconnect = () => {
    session.setConnected(false);
    handleUnexpectedDisconnect(transport);
  };

  try {
    await transport.connect();
  } catch (err) {
    console.warn('连接失败', err);
    toast(connectErrorMessage(err));
    state.phase = 'idle';
    render();
    return;
  }

  session.setConnected(true);
  state.box = { transport, session, name: transport.name || 'XiaoteBox' };
  if (transport.device) state.lastDevice = transport.device;

  state.phase = 'reading';
  state.dial = { status: 'reading', version: '', protocol: '' };
  render();

  if (state.cloud.status !== 'ready' && state.cloud.status !== 'loading') loadCloud();

  let result = null;
  try {
    result = await session.readDialVersion();
  } catch (err) {
    // 中途断开：onDisconnect 已把界面复位
    return;
  }

  if (!state.box || state.box.session !== session) return;

  if (result && result.version) {
    state.dial = { status: 'ok', version: result.version, protocol: result.protocol };
  } else {
    state.dial = { status: 'none', version: '', protocol: '' };
  }
  state.phase = 'connected';
  render();
}

function handleUnexpectedDisconnect(transport) {
  if (!state.box || state.box.transport !== transport) return;
  state.box = null;
  state.phase = 'idle';
  state.dial = { status: 'idle', version: '', protocol: '' };
  if (sheet.isOpen) sheet.close();
  toast('蓝牙已断开');
  render();
  refreshGrantedDevices();
}

function disconnect({ silent = false } = {}) {
  const box = state.box;
  if (!box) return;
  state.box = null;
  state.phase = 'idle';
  state.dial = { status: 'idle', version: '', protocol: '' };
  try {
    box.session.setConnected(false);
    box.transport.disconnect();
  } catch {}
  if (sheet.isOpen) sheet.close();
  if (!silent) toast('已断开连接');
  render();
  refreshGrantedDevices();
}

async function refreshGrantedDevices() {
  if (state.mockCase) return;
  state.grantedDevices = await getGrantedBoxDevices();
  render();
}

async function retryDialRead() {
  if (!state.box) return;
  const { session } = state.box;
  state.dial = { status: 'reading', version: '', protocol: '' };
  render();

  let result = null;
  try {
    result = await session.readDialVersion();
  } catch {
    return;
  }
  if (!state.box || state.box.session !== session) return;

  state.dial =
    result && result.version
      ? { status: 'ok', version: result.version, protocol: result.protocol }
      : { status: 'none', version: '', protocol: '' };
  render();
}

function onProblemRetry() {
  if (state.problemAction === 'retry-dial') retryDialRead();
  else if (state.problemAction === 'retry-cloud') loadCloud();
}

/* ------------------------------------------------------------------ */
/* 无盒子下载（No-Box Download）                                        */
/* ------------------------------------------------------------------ */

function enterNoBox() {
  if (state.phase !== 'idle' || state.box) return;
  state.noBox = { step: 'pick', variant: null };
  render();
}

function pickNoBoxVariant(variant) {
  if (!state.noBox) return;
  state.noBox = { step: 'selected', variant };
  render();
}

function backToPick() {
  if (!state.noBox) return;
  state.noBox = { step: 'pick', variant: null };
  render();
}

function leaveNoBox() {
  state.noBox = null;
  render();
}

/* ------------------------------------------------------------------ */
/* 更新弹层 + 下载                                                     */
/* ------------------------------------------------------------------ */

function resetSheet() {
  state.download = { status: 'idle', progress: null, loaded: 0, total: 0, blob: null, file: null };
  setSheetView('idle');
  els.shareBtn.hidden = true;
  els.shareBtn.onclick = null;
  setProgress(0);
}

function setSheetView(view) {
  els.sheetIdle.hidden = view !== 'idle';
  els.sheetProgress.hidden = view !== 'downloading';
  els.sheetDone.hidden = view !== 'done';
  els.sheetError.hidden = view !== 'error';
}

function setProgress(frac) {
  const track = els.progressTrack;
  if (frac == null) {
    track.classList.add('is-indeterminate');
    track.setAttribute('aria-valuenow', '0');
    els.progressPct.textContent = '…';
    return;
  }
  track.classList.remove('is-indeterminate');
  const clamped = Math.max(0, Math.min(1, frac));
  const pct = Math.round(clamped * 100);
  track.setAttribute('aria-valuenow', String(pct));
  els.progressPct.textContent = `${pct}%`;
  els.progressFill.style.transform = `scaleX(${Math.max(0.001, clamped)})`;
}

function openUpdateSheet() {
  const info = currentDialInfo();
  if (!info || !info.upgrade) return;
  resetSheet();
  sheet.open();
}

function vibrate(ms) {
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {}
}

function setupShare(file) {
  let can = false;
  try {
    can = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] }));
  } catch {}
  els.shareBtn.hidden = !can;
  els.shareBtn.onclick = async () => {
    try {
      await navigator.share({ files: [file], title: 'update.bin' });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      toast('无法分享文件');
    }
  };
}

async function startDownload() {
  if (state.download.status === 'downloading') return;

  const info = currentDialInfo();
  if (!info || !info.conf.downloadUrl) {
    setSheetView('error');
    return;
  }

  state.download = { status: 'downloading', progress: 0, loaded: 0, total: 0, blob: null, file: null };
  setSheetView('downloading');
  setProgress(0);

  try {
    const { blob } = await fetchFirmwareBlob(info.conf.downloadUrl, {
      onProgress: (frac, loaded, total) => {
        state.download.progress = frac;
        state.download.loaded = loaded;
        state.download.total = total;
        if (state.download.status === 'downloading') setProgress(frac);
      },
    });

    const file = new File([blob], 'update.bin', { type: 'application/octet-stream' });
    state.download = { status: 'done', progress: 1, loaded: blob.size, total: blob.size, blob, file };

    saveBlob(blob, 'update.bin');
    setupShare(file);
    setSheetView('done');
    vibrate(12);
  } catch (err) {
    console.warn('固件下载失败', err);
    state.download = { status: 'error', progress: 0, loaded: 0, total: 0, blob: null, file: null };
    setSheetView('error');
    toast('固件下载失败');
  }
}

/* ------------------------------------------------------------------ */
/* 杂项                                                                */
/* ------------------------------------------------------------------ */

let toastTimer = 0;
function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2400);
}

function buildDialTicks() {
  const NS = 'http://www.w3.org/2000/svg';
  const cx = 130;
  const cy = 130;
  for (let i = 0; i < 60; i++) {
    const major = i % 5 === 0;
    const angle = (i * 6 * Math.PI) / 180;
    const r1 = major ? 103 : 107;
    const r2 = 112;
    const line = document.createElementNS(NS, 'line');
    line.setAttribute('x1', (cx + Math.sin(angle) * r1).toFixed(2));
    line.setAttribute('y1', (cy - Math.cos(angle) * r1).toFixed(2));
    line.setAttribute('x2', (cx + Math.sin(angle) * r2).toFixed(2));
    line.setAttribute('y2', (cy - Math.cos(angle) * r2).toFixed(2));
    line.setAttribute('class', major ? 'tick tick--major' : 'tick');
    els.dialTicks.appendChild(line);
  }
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

function init() {
  state.mockCase = mockCaseFromUrl();
  state.supported = !!state.mockCase || webBluetoothSupported();

  buildDialTicks();

  els.connectBtn.addEventListener('click', connectNew);
  els.reconnectBtn.addEventListener('click', reconnectLast);
  els.disconnectBtn.addEventListener('click', () => disconnect());
  els.noBoxEntry.addEventListener('click', enterNoBox);
  els.pickVariantA.addEventListener('click', () => pickNoBoxVariant('A'));
  els.pickVariantB.addEventListener('click', () => pickNoBoxVariant('B'));
  els.switchVariantBtn.addEventListener('click', backToPick);
  els.noBoxBackBtn.addEventListener('click', leaveNoBox);
  els.updateBtn.addEventListener('click', openUpdateSheet);
  els.problemRetryBtn.addEventListener('click', onProblemRetry);
  els.downloadBtn.addEventListener('click', startDownload);
  els.retryDownloadBtn.addEventListener('click', startDownload);
  els.redownloadBtn.addEventListener('click', startDownload);
  els.doneBtn.addEventListener('click', () => sheet.close());

  render();
  loadCloud();

  if (!state.mockCase) refreshGrantedDevices();
}

init();
