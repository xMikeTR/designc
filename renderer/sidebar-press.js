/* designc desktop: a click on a sidebar button survives a redraw of the sidebar. A click needs the same element under the mouse at button down and
   button up. A file-watcher reload redraws the sidebar (its HTML is replaced) between the two, the browser then sends the click to the common
   parent (or nowhere), and the press is lost: no action, no message. So the button pressed is remembered; when it has been replaced by release
   time, the same button of the new drawing (same HTML, found once) is clicked instead, and a click the browser sends anyway is dropped. Nothing
   else changes: a click on a button that is still there goes through untouched. */
(() => {
  const SIDE = '#sbBody';
  let pressed = null, swallow = false;
  document.addEventListener('mousedown', e => {
    const el = e.button === 0 && e.target.closest ? e.target.closest(`${SIDE} button`) : null;
    pressed = el ? { el, sig: el.outerHTML } : null; swallow = false;
  }, true);
  document.addEventListener('mouseup', () => {
    const p = pressed; pressed = null;
    if (p && !p.el.isConnected) {
      const same = [...document.querySelectorAll(`${SIDE} button`)].filter(b => b.outerHTML === p.sig);
      swallow = true; // a click that the browser sends anyway (to the common parent) is not a second press
      if (same.length === 1) same[0].click();
    }
    setTimeout(() => { swallow = false; }, 0);
  }, true);
  document.addEventListener('click', e => { if (swallow && e.isTrusted) { e.stopPropagation(); e.preventDefault(); } }, true);
})();
