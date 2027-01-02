/* designc desktop: Play focus. While ▶ runs on the canvas the app gives the diagram the room: the explorer, the bottom panel and the stencil palette step aside
   and the run bar docks as a strip on the right (the inspector sits under it when something is selected). The whole layout is the CSS in playfocus.css, keyed on
   body.pf-on; this file only says when that class is on and re-fits the canvas once when it changes. It never touches A.sidebarOpen or A.panelOpen, so Stop brings
   the app back as it was. The choice (Focus on or off) lasts for the session, like PlayApp.state.mode. Needs: A, PlayView (playview.js). */
const PlayFocus = (() => {
  const state = { on: true };
  // Pure: focus applies while Play runs, the person has not turned it off, and the canvas (which has the run bar) is what is showing.
  const wanted = (playing, on, hasCanvas) => Boolean(playing && on && hasCanvas);
  const buttonText = on => (on ? 'Focus: on' : 'Focus: off');
  const fitSoon = () => setTimeout(() => { if (A.canvasApi && A.canvasApi.fit) A.canvasApi.fit(); }, 80);
  function paintButton() {
    const b = document.getElementById('plFocus'); if (!b) return;
    b.setAttribute('aria-pressed', String(state.on)); b.textContent = buttonText(state.on);
  }
  // Called from every playDraw and at Stop (playing false): turns body.pf-on to match, and re-fits once when it changes.
  function sync(playing) {
    const want = wanted(playing, state.on, A.active === 'special:canvas' && Boolean(document.querySelector('#special .dcv-stage')));
    paintButton();
    if (document.body.classList.contains('pf-on') === want) return;
    document.body.classList.toggle('pf-on', want); fitSoon();
  }
  const toggle = () => { state.on = !state.on; sync(A.play.on); };
  const wire = bar => bar.addEventListener('click', ev => { if (ev.target.id === 'plFocus') toggle(); });
  const api = { state, wanted, buttonText, sync, toggle, wire };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
