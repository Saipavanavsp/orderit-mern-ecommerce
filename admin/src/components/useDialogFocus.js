import { useLayoutEffect, useRef } from 'react';

export function useDialogFocus(open, dismiss) {
  const panel = useRef(null);
  const close = useRef(dismiss);
  useLayoutEffect(() => { close.current = dismiss; });
  useLayoutEffect(() => {
    const dialog = panel.current;
    if (!open || !dialog) return undefined;
    const trigger = document.activeElement;
    const overflow = document.body.style.overflow;
    const hidden = [];
    // Keep every ancestor of the panel active, including portal wrappers.
    for (let node = dialog; node && node !== document.body; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          hidden.push(sibling);
        }
      }
    }
    const controls = () => [...dialog.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')]
      .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length);
    const onKey = event => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
      }
      if (event.key !== 'Tab') return;
      const items = controls();
      const index = items.indexOf(document.activeElement);
      if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
        event.preventDefault();
        ((event.shiftKey ? items.at(-1) : items[0]) || dialog).focus();
      }
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    (controls()[0] || dialog).focus();
    const observer = new ResizeObserver(() => {
      if (!dialog.getClientRects().length) close.current();
    });
    observer.observe(dialog);
    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      for (const element of hidden) element.inert = false;
      if (trigger?.isConnected) trigger.focus();
    };
  }, [open]);
  return panel;
}
