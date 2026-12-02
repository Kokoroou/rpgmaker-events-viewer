// Games with UsableCarriageReturn write line breaks inside a text line as "\n".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

function setup(newlineCode) {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run(`var S = { actors: ['', 'Harold'], variables: [], switches: [], commonEvents: [], maps: new Map(), newlineCode: ${newlineCode} }`);
  const timeline = list => plain(run('sceneTimeline')(list, () => null));
  return { run, timeline };
}

const say = line => [c(101, 0, ['', 0, 0, 2]), c(401, 0, [line])];

test('a "Name:" header written with \\n goes to the name box', () => {
  const { timeline } = setup(true);
  const steps = timeline([
    ...say('Guide:\\nY-Yes...'),
    ...say('Guide:\\nFirst line\\nsecond line'),
    c(0, 0),
  ]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [['Guide', 'Y-Yes...'], ['Guide', 'First line\nsecond line']]);
});

test('actor names, name box codes and escaped backslashes are not line breaks', () => {
  const { run } = setup(true);
  const f = run('newlineCodes');
  assert.equal(f('\\n[1] and \\N[1]'), '\\n[1] and \\N[1]');
  assert.equal(f('\\n<Guide>hi \\nc<Guide> \\nr<Guide>'), '\\n<Guide>hi \\nc<Guide> \\nr<Guide>');
  assert.equal(f('a\\\\nb'), 'a\\\\nb');
  assert.equal(f('one\\ntwo\\N!'), 'one\ntwo\n!');
  assert.equal(run('resolveTextCodes')('Guide:\\nHello'), 'Guide:\nHello');
});

test('without the plugin the text is left as it is', () => {
  const { run } = setup(false);
  assert.equal(run('newlineCodes')('a\\nb'), 'a\\nb');
});
