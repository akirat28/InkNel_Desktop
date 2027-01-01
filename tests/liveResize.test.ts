import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { limitLiveResize } from '../electron/liveResize';

function setup(cursor = { x: 1100, y: 850 }) {
  let bounds = { x: 100, y: 50, width: 1000, height: 800 };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getBounds: () => bounds,
    getMinimumSize: () => [300, 200],
    setBounds: vi.fn((next: typeof bounds) => { bounds = next; }),
  });
  limitLiveResize(win as unknown as BrowserWindow, () => 1000 / 60, () => cursor);
  /** OS からのサイズ変更。反映されたら true */
  const drag = (width: number, height: number) => {
    const preventDefault = vi.fn();
    // macOS と同じく、位置には当てにならない値が入る
    win.emit('will-resize', { preventDefault }, { x: 0, y: -999, width, height });
    return preventDefault.mock.calls.length === 0;
  };
  return { win, drag, bounds: () => bounds };
}

describe('limitLiveResize', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('更新間隔より細かいサイズ変更は間引き、最後の大きさだけを反映する', () => {
    const { win, drag, bounds } = setup();
    expect(drag(990, 790)).toBe(true);
    vi.advanceTimersByTime(4);
    expect(drag(980, 780)).toBe(false);
    vi.advanceTimersByTime(4);
    expect(drag(970, 770)).toBe(false);
    expect(win.setBounds).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(win.setBounds).toHaveBeenCalledTimes(1);
    expect(bounds()).toEqual({ x: 100, y: 50, width: 970, height: 770 });
  });

  it('更新間隔を空けたサイズ変更はそのまま通す', () => {
    const { win, drag } = setup();
    for (let i = 1; i <= 5; i++) {
      expect(drag(1000 - i, 800)).toBe(true);
      vi.advanceTimersByTime(20);
    }
    expect(win.setBounds).not.toHaveBeenCalled();
  });

  it('指を離した時に残りを反映し、その後は動かさない', () => {
    const { win, drag, bounds } = setup();
    drag(990, 790);
    drag(900, 700);
    win.emit('resized');
    expect(bounds()).toMatchObject({ width: 900, height: 700 });
    vi.advanceTimersByTime(100);
    expect(win.setBounds).toHaveBeenCalledTimes(1);
  });

  it('右上の角では左下を固定する', () => {
    const { win, drag, bounds } = setup({ x: 1100, y: 50 });
    drag(990, 790);
    drag(900, 700);
    win.emit('resized');
    expect(bounds()).toEqual({ x: 100, y: 150, width: 900, height: 700 });
  });

  it('左上の端では右下を固定し、最小サイズを下回らない', () => {
    const { win, drag, bounds } = setup({ x: 100, y: 50 });
    drag(990, 790);
    drag(100, 100);
    win.emit('resized');
    expect(bounds()).toEqual({ x: 800, y: 650, width: 300, height: 200 });
  });
});
