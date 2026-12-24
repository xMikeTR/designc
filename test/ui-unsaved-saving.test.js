// UG013: a state where a save is in flight, between an unsaved state and an unsaved failure, must itself be unsaved.
// Example: a booking form. Warning only; silent when the machine does not say it is a write.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const G = require('../renderer/ui-graph.js');

const t = (from, to, on, more) => ({ from, to, on, ...(more || {}) });
const click = name => ({ click: { role: 'button', name } });
const booking = () => ({
  screen: 'booking-form',
  data: { booking: { shape: 'record', source: 'GET /api/bookings/1' }, submit: { shape: 'record', source: 'POST /api/bookings' } },
  slots: { main: [{ id: 'b', component: 'Button', locator: { role: 'button', name: 'Book' } }, { id: 'r', component: 'Button', locator: { role: 'button', name: 'Reload' } }] },
  states: {
    viewing: { initial: true },
    editing: { unsaved: true },
    submitting: { pending: ['submit'] },
    rejected: { unsaved: true, failed: ['submit'], error: 'Booking failed. Your changes are still here' },
  },
  transitions: [
    t('viewing', 'editing', { event: 'edit' }), t('editing', 'submitting', click('Book'), { commits: true }),
    t('submitting', 'viewing', { event: 'booked' }), t('submitting', 'rejected', { event: 'booking fails' }), t('rejected', 'editing', { event: 'edit' }),
  ],
});
const ug13 = s => G.analyse(s).findings.filter(f => f.code === 'UG013');

test('UG013: the saving state between unsaved states is flagged, in plain words, as a warning', () => {
  const f = ug13(booking());
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'warning');
  assert.deepEqual(f[0].states, ['submitting', 'editing', 'rejected']);
  for (const w of ["'submitting'", "'editing'", "'rejected'", 'no warning', 'lost', '"unsaved": true']) assert.ok((f[0].message + f[0].fix).includes(w), w);
  assert.ok(G.notes(booking()).some(n => n.includes("State 'submitting' is where a save is in flight")), 'shows wherever the warnings show');
});

test('UG013: the write is known from a non-GET pending key alone, without commits', () => {
  const s = booking(); delete s.transitions[1].commits;
  assert.equal(ug13(s).length, 1);
});

test('UG013: marking the saving state unsaved clears it', () => {
  const s = booking(); s.states.submitting.unsaved = true;
  assert.deepEqual(ug13(s), []);
});

test('UG013: a read-only refresh from an unsaved state is not flagged', () => {
  const s = booking();
  s.states.reloading = { pending: ['booking'] };
  s.transitions.push(t('editing', 'reloading', click('Reload')), t('reloading', 'editing', { event: 'loaded' }), t('reloading', 'rejected', { event: 'load fails' }));
  assert.deepEqual(ug13(s).map(f => f.states[0]), ['submitting'], 'only the save, not the refresh');
  const only = booking(); only.states.submitting.unsaved = true;
  only.states.reloading = { pending: ['booking'] };
  only.transitions.push(t('editing', 'reloading', click('Reload')), t('reloading', 'editing', { event: 'loaded' }), t('reloading', 'rejected', { event: 'load fails' }));
  assert.deepEqual(ug13(only), []);
});

test('UG013: silent when the failure is not an unsaved state, or the entry is not from an unsaved state', () => {
  const a = booking(); a.states.rejected.unsaved = false;
  assert.deepEqual(ug13(a), [], 'nothing unsaved to lose at the failure');
  const b = booking(); b.states.editing.unsaved = false;
  assert.deepEqual(ug13(b), [], 'nothing unsaved enters the save');
  const c = booking(); c.transitions = c.transitions.filter(x => x.to !== 'rejected' || x.from !== 'submitting');
  assert.deepEqual(ug13(c), [], 'the save has no failure path to an unsaved state');
});

test('UG013: a popup spec (host) is not checked', () => {
  const s = booking(); s.host = { screen: 'booking-form', anchor: 'b', mode: 'modal' };
  assert.deepEqual(ug13(s), []);
});
