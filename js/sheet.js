// sheet.js — 可拖拽、可中断的底部弹层（apple-design 准则）：
//   · 1:1 跟手（Pointer Events + setPointerCapture，尊重抓取偏移）
//   · 松手时用动量投影决定合上还是回弹，并把速度交给 spring
//   · 拖过顶部边界橡皮筋递减
//   · 动画随时可被再次抓住（从当前屏幕上的值、当前速度接管）
//   · prefers-reduced-motion：退化为透明度淡入淡出

import { spring, project, rubberband } from './spring.js';

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

export class Sheet {
  constructor(sheetEl, scrimEl, options = {}) {
    this.el = sheetEl;
    this.scrim = scrimEl;
    this.onOpen = options.onOpen || (() => {});
    this.onClose = options.onClose || (() => {});
    this.canDismiss = options.canDismiss || (() => true);

    this.isOpen = false;
    this.height = 0;
    this.y = 0;
    this._anim = null;
    this._drag = null;
    this._closeTimer = 0;
    this._lastFocus = null;

    this._reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this._handle = sheetEl.querySelector('[data-drag-handle]') || sheetEl;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);

    this._handle.addEventListener('pointerdown', this._onPointerDown);
    this._handle.addEventListener('pointermove', this._onPointerMove);
    this._handle.addEventListener('pointerup', this._onPointerUp);
    this._handle.addEventListener('pointercancel', this._onPointerUp);

    this.scrim.addEventListener('click', () => {
      if (this.canDismiss()) this.close();
    });

    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.isOpen && this.canDismiss()) this.close();
    });

    window.addEventListener('resize', () => {
      if (!this.isOpen) return;
      this.height = this.el.offsetHeight;
      if (!this._drag && !this._anim && !this._reducedMotion.matches) this._setY(0);
    });
  }

  // ── 对外 ──────────────────────────────────────────────────────────

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this._lastFocus = document.activeElement;
    clearTimeout(this._closeTimer);

    this.el.hidden = false;
    this.scrim.hidden = false;
    this.height = Math.max(this.el.offsetHeight, 1);

    document.body.classList.add('sheet-open');
    this.el.setAttribute('aria-hidden', 'false');

    if (this._reducedMotion.matches) {
      this._reducedOpen();
    } else {
      this._setY(this.height);
      void this.el.offsetHeight; // 先落位再动
      this._animateTo(0, {});
    }

    this.onOpen();
    try {
      this.el.focus({ preventScroll: true });
    } catch {}
  }

  close() {
    if (!this.isOpen) return;
    if (this._reducedMotion.matches) {
      this._reducedClose();
      return;
    }
    this.height = Math.max(this.el.offsetHeight, 1); // 内容变高后重新量
    this._animateTo(this.height, { closing: true });
  }

  // ── 动画 ──────────────────────────────────────────────────────────

  _cancelAnim() {
    if (this._anim) {
      this._anim.cancel();
      this._anim = null;
    }
  }

  _animateTo(target, { velocity = 0, momentum = false, closing = false } = {}) {
    this._cancelAnim();
    this._anim = spring({
      from: this.y,
      to: target,
      velocity,
      damping: momentum ? 0.8 : 1,
      response: momentum ? 0.3 : 0.34,
      onUpdate: (x) => this._setY(x),
      onComplete: () => {
        this._anim = null;
        if (closing) this._finishClose();
      },
    });
  }

  _setY(y) {
    this.y = y;
    this.el.style.transform = `translate3d(0, ${y}px, 0)`;
    const progress = this.height ? clamp(1 - y / this.height, 0, 1) : 0;
    this.scrim.style.opacity = String(progress);
  }

  _reducedOpen() {
    this.el.style.transform = 'translate3d(0, 0, 0)';
    this.el.style.opacity = '0';
    this.scrim.style.opacity = '0';
    requestAnimationFrame(() => {
      this.el.style.opacity = '1';
      this.scrim.style.opacity = '1';
    });
  }

  _reducedClose() {
    this.el.style.opacity = '0';
    this.scrim.style.opacity = '0';
    this._closeTimer = setTimeout(() => this._finishClose(), 200);
  }

  _finishClose() {
    this.isOpen = false;
    this._cancelAnim();
    clearTimeout(this._closeTimer);
    this._closeTimer = 0;

    this.el.hidden = true;
    this.el.style.transform = '';
    this.el.style.opacity = '';
    this.scrim.hidden = true;
    this.scrim.style.opacity = '';

    document.body.classList.remove('sheet-open');
    this.el.setAttribute('aria-hidden', 'true');

    const last = this._lastFocus;
    this._lastFocus = null;
    if (last && typeof last.focus === 'function') {
      try {
        last.focus({ preventScroll: true });
      } catch {}
    }

    this.onClose();
  }

  // ── 拖拽 ──────────────────────────────────────────────────────────

  _onPointerDown(event) {
    if (!this.isOpen || this._reducedMotion.matches) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!this.canDismiss()) return;

    this.height = Math.max(this.el.offsetHeight, 1); // 内容可能刚变过高度
    this._cancelAnim();
    this._drag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startT: this.y,
      samples: [{ t: performance.now(), y: this.y }],
    };

    try {
      this._handle.setPointerCapture(event.pointerId);
    } catch {}
    event.preventDefault();
  }

  _onPointerMove(event) {
    const drag = this._drag;
    if (!drag || event.pointerId !== drag.pointerId) return;

    let next = drag.startT + (event.clientY - drag.startY);
    if (next < 0) {
      next = -rubberband(-next, this.height, 0.55); // 拖过顶部：越拖越沉
    } else if (next > this.height) {
      next = this.height;
    }
    this._setY(next);

    const t = performance.now();
    drag.samples.push({ t, y: next });
    while (drag.samples.length > 2 && t - drag.samples[0].t > 100) drag.samples.shift();
  }

  _onPointerUp(event) {
    const drag = this._drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    this._drag = null;
    try {
      this._handle.releasePointerCapture(event.pointerId);
    } catch {}

    // 松手速度（px/s）；停住超过 80ms 再松手按 0 算
    const now = performance.now();
    const samples = drag.samples;
    const last = samples[samples.length - 1];
    let velocity = 0;
    if (now - last.t <= 80 && samples.length >= 2) {
      const first = samples[0];
      const dt = (last.t - first.t) / 1000;
      if (dt > 0) velocity = (last.y - first.y) / dt;
    }

    // 动量投影：落在闭合一侧就合上，否则回弹
    const projected = this.y + project(velocity);
    const closing = projected > this.height * 0.5;
    this._animateTo(closing ? this.height : 0, { velocity, momentum: true, closing });
  }
}
