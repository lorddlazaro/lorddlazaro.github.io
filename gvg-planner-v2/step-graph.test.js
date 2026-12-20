'use strict';
const assert = require('node:assert/strict');
const graph = require('./step-graph.js');
const steps = [
  { id: 'start', children: ['a', 'b'] },
  { id: 'a', children: ['join'] },
  { id: 'b', children: ['join'] },
  { id: 'join', children: ['end'] },
  { id: 'end', children: [] },
];
const g = graph.inspect(steps);
const compact = graph.layout(graph.inspect([
  {id:'r',children:['a','b']},{id:'a',children:['c','d']},{id:'b',children:[]},
  {id:'c',children:['e','f']},{id:'d',children:[]},{id:'e',children:[]},{id:'f',children:[]},
]));
assert.equal(compact.rows.get('a'), 0);
assert.equal(compact.rows.get('b'), 1); // Later branches must not push this sibling down.
assert.equal(compact.rowCount, 2); // Reuse rows in columns where earlier branches have ended.
const longEdge = graph.layout(graph.inspect([
  {id:'r',children:['a','b']},{id:'a',children:['c']},{id:'b',children:['j']},
  {id:'c',children:['j']},{id:'j',children:[]},
]));
assert.equal(longEdge.depth.get('j'), 3);
assert.notEqual(longEdge.rows.get('c'), longEdge.rows.get('b')); // The long edge remains visible.
assert.deepEqual(g.incoming.get('join'), ['a', 'b']);
assert(graph.validPath(g, ['start', 'a', 'join', 'end']));
assert(graph.validPath(g, ['start', 'b', 'join', 'end']));
assert(!graph.validPath(g, ['start', 'a', 'b', 'join']));
assert.deepEqual(graph.chooseEdge(g, ['start', 'a', 'join', 'end'], 'start', 'b'), ['start', 'b', 'join', 'end']);
assert.throws(() => graph.chooseEdge(g, ['start', 'a', 'join', 'end'], 'a', 'b'));
assert(!graph.canConnect(g, 'end', 'start'));
assert(!graph.canConnect(g, 'a', 'join'));
const joined = graph.connect([
  {id:'start', children:['a','b']}, {id:'a', children:['join']},
  {id:'b', children:[]}, {id:'join', children:[], pos:{p1:[20,30]}},
], 'b', 'join');
assert.deepEqual(joined[3].pos, {p1:[20,30]});
assert.deepEqual(graph.inspect(joined).incoming.get('join'), ['a','b']);
assert.deepEqual(graph.inspect(graph.disconnect(joined, 'b', 'join')).incoming.get('join'), ['a']);
assert.throws(() => graph.disconnect(joined, 'start', 'a'));
assert.throws(() => graph.connect(joined, 'join', 'start'));
const withoutJoin = graph.removeStep(steps, 'join');
assert.deepEqual(graph.inspect(withoutJoin).incoming.get('end'), ['a', 'b']);
assert(graph.validPath(graph.inspect(withoutJoin), ['start', 'b', 'end']));
assert.throws(() => graph.removeStep(steps, 'start'));
const swapSource = [
  {id:'r',children:['a','b']},{id:'a',children:['c']},{id:'c',children:['j']},
  {id:'b',children:['j']},{id:'j',children:[]},
];
const swapped = graph.swapAdjacent(swapSource, 'a', 'c');
assert(graph.validPath(graph.inspect(swapped), ['r','c','a','j']));
assert.throws(() => graph.swapAdjacent(swapSource, 'r', 'a'));
assert.throws(() => graph.swapAdjacent(swapSource, 'c', 'j'));
const moveSource = [
  {id:'r',children:['a','b','z']},{id:'a',children:['c'],pos:{p1:[1,2]}},
  {id:'c',children:['j']},{id:'b',children:['j']},{id:'j',children:[]},{id:'z',children:[]},
];
const moved = graph.moveToLeaf(moveSource, 'a', 'z');
assert.deepEqual(graph.pathTo(graph.inspect(moved), 'a', ['r','z']), ['r','z','a']);
assert.deepEqual(moved.find(s => s.id === 'a').pos, {p1:[1,2]});
assert.throws(() => graph.moveToLeaf(moveSource, 'j', 'a'));
const moveShared = [
  {id:'root',children:['a','b']},{id:'a',children:['shared']},{id:'b',children:['shared']},
  {id:'shared',children:['next'],pos:{p1:[7,8]}},{id:'next',children:[]},
];
const inserted = graph.moveBefore(moveShared, 'shared', 'root', 'a', ['next']);
assert(graph.validPath(graph.inspect(inserted), ['root','shared','a','next']));
assert(graph.validPath(graph.inspect(inserted), ['root','b','next']));
assert.deepEqual(inserted.find(s => s.id === 'shared').pos, {p1:[7,8]});
assert.throws(() => graph.moveBefore(moveShared, 'root', 'a', 'shared', ['a']));
const split = [
  {id:'r',children:['a','b']},{id:'a',children:['s']},{id:'b',children:['s']},
  {id:'s',children:['x','y']},{id:'x',children:[]},{id:'y',children:[]},
];
const movedSplit = graph.moveBefore(split, 's', 'r', 'a', ['x','y']);
assert.deepEqual(graph.inspect(movedSplit).incoming.get('x'), ['a','b']);
assert.throws(() => graph.moveBefore(split, 's', 'r', 'a', ['x']));
const fromStart = [];
graph.propagate(g, 'start', s => { fromStart.push(s.id); });
assert.deepEqual(fromStart, ['a', 'b']);
const fromJoin = [];
graph.propagate(g, 'join', s => { fromJoin.push(s.id); });
assert.deepEqual(fromJoin, ['end']);
assert.throws(() => graph.inspect([{id:'a', children:['b']},{id:'b',children:['a']}]));
assert.throws(() => graph.inspect([{id:'a', children:['missing']}]));
const original = { steps: [{id:'one', pos:{p1:[1,2]}}, {id:'two', pos:{p1:[3,4]}}] };
const migrated = graph.migrate(original);
assert.deepEqual(migrated.path, ['one', 'two']);
assert.deepEqual(migrated.steps[0].pos, {p1:[1,2]});
assert.equal(original.steps[0].children, undefined);
assert.deepEqual(graph.migrate({steps, path:['start','b','join','end']}).path, ['start','b','join','end']);
global.window = {};
window.GVG_STEP_GRAPH = graph;
require('./data.js');
require('./plan-files.js');
const doc = window.GVG.emptyDoc(key => key), plan = doc.plans[0], template = plan.steps[0];
plan.steps = steps.map(s => ({...structuredClone(template), ...s, parent: s.id === 'start' ? null : s.id === 'join' ? 'a' : s.id === 'end' ? 'join' : 'start'}));
plan.path = ['start', 'b', 'join', 'end'];
for (const file of [window.GVG_FILES.share(doc), window.GVG_FILES.openGuild(window.GVG_FILES.guild(doc))]) {
  const saved = file.plans[0], savedGraph = graph.inspect(saved.steps);
  assert.deepEqual(savedGraph.incoming.get('join'), ['a', 'b']);
  assert.deepEqual(saved.path, plan.path);
}
console.log('Step graph validation, routes, loops, and propagation: OK');
