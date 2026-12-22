export interface ImeCompositionTracker {
  isComposing: boolean;
  endedAtMs: number;
}

const IME_CONFIRM_GRACE_MS = 40;

/**
 * Creates mutable state for tracking active and just-ended IME compositions on a text control.
 */
export function createImeCompositionTracker(): ImeCompositionTracker {
  return { isComposing: false, endedAtMs: 0 };
}

/**
 * Returns React composition handlers bound to a mutable tracker instance.
 */
export function bindImeCompositionHandlers(tracker: ImeCompositionTracker) {
  return {
    onCompositionStart: () => {
      tracker.isComposing = true;
    },
    onCompositionEnd: () => {
      tracker.isComposing = false;
      tracker.endedAtMs = Date.now();
    },
  };
}

/**
 * Detects whether a keyboard event belongs to an active or just-confirmed IME composition
 * so Enter/Escape/Backspace confirm/edit preedit text instead of triggering chat actions.
 */
export function isImeComposingKeyEvent(
  event: {
    nativeEvent?: { isComposing?: boolean; keyCode?: number };
    keyCode?: number;
  },
  tracker?: ImeCompositionTracker | null,
  nowMs: number = Date.now(),
): boolean {
  if (
    event.nativeEvent?.isComposing ||
    event.nativeEvent?.keyCode === 229 ||
    event.keyCode === 229
  ) {
    return true;
  }
  if (!tracker) return false;
  if (tracker.isComposing) return true;
  return tracker.endedAtMs > 0 && nowMs - tracker.endedAtMs < IME_CONFIRM_GRACE_MS;
}
