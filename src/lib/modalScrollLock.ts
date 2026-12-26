const MODAL_SELECTOR = '.fixed.inset-0.z-50';

let installed = false;
let isLocked = false;
let savedScrollY = 0;
let savedPaddingRight = '';
let lastTouchY = 0;

function hasVisibleModal(): boolean {
  const nodes = document.querySelectorAll<HTMLElement>(MODAL_SELECTOR);
  for (const el of nodes) {
    const style = window.getComputedStyle(el);
    if (style.display !== 'none' && style.visibility !== 'hidden' && style.pointerEvents !== 'none') {
      return true;
    }
  }
  return false;
}

function lockBackgroundScroll(): void {
  if (isLocked) return;
  isLocked = true;
  savedScrollY = window.scrollY || window.pageYOffset || 0;
  const scrollbarGap = window.innerWidth - document.documentElement.clientWidth;
  savedPaddingRight = document.body.style.paddingRight;

  document.documentElement.classList.add('modal-open');
  document.body.classList.add('modal-open');
  document.body.style.top = `-${savedScrollY}px`;
  if (scrollbarGap > 0) {
    document.body.style.paddingRight = `${scrollbarGap}px`;
  }
}

function unlockBackgroundScroll(): void {
  if (!isLocked) return;
  isLocked = false;

  document.documentElement.classList.remove('modal-open');
  document.body.classList.remove('modal-open');
  document.body.style.top = '';
  document.body.style.paddingRight = savedPaddingRight;

  window.scrollTo({ top: savedScrollY, left: 0, behavior: 'auto' });
}

function syncLockState(): void {
  if (hasVisibleModal()) {
    lockBackgroundScroll();
  } else {
    unlockBackgroundScroll();
  }
}

function findScrollableAncestor(target: EventTarget | null, boundary: Element): {
  el: HTMLElement | null;
  canScrollY: boolean;
  canScrollX: boolean;
} {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    const overflowX = style.overflowX;
    const isScrollableY =
      (overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 1;
    const isScrollableX =
      (overflowX === 'auto' || overflowX === 'scroll') && node.scrollWidth > node.clientWidth + 1;
    if (isScrollableY || isScrollableX) {
      return { el: node, canScrollY: isScrollableY, canScrollX: isScrollableX };
    }
    node = node.parentElement;
  }
  return { el: null, canScrollY: false, canScrollX: false };
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'SELECT' || tag === 'TEXTAREA') return true;
  if (tag === 'INPUT' && (target as HTMLInputElement).type === 'range') return true;
  return false;
}

function getTopmostModal(): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(MODAL_SELECTOR);
  return nodes.length > 0 ? nodes[nodes.length - 1] : null;
}

/**
 * Automatically freezes background page scrolling whenever any modal/popup
 * overlay is open (desktop wheel, mobile touch drag on backdrop, and scroll
 * chaining at the top/bottom of inner popup containers).
 */
export function installModalScrollLock(): () => void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }
  installed = true;

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList') {
        syncLockState();
        return;
      }
      if (
        m.type === 'attributes' &&
        m.target instanceof HTMLElement &&
        m.target !== document.body &&
        (m.target.matches(MODAL_SELECTOR) || m.target.classList.contains('fixed'))
      ) {
        syncLockState();
        return;
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  });

  const onTouchStart = (e: TouchEvent) => {
    if (!isLocked || e.touches.length === 0) return;
    lastTouchY = e.touches[0].clientY;
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!isLocked || e.touches.length === 0) return;
    if (isInteractiveControl(e.target)) return;

    const modal = getTopmostModal();
    if (!modal) return;

    const { el, canScrollY, canScrollX } = findScrollableAncestor(e.target, modal);
    if (!el) {
      e.preventDefault();
      return;
    }

    if (canScrollX && !canScrollY) return;

    const currentY = e.touches[0].clientY;
    const deltaY = currentY - lastTouchY;
    lastTouchY = currentY;

    const atTop = el.scrollTop <= 0;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;

    if ((atTop && deltaY > 0) || (atBottom && deltaY < 0)) {
      e.preventDefault();
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (!isLocked) return;
    const modal = getTopmostModal();
    if (!modal) return;

    const { el, canScrollY, canScrollX } = findScrollableAncestor(e.target, modal);
    if (!el) {
      e.preventDefault();
      return;
    }
    if (canScrollX && !canScrollY && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;

    const atTop = el.scrollTop <= 0;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    if ((atTop && e.deltaY < 0) || (atBottom && e.deltaY > 0)) {
      e.preventDefault();
    }
  };

  document.addEventListener('touchstart', onTouchStart, { passive: true });
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  document.addEventListener('wheel', onWheel, { passive: false });

  syncLockState();

  return () => {
    observer.disconnect();
    document.removeEventListener('touchstart', onTouchStart);
    document.removeEventListener('touchmove', onTouchMove);
    document.removeEventListener('wheel', onWheel);
    unlockBackgroundScroll();
    installed = false;
  };
}
