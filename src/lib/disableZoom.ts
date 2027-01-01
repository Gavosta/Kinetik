let installed = false;

const ZOOM_KEYS = new Set(['+', '=', '-', '_', '0']);
const ZOOM_CODES = new Set([
  'Equal',
  'Minus',
  'NumpadAdd',
  'NumpadSubtract',
  'Digit0',
  'Numpad0',
]);

/**
 * Blocks pinch-to-zoom, Ctrl/Cmd + wheel zoom, Safari gesture zoom,
 * and Ctrl/Cmd + (+/- / 0) keyboard zoom across browsers and WebViews.
 */
export function installDisableZoom(): () => void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }
  installed = true;

  const preventGesture = (e: Event) => {
    e.preventDefault();
  };

  const preventMultiTouch = (e: TouchEvent) => {
    if (e.touches.length > 1) {
      e.preventDefault();
    }
  };

  const preventWheelZoom = (e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
    }
  };

  const preventKeyboardZoom = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && (ZOOM_KEYS.has(e.key) || ZOOM_CODES.has(e.code))) {
      e.preventDefault();
    }
  };

  const nonPassive = { passive: false } as const;

  document.addEventListener('gesturestart', preventGesture, nonPassive);
  document.addEventListener('gesturechange', preventGesture, nonPassive);
  document.addEventListener('gestureend', preventGesture, nonPassive);
  document.addEventListener('touchstart', preventMultiTouch, nonPassive);
  document.addEventListener('touchmove', preventMultiTouch, nonPassive);
  window.addEventListener('wheel', preventWheelZoom, nonPassive);
  window.addEventListener('keydown', preventKeyboardZoom, nonPassive);

  return () => {
    document.removeEventListener('gesturestart', preventGesture);
    document.removeEventListener('gesturechange', preventGesture);
    document.removeEventListener('gestureend', preventGesture);
    document.removeEventListener('touchstart', preventMultiTouch);
    document.removeEventListener('touchmove', preventMultiTouch);
    window.removeEventListener('wheel', preventWheelZoom);
    window.removeEventListener('keydown', preventKeyboardZoom);
    installed = false;
  };
}
