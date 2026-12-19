import assert from 'node:assert/strict';
import { test } from 'node:test';
import { c, load, plain } from './helpers.mjs';

const get = load(['constants.js', 'parser.js', 'state.js']);
const { parseEventPage, parseMapJson, parseCommonEvents, describeCondition, resolveTextCodes, choiceParts, S, VISIBLE_CODES } =
  get('({ parseEventPage, parseMapJson, parseCommonEvents, describeCondition, resolveTextCodes, choiceParts, S, VISIBLE_CODES })');

const parse = list => plain(parseEventPage(list, 'p'));
const edge = (edges, source, target) => edges.find(e => e.source === source && e.target === target);

function reset() {
  S.actors = ['', 'Harold'];
  S.variables = ['', 'Gold Count'];
  S.switches = ['', 'Met King', 'Door Open'];
}

test('an empty list gives an empty graph', () => {
  assert.deepEqual(parse([]), { nodes: [], edges: [] });
  assert.deepEqual(parse([c(0, 0)]), { nodes: [], edges: [] });
});

test('Show Text collects its 401 lines into one dialogue node (MZ speaker in parameters[4])', () => {
  const list = [
    c(101, 0, ['Actor1', 0, 0, 2, 'Harold']),
    c(401, 0, ['Hello.']),
    c(401, 0, ['How are you?']),
    c(0, 0),
  ];
  const { nodes, edges } = parse(list);
  assert.equal(nodes.length, 1);
  assert.deepEqual(nodes[0], {
    id: 'p_0', type: 'dialogue', speaker: 'Harold', faceFile: 'Actor1',
    lines: ['Hello.', 'How are you?'], listStart: 0, listEnd: 3,
  });
  assert.deepEqual(edges, []);
});

test('MV Show Text has no inline speaker', () => {
  const { nodes } = parse([c(101, 0, ['', 0, 0, 2]), c(401, 0, ['Hi'])]);
  assert.equal(nodes[0].speaker, '');
  assert.equal(nodes[0].faceFile, '');
});

test('consecutive nodes are chained in order; unknown commands are skipped', () => {
  const { nodes, edges } = parse([
    c(101, 0, ['']), c(401, 0, ['A']),
    c(230, 0, [60]),                     // Wait: not drawn
    c(101, 0, ['']), c(401, 0, ['B']),
  ]);
  assert.deepEqual(nodes.map(n => n.lines[0]), ['A', 'B']);
  assert.deepEqual(edges, [{ source: 'p_0', target: 'p_1' }]);
});

test('Show Choices: one edge per branch labelled with the choice text, empty choices dropped', () => {
  const list = [
    c(102, 0, [['Yes', '', 'No'], 1]),
    c(402, 0, [0, 'Yes']),
    c(101, 1, ['']), c(401, 1, ['Great']),
    c(0, 1),
    c(402, 0, [2, 'No']),
    c(101, 1, ['']), c(401, 1, ['Too bad']),
    c(0, 1),
    c(404, 0),
    c(101, 0, ['']), c(401, 0, ['After']),
  ];
  const { nodes, edges } = parse(list);
  assert.deepEqual(nodes[0].choices, ['Yes', 'No']);
  assert.equal(nodes[0].type, 'choice');
  const [yes, no, after] = nodes.slice(1);
  assert.deepEqual([yes.lines, no.lines, after.lines], [['Great'], ['Too bad'], ['After']]);
  assert.equal(edge(edges, 'p_0', yes.id).label, 'Yes');
  // Index 2 of the original list, not of the list without the blank entry.
  assert.equal(edge(edges, 'p_0', no.id).label, 'No');
  // The branches meet again after "End": each branch end leads to the next node.
  assert.ok(edge(edges, yes.id, after.id));
  assert.ok(edge(edges, no.id, after.id));
  assert.equal(edges.filter(e => e.target === after.id).length, 2);
});

test('an empty choice branch leads straight to the node after End, labelled with the choice', () => {
  const { nodes, edges } = parse([
    c(102, 0, [['Talk', 'Leave'], 1]),
    c(402, 0, [0, 'Talk']), c(101, 1, ['']), c(401, 1, ['Hi']), c(0, 1),
    c(402, 0, [1, 'Leave']), c(0, 1),
    c(404, 0),
    c(101, 0, ['']), c(401, 0, ['Bye']),
  ]);
  const [choice, hi, bye] = nodes;
  assert.ok(edge(edges, hi.id, bye.id));
  assert.equal(edge(edges, choice.id, bye.id).label, 'Leave');
});

test('after a Conditional Branch the flow goes on from both answers', () => {
  reset();
  const withElse = parse([
    c(111, 0, [0, 1, 0]), c(101, 1, ['']), c(401, 1, ['yes']), c(0, 1),
    c(411, 0), c(101, 1, ['']), c(401, 1, ['no']), c(0, 1),
    c(412, 0),
    c(101, 0, ['']), c(401, 0, ['next']),
  ]);
  const [, yes, no, next] = withElse.nodes;
  assert.ok(edge(withElse.edges, yes.id, next.id));
  assert.ok(edge(withElse.edges, no.id, next.id));

  // No Else: when the condition is false the flow goes straight on.
  const noElse = parse([
    c(111, 0, [0, 1, 0]), c(101, 1, ['']), c(401, 1, ['yes']), c(0, 1),
    c(412, 0),
    c(101, 0, ['']), c(401, 0, ['next']),
  ]);
  const [cond, y, n] = noElse.nodes;
  assert.ok(edge(noElse.edges, y.id, n.id));
  assert.equal(edge(noElse.edges, cond.id, n.id).label, 'Else');
});

test('a branch whose choice text is missing falls back to the When text, then to its number', () => {
  const { edges } = parse([
    c(102, 0, [['', ''], 1]),
    c(402, 0, [0, 'From When']), c(118, 1, ['a']), c(0, 1),
    c(402, 0, [1]), c(118, 1, ['b']), c(0, 1),
    c(404, 0),
  ]);
  assert.deepEqual(edges.map(e => e.label), ['From When', 'Choice 2']);
});

test('a choice branch with no commands adds no edge', () => {
  const { nodes, edges } = parse([
    c(102, 0, [['A', 'B'], 1]),
    c(402, 0, [0, 'A']), c(0, 1),
    c(402, 0, [1, 'B']), c(101, 1, ['']), c(401, 1, ['b']), c(0, 1),
    c(404, 0),
  ]);
  assert.equal(nodes.length, 2);
  assert.deepEqual(edges.map(e => e.label), ['B']);
});

test('Conditional Branch: True and Else edges, switch name in the label', () => {
  reset();
  const list = [
    c(111, 0, [0, 1, 0]),
    c(101, 1, ['']), c(401, 1, ['Welcome back']),
    c(0, 1),
    c(411, 0),
    c(101, 1, ['']), c(401, 1, ['Who are you?']),
    c(0, 1),
    c(412, 0),
  ];
  const { nodes, edges } = parse(list);
  assert.equal(nodes[0].type, 'condition');
  assert.equal(nodes[0].label, 'If [Switch: Met King] is ON');
  assert.deepEqual(nodes[0].params, [0, 1, 0]);
  assert.equal(edge(edges, 'p_0', nodes[1].id).label, 'True');
  assert.equal(edge(edges, 'p_0', nodes[2].id).label, 'Else');
});

test('Conditional Branch without Else only has a True edge', () => {
  reset();
  const { edges } = parse([
    c(111, 0, [0, 2, 0]), c(101, 1, ['']), c(401, 1, ['open']), c(0, 1), c(412, 0),
  ]);
  assert.deepEqual(edges.map(e => e.label), ['True']);
});

test('nested branches recurse one indent deeper', () => {
  reset();
  const list = [
    c(111, 0, [0, 1, 0]),
    c(102, 1, [['Left', 'Right'], 1]),
    c(402, 1, [0, 'Left']), c(101, 2, ['']), c(401, 2, ['L']), c(0, 2),
    c(402, 1, [1, 'Right']), c(101, 2, ['']), c(401, 2, ['R']), c(0, 2),
    c(404, 1),
    c(0, 1),
    c(412, 0),
  ];
  const { nodes, edges } = parse(list);
  assert.deepEqual(nodes.map(n => n.type), ['condition', 'choice', 'dialogue', 'dialogue']);
  assert.equal(edge(edges, 'p_0', 'p_1').label, 'True');
  assert.equal(edge(edges, 'p_1', 'p_2').label, 'Left');
  assert.equal(edge(edges, 'p_1', 'p_3').label, 'Right');
});

test('jumps resolve to their label as dashed back-edges, even when the label comes later', () => {
  const { nodes, edges } = parse([
    c(119, 0, ['end']),
    c(118, 0, ['start']),
    c(101, 0, ['']), c(401, 0, ['loop']),
    c(119, 0, ['start']),
    c(118, 0, ['end']),
  ]);
  assert.deepEqual(nodes.map(n => n.type), ['jump', 'label', 'dialogue', 'jump', 'label']);
  const jumps = edges.filter(e => e.isJump);
  assert.deepEqual(jumps, [
    { source: 'p_0', target: 'p_4', label: '↩ jump', isJump: true },
    { source: 'p_3', target: 'p_1', label: '↩ jump', isJump: true },
  ]);
});

test('a jump to a missing label stays as a node without a back-edge', () => {
  const { nodes, edges } = parse([c(119, 0, ['nowhere'])]);
  assert.deepEqual(nodes, [{ id: 'p_0', type: 'jump', target: 'nowhere', at: 0 }]);
  assert.deepEqual(edges, []);
});

test('node ids are namespaced by the prefix and stable across runs', () => {
  const list = [c(118, 0, ['a']), c(118, 0, ['b'])];
  assert.deepEqual(plain(parseEventPage(list, 'm1_e2_p0')).nodes.map(n => n.id), ['m1_e2_p0_0', 'm1_e2_p0_1']);
  assert.deepEqual(plain(parseEventPage(list, 'x')), plain(parseEventPage(list, 'x')));
});

test('the parser never mutates the command list', () => {
  const list = [c(111, 0, [0, 1, 0]), c(101, 1, ['']), c(401, 1, ['x']), c(411, 0), c(412, 0), c(119, 0, ['z'])];
  const before = JSON.stringify(list);
  parseEventPage(list, 'p');
  assert.equal(JSON.stringify(list), before);
});

test('describeCondition names switches, variables and actors, falls back to ids', () => {
  reset();
  assert.equal(describeCondition([0, 2, 0]), 'If [Switch: Door Open] is ON');
  assert.equal(describeCondition([0, 99, 1]), 'If [Switch #99] is OFF');
  assert.equal(describeCondition([4, 1, 0]), 'If [Actor: Harold] is in the party');
  assert.equal(describeCondition([2, 'A', 0]), 'If [Self Switch A] is ON');
  assert.equal(describeCondition([12, 'true']), 'If [Script] true');
  assert.equal(describeCondition([42]), 'If [Cond]');
  assert.equal(describeCondition([]), 'Condition');
  assert.equal(describeCondition(undefined), 'Condition');
});

test('describeCondition shows the comparison of a variable, gold and the timer', () => {
  reset();
  assert.equal(describeCondition([1, 1, 0, 5, 0]), 'If [Variable #1: Gold Count] = 5');
  assert.equal(describeCondition([1, 1, 0, 10, 1]), 'If [Variable #1: Gold Count] ≥ 10');
  assert.equal(describeCondition([1, 1, 0, 3, 4]), 'If [Variable #1: Gold Count] < 3');
  assert.equal(describeCondition([1, 1, 0, 0, 5]), 'If [Variable #1: Gold Count] ≠ 0');
  assert.equal(describeCondition([1, 1, 1, 7, 3]), 'If [Variable #1: Gold Count] > [Variable #7]');
  assert.equal(describeCondition([7, 100, 0]), 'If [Gold] ≥ 100');
  assert.equal(describeCondition([7, 50, 2]), 'If [Gold] < 50');
  assert.equal(describeCondition([3, 90, 1]), 'If [Timer] ≤ 1:30');
});

test('describeCondition names database entries with their ids', () => {
  reset();
  S.db = { items: [, 'Potion'], weapons: [, 'Sword'], armors: [, , 'Shield'], skills: [, , , 'Fire'],
    states: [, , , , 'Poison'], classes: [, , 'Knight'] };
  assert.equal(describeCondition([8, 1]), 'If has [Item #1: Potion]');
  assert.equal(describeCondition([8, 9]), 'If has [Item #9]');
  assert.equal(describeCondition([8, 1, 1]), 'If does not have [Item #1: Potion]');   // RM2k (lcf.js)
  assert.equal(describeCondition([9, 1, true]), 'If has [Weapon #1: Sword] (equipped counts)');
  assert.equal(describeCondition([10, 2, false]), 'If has [Armor #2: Shield]');
  assert.equal(describeCondition([4, 1, 2, 2]), 'If [Actor: Harold] is [Class #2: Knight]');
  assert.equal(describeCondition([4, 1, 3, 3]), 'If [Actor: Harold] knows [Skill #3: Fire]');
  assert.equal(describeCondition([4, 1, 4, 1]), 'If [Actor: Harold] has [Weapon #1: Sword] equipped');
  assert.equal(describeCondition([4, 1, 6, 4]), 'If [Actor: Harold] is [State #4: Poison]');
  assert.equal(describeCondition([4, 1, 1, 'Hal']), 'If [Actor: Harold] is named "Hal"');
  assert.equal(describeCondition([5, 0, 1, 4]), 'If [Enemy #1] is [State #4: Poison]');
  assert.equal(describeCondition([6, -1, 8]), 'If [Player] faces up');
  assert.equal(describeCondition([11, 'ok']), 'If [Button: OK] is pressed');
  assert.equal(describeCondition([13, 2]), 'If [Vehicle: Airship] is driven');
  S.db = null;
  assert.equal(describeCondition([8, 1]), 'If has [Item #1]');
});

test('dbNames reads names by id from a database file', () => {
  const { dbNames } = get('({ dbNames })');
  assert.deepEqual(plain(dbNames('\uFEFF[null,{"id":1,"name":"Potion"},{"id":2,"name":""}]')), [null, 'Potion']);
  assert.deepEqual(plain(dbNames('not json')), []);
});

test('resolveTextCodes expands \\N[n] and \\V[n], keeps unknown codes', () => {
  reset();
  assert.equal(resolveTextCodes('\\N[1] has \\V[1] gold'), 'Harold has Gold Count(1) gold');
  assert.equal(resolveTextCodes('\\n[1]/\\v[1]'), 'Harold/Gold Count(1)');
  assert.equal(resolveTextCodes('\\N[7] \\V[7]'), '\\N[7] \\V[7]');
  assert.equal(resolveTextCodes(''), '');
  assert.equal(resolveTextCodes(undefined), '');
});

test('a name-input placeholder variable shows the actor default name or Player, normal variables stay', () => {
  reset();
  S.variables = ['', 'Gold Count', '〇〇名前代入枠', '〇〇名前枠', '〇〇名前入力用', 'Name Input', 'プレイヤー名', '名前', '〇〇ネーム枠'];
  S.actors = ['', 'Harold', 'Aoi', 'Mio'];
  S.actorStart = [null, { name: 'Harold', classId: 1, equips: [] }, { name: 'Aoi', classId: 1, equips: [] }, { name: 'Mio', classId: 1, equips: [] }];
  S.maps = new Map([[3, { mapId: 3, mapName: 'start', events: [{ id: 1, pages: [{ list: [
    c(303, 0, [2, 7]), c(122, 0, [2, 2, 0, 4, '$game_actors[2].name']),
    c(122, 0, [3, 3, 0, 4, '$gameActors.actor(2).name()']),
    c(122, 0, [8, 8, 0, 4, '$game_actors[2].name']), c(122, 0, [8, 8, 0, 4, '$game_actors[3].name']),
  ] }] }] }]]);
  assert.equal(resolveTextCodes('\\V[2] and \\V[3] and \\V[4]'), 'Aoi(2) and Aoi(3) and Player(4)');
  assert.equal(resolveTextCodes('\\V[5]'), 'Player(5)');
  assert.equal(resolveTextCodes('\\V[1] \\V[6] \\V[7]'), 'Gold Count(1) プレイヤー名(6) 名前(7)');
  assert.equal(resolveTextCodes('\\V[8]'), 'Player(8)');
  assert.equal(describeCondition([1, 2, 0, 5, 0]), 'If [Variable #2: Aoi] = 5');
  assert.equal(describeCondition([1, 4, 1, 2, 0]), 'If [Variable #4: Player] = [Variable #2: Aoi]');
  assert.deepEqual(plain(choiceParts('if(v[2]===1)Hi')), { text: 'Hi', hints: ['shown if Aoi = 1'] });
  S.save = { variables: { 2: 'Saved Name' } };
  assert.equal(resolveTextCodes('\\V[2] \\V[3]'), 'Saved Name(2) Aoi(3)');
  S.save = null;
  S.maps = new Map();
  assert.equal(resolveTextCodes('\\V[2]'), 'Player(2)');
  S.maps = undefined;
  assert.equal(resolveTextCodes('\\V[2]'), 'Player(2)');
  S.maps = new Map();
  S.actorStart = [];
  S.actorDb = [];
  S.actors = ['', 'Harold'];
  S.variables = ['', 'Gold Count'];
});

test('parseMapJson keeps events and pages, names from MapInfos or a Map### fallback', () => {
  const json = {
    events: [
      null,
      { id: 1, name: 'King', x: 3, y: 4, pages: [{ list: [c(0, 0)] }, {}] },
      { id: 2, name: '', x: 0, y: 0 },
    ],
  };
  const m = plain(parseMapJson(json, 5, { 5: { name: 'Castle' } }));
  assert.equal(m.mapName, 'Castle');
  assert.equal(m.mapId, 5);
  assert.deepEqual(m.events.map(e => e.name), ['King', 'EV2']);
  assert.deepEqual(m.events[0].pages, [{ pageIndex: 0, list: [c(0, 0)] }, { pageIndex: 1, list: [] }]);
  assert.deepEqual(m.events[1].pages, []);
  assert.equal(parseMapJson({}, 7, {}).mapName, 'Map007');
  assert.equal(parseMapJson({ events: [] }, 12, null).mapName, 'Map012');
});

test('parseCommonEvents drops empty slots and names unnamed events', () => {
  const out = plain(parseCommonEvents([null, { id: 1, name: 'Heal', list: [c(0, 0)] }, { id: 2, name: '' }, { name: 'no id' }]));
  assert.deepEqual(out, [
    { id: 1, name: 'Heal', list: [c(0, 0)] },
    { id: 2, name: 'Common Event 2', list: [] },
  ]);
  assert.deepEqual(plain(parseCommonEvents(null)), []);
});

test('VISIBLE_CODES lists exactly the commands the parser draws', () => {
  assert.deepEqual([...VISIBLE_CODES].sort((a, b) => a - b), [101, 102, 111, 118, 119]);
});

test('layoutPlan: big pages defer the layout, huge ones also use the cheaper ranking', () => {
  const get = load(['constants.js']);
  const plan = get('layoutPlan');
  assert.deepEqual(plain(plan(10)),   { defer: false, ranker: 'network-simplex' });
  assert.deepEqual(plain(plan(119)),  { defer: false, ranker: 'network-simplex' });
  assert.deepEqual(plain(plan(120)),  { defer: true,  ranker: 'network-simplex' });
  assert.deepEqual(plain(plan(399)),  { defer: true,  ranker: 'network-simplex' });
  assert.deepEqual(plain(plan(400)),  { defer: true,  ranker: 'longest-path' });
});

test('graphZoom: desktop fits up to life size, phones never go under a readable zoom', () => {
  const zoom = load(['constants.js'])('graphZoom');
  assert.equal(zoom(0.3, false), 0.3);      // a big page on a desktop shrinks to fit
  assert.equal(zoom(3, false), 1.2);        // a small one is not blown up
  assert.equal(zoom(0.3, true), 1);         // phone: 13px node text stays readable, the page scrolls
  assert.equal(zoom(0.9, true), 1);
  assert.equal(zoom(1.1, true), 1.1);
  assert.equal(zoom(3, true), 1.2);
});

test('resolveTextCodes turns <br> into a line break and drops other HTML-like tags', () => {
  reset();
  assert.equal(resolveTextCodes('Hello<br>there<BR/>you'), 'Hello\nthere\nyou');
  assert.equal(resolveTextCodes('<b>Bold</b> and <font color="red">red</font>'), 'Bold and red');
  assert.equal(resolveTextCodes('<WordWrap>Long line'), 'Long line');
  assert.equal(resolveTextCodes('I <3 you, 1 < 2 &amp; a&nbsp;b'), 'I <3 you, 1 < 2 & a b');
  assert.equal(resolveTextCodes('\\n<Harold>Hi'), '\\n<Harold>Hi');
});

test('a choice rule (MPP_ChoiceEX if( / en() ) is split from its text and written in words', () => {
  reset();
  const choiceParts = get('choiceParts');
  assert.deepEqual(plain(choiceParts('en(v[1] >= 70)Go')), { text: 'Go', hints: ['enabled if Gold Count ≥ 70'] });
  assert.deepEqual(plain(choiceParts('if(!s[2]) Wait')), { text: 'Wait', hints: ['shown if Door Open is OFF'] });
  assert.deepEqual(plain(choiceParts('if(s[1]&&v[9]<3)Hi')), { text: 'Hi', hints: ['shown if Met King and variable #9 < 3'] });
  assert.deepEqual(plain(choiceParts('Plain notif(x)')), { text: 'Plain notif(x)', hints: [] });
  const { nodes, edges } = parse([
    c(102, 0, [['Talk', 'en(v[1] >= 70)Go'], -1, -1, 1, 1]),
    c(402, 0, [0, 'Talk']), c(402, 0, [1, 'en(v[1] >= 70)Go']), c(404, 0),
  ]);
  const ch = nodes.find(n => n.type === 'choice');
  assert.deepEqual(ch.choices, ['Talk', 'Go']);
  assert.deepEqual(ch.hints, [[], ['enabled if Gold Count ≥ 70']]);
});

test('clampLines: wraps by words, caps the lines and marks what was left out', () => {
  const clamp = load(['constants.js'])('clampLines');
  assert.deepEqual(plain(clamp('short text', 30, 3)), ['short text']);
  assert.deepEqual(plain(clamp('one two three four', 9, 5)), ['one two', 'three', 'four']);
  const long = 'Use the moon powder to break through the realm (success rate: 50%) and see what happens next';
  const lines = plain(clamp(long, 20, 2));
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith('…'));
  assert.ok(lines.every(l => [...l].length <= 20));
  assert.deepEqual(plain(clamp('a\nb', 10, 5)), ['a', 'b']);        // author breaks stay
  assert.deepEqual(plain(clamp('abcdefghij', 4, 5)), ['abcd', 'efgh', 'ij']); // a word too long breaks hard
  const cjk = plain(clamp('あいうえおかきくけこ', 8, 5));          // CJK counts 2 and wraps anywhere
  assert.deepEqual(cjk, ['あいうえ', 'おかきく', 'けこ']);
  assert.deepEqual(plain(clamp('', 10, 2)), []);
});

test('edgeSteps: a branch grows only when its label needs the room', () => {
  const steps = load(['constants.js'])('edgeSteps');
  assert.equal(steps(0), 1);      // no label: one step
  assert.equal(steps(4), 1);      // "True" / "Else" fit
  assert.equal(steps(14), 2);     // a medium choice: two steps
  assert.equal(steps(20), 3);     // a long one: three
  assert.equal(steps(200), 3);    // never more
});
