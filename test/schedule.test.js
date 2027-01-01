// The Play explorer's time grammars (renderer/schedule.js) and how a bad value shows up as a DC000 problem.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../renderer/schedule.js');
const Core = require('../renderer/core.js');

test('schedule: daily, every, window, on demand', () => {
  assert.deepEqual(S.parseSchedule('daily 02:00'), { kind: 'daily', at: 120 });
  assert.deepEqual(S.parseSchedule('every 30m'), { kind: 'every', every: 30 });
  assert.deepEqual(S.parseSchedule('every 2h'), { kind: 'every', every: 120 });
  assert.deepEqual(S.parseSchedule('22:00-23:30'), { kind: 'window', from: 1320, to: 1410 });
  assert.deepEqual(S.parseSchedule('on demand'), { kind: 'demand' });
});
test('schedule: anything else is refused with a message', () => {
  for (const bad of ['nightly', 'daily 25:00', 'every 0m', 'every 5d', '08:00-08:00', '']) assert.throws(() => S.parseSchedule(bad), /expected|empty|between/, bad);
});
test('window, range, peak', () => {
  assert.deepEqual(S.parseWindow('08:00-18:00'), { from: 480, to: 1080 });
  assert.equal(S.inWindow({ from: 1320, to: 120 }, 30), true);
  assert.equal(S.inWindow({ from: 480, to: 1080 }, 1080), false);
  assert.deepEqual(S.parseRange('1..5000'), { min: 1, max: 5000 });
  assert.throws(() => S.parseRange('5..1'), /1 <= A <= B/);
  assert.deepEqual(S.parsePeak('x3 09:00-09:30'), { mult: 3, from: 540, to: 570 });
  assert.throws(() => S.parsePeak('three'), /expected/);
});
test('a bad d.schedule, d.active, d.items or d.peak is a DC000 problem', () => {
  const m = Core.parse(`workspace "x" { model {
    p = person "P" { properties { "d.active" "all day" "d.peak" "big" } }
    s = softwareSystem "S" { j = container "J" "" "Scheduled job" { properties { "d.schedule" "nightly" } } }
    p -> s "uses" { properties { "d.items" "many" } }
  } views { systemContext s { include * } } }`);
  const msgs = Core.check(m, { chainHops: 4 }).filter(x => x.code === 'DC000').map(x => JSON.stringify(x)).join('\n');
  for (const k of ['d.schedule', 'd.active', 'd.items', 'd.peak']) assert.match(msgs, new RegExp(k.replace('.', '\\.')), k);
});
