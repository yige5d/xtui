import test from 'node:test';
import assert from 'node:assert/strict';

import { spring, project, rubberband } from '../js/spring.js';

/** 可控时钟：now / raf / caf 全由测试驱动 */
function makeClock() {
  let t = 0;
  let nextId = 1;
  const queue = new Map();
  return {
    now: () => t,
    raf: (fn) => {
      const id = nextId++;
      queue.set(id, fn);
      return id;
    },
    caf: (id) => {
      queue.delete(id);
    },
    advance(ms) {
      t += ms;
      const fns = [...queue.values()];
      queue.clear();
      for (const fn of fns) fn();
    },
    get pending() {
      return queue.size;
    },
  };
}

test('project：动量投影按 0.998 减速率', () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≉ ${expected}`);
  near(project(1000), 499);
  near(project(-1000), -499);
  near(project(1000, 0.99), 99);
  assert.equal(project(0), 0);
});

test('rubberband：越拖越沉、有上限', () => {
  assert.equal(rubberband(0, 500), 0);
  const a = rubberband(100, 500);
  const b = rubberband(200, 500);
  assert.ok(Math.abs(a - 27500 / 555) < 1e-9);
  assert.ok(b > a && b < 200);
});

test('spring 临界阻尼：不超调，最终停在目标值并回调 onComplete', () => {
  const clock = makeClock();
  const values = [];
  let completed = 0;
  spring({
    from: 0,
    to: 300,
    damping: 1,
    response: 0.4,
    now: clock.now,
    raf: clock.raf,
    caf: clock.caf,
    onUpdate: (x) => values.push(x),
    onComplete: () => {
      completed++;
    },
  });

  for (let i = 0; i < 300 && !completed; i++) clock.advance(16);

  assert.equal(completed, 1);
  assert.equal(clock.pending, 0);
  assert.equal(values[values.length - 1], 300);
  assert.ok(Math.max(...values) <= 300 + 0.01, `max=${Math.max(...values)}`);
  assert.ok(Math.min(...values) >= 0);
  // 中途确实在动
  assert.ok(values.some((x) => x > 50 && x < 250));
});

test('spring 欠阻尼：会越过目标再收回', () => {
  const clock = makeClock();
  const values = [];
  let completed = 0;
  spring({
    from: 0,
    to: 100,
    damping: 0.5,
    response: 0.3,
    now: clock.now,
    raf: clock.raf,
    caf: clock.caf,
    onUpdate: (x) => values.push(x),
    onComplete: () => {
      completed++;
    },
  });

  for (let i = 0; i < 500 && !completed; i++) clock.advance(16);

  assert.equal(completed, 1);
  assert.ok(Math.max(...values) > 101, `max=${Math.max(...values)}`);
});

test('spring 可中断：cancel 之后不再回调', () => {
  const clock = makeClock();
  let updates = 0;
  const anim = spring({
    from: 0,
    to: 100,
    now: clock.now,
    raf: clock.raf,
    caf: clock.caf,
    onUpdate: () => {
      updates++;
    },
  });

  clock.advance(16);
  clock.advance(16);
  const seen = updates;
  assert.ok(seen > 0);

  anim.cancel();
  assert.equal(clock.pending, 0);
  for (let i = 0; i < 20; i++) clock.advance(16);
  assert.equal(updates, seen);
});

test('spring：超长帧间隔不会数值发散（dt 上限 0.25s）', () => {
  const clock = makeClock();
  let last = 0;
  let completed = 0;
  spring({
    from: 0,
    to: 100,
    damping: 1,
    response: 0.4,
    now: clock.now,
    raf: clock.raf,
    caf: clock.caf,
    onUpdate: (x) => {
      last = x;
    },
    onComplete: () => {
      completed++;
    },
  });

  clock.advance(60_000); // 后台标签页回来后的巨大 dt
  assert.ok(Number.isFinite(last));
  assert.ok(last >= 0 && last <= 100, `last=${last}`);
  assert.ok(completed === 0 || last === 100);
});
