import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

// plugins.js as the editor writes it: parameters are strings, lists hold strings of JSON.
const js = o => JSON.stringify(o);
const plugins = 'var $plugins = ' + JSON.stringify([
  { name: 'TRP_SkitConfig', status: true, parameters: {
    SkitActorSettings: js([js({ name: 'Ann', fileName: 'ann', displayOffsetY: '400' }), js({ name: 'Bob', fileName: 'bob', displayOffsetY: '300' })]),
    useDefaultExpression: 'true', defaultPositionX: '中', bustsScale: '100',
    xPosition: js([js({ name: '中', position: '5.0' }), js({ name: '右', position: '8.0' }), js({ name: '左', position: '2.0' })]),
  } },
  { name: 'TRP_Skit', status: true, parameters: {} },
  { name: 'TRP_SkitExCostume', status: true, parameters: {
    types: js([js({ name: 'top', priority: '11', costumes: js(['shirt', 'bare']) }), js({ name: 'ink', priority: '13', costumes: js(['tattoo']) })]),
    actorSetting: js([js({ fileName: 'ann', actorId: '2', defaultCostumes: js(['bare']), invalidPose: '[]' })]),
  } },
]) + ';';

function setup() {
  const run = load(['constants.js', 'scenes.js', 'skit.js', 'scene-script.js']);
  run(`var S = { actors: [], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  run('globalThis').__t = plugins;
  run('S.skit = skitConfig(__t)');
  return run;
}
const cmd = text => c(356, 0, [text]);
const say = t => [c(101, 0, ['', 0, 0, 2]), c(401, 0, [t])];
const names = step => Object.entries(step.pics).filter(([k]) => +k >= 20000).map(([, p]) => p.name);

test('plugin settings are read through their nested JSON strings; a missing plugin gives null', () => {
  const run = setup();
  const cfg = plain(run('S.skit'));
  assert.deepEqual(cfg.x, { 中: 5, 右: 8, 左: 2 });
  assert.equal(cfg.files.ann.offsetY, 400);
  assert.deepEqual(cfg.defaults.ann, ['bare']);
  assert.equal(cfg.typeOf.shirt, 'top');
  run('globalThis').__off = plugins.replace('"TRP_Skit","status":true', '"TRP_Skit","status":false');
  assert.equal(run('skitConfig(__off)'), null);
});

test('slide in shows the pose, default expression and default costume; the expression command swaps the face', () => {
  const run = setup();
  const steps = plain(run('sceneTimeline')([
    cmd('スキット スライドイン Ann t 右'), ...say('One'),
    cmd('スキット 表情 Ann t 8'), ...say('Two'), c(0, 0),
  ], () => null));
  assert.deepEqual(names(steps[0]), ['busts/ann/normal', 'busts/ann/normal_default', 'busts/ann/costume_bare_normal']);
  assert.deepEqual(names(steps[1]), ['busts/ann/normal', 'busts/ann/normal_8', 'busts/ann/costume_bare_normal']);
  const p = Object.values(steps[0].pics)[0];
  assert.equal(p.x, 0.8);
  assert.equal(p.y, 400);
  assert.equal(p.origin, 2);
});

test('costume on / off keeps one costume per type, in the plugin\'s order of layers', () => {
  const run = setup();
  const steps = plain(run('sceneTimeline')([
    cmd('スキット 表示 Ann t 左'),
    cmd('スキット 衣装 オン Ann shirt'), cmd('スキット 衣装 オン Ann tattoo'), ...say('One'),
    cmd('スキット 衣装 オフ Ann top'), ...say('Two'), c(0, 0),
  ], () => null));
  assert.deepEqual(names(steps[0]).slice(2), ['busts/ann/costume_shirt_normal', 'busts/ann/costume_tattoo_normal']);
  assert.deepEqual(names(steps[1]).slice(2), ['busts/ann/costume_tattoo_normal']);
});

test('hide and end take portraits off; several actors keep the order they came on', () => {
  const run = setup();
  const steps = plain(run('sceneTimeline')([
    cmd('skit show Ann t left'), cmd('skit show Bob t right'), ...say('One'),
    cmd('skit hide Ann'), ...say('Two'), cmd('スキット 終了'), ...say('Three'), c(0, 0),
  ], () => null));
  const poses = step => names(step).filter(n => n.endsWith('/normal'));
  assert.deepEqual(poses(steps[0]), ['busts/ann/normal', 'busts/bob/normal']);
  assert.deepEqual(poses(steps[1]), ['busts/bob/normal']);
  assert.deepEqual(names(steps[2]), []);
});

test('without the plugin settings a skit command is just a plugin command', () => {
  const run = load(['constants.js', 'scenes.js', 'skit.js', 'scene-script.js']);
  run(`var S = { actors: [], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  const steps = plain(run('sceneTimeline')([cmd('スキット 表示 Ann t 右'), ...say('One'), c(0, 0)], () => null));
  assert.deepEqual(names(steps[0]), []);
});

test('a skit portrait counts as a picture when looking for scenes', () => {
  const run = setup();
  const list = [cmd('スキット スライドイン Ann t 右'), cmd('スキット 表示 Bob t 左'), ...say('a'), ...say('b'), ...say('c'), c(0, 0)];
  assert.equal(run('isSceneList')(JSON.parse(JSON.stringify(list))), true);
});

test('equipment notes <costume:name> dress the actor; a Change Equipment in the scene changes it', () => {
  const run = setup();
  run('S.actorStart = [null, null, { name: "Ann", classId: 1, equips: [0, 7, 0] }]');
  run('globalThis').__armors = JSON.stringify([null, { id: 7, note: 'x <costume:shirt>' }, { id: 8, note: '<costume: tattoo >' }]);
  run('skitEquipLoad(S.skit, "a", __armors)');
  const steps = plain(run('sceneTimeline')([
    cmd('スキット 表示 Ann t 左'), ...say('One'),
    c(319, 0, [2, 2, 8]), cmd('スキット 表示 Ann t 左'), ...say('Two'), c(0, 0),
  ], () => null));
  assert.deepEqual(names(steps[0]).slice(2), ['busts/ann/costume_shirt_normal']);
  assert.deepEqual(names(steps[1]).slice(2), ['busts/ann/costume_bare_normal', 'busts/ann/costume_tattoo_normal']);   // the shirt is replaced: the default bare costume is back
});

test('names such as __proto__ or constructor in commands and settings never reach Object.prototype', () => {
  const run = setup();
  const keys = ['show', 'pos', 'pose', 'exp', 'name', 'priority', 'costumes', 'offsetY'];
  const clean = () => keys.filter(k => run(`k => k in ({})`)(k));
  const steps = plain(run('sceneTimeline')([
    cmd('skit show __proto__ x 3'), cmd('skit pose __proto__ x evil e'), cmd('skit costume on __proto__ shirt'),
    cmd('skit show constructor x 3'), cmd('skit exp toString x 8'), cmd('skit costume on hasOwnProperty shirt'),
    cmd('スキット 表示 Ann t constructor'), ...say('One'), c(0, 0),
  ], () => null));
  assert.deepEqual(clean(), []);
  assert.deepEqual(names(steps[0]), ['busts/ann/normal', 'busts/ann/normal_default', 'busts/ann/costume_bare_normal']);

  // The same names in the plugin settings are skipped, not stored.
  const js = o => JSON.stringify(o);
  run('globalThis').__bad = 'var $plugins = ' + JSON.stringify([
    { name: 'TRP_SkitConfig', status: true, parameters: {
      SkitActorSettings: js([js({ name: '__proto__', fileName: '__proto__' }), js({ name: 'constructor', fileName: 'ann' })]),
      xPosition: js([js({ name: '__proto__', position: '1' })]),
    } },
    { name: 'TRP_Skit', status: true, parameters: {} },
    { name: 'TRP_SkitExCostume', status: true, parameters: {
      types: js([js({ name: '__proto__', costumes: js(['__proto__']) })]),
      actorSetting: js([js({ fileName: '__proto__', defaultCostumes: '[]' })]),
    } },
    { name: 'LL_StandingPictureMV', status: true, parameters: { sPictures: js([js({ id: '__proto__', imageName: 'x' })]) } },
  ]) + ';';
  const proto = run(`(() => { const c = skitConfig(__bad);
    return [c.files, c.names, c.x, c.types, c.typeOf, c.defaults].every(t => Object.getPrototypeOf(t) === Object.prototype); })()`);
  assert.equal(proto, true);
  assert.equal(run('llConfig(__bad)'), null);
  assert.equal(run(`(() => { const s = llState(); llApply(s, '\\\\F[__proto__]'); return llPictures({ pics: {} }, s).length; })()`), 0);
  assert.deepEqual(clean(), []);
});
