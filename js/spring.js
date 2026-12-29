// spring.js — Apple《Designing Fluid Interfaces》里的 spring / 动量工具。
// 参数用 Apple 的 damping ratio（1 = 临界阻尼不超调）+ response（秒，不是时长）。

export const DEFAULT_DECELERATION_RATE = 0.998;

/** 动量投影：松手速度（px/s）下还会滑多远（px） */
export function project(velocity, decelerationRate = DEFAULT_DECELERATION_RATE) {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

/** 橡皮筋：拖过边界时越拖越沉（dimension = 边界方向的尺寸，constant = 0.55） */
export function rubberband(overshoot, dimension, constant = 0.55) {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/**
 * 物理 spring：从 from 到 to，带初始速度 velocity（px/s）。
 * 返回 { cancel }，可随时中断（中断后从当前值、当前速度重新接管）。
 */
export function spring({
  from,
  to,
  velocity = 0,
  damping = 1,
  response = 0.4,
  onUpdate,
  onComplete,
  now = () => performance.now(),
  raf = (fn) => requestAnimationFrame(fn),
  caf = (id) => cancelAnimationFrame(id),
}) {
  const omega = (2 * Math.PI) / Math.max(response, 0.01);
  const k = omega * omega; // 刚度
  const c = 2 * damping * omega; // 阻尼

  let x = from;
  let v = velocity;
  let last = now();
  let cancelled = false;
  let rafId = 0;

  const step = () => {
    if (cancelled) return;
    const t = now();
    // 掉帧 / 后台标签页回来时，dt 可能很大：用固定小步长把它走完，而不是丢掉时间
    let dt = Math.min(Math.max((t - last) / 1000, 0), 0.25);
    last = t;

    while (dt > 0) {
      const h = Math.min(dt, 1 / 240);
      const a = -k * (x - to) - c * v;
      v += a * h;
      x += v * h;
      dt -= h;
    }

    if (Math.abs(x - to) < 0.2 && Math.abs(v) < 0.5) {
      onUpdate?.(to, 0);
      onComplete?.();
      return;
    }

    onUpdate?.(x, v);
    rafId = raf(step);
  };

  rafId = raf(step);

  return {
    cancel() {
      cancelled = true;
      caf(rafId);
    },
  };
}
