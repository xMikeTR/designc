/* designc desktop: a click on a sidebar button survives a redraw of the sidebar. A click needs the same element under the mouse at button down and
   button up. A file-watcher reload redraws the sidebar (its HTML is replaced) between the two, the browser then sends the click to the common
   parent (or nowhere), and the press is lost: no action, no message. So the button pressed is remembered; when it has been replaced by release
   time, the same button of the new drawing (same HTML, found once) is clicked instead when the mouse is released on it, and a click the browser sends anyway is dropped. Nothing
   else changes: a click on a button that is still there goes through untouched. */
(() => {
  const SIDE = '#sbBody';
  let pressed = null, swallow = false;
  document.addEventListener('mousedown', e => {
    const el = e.button === 0 && e.target.closest ? e.target.closest(`${SIDE} button`) : null;
    pressed = el ? { el, sig: el.outerHTML } : null; swallow = false;
  }, true);
  document.addEventListener('mouseup', e => {
    const p = pressed; pressed = null;
    if (p && !p.el.isConnected) {
      const same = [...document.querySelectorAll(`${SIDE} button`)].filter(b => b.outerHTML === p.sig);
      // only when released on that button (a press dragged off it and released elsewhere is cancelled, as a normal button does)
      if (same.length === 1 && same[0].contains(e.target)) { swallow = true; same[0].click(); } // a click the browser sends anyway (to the common parent) is not a second press
    }
    setTimeout(() => { swallow = false; }, 0);
  }, true);
  document.addEventListener('click', e => { if (swallow && e.isTrusted) { e.stopPropagation(); e.preventDefault(); } }, true);
})();
