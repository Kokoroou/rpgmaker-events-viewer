import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

function setup(commons = {}) {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run(`var S = { actors: ['', 'Harold'], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  run('globalThis').__commons = commons;
  const timeline = list => plain(run('sceneTimeline')(list, id => commons[id] || null));
  return { run, timeline };
}

const pic = (id, name, x = 0, y = 0) => c(231, 0, [id, name, 0, 0, x, y, 100, 100, 255, 0]);
const say = (lines, indent = 0, head = ['', 0, 0, 2]) => [c(101, indent, head), ...lines.map(l => c(401, indent, [l]))];
const lines = steps => steps.map(s => s.msg ? s.msg.text : null);

test('one step per message, holding the pictures shown so far', () => {
  const { timeline } = setup();
  const steps = timeline([
    pic(1, 'bg'), ...say(['Hello', 'there']),
    pic(2, 'girl', 400, 10), ...say(['Second']),
    c(235, 0, [1]), ...say(['Third']), c(0, 0),
  ]);
  assert.deepEqual(lines(steps), ['Hello\nthere', 'Second', 'Third']);
  assert.deepEqual(Object.keys(steps[0].pics), ['1']);
  assert.deepEqual(Object.keys(steps[1].pics).sort(), ['1', '2']);
  assert.equal(steps[1].pics[2].x, 400);
  assert.deepEqual(Object.keys(steps[2].pics), ['2']);
});

test('move picture updates place, music carries over, sounds belong to their step', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(241, 0, [{ name: 'Theme', volume: 50, pitch: 100, pan: 0 }]),
    pic(1, 'cg'), ...say(['A']),
    c(232, 0, [1, 0, 1, 0, 300, 200, 50, 50, 128, 0, 30, true]),
    c(250, 0, [{ name: 'Slap', volume: 90, pitch: 100, pan: 0 }]), ...say(['B']),
    c(242, 0, [1]), ...say(['C']),
  ]);
  assert.equal(steps[0].bgm.name, 'Theme');
  assert.deepEqual(steps[0].sounds, []);
  assert.deepEqual(steps[1].sounds.map(s => [s.kind, s.name]), [['se', 'Slap']]);
  assert.deepEqual([steps[1].pics[1].origin, steps[1].pics[1].x, steps[1].pics[1].sx, steps[1].pics[1].opacity], [1, 300, 50, 128]);
  assert.equal(steps[0].pics[1].x, 0, 'earlier steps keep their own copy');
  assert.equal(steps[2].bgm, null);
});

test('Stop SE travels with the step sounds, after the sounds before it', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(250, 0, [{ name: 'Rain', volume: 90, pitch: 100, pan: 0 }]), ...say(['A']),
    c(251, 0, []), c(249, 0, [{ name: 'Fanfare', volume: 90, pitch: 100, pan: 0 }]), ...say(['B']),
  ]);
  assert.deepEqual(steps[0].sounds.map(s => [s.kind, s.name]), [['se', 'Rain']]);
  assert.deepEqual(steps[1].sounds.map(s => [s.kind, s.stop ? 'stop' : s.name]), [['se', 'stop'], ['me', 'Fanfare']]);
});

test('picture changes split by waits become animation frames, sounds keep their frame', () => {
  const { timeline } = setup();
  const se = name => c(250, 0, [{ name, volume: 90, pitch: 100, pan: 0 }]);
  const steps = timeline([
    ...say(['Before']),
    pic(1, 'f1'), c(230, 0, [3]), se('pop'), pic(1, 'f2'), c(230, 0, [3]), pic(1, 'f3'),
    c(232, 0, [1, 0, 0, 0, 50, 0, 100, 100, 255, 0, 20, true]), se('end'),
    ...say(['After']),
  ]);
  assert.equal(steps[0].anim, null);
  assert.deepEqual(steps[1].anim.map(f => [f.pics[1].name, f.pics[1].x, f.wait]), [['f1', 0, 3], ['f2', 0, 3], ['f3', 50, 20]]);
  assert.equal(steps[1].anim[2].pics[1].dur, 20);
  assert.deepEqual(steps[1].sounds.map(x => [x.name, x.at]), [['pop', 1], ['end', 3]]);
  assert.equal(steps[1].pics[1].name, 'f3');
});

test('speaker from MZ name or \\n<Name>, text codes resolved or dropped', () => {
  const { timeline } = setup();
  const steps = timeline([
    ...say(['\\n<Yuri> Hi \\C[2]\\N[1]\\C[0]!\\.', 'Got \\V[3] coins\\|'], 0),
    ...say(['Plain'], 0, ['Actor1', 5, 1, 0, 'Mia']),
  ]);
  assert.equal(steps[0].msg.name, 'Yuri');
  assert.equal(steps[0].msg.text, 'Hi Harold!\nGot ? coins');
  assert.deepEqual([steps[1].msg.name, steps[1].msg.face, steps[1].msg.faceIndex, steps[1].msg.background, steps[1].msg.position], ['Mia', 'Actor1', 5, 1, 0]);
});

const choiceScene = () => [
  ...say(['Pick one']),
  c(102, 0, [['Left', 'Right'], -1, 0, 2, 0]),
  c(402, 0, [0, 'Left']), ...say(['Went left'], 1), c(0, 1),
  c(402, 0, [1, 'Right']), ...say(['Went right'], 1), c(0, 1),
  c(404, 0),
  ...say(['The end']), c(0, 0),
];

test('a choice follows the default branch, and the viewer can pick another', () => {
  const { run } = setup();
  const steps = run('sceneTimeline')(choiceScene(), () => null);
  assert.deepEqual(lines(plain(steps)), ['Pick one', 'Went left', 'The end']);
  assert.deepEqual(plain(steps[0].choices.items), ['Left', 'Right']);
  const right = run('sceneChoose')(steps, 0, 1, () => null);
  assert.deepEqual(lines(plain(right)), ['Pick one', 'Went right', 'The end']);
  assert.equal(right[0].choices.chosen, 1);
  const back = run('sceneChoose')(right, 0, 0, () => null);
  assert.deepEqual(lines(plain(back)), ['Pick one', 'Went left', 'The end']);
});

test('"Skip the scene?" preselects the branch with the scene, not the skip', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(102, 0, [['Skip', 'Watch'], 1, 0, 2, 0]),
    c(402, 0, [0, 'Skip']), ...say(['Skipped.'], 1), c(0, 1),
    c(402, 0, [1, 'Watch']), c(119, 1, ['scene']), c(0, 1),
    c(404, 0),
    c(115, 0),
    c(118, 0, ['scene']), pic(1, 'cg'), ...say(['One']), ...say(['Two']), ...say(['Three']), c(0, 0),
  ]);
  assert.equal(steps[0].choices.chosen, 1);
  assert.deepEqual(lines(steps), [null, 'One', 'Two', 'Three']);
});

test('conditions take the true branch, never the else', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(111, 0, [0, 1, 0]), ...say(['Yes'], 1), c(0, 1),
    c(411, 0), ...say(['No'], 1), c(0, 1),
    c(412, 0), ...say(['After']), c(0, 0),
  ]);
  assert.deepEqual(lines(steps), ['Yes', 'After']);
});

test('an unknown variable is assumed once, then later checks are evaluated', () => {
  const { timeline } = setup();
  const ifVar = (id, value, op, text) => [c(111, 0, [1, id, 0, value, op]), ...say([text], 1), c(0, 1), c(412, 0)];
  const steps = timeline([
    ...ifVar(41, 24, 0, 'Day 24'), ...ifVar(41, 25, 0, 'Day 25'), ...ifVar(41, 20, 1, 'After the 20th'),
    c(121, 0, [5, 5, 1]), c(111, 0, [0, 5, 0]), ...say(['Switch on'], 1), c(0, 1), c(411, 0), ...say(['Switch off'], 1), c(0, 1), c(412, 0),
    c(122, 0, [9, 9, 0, 2, 3, 7]), c(122, 0, [9, 9, 1, 0, 2]),   // random 3..7 → 3, then +2
    ...ifVar(9, 5, 0, 'Five'), ...ifVar(9, 3, 0, 'Three'),
    c(0, 0),
  ]);
  assert.deepEqual(lines(steps), ['Day 24', 'After the 20th', 'Switch off', 'Five']);
});

test('an unknown check takes the answer that shows more: the bed plays its night scene', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(111, 0, [1, 19, 0, 18, 2]), ...say(['Not sleepy yet.'], 1), c(0, 1), c(412, 0),
    c(111, 0, [1, 19, 0, 19, 1]), c(231, 1, [1, 'night', 0, 0, 0, 0, 100, 100, 255, 0]), ...say(['Night 1'], 1), ...say(['Night 2'], 1), c(0, 1), c(412, 0),
    c(111, 0, [1, 19, 0, 18, 2]), ...say(['Contradiction'], 1), c(0, 1), c(412, 0),
    c(0, 0),
  ]);
  assert.deepEqual(lines(steps), ['Night 1', 'Night 2']);
});

test('common events run inline; loops and backward jumps cannot run forever', () => {
  const { timeline } = setup({ 7: [pic(3, 'inner'), ...say(['Inside']), c(0, 0)] });
  const steps = timeline([
    c(117, 0, [7]),
    c(118, 0, ['top']), ...say(['Loop body']), c(119, 0, ['top']),
    c(112, 0), ...say(['Repeat'], 1), c(0, 1), c(413, 0),
    c(112, 0), c(113, 1), ...say(['Never'], 1), c(0, 1), c(413, 0),
    ...say(['Done']), c(0, 0),
  ]);
  assert.deepEqual(lines(steps), ['Inside', 'Loop body', 'Loop body', 'Repeat', 'Done']);
  assert.equal(steps[0].pics[3].name, 'inner');
});

test('a call to itself stops at the depth limit, and a closing picture gets a step', () => {
  const commons = {};
  commons[1] = [...say(['Again']), c(117, 0, [1]), c(0, 0)];
  const { timeline } = setup(commons);
  assert.equal(timeline([c(117, 0, [1])]).length, 19, 'the outer list + 19 nested calls = SCENE_MAX_DEPTH frames');
  assert.deepEqual(lines(timeline([...say(['Text']), pic(1, 'ending')])), ['Text', null]);
  assert.deepEqual(timeline([c(121, 0, [1, 1, 0])]), []);
});

test('sceneStats / isSceneList: pictures with dialogue make a scene', () => {
  const { run } = setup();
  const scene = [pic(1, 'a'), pic(2, 'b'), ...say(['1']), ...say(['2']), ...say(['3'])];
  assert.deepEqual(plain(run('sceneStats')(scene)), { pictures: 2, messages: 3, sounds: 0 });
  assert.equal(run('isSceneList')(scene), true);
  assert.equal(run('isSceneList')(scene.slice(1)), false);
  run(`S.commonEvents = [{ id: 4, name: 'CG', list: ${JSON.stringify(scene)} }, { id: 5, name: 'Heal', list: [] }];
       S.maps.set(2, { mapId: 2, mapName: 'Room', events: [{ id: 9, name: 'Bed', pages: [{ list: [] }, { list: ${JSON.stringify(scene)} }] }] });`);
  assert.deepEqual(plain(run('findScenes()')).map(s => [s.kind, s.evId, s.page, s.name, s.where]),
    [['common', 4, 0, 'CG', 'Common'], ['map', 9, 1, 'Bed · p2', 'Room']]);
});

const ids = step => Object.keys(step.pics).sort((a, b) => a - b).map(Number);
const names = step => ids(step).map(id => step.pics[id].name);

test('pictures erased by a script or PictureVariableSetting do not stay on screen', () => {
  const { timeline } = setup();
  const steps = timeline([
    pic(1, 'bg'), pic(2, 'girl'), pic(50, 'ui'), ...say(['A']),
    c(355, 0, ['for(var i = 1; i <= 40; i++){$gameScreen.erasePicture(i)}']), pic(3, 'cg'), ...say(['B']),
    c(355, 0, ['$gameScreen.erasePicture(3);']), c(655, 0, ["$gameScreen.showPicture(4, 'next', 0, 10, 20, 100, 100, 255, 0);"]), ...say(['C']),
    pic(5, 'x'), pic(6, 'y'), c(356, 0, ['P_TARGET_RANGE 4 5']), c(235, 0, [1]), ...say(['D']),
    c(356, 0, ['P_TARGET_ALL']), c(235, 0, [1]), ...say(['E']),
  ]);
  assert.deepEqual(steps.map(names), [['bg', 'girl', 'ui'], ['cg', 'ui'], ['next', 'ui'], ['y', 'ui'], []]);
  assert.equal(steps[2].pics[4].x, 10);
});

test('outfit layers chosen by a script variable: one outfit, not all of them', () => {
  const { timeline } = setup();
  const layer = (outfit, name) => [c(111, 0, [12, `$gameVariables._data[266] == '${outfit}'`]), c(231, 1, [2, name, 0, 0, 0, 0, 100, 100, 255, 0]), c(0, 1), c(412, 0)];
  const steps = timeline([
    pic(1, 'body'), ...layer('NAKED', 'none'), ...layer('NORMAL', 'dress'), ...layer('SWIM', 'swimsuit'), ...say(['Hi']),
    c(355, 0, ["$gameVariables._data[266] = 'SWIM'"]), ...layer('NAKED', 'none'), ...layer('NORMAL', 'dress'), ...layer('SWIM', 'swimsuit'), ...say(['Beach']),
  ]);
  assert.equal(steps[0].pics[2].name, 'none', 'an unknown value is assumed once, then kept');
  assert.equal(steps[1].pics[2].name, 'swimsuit', 'a value set by a script is followed');
});

test('script conditions: switches, comparisons, shown pictures, && and ||', () => {
  const { timeline } = setup();
  const when = (script, text) => [c(111, 0, [12, script]), ...say([text], 1), c(0, 1), c(412, 0)];
  const steps = timeline([
    c(355, 0, ['$gameSwitches.setValue(3, true); $gameVariables.setValue(7, 12)']), pic(9, 'cg'),
    ...when('$gameSwitches.value(3)', 'sw on'),
    ...when('!$gameSwitches.value(3)', 'sw off'),
    ...when('$gameVariables.value(7) >= 10 && $gameVariables.value(7) < 20', 'teen'),
    ...when('$gameVariables.value(7) == 1 || $gameScreen.picture(9)', 'or'),
    ...when('$gameScreen.picture(8)', 'no pic'),
    ...when('Math.random() < 0.5', 'unreadable: true'),
  ]);
  assert.deepEqual(lines(steps), ['sw on', 'teen', 'or', 'unreadable: true']);
});

test('actor checks use the starting equipment, name and party, changed by the scene', () => {
  const { run, timeline } = setup();
  run(`S.actorStart = [null, { name: 'Harold', classId: 2, equips: [1, 0, 0, 5, 0] }]; S.party = [1];`);
  const ifActor = (kind, operand, name) => [c(111, 0, [4, 1, kind, operand]), c(231, 1, [2, name, 0, 0, 0, 0, 100, 100, 255, 0]), c(0, 1), c(412, 0)];
  const outfits = [...ifActor(5, 5, 'robe'), ...ifActor(5, 6, 'armor'), ...ifActor(5, 7, 'bikini')];
  const steps = timeline([
    ...outfits, ...say(['Start']),
    c(319, 0, [1, 4, 7]), ...outfits, ...say(['Changed']),
    ...ifActor(1, 'Harold', 'named'), ...say(['Name']),
    ...ifActor(6, 3, 'poisoned'), c(129, 0, [1, 1, false]), ...ifActor(0, 0, 'in party'), ...say(['Left']),
  ]);
  assert.deepEqual(steps.map(s => s.pics[2] && s.pics[2].name), ['robe', 'bikini', 'named', 'named']);
});

test('PictureVariableSetting: picture numbers from variables, file names with \\V[n]', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(122, 0, [20, 20, 0, 0, 7]), c(122, 0, [21, 21, 0, 0, 3]),
    c(356, 0, ['P_VARIABLE_VALID']), pic(20, 'face'), c(356, 0, ['P_VARIABLE_INVALID']),
    c(356, 0, ['P_D_FILENAME stand_\\V[21]']), pic(1, ''), ...say(['A']),
  ]);
  assert.deepEqual(ids(steps[0]), [1, 7]);
  assert.equal(steps[0].pics[1].name, 'stand_3');
});

test('PictureVariableSetting: an unknown number variable shows nothing instead of the variable id', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(356, 0, ['P_VARIABLE_VALID']), pic(83, 'face'), c(356, 0, ['P_VARIABLE_INVALID']),
    pic(70, 'cg'), ...say(['A']),
  ]);
  assert.deepEqual(ids(steps[0]), [70]);
});

test('HTML-like tags in messages: <br> breaks the line, other tags are dropped', () => {
  const { timeline } = setup();
  const steps = timeline([
    pic(1, 'bg'), pic(2, 'girl'),
    ...say(['\\n<Mia><b>Hi</b><br>there']), ...say(['Two']), ...say(['Three']), c(0, 0),
  ]);
  assert.equal(steps[0].msg.text, 'Hi\nthere');
  assert.equal(steps[0].msg.name, 'Mia');
});

test('backslash-hash is dropped like other unknown text codes', () => {
  const { timeline } = setup();
  const steps = timeline([...say([String.raw`\#Hello \C[2]there\#`])]);
  assert.equal(steps[0].msg.text, 'Hello there');
});

test('variable text code shows the scene value, a script-read actor name, or falls back', () => {
  const { run, timeline } = setup();
  run(`S.variables = ['', '', 'Hero name']; S.actorStart = { 1: { name: 'Harold', classId: 1, equips: [] } }`);
  const head = String.raw`\C[2]\V[1]\C[0] \V[2] \V[3]`;
  const steps = timeline([
    c(122, 0, [1, 1, 0, 4, '$game_actors[1].name']),
    ...say([head]),
    c(320, 0, [1, 'Rena']),
    c(122, 0, [1, 1, 0, 4, '$gameActors.actor(1).name()']),
    c(122, 0, [3, 3, 0, 0, 7]),
    ...say([head]),
    c(122, 0, [1, 1, 0, 4, 'something.unreadable()']),
    ...say([String.raw`\V[1]`]),
  ]);
  assert.deepEqual(lines(steps), ['Harold Hero name ?', 'Rena Hero name 7', '?']);
});

test('a name-input placeholder variable shows the actor default name or Player; scene and save values win', () => {
  const { run, timeline } = setup();
  run(`S.variables = ['', 'Gold Count', '〇〇名前代入枠', '〇〇名前枠', '〇〇名前入力用'];
       S.actors = ['', 'Harold', 'Aoi'];
       S.actorStart = [null, { name: 'Harold', classId: 1, equips: [] }, { name: 'Aoi', classId: 1, equips: [] }];
       S.maps = new Map([[3, { mapId: 3, mapName: 'start', events: [{ id: 1, pages: [{ list: [
         { code: 303, indent: 0, parameters: [2, 7] },
         { code: 122, indent: 0, parameters: [2, 2, 0, 4, '$game_actors[2].name'] },
         { code: 122, indent: 0, parameters: [3, 3, 0, 4, '$game_actors[2].name'] }
       ] }] }] }]]);`);
  const steps = timeline([
    ...say([String.raw`\V[2] and \V[4] and \V[1]`]),
    c(122, 0, [2, 2, 0, 4, '$game_actors[2].name']),
    ...say([String.raw`\V[2]`]),
    c(320, 0, [2, 'Ren']),
    ...say([String.raw`\V[3]`]),
    c(122, 0, [2, 2, 0, 4, "'Chosen'"]),
    ...say([String.raw`\V[2]`]),
  ]);
  assert.deepEqual(lines(steps), ['Aoi and Player and Gold Count', 'Aoi', 'Ren', 'Chosen']);
  const saved = setup();
  saved.run(`S.variables = ['', '', '〇〇名前代入枠']; S.maps = new Map();
             S.actorStart = [null, null, { name: 'Aoi', classId: 1, equips: [] }];
             S.save = { name: 'save', switches: {}, variables: { 2: 'Taro' }, self: {}, actors: {}, party: [] }`);
  const savedSteps = saved.timeline([...say([String.raw`\V[2]`])]);
  assert.deepEqual(lines(savedSteps), ['Taro']);
});

test('an MZ plugin command that shows a picture by file name makes a scene and a picture', () => {
  const { run, timeline } = setup();
  const show = (name, type = 'EROEVENT') => c(357, 0, ['Pics', 'DisplayPic', 'Show', { picname: name, pictype: type }]);
  const erase = type => c(357, 0, ['Pics', 'EracePic', 'Erase', { pictype: type }]);
  const list = [show('a/one'), ...say(['x']), show('a/two'), ...say(['y']), erase('EROEVENT'), ...say(['z']), c(0, 0)];
  assert.equal(run('isSceneList')(list), true);
  assert.equal(run('isSceneList')([show('a/one'), ...say(['x']), ...say(['y']), ...say(['z'])]), false);
  const steps = timeline(list);
  assert.deepEqual(steps.map(s => Object.values(s.pics).map(p => p.name)), [['a/one'], ['a/two'], []]);
});

test('plugin pictures are marked to be fitted and centred by the player', () => {
  const { timeline } = setup();
  const steps = timeline([c(357, 0, ['Pics', 'DisplayPic', 'Show', { picname: 'p', pictype: 'EVENT' }]), ...say(['x']), c(0, 0)]);
  assert.equal(Object.values(steps[0].pics)[0].fit, true);
});

test('a popup command opening a line is dropped, its text stays', () => {
  const { timeline } = setup();
  const steps = timeline([...say(['_pum[0,0,1,1,Normal]\u3000' + String.raw`\C[27]Bonus+1`, 'Next']), c(0, 0)]);
  assert.equal(steps[0].msg.text, 'Bonus+1\nNext');
});


test('message lines that end in a space are joined, other line ends stay', () => {
  const { timeline } = setup();
  const s = timeline(say(['Ann', '"The quick brown fox jumps over ', 'the lazy dog and ', 'runs away."', 'Next line.']));
  assert.equal(s[0].msg.text, ['Ann', '"The quick brown fox jumps over the lazy dog and runs away."', 'Next line.'].join('\n'));
});

test('a picture that slides in from beyond the right edge is shown for one message only', () => {
  const { timeline } = setup();
  const steps = timeline([
    pic(1, 'girl', 400, 10),
    c(231, 0, [11, 'badge', 0, 0, 800, 350, 100, 100, 255, 0]), c(232, 0, [11, 0, 0, 0, 580, 350, 100, 100, 255, 0, 10, false]),
    ...say(['One']), ...say(['Two']), ...say(['Three']), c(0, 0),
  ]);
  assert.deepEqual(steps.map(s => Object.keys(s.pics)), [['1', '11'], ['1'], ['1']]);
});

test('a picture moved in from the left, shown inside the screen or only settling in place stays', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(231, 0, [2, 'a', 0, 0, -300, 0, 100, 100, 255, 0]), c(232, 0, [2, 0, 0, 0, 0, 0, 100, 100, 255, 0, 10, false]),
    c(231, 0, [3, 'b', 0, 0, 700, 0, 100, 100, 255, 0]), c(232, 0, [3, 0, 0, 0, 500, 0, 100, 100, 255, 0, 10, false]),
    c(231, 0, [4, 'panel', 0, 0, 800, 0, 100, 100, 255, 0]), c(232, 0, [4, 0, 0, 0, 770, 0, 100, 100, 255, 0, 30, false]),
    ...say(['One']), ...say(['Two']), c(0, 0),
  ]);
  assert.deepEqual(steps.map(s => Object.keys(s.pics)), [['2', '3', '4'], ['2', '3', '4']]);
});

test('choices come without their rules, which come as hints', () => {
  const { timeline } = setup();
  const [step] = timeline([c(102, 0, [['A', 'en(s[1])B'], -1, -1, 1, 1]), c(402, 0, [0, 'A']), c(402, 0, [1, 'B']), c(404, 0)]);
  assert.deepEqual(step.choices.items, ['A', 'B']);
  assert.deepEqual(step.choices.hints, [[], ['enabled if switch #1 is ON']]);
});

test('setName in a script changes the name the dialogue shows', () => {
  const { run, timeline } = setup();
  run(`S.actors = ['', 'Harold', 'Generic Name']; S.actorDb = S.actors.slice(); S.actorStart = [null, { name: 'Harold', classId: 1, equips: [] }, { name: 'Generic Name', classId: 1, equips: [] }]`);
  const steps = timeline([
    c(355, 0, ['var n = $dataActors[1].name']), c(655, 0, ['$gameActors.actor(2).setName("Guard")']),
    ...say(['\\N[2] sees \\N[1].']),
    c(355, 0, ['$gameActors.actor(2).setName($dataActors[1].name);']),
    ...say(['\\N[2] again.']),
  ]);
  assert.deepEqual(lines(steps), ['Guard sees Harold.', 'Harold again.']);
});

test('start-up common events give placeholder actors their default name from Actors.json', () => {
  const { run } = setup();
  run(`S.actorDb = ['', 'Hero', 'For Name Change', 'Mage']`);
  const names = plain(run('sceneDefaultNames')([
    null,
    { id: 2, list: [c(355, 0, ['var a = $dataActors[1].name']), c(655, 0, ['$gameActors.actor(2).setName(a)']), c(655, 0, ['$gameActors.actor(9).setName("Guard")'])] },
    { id: 3, list: [c(355, 0, ['$gameActors.actor(2).setName($dataActors[3].name)'])] },
  ], run('S.actorDb')));
  assert.deepEqual(names, { 2: 'Hero' });
});

test('a speaker header padded with spaces and a sentence end followed by a space keep their line break', () => {
  const { timeline } = setup();
  const steps = timeline([
    ...say(['【Name】                    ', 'First line', 'wrapped by a tool and ', 'joined', 'Done. ', 'Next']),
  ]);
  assert.deepEqual(steps.map(s => s.msg.name), ['Name']);
  assert.deepEqual(lines(steps), ['First line\nwrapped by a tool and joined\nDone. \nNext']);
});

test('a scene that only shows the upper stand-up layers gets the body from the game\'s dress event, with the starting values', () => {
  const { run, timeline } = setup();
  const at = (indent, cmd) => ({ ...cmd, indent });
  const dress = [
    c(111, 0, [1, 22, 0, 0, 0]), at(1, pic(1, 'dress_nude')), c(0, 1), c(411, 0),
    c(111, 1, [1, 22, 0, 1, 0]), at(2, pic(1, 'dress_princess')), c(0, 2), c(411, 1),
    c(111, 2, [1, 22, 0, 2, 0]), at(3, pic(1, 'dress_school')), c(0, 3), c(412, 2), c(412, 1), c(412, 0),
  ];
  run(`S.startMapId = 3; S.commonEvents = [{ id: 7, name: 'x', list: ${JSON.stringify(dress)} }];
       S.maps.set(3, { mapId: 3, mapName: 'start', events: [{ id: 1, pages: [
         { trigger: 0, list: [{ code: 122, indent: 0, parameters: [22, 22, 0, 0, 2] }] },
         { trigger: 4, list: [{ code: 122, indent: 0, parameters: [22, 22, 0, 0, 1] }, { code: 121, indent: 0, parameters: [5, 5, 0] }] }] }] })`);
  const steps = timeline([pic(2, 'face', 860), ...say(['Hello']), c(0, 0)]);
  assert.deepEqual(Object.keys(steps[0].pics).sort(), ['1', '2']);
  assert.equal(steps[0].pics[1].name, 'dress_princess');
  // a scene that shows the layer itself is left alone
  const own = timeline([pic(1, 'bg'), ...say(['Hi']), c(0, 0)]);
  assert.equal(own[0].pics[1].name, 'bg');
});

test('a 【Name】 header becomes the speaker name', () => {
  const { timeline } = setup();
  const steps = timeline([...say(['【King】  ', 'Hello there.']), ...say(['【Queen】Hi.']), ...say(['No header.']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [['King', 'Hello there.'], ['Queen', 'Hi.'], ['', 'No header.']]);
});

test('a message with no text stays a step (a wait for a click) with an empty text', () => {
  const { timeline } = setup();
  const steps = timeline([pic(1, 'map'), ...say(['']), pic(1, 'map2'), ...say(['']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.text, s.msg.name, s.msg.face]), [['', '', ''], ['', '', '']]);
  assert.equal(steps[1].pics[1].name, 'map2');
});

test('Live2D plugin commands mark the steps: the player says those characters are not drawn', () => {
  const { timeline } = setup();
  const steps = timeline([...say(['Before']), c(356, 0, ['Live2d model show FR 1']), ...say(['After']), c(0, 0)]);
  assert.deepEqual(steps.map(s => s.live2d), [false, true]);
});

test('a 【Name】 header after a colour code, and a dress event that a switch would skip', () => {
  const { run, timeline } = setup();
  const done = [c(111, 0, [0, 5, 0]), c(0, 1), c(411, 0), c(231, 1, [1, 'body', 0, 0, 0, 0, 100, 100, 255, 0]), c(231, 1, [1, 'body2', 0, 0, 0, 0, 100, 100, 255, 0]), c(231, 1, [1, 'body3', 0, 0, 0, 0, 100, 100, 255, 0]), c(0, 1), c(412, 0)];
  run(`S.startMapId = 3; S.commonEvents = [{ id: 7, name: 'x', list: ${JSON.stringify(done)} }];
       S.maps.set(3, { mapId: 3, mapName: 's', events: [{ id: 1, pages: [{ trigger: 4, list: [{ code: 121, indent: 0, parameters: [5, 5, 0] }] }] }] })`);
  const steps = timeline([pic(2, 'face'), ...say(['\\C[17]【King】', '\\C[0]Hello.']), c(0, 0)]);
  assert.equal(steps[0].msg.name, 'King');
  assert.equal(steps[0].msg.text, 'Hello.');
  assert.ok(steps[0].pics[1]);
});

test('a "Name:" first line in a message with a face becomes the speaker name', () => {
  const { timeline } = setup();
  const face = ['Face', 3, 0, 2];
  const steps = timeline([
    ...say(['Ann:', 'Hello there.'], 0, face),
    ...say(['Ann:', 'Two lines,', 'here.'], 0, face),
    ...say(['Note:', 'No face, so it stays text.']),
    ...say(['Ready now: go', 'Second.'], 0, face),
    c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [
    ['Ann', 'Hello there.'], ['Ann', 'Two lines,\nhere.'],
    ['', 'Note:\nNo face, so it stays text.'], ['', 'Ready now: go\nSecond.']]);
});

test('alternatives on unknown switches that show the same picture slot do not pile up', () => {
  const { timeline } = setup();
  const alt = (sw, base, extra) => [
    c(111, 0, [0, sw, 0]),
    { ...pic(4, base), indent: 1 },
    ...(extra ? [{ ...extra, indent: 1 }] : []),
    c(0, 1), c(412, 0),
  ];
  const steps = timeline([
    ...alt(61, 'base_a', pic(5, 'skill_a')), ...alt(62, 'base_b', pic(6, 'skill_b')), ...alt(63, 'base_c'),
    ...say(['Fight']), c(0, 0),
  ]);
  const last = steps[steps.length - 1];
  assert.deepEqual(Object.keys(last.pics), ['4']);
  assert.equal(last.pics[4].name, 'base_c');
});

test('branches on unknown switches that show different slots still add up as layers', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(111, 0, [0, 71, 0]), { ...pic(2, 'outfit'), indent: 1 }, c(0, 1), c(412, 0),
    c(111, 0, [0, 72, 0]), { ...pic(3, 'face'), indent: 1 }, c(0, 1), c(412, 0),
    ...say(['Hi']), c(0, 0),
  ]);
  assert.deepEqual(Object.keys(steps[0].pics).sort(), ['2', '3']);
});

test('a name alone on the first line of a message becomes the speaker name', () => {
  const { timeline } = setup();
  const steps = timeline([
    ...say(['Guard', 'Halt.']), ...say(['Guard', 'Who goes there?']), ...say(['Just one line.']),
    ...say(['\\C[23]\\N[1]\\C[0]','It is me.']), ...say(['Not repeated', 'a line.']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [
    ['Guard', 'Halt.'], ['Guard', 'Who goes there?'], ['', 'Just one line.'], ['Harold', 'It is me.'], ['', 'Not repeated\na line.']]);
});

test('a repeated narrative or sound-effect first line stays text, a bracketed role stays a name', () => {
  const { timeline } = setup();
  const steps = timeline([
    ...say(['La \\I[122] la \\I[122] la \\I[122] la \\I[122]', 'The wind blew.']),
    ...say(['La \\I[122] la \\I[122] la \\I[122] la \\I[122]', 'The leaves fell.']),
    ...say(['\\I[122] hum \\I[122] hum \\I[122] hum', 'Again.']),
    ...say(['\\I[122] hum \\I[122] hum \\I[122] hum', 'And again.']),
    ...say(['The wind blew through the trees', 'It was cold.']),
    ...say(['The wind blew through the trees', 'Very cold.']),
    ...say(['A quiet voice', 'Long ago.']),
    ...say(['A quiet voice', 'Very long ago.']),
    ...say(['Guard', 'Halt.']), ...say(['Guard', 'Who goes there?']),
    ...say(['Old Man', 'Hm.']), ...say(['Old Man', 'Eh.']),
    ...say(['\\C[2] [merchant] \\C[0]', 'Coins.']),
    ...say(['\\C[2] [merchant] \\C[0]', 'More coins.']),
    c(0, 0)]);
  assert.deepEqual(steps.map(s => s.msg.name),
    ['', '', '', '', '', '', '', '', 'Guard', 'Guard', 'Old Man', 'Old Man', 'merchant', 'merchant']);
  assert.equal(steps[0].msg.text.includes('The wind blew.'), true);
});

test('picture codes after a name alone on the first line (LL_StandingPictureMV) do not hide the speaker', () => {
  const { timeline } = setup();
  const steps = timeline([
    ...say(['Rin\\F[rin_shy]\\FH[ON]', 'Is this a shop?']),
    ...say(['Rin\\F[rin_cross]', 'I am not small!']),
    ...say(['\\N[1]\\FF[hero]', 'Hello.']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [
    ['Rin', 'Is this a shop?'], ['Rin', 'I am not small!'], ['Harold', 'Hello.']]);
});

test('a name in square brackets alone on the first line becomes the speaker name', () => {
  const { timeline } = setup();
  const steps = timeline([
    ...say(['\\C[2] [Clerk] \\C[0]', 'Sorry, we are closed.']),
    ...say(['[Old Man]', 'Hm.']),
    ...say(['[Item obtained]', 'A key.']),
    ...say(['[Wait...]', 'Nothing.']),
    ...say(['\\C[2][守衛(41)]\\C[0]', 'Halt.']), ...say(['[Guard (old)]', 'Hm.']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [
    ['Clerk', 'Sorry, we are closed.'], ['Old Man', 'Hm.'],
    ['', '[Item obtained]\nA key.'], ['', '[Wait...]\nNothing.'],
    ['守衛(41)', 'Halt.'], ['Guard (old)', 'Hm.']]);
});

test('a name placeholder in square brackets on the first line becomes the speaker name', () => {
  const { run, timeline } = setup();
  run(`S.variables = ['', '', 'Speaker name', 'Other name']; S.actors = ['', 'Harold']`);
  const steps = timeline([
    ...say(['\\C[2][\\V[2]]\\C[0]', 'Line one.', 'Line two.']),
    ...say(['[\\N[1]]', 'Halt.']),
    ...say(['\\C[2] [\\V[2] / \\V[3]] \\C[0]', 'Together.']),
    ...say(['[\\C[2]\\V[2]\\C[0]]', 'Coloured inside.']),
    ...say(['\\C[2][Item obtained]\\C[0]', 'A key.']),
    ...say(['[\\V[2] items]', 'Stays text.']),
    ...say(['[Wait...]', 'Nothing.']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [
    ['Speaker name', 'Line one.\nLine two.'],
    ['Harold', 'Halt.'],
    ['Speaker name / Other name', 'Together.'],
    ['Speaker name', 'Coloured inside.'],
    ['', '[Item obtained]\nA key.'],
    ['', '[Speaker name items]\nStays text.'],
    ['', '[Wait...]\nNothing.']]);
});

test('a "[Name] text" header with a placeholder in the brackets becomes the speaker name', () => {
  const { run, timeline } = setup();
  run(`S.variables = ['', '', 'Speaker name']`);
  const steps = timeline([
    ...say(['[\\V[2]] @tag > Hello there.']),
    ...say(['[\\V[2]] Again.']),
    ...say(['[\\V[2]] Once more.']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [
    ['Speaker name', 'Hello there.'],
    ['Speaker name', 'Again.'],
    ['Speaker name', 'Once more.']]);
});

test('a "[Name] @tag > text" header on the first line becomes the speaker name', () => {
  const { timeline } = setup();
  const steps = timeline([
    ...say(['\\>\\c[14][MIRA] @Mira_en\\c[0]\\< \\>> Look at this. \\< \\>', 'Is it any good? \\<']),
    ...say(['[MIRA] @Mira_en', 'Hm.']),
    ...say(['[Tom] Hello there.']), ...say(['[Tom] Again.']),
    ...say(['[Note] Once only.']),
    ...say(['[Item obtained] > A key.']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [
    ['MIRA', 'Look at this.  \nIs it any good? '], ['MIRA', 'Hm.'],
    ['Tom', 'Hello there.'], ['Tom', 'Again.'],
    ['', '[Note] Once only.'], ['', '[Item obtained] > A key.']]);
});

test('plugin control codes after the "Name:" colon do not stop the speaker being read', () => {
  const { timeline } = setup();
  const face = ['Face', 3, 0, 2];
  const steps = timeline([
    ...say(['Ann:\\m[5]\\z[012]', 'Hello there.', 'Second.'], 0, face),
    ...say(['Ann: \\.\\|', 'Again.'], 0, face),
    ...say(['Ann:\\m[5] but more', 'Stays text.'], 0, face),
    c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [
    ['Ann', 'Hello there.\nSecond.'], ['Ann', 'Again.'],
    ['', 'Ann: but more\nStays text.']]);
});

test('a "Name:" first line without a face is the speaker when the name says so or opens two messages', () => {
  const { timeline } = setup();
  const steps = timeline([
    ...say(['\\C[8]\\N[1]:\\C[0]', 'Coloured actor.']), ...say(['\\N[1]\'s Cousin: ', 'An actor in the name.']),
    ...say(['\\C[5]Oracle:\\C[0]', 'A colour of her own.']), ...say(['Harold:', 'An actor\'s name.']),
    ...say(['Guard:', 'Halt.']), ...say(['Guard:', 'Who goes there?']),
    ...say(['Note:', 'A heading stays text.']), ...say(['Guard:']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.name, s.msg.text]), [
    ['Harold', 'Coloured actor.'], ['Harold\'s Cousin', 'An actor in the name.'],
    ['Oracle', 'A colour of her own.'], ['Harold', 'An actor\'s name.'],
    ['Guard', 'Halt.'], ['Guard', 'Who goes there?'],
    ['', 'Note:\nA heading stays text.'], ['', 'Guard:']]);
});

test('in a game whose common events name speakers as "Name:", a name seen once is one too', () => {
  const { run, timeline } = setup();
  const habit = [];
  for (let i = 0; i < 20; i++) habit.push(...say(['\\N[1]:', 'Line.']));
  habit.push(...say(['Baker:', 'Bread.']), ...say(['Baker:', 'More bread.']), ...say(['a pair:', 'Seen twice.']), ...say(['a pair:', 'Again.']));
  run(`S.commonEvents = [{ id: 1, name: 'talk', list: ${JSON.stringify(habit)} }]`);
  const steps = timeline([
    ...say(['Old Sailor:', 'Ahoy.']), ...say(['Baker:', 'Fresh.']), ...say(['???:', 'Who?']),
    ...say(['You have one thing:', 'Text.']), c(0, 0)]);
  assert.deepEqual(steps.map(s => s.msg.name), ['Old Sailor', 'Baker', '???', '']);
});

test('a message with lines a tool wrapped is marked: the window wraps it instead of shrinking it', () => {
  const { timeline } = setup();
  const steps = timeline([
    ...say(['A long line cut by a tool ', 'and its end.']), ...say(['Two lines', 'of the author.']),
    ...say(['\\C[8]\\N[1]:\\C[0] ', 'One line under a name.']), c(0, 0)]);
  assert.deepEqual(steps.map(s => [s.msg.flow, s.msg.name, s.msg.text]), [
    [true, '', 'A long line cut by a tool and its end.'], [false, '', 'Two lines\nof the author.'],
    [false, 'Harold', 'One line under a name.']]);
});

test('sceneFitChunks cuts a text that does not fit into chunks that do, at word boundaries', () => {
  const { run } = setup();
  const fn = run('sceneFitChunks'), chunks = (t, f) => plain(fn(t, f));
  const fits12 = t => t.length <= 12;
  const out = chunks('alpha beta gamma delta epsilon', fits12);
  assert.deepEqual(out, ['alpha beta', 'gamma delta', 'epsilon']);
  assert.ok(out.every(c => c.length <= 12));
  assert.deepEqual(chunks('short', fits12), ['short']);
  assert.deepEqual(chunks('', fits12), ['']);
  // a word wider than the window stays whole, and the loop ends
  assert.deepEqual(chunks('tiny enormousword tiny', fits12), ['tiny', 'enormousword', 'tiny']);
  // lines break where the window is full and no blank space starts or ends a chunk
  assert.deepEqual(chunks('one\ntwo\nthree\nfour', t => t.split('\n').length <= 2), ['one\ntwo', 'three\nfour']);
  // CJK has no spaces: every character is a boundary
  assert.deepEqual(chunks('日本語のメッセージ', t => t.length <= 4), ['日本語の', 'メッセー', 'ジ']);
});
