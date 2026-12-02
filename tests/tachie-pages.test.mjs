import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

function setup() {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'skit.js', 'scene-script.js']);
  run(`var S = { actors: [null, 'Mira'], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  return run;
}
const cmd = text => c(356, 0, [text]);
const say = (lines, p = ['', 0, 0, 2]) => [c(101, 0, p), ...lines.map(x => c(401, 0, [x]))];
const put = (run, name, value) => { run('globalThis').__v = value; run(`${name} = __v`); };
function timeline(run, list) {
  put(run, 'globalThis.__l', [...list, c(0)]);
  return plain(run('sceneTimeline(__l, id => (S.commonEvents.find(e => e.id === id) || {}).list)'));
}
const numbered = n => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

test('Saba_Tachie: messages staged with its commands are a scene only when the plugin is on', () => {
  const run = setup();
  put(run, 'S.commonEvents', [{ id: 4, name: 'portrait', list: [cmd('Tachie showLeft 2 0 0 80'), c(0)] },
    { id: 5, name: 'plain', list: [c(0)] }]);
  const talk = [...say(['One.']), ...say(['Two.']), ...say(['Three.'])];
  const named = [cmd('Tachie showName Guide'), ...talk];
  const called = [c(117, 0, [4]), ...talk];
  const other = [c(117, 0, [5]), cmd('Tachie hideName'), ...talk];
  const is = l => { put(run, 'globalThis.__l', l); return run('isSceneList(__l)'); };
  assert.equal(is(named), false);
  run('S.tachie = true');
  assert.equal(is(named), true);
  assert.equal(is(called), true);
  assert.equal(is(other), false);
  assert.equal(is([cmd('Tachie showName Guide'), ...say(['Only one.'])]), false);
  assert.equal(run(`tachieEnabled('{"name":"Saba_Tachie","status":true,')`), true);
  assert.equal(run(`tachieEnabled('{"name":"Saba_Tachie","status":false,')`), false);
});

test('Saba_Tachie: the speaker goes to the name box of the chat window until hidden', () => {
  const run = setup();
  run('S.tachie = true');
  const steps = timeline(run, [
    cmd('Tachie showName \\C[5]\\N[1]'), ...say(['Hello.']),
    ...say(['A narrator box.'], ['', 0, 2, 1]),
    cmd('Tachie showName Old Man'), cmd('Tachie showLeft 2 0 0 80'), ...say(['Hm.']),
    cmd('Tachie hideName'), ...say(['Bye.']),
  ]);
  assert.deepEqual(steps.map(s => s.msg.name), ['Mira', '', 'Old Man', '']);
  assert.deepEqual(steps.map(s => s.standee), [false, false, true, true]);
});

test('a message longer than the window is shown in pages, its choices with the last', () => {
  const run = setup();
  const text = ['', 'a', '', 'b', 'c', 'd', 'e', '', '', 'f', ''];
  const steps = timeline(run, [...say(text), c(102, 0, [['Yes', 'No'], 1, 0]), c(402, 0, [0]), ...say(['Chosen.']).map(x => ({ ...x, indent: 1 })), c(404, 0)]);
  assert.deepEqual(steps.map(s => s.msg.text), ['a\n\nb\nc', 'd\ne', 'f', 'Chosen.']);
  assert.deepEqual(steps.map(s => !!s.choices), [false, false, true, false]);
});

test('picking a choice after a paged message resumes behind it', () => {
  const run = setup();
  put(run, 'globalThis.__l', [...say(numbered(6)), c(102, 0, [['A', 'B'], -1, 0]),
    c(402, 0, [0]), c(101, 1, ['', 0, 0, 2]), c(401, 1, ['picked A']),
    c(402, 0, [1]), c(101, 1, ['', 0, 0, 2]), c(401, 1, ['picked B']), c(404, 0), c(0)]);
  const texts = plain(run('sceneChoose(sceneTimeline(__l), 1, 1)')).map(s => s.msg.text);
  assert.deepEqual(texts, ['line 1\nline 2\nline 3\nline 4', 'line 5\nline 6', 'picked B']);
});

test('the rows of a page follow the row plugins; short messages and scrolling text stay whole', () => {
  const run = setup();
  const count = list => timeline(run, list).length;
  assert.equal(count(say(numbered(4))), 1);
  assert.equal(count(say(numbered(9))), 3);
  assert.equal(count([cmd('MWL_CHANGE_LINES 5'), ...say(numbered(9))]), 2);
  assert.equal(count([cmd('MWL_CHANGE_LINES 5'), cmd('MWL_RESET_LINES'), ...say(numbered(9))]), 3);
  assert.equal(count([cmd('MessageRows 3'), ...say(numbered(9))]), 3);
  assert.equal(count([c(105, 0, [2, false]), ...numbered(30).map(x => c(405, 0, [x]))]), 1);
  put(run, 'S.msgRows', run(`messageRows('{"name":"YEP_MessageCore","status":true,"description":"x","parameters":{"Default Rows":"6",')`));
  assert.equal(count(say(numbered(9))), 2);
  assert.equal(run(`messageRows('{"name":"YEP_MessageCore","status":false,"parameters":{"Default Rows":"6"')`), 0);
});
