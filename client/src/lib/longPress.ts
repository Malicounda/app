import type React from 'react';
import { hapticSensitiveMedium } from '@/lib/haptics';

const LONG_PRESS_DELAY_MS = 480;
const MOVE_CANCEL_PX = 10;

export interface LongPressState {
  timer: ReturnType<typeof setTimeout> | null;
  startX: number;
  startY: number;
  triggered: boolean;
  triggeredAt: number;
}

export function createLongPressState(): LongPressState {
  return {
    timer: null,
    startX: 0,
    startY: 0,
    triggered: false,
    triggeredAt: 0,
  };
}

export function clearLongPressTimer(state: LongPressState): void {
  if (state.timer !== null) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

export function consumeLongPressClick(state: LongPressState): boolean {
  if (state.triggered && Date.now() - state.triggeredAt < 750) {
    state.triggered = false;
    return true;
  }
  state.triggered = false;
  return false;
}

export function buildLongPressProps(
  state: LongPressState,
  onLongPress?: () => void,
  options?: { stopPropagation?: boolean; enableContextMenu?: boolean }
) {
  if (!onLongPress) return {};
  const stopProp = Boolean(options?.stopPropagation);
  const enableCtx = options?.enableContextMenu !== false;

  const start = (x: number, y: number) => {
    clearLongPressTimer(state);
    state.startX = x;
    state.startY = y;
    state.triggered = false;
    state.timer = setTimeout(() => {
      state.timer = null;
      state.triggered = true;
      state.triggeredAt = Date.now();
      hapticSensitiveMedium();
      onLongPress();
    }, LONG_PRESS_DELAY_MS);
  };

  const move = (x: number, y: number) => {
    if (state.timer === null) return;
    if (Math.hypot(x - state.startX, y - state.startY) > MOVE_CANCEL_PX) {
      clearLongPressTimer(state);
    }
  };

  const cancel = () => {
    clearLongPressTimer(state);
  };

  return {
    onTouchStart: (e: React.TouchEvent) => {
      if (stopProp) e.stopPropagation();
      if (e.touches.length !== 1) {
        cancel();
        return;
      }
      start(e.touches[0].clientX, e.touches[0].clientY);
    },
    onTouchMove: (e: React.TouchEvent) => {
      if (e.touches.length !== 1) {
        cancel();
        return;
      }
      move(e.touches[0].clientX, e.touches[0].clientY);
    },
    onTouchEnd: () => cancel(),
    onTouchCancel: () => cancel(),
    onMouseDown: (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      if (stopProp) e.stopPropagation();
      start(e.clientX, e.clientY);
    },
    onMouseMove: (e: React.MouseEvent) => move(e.clientX, e.clientY),
    onMouseUp: () => cancel(),
    onMouseLeave: () => cancel(),
    ...(enableCtx
      ? {
          onContextMenu: (e: React.MouseEvent) => {
            e.preventDefault();
            if (stopProp) e.stopPropagation();
            cancel();
            state.triggered = true;
            state.triggeredAt = Date.now();
            hapticSensitiveMedium();
            onLongPress();
          },
        }
      : {}),
  };
}
