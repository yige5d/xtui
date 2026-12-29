// update-flow.js — 更新弹层里的下载流程：进度 / 完成 / 失败 / 分享。

import { fetchFirmwareBlob, saveBlob } from './download.js';

export class UpdateFlow {
  constructor(els, { getInfo, toast = () => {} }) {
    this.els = els;
    this.getInfo = getInfo;
    this.toast = toast;
    this.status = 'idle'; // idle | downloading | done | error

    els.downloadBtn.addEventListener('click', () => this.start());
    els.retryDownloadBtn.addEventListener('click', () => this.start());
    els.redownloadBtn.addEventListener('click', () => this.start());
  }

  get busy() {
    return this.status === 'downloading';
  }

  reset() {
    this.status = 'idle';
    this.setView('idle');
    this.els.shareBtn.hidden = true;
    this.els.shareBtn.onclick = null;
    this.setProgress(0);
  }

  setView(view) {
    this.els.sheetIdle.hidden = view !== 'idle';
    this.els.sheetProgress.hidden = view !== 'downloading';
    this.els.sheetDone.hidden = view !== 'done';
    this.els.sheetError.hidden = view !== 'error';
  }

  setProgress(frac) {
    const track = this.els.progressTrack;
    if (frac == null) {
      track.classList.add('is-indeterminate');
      track.setAttribute('aria-valuenow', '0');
      this.els.progressPct.textContent = '…';
      return;
    }
    track.classList.remove('is-indeterminate');
    const clamped = Math.max(0, Math.min(1, frac));
    const pct = Math.round(clamped * 100);
    track.setAttribute('aria-valuenow', String(pct));
    this.els.progressPct.textContent = `${pct}%`;
    this.els.progressFill.style.transform = `scaleX(${Math.max(0.001, clamped)})`;
  }

  async start() {
    if (this.status === 'downloading') return;

    const info = this.getInfo();
    if (!info || !info.conf.downloadUrl) {
      this.setView('error');
      return;
    }

    this.status = 'downloading';
    this.setView('downloading');
    this.setProgress(0);

    try {
      const { blob } = await fetchFirmwareBlob(info.conf.downloadUrl, {
        onProgress: (frac) => {
          if (this.status === 'downloading') this.setProgress(frac);
        },
      });

      const file = new File([blob], 'update.bin', { type: 'application/octet-stream' });
      this.status = 'done';

      saveBlob(blob);
      this.setupShare(file);
      this.setView('done');
      vibrate(12);
    } catch (err) {
      console.warn('固件下载失败', err);
      this.status = 'error';
      this.setView('error');
      this.toast('固件下载失败');
    }
  }

  setupShare(file) {
    let can = false;
    try {
      can = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] }));
    } catch {}
    this.els.shareBtn.hidden = !can;
    this.els.shareBtn.onclick = async () => {
      try {
        await navigator.share({ files: [file], title: 'update.bin' });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        this.toast('无法分享文件');
      }
    };
  }
}

function vibrate(ms) {
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {}
}
