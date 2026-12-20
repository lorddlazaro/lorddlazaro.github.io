'use strict';
const assert = require('node:assert/strict');
const { deflateSync, inflateSync } = require('node:zlib');
const links = require('./plan-link.js');
global.window = { GVG_STEP_GRAPH: require('./step-graph.js') };
require('./data.js');
require('./plan-files.js');

(async () => {
  const doc = window.GVG.emptyDoc(key => key), first = doc.plans[0].steps[0];
  doc.members.push({id:'m1',name:'Aethersea Player',w:['panacea-fan','soulshade-umbrella']});
  doc.teams[0].players[0].member = 'm1';
  first.notes.push({id:'n1',x:10,y:20,text:'First line\nSecond line'});
  first.drawings.push({id:'d1',pts:[[1,2],[30,40]],w:5,color:'#ef4444',shape:'rect',fill:true});
  first.children = ['a', 'b'];
  const make = (id, children, parent) => ({...structuredClone(first), id, children, parent, notes:[], drawings:[]});
  doc.plans[0].steps.push(make('a', ['join'], first.id), make('b', ['join'], first.id), make('join', [], 'a'));
  doc.plans[0].path = [first.id, 'b', 'join'];
  const original = window.GVG_FILES.guild(doc);
  const url = await links.encode(original, 'https://lorddy.me/gvg-planner-v2/');
  const restored = window.GVG_FILES.openGuild(await links.decode(new URL(url).hash));
  assert.equal(restored.members[0].name, 'Aethersea Player');
  assert.deepEqual(restored.plans[0].steps[0].notes, original.plans[0].steps[0].notes);
  assert.deepEqual(restored.plans[0].steps[0].drawings, original.plans[0].steps[0].drawings);
  assert.deepEqual(restored.plans[0].path, [first.id, 'b', 'join']);
  assert.deepEqual(window.GVG_STEP_GRAPH.inspect(restored.plans[0].steps).incoming.get('join'), ['a','b']);
  // Older links encoded the full JSON directly; they must remain readable.
  const oldFragment = '#plan=' + deflateSync(Buffer.from(JSON.stringify(original))).toString('base64url');
  assert.deepEqual(await links.decode(oldFragment), original);
  const large = window.GVG.emptyDoc(key => key), largePlan = large.plans[0];
  let current = largePlan.steps[0];
  for (let i = 1; i <= 30; i++) current.pos['p' + i] = [(i * 47) % 1400 + 50, (i * 83) % 900 + 50];
  for (let i = 1; i <= 350; i++) {
    const next = structuredClone(current), id = 's' + i;
    current.children = [id]; next.id = id; next.parent = current.id; next.children = [];
    next.pos['p' + ((i % 30) + 1)] = [(i * 113) % 1500 + 30, (i * 71) % 1000 + 30];
    if (i % 5 === 0) { next.phase = 'boss'; next.instruction = 'Hold ' + i; }
    else { delete next.phase; delete next.instruction; }
    if (i % 13 === 0) next.notes = [{id:'n' + i,x:i,y:i,text:'Action ' + i}];
    else next.notes = [];
    largePlan.steps.push(next); current = next;
  }
  largePlan.path = largePlan.steps.map(s => s.id);
  const largeOriginal = window.GVG_FILES.guild(large);
  const oldSize = ('https://lorddy.me/gvg-planner-v2/#plan=' + deflateSync(Buffer.from(JSON.stringify(largeOriginal))).toString('base64url')).length;
  const compactUrl = await links.encode(largeOriginal, 'https://lorddy.me/gvg-planner-v2/');
  assert(oldSize > 12000, 'fixture must exceed the old URL limit');
  assert(compactUrl.length < 12000, 'compact snapshot encoding should fit');
  assert.equal(JSON.parse(inflateSync(Buffer.from(new URL(compactUrl).hash.slice(6), 'base64url')).toString()).codec, 'gvg-step-delta-1');
  assert.deepEqual(await links.decode(new URL(compactUrl).hash), largeOriginal);
  await assert.rejects(() => links.decode('#plan=!!!'));
  await assert.rejects(() => links.decode('#plan=' + 'a'.repeat(12001)));
  await assert.rejects(() => links.encode({text:'x'.repeat(1024 * 1024 + 1)}, 'https://example.org/'));
  const compressed = await new Response(new Blob(['x'.repeat(1024 * 1024 + 1)]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
  const oversized = Buffer.from(compressed).toString('base64url');
  await assert.rejects(() => links.decode('#plan=' + oversized), /size limit/);
  const malicious = {codec:'gvg-step-delta-1',file:{plans:[{}]},first:{},changes:[[[['__proto__','polluted'],true]]]};
  await assert.rejects(() => links.decode('#plan=' + deflateSync(Buffer.from(JSON.stringify(malicious))).toString('base64url')));
  assert.equal({}.polluted, undefined);
  const expansion = {codec:'gvg-step-delta-1',file:{plans:[{}]},first:{text:'x'.repeat(30000)},changes:Array.from({length:40},()=>[])};
  await assert.rejects(() => links.decode('#plan=' + deflateSync(Buffer.from(JSON.stringify(expansion))).toString('base64url')), /size limit/);
  console.log('Plan link round trip and size validation: OK (large fixture: ' + oldSize + ' → ' + compactUrl.length + ' characters)');
})().catch(err => { console.error(err); process.exitCode = 1; });
