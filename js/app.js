// app.js — 界面状态机与交互接线（纯 DOM，无框架）。
//
// 流程：连接小特盒子（BLE）→ 读 Dial Version → 云端比对 → 更新弹层 → 下载 update.bin；
// 或盒子不在身边：自己选 Dial Variant 直接下载（No-Box Download）。

import { BoxSession } from './box.js';
import { DIAL_VARIANTS, dialVariant, dialVariantBrand, isUpgradeAvailable } from './protocol.js';
import { fetchCloudVersions, dialConfigFor } from './cloud.js';
import {
  webBluetoothSupported,
  requestBoxDevice,
  getGrantedBoxDevices,
  isPickerCancel,
  WebBluetoothBox,
} from './web-ble.js';
import { createMockBox, mockCaseFromUrl, mockSpec } from './mock.js';
import { UpdateFlow } from './update-flow.js';
import { buildDialTicks, setDialArc } from './dial-art.js';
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
  variantOptions: $('variantOptions'),
  noBoxBackBtn: $('noBoxBackBtn'),

  dialCard: $('dialCard'),
  cardEyebrow: $('cardEyebrow'),
  dialPill: $('dialPill'),
  versions: $('versions'),
  currentVersionBlock: $('currentVersionBlock'),
  latestVersionBlock: $('latestVersionBlock'),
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

const emptyDial = () => ({ status: 'idle', version: '' });

const state = {
  mockCase: null,
  supported: true,
  phase: 'idle', // idle | connecting | reading | connected
  box: null, // { transport, session, name }
  dial: emptyDial(), // status: idle | reading | ok | none
  cloud: { status: 'idle', data: null, error: null }, // idle | loading | ready | error
  noBox: null, // null | { step: 'pick' | 'selected', variant: 'A' | 'B' | null }
  grantedDevices: [],
  lastDevice: null,
  problemAction: null,
};

const updateFlow = new UpdateFlow(
  {
    sheetIdle: els.sheetIdle,
    sheetProgress: els.sheetProgress,
    sheetDone: els.sheetDone,
    sheetError: els.sheetError,
    downloadBtn: els.downloadBtn,
    retryDownloadBtn: els.retryDownloadBtn,
    redownloadBtn: els.redownloadBtn,
    progressTrack: els.progressTrack,
    progressFill: els.progressFill,
    progressPct: els.progressPct,
    shareBtn: els.shareBtn,
  },
  { getInfo: currentDialInfo, toast }
);

const sheet = new Sheet(els.updateSheet, els.scrim, {
  canDismiss: () => !updateFlow.busy,
  onClose: () => updateFlow.reset(),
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
    return { variant, conf, noBox: true, canUpdate: true };
  }

  if (!state.box || state.dial.status !== 'ok') return null;
  const variant = dialVariant(state.dial.version);
  const conf = dialConfigFor(state.cloud.data.conf, variant);
  if (!conf || !conf.latest) return null;
  return { variant, conf, noBox: false, canUpdate: isUpgradeAvailable(state.dial.version, conf.latest) };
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

function cloudErrorProblem() {
  return { title: '云端获取失败', body: '请检查网络连接后重试。', action: 'retry-cloud' };
}

function noConfigProblem() {
  return { title: '暂无版本配置', body: '云端没有返回对应的版本信息，请稍后重试。', action: 'retry-cloud' };
}

function currentProblem({ connected, busy, dialOk, cloudReady, info }) {
  if (connected && !busy) {
    if (state.dial.status === 'none') {
      return { title: '未检测到圆形表盘', body: '请将表盘通电开机后，再次尝试读取。', action: 'retry-dial' };
    }
    if (dialOk) {
      if (state.cloud.status === 'error') return cloudErrorProblem();
      if (cloudReady && !info) return noConfigProblem();
    }
    return null;
  }

  if (!connected && state.noBox) {
    if (state.cloud.status === 'error') return cloudErrorProblem();
    if (state.noBox.step === 'selected' && cloudReady && !info) return noConfigProblem();
  }
  return null;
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
  const status = statusLine({ connected, noBoxActive, idle, dialOk, info });
  els.statusText.textContent = status.text;
  els.statusSpinner.hidden = !status.spinning;

  // 问题卡片
  const problem = currentProblem({ connected, busy, dialOk, cloudReady, info });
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

  // 无盒子：返回链接（选完档后由「换一档」返回，不重复显示）
  const showNoBoxBack = noBoxActive && (!!problem || noBox.step !== 'selected');
  els.noBoxBackBtn.hidden = !showNoBoxBack;
  if (showNoBoxBack) els.noBoxBackBtn.textContent = state.supported ? '← 连接小特盒子' : '← 返回';

  // 表盘卡片
  const showDialCard =
    !!info && !busy && !problem && (connected ? dialOk && cloudReady : noBoxActive && noBox.step === 'selected');
  els.dialCard.hidden = !showDialCard;
  if (showDialCard) renderDialCard(info);

  renderDialHero();
}

function statusLine({ connected, noBoxActive, idle, dialOk, info }) {
  if (state.phase === 'connecting') return { text: '正在连接小特盒子…', spinning: true };
  if (state.phase === 'reading' || (connected && state.dial.status === 'reading')) {
    return { text: '正在读取表盘版本…', spinning: true };
  }
  if (connected && dialOk && (state.cloud.status === 'loading' || state.cloud.status === 'idle')) {
    return { text: '正在检查更新…', spinning: true };
  }
  if (connected) return { text: `已连接 · ${state.box.name}`, spinning: false };

  if (noBoxActive) {
    if (state.noBox.step === 'pick') return { text: '选择表盘档位，直接下载最新固件', spinning: false };
    if (state.cloud.status === 'loading' || state.cloud.status === 'idle') {
      return { text: '正在检查更新…', spinning: true };
    }
    if (state.cloud.status === 'ready' && info) {
      return { text: `无盒子下载 · ${dialVariantBrand(info.variant)}`, spinning: false };
    }
    return { text: '无盒子下载 · 直接下载固件', spinning: false };
  }

  if (idle && state.supported) return { text: '连接小特盒子，读取表盘版本并检查更新', spinning: false };
  if (idle && !state.supported) return { text: '当前环境无法连接蓝牙', spinning: false };
  return { text: '', spinning: false };
}

function renderNoBoxPicker() {
  const conf = state.cloud.status === 'ready' && state.cloud.data ? state.cloud.data.conf : null;
  const pending = state.cloud.status === 'loading' || state.cloud.status === 'idle';
  for (const variant of Object.values(DIAL_VARIANTS)) {
    const el = els.variantOptions.querySelector(`[data-variant-latest="${variant.key}"]`);
    if (!el) continue;
    const c = conf ? dialConfigFor(conf, variant.key) : null;
    el.textContent = c && c.latest ? c.latest : pending ? '…' : '—';
  }
}

function renderDialCard(info) {
  const { variant, conf, canUpdate, noBox } = info;
  const brand = dialVariantBrand(variant);

  els.cardEyebrow.textContent = noBox ? 'XIAOTE 圆形表盘' : `XIAOTE 圆形表盘 · ${brand}`;
  els.dialPill.textContent = noBox ? brand : canUpdate ? '可更新' : '已是最新';
  els.dialPill.dataset.kind = noBox ? 'brand' : canUpdate ? 'update' : 'latest';

  // 已是最新只显示当前版本；无盒子只有最新版本
  const showCurrent = !noBox;
  const showLatest = noBox || canUpdate;
  const showChangelog = noBox || canUpdate;

  els.currentVersionBlock.hidden = !showCurrent;
  els.latestVersionBlock.hidden = !showLatest;
  els.versionArrow.hidden = !(showCurrent && showLatest);
  els.versions.classList.toggle('versions--single', !(showCurrent && showLatest));
  els.currentVersion.textContent = showCurrent ? state.dial.version : '';
  els.latestVersion.textContent = showLatest ? conf.latest : '';

  els.changelog.innerHTML = '';
  for (const line of conf.content) {
    const li = document.createElement('li');
    li.textContent = line;
    els.changelog.appendChild(li);
  }
  els.changelog.hidden = !showChangelog || conf.content.length === 0;

  els.updateBtn.hidden = noBox ? false : !canUpdate;
  els.latestNote.hidden = noBox || canUpdate;
  els.switchVariantBtn.hidden = !noBox;
}

function renderDialHero() {
  const connected = !!state.box;
  const noBoxActive = !connected && !!state.noBox;
  const info = currentDialInfo();
  const view = heroView({ connected, noBoxActive, info }) || {
    key: 'idle',
    title: '未连接',
    sub: '等待连接',
    arc: 0,
  };

  els.dial.dataset.state = view.key;
  els.dialTitle.textContent = view.title;
  els.dialSub.textContent = view.sub;
  setDialArc(els.dialArc, view.arc ?? 0);
}

function heroView({ connected, noBoxActive, info }) {
  if (state.phase === 'connecting') {
    return { key: 'connecting', title: '连接中', sub: '小特盒子', arc: null };
  }
  if (state.phase === 'reading' || (connected && state.dial.status === 'reading')) {
    return { key: 'reading', title: '读取中', sub: '表盘版本', arc: null };
  }

  if (connected) {
    if (state.dial.status === 'none') return { key: 'nodial', title: '未检测到', sub: '表盘' };
    if (state.dial.status !== 'ok') return null;
    const pending = cloudHeroView(info);
    if (pending) return pending;
    const short = shortVersion(state.dial.version);
    return info.canUpdate
      ? { key: 'update', title: '可更新', sub: short, arc: 0.72 }
      : { key: 'latest', title: '已是最新', sub: short, arc: 1 };
  }

  if (noBoxActive) {
    if (state.noBox.step === 'pick') return { key: 'noBox', title: '直接下载', sub: '选择档位' };
    const pending = cloudHeroView(info);
    if (pending) return pending;
    return { key: 'update', title: '可下载', sub: shortVersion(info.conf.latest), arc: 0.72 };
  }

  return null;
}

/** 云端还在加载 / 出错 / 没配置时，表盘中央该显示什么；信息就绪返回 null 交给调用方 */
function cloudHeroView(info) {
  if (state.cloud.status === 'loading' || state.cloud.status === 'idle') {
    return { key: 'checking', title: '检查中', sub: '版本比对', arc: null };
  }
  if (state.cloud.status === 'error') return { key: 'error', title: '获取失败', sub: '请重试' };
  if (!info) return { key: 'error', title: '暂无配置', sub: '请重试' };
  return null;
}

/* ------------------------------------------------------------------ */
/* 云端                                                                */
/* ------------------------------------------------------------------ */

let cloudWaiters = [];

function settleCloudWaiters() {
  const waiters = cloudWaiters;
  cloudWaiters = [];
  for (const resolve of waiters) resolve();
}

function whenCloudSettled() {
  if (state.cloud.status === 'ready' || state.cloud.status === 'error') return Promise.resolve();
  return new Promise((resolve) => cloudWaiters.push(resolve));
}

async function loadCloud() {
  if (state.cloud.status === 'loading') return;

  if (state.mockCase && mockSpec(state.mockCase).cloudFail) {
    state.cloud = { status: 'error', data: null, error: new Error('mock: cloudfail') };
    settleCloudWaiters();
    render();
    return;
  }

  state.cloud = { ...state.cloud, status: 'loading', error: null };
  render();

  try {
    const data = await fetchCloudVersions();
    state.cloud = { status: 'ready', data, error: null };
  } catch (err) {
    console.warn('云端版本配置请求失败', err);
    state.cloud = { status: 'error', data: null, error: err };
  }
  settleCloudWaiters();
  render();
}

/* ------------------------------------------------------------------ */
/* 连接                                                                */
/* ------------------------------------------------------------------ */

function sessionOptions() {
  return (state.mockCase && mockSpec(state.mockCase).session) || {};
}

function createMockTransport() {
  return createMockBox(state.mockCase, { cloud: state.cloud.data });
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
    if (mockSpec(state.mockCase).waitCloud) await whenCloudSettled();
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
  state.dial = emptyDial();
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
  state.dial = { status: 'reading', version: '' };
  render();

  if (state.cloud.status !== 'ready' && state.cloud.status !== 'loading') loadCloud();

  if (!(await readDialInto(session))) return;
  state.phase = 'connected';
  render();
}

/** 跑一次 readDialVersion 并把结果写进 state.dial；会话已失效则返回 false */
async function readDialInto(session) {
  let result = null;
  try {
    result = await session.readDialVersion();
  } catch {
    // 中途断开：onDisconnect 已把界面复位
    return false;
  }
  if (!state.box || state.box.session !== session) return false;

  state.dial = result && result.version ? { status: 'ok', version: result.version } : { status: 'none', version: '' };
  return true;
}

function handleUnexpectedDisconnect(transport) {
  if (!state.box || state.box.transport !== transport) return;
  state.box = null;
  state.phase = 'idle';
  state.dial = emptyDial();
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
  state.dial = emptyDial();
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
  state.dial = { status: 'reading', version: '' };
  render();
  if (await readDialInto(session)) render();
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
/* 更新弹层                                                            */
/* ------------------------------------------------------------------ */

function openUpdateSheet() {
  const info = currentDialInfo();
  if (!info || !info.canUpdate) return;
  updateFlow.reset();
  sheet.open();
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

function buildVariantOptions() {
  for (const variant of Object.values(DIAL_VARIANTS)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'variant-option';
    btn.dataset.variant = variant.key;

    const left = document.createElement('span');
    left.className = 'variant-left';
    const name = document.createElement('span');
    name.className = 'variant-name';
    name.textContent = variant.brand;
    const meta = document.createElement('span');
    meta.className = 'variant-meta';
    meta.append('版本号含 ');
    const code = document.createElement('code');
    code.textContent = variant.hint;
    meta.append(code);
    left.append(name, meta);

    const right = document.createElement('span');
    right.className = 'variant-right';
    const label = document.createElement('span');
    label.className = 'variant-right-label';
    label.textContent = '最新版本';
    const latest = document.createElement('span');
    latest.className = 'variant-latest-value';
    latest.dataset.variantLatest = variant.key;
    latest.textContent = '—';
    right.append(label, latest);

    btn.append(left, right);
    btn.addEventListener('click', () => pickNoBoxVariant(variant.key));
    els.variantOptions.appendChild(btn);
  }
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

function init() {
  state.mockCase = mockCaseFromUrl();
  state.supported = !!state.mockCase || webBluetoothSupported();

  buildDialTicks(els.dialTicks);
  buildVariantOptions();

  els.connectBtn.addEventListener('click', connectNew);
  els.reconnectBtn.addEventListener('click', reconnectLast);
  els.disconnectBtn.addEventListener('click', () => disconnect());
  els.noBoxEntry.addEventListener('click', enterNoBox);
  els.switchVariantBtn.addEventListener('click', backToPick);
  els.noBoxBackBtn.addEventListener('click', leaveNoBox);
  els.updateBtn.addEventListener('click', openUpdateSheet);
  els.problemRetryBtn.addEventListener('click', onProblemRetry);
  els.doneBtn.addEventListener('click', () => sheet.close());

  render();
  loadCloud();

  if (!state.mockCase) refreshGrantedDevices();
}

init();
