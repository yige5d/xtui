// dial-art.js — 主视觉表盘的 SVG 绘制：刻度与进度弧。

export const ARC_LENGTH = 2 * Math.PI * 116;

/** 给表盘画 60 个刻度（每 5 个一个长刻度） */
export function buildDialTicks(group) {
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
    group.appendChild(line);
  }
}

/**
 * 进度弧：arc 为 0..1 的比例；传 null 交给 CSS 的扫描动画（清掉内联样式）。
 */
export function setDialArc(el, arc) {
  if (arc === null) {
    el.style.strokeDasharray = '';
    el.style.opacity = '';
    return;
  }
  el.style.strokeDasharray = `${(arc * ARC_LENGTH).toFixed(1)} ${ARC_LENGTH.toFixed(1)}`;
  el.style.opacity = arc > 0 ? '1' : '0';
}
