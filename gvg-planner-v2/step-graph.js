// Graph operations for snapshot-based strategy steps. No step snapshots are changed here.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GVG_STEP_GRAPH = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function inspect(steps) {
    if (!Array.isArray(steps) || !steps.length) throw new Error('A plan must contain steps.');
    const byId = new Map(), incoming = new Map();
    for (const step of steps) {
      if (!step || typeof step.id !== 'string' || !step.id || byId.has(step.id)) throw new Error('Invalid or duplicate step ID.');
      byId.set(step.id, step); incoming.set(step.id, []);
    }
    for (const step of steps) {
      if (!Array.isArray(step.children)) throw new Error('Invalid step connections.');
      const seen = new Set();
      for (const id of step.children) {
        if (!byId.has(id) || seen.has(id)) throw new Error('Invalid step connection.');
        seen.add(id); incoming.get(id).push(step.id);
      }
    }
    const roots = steps.filter(step => !incoming.get(step.id).length);
    if (roots.length !== 1) throw new Error('A plan must have one starting step.');
    const done = new Set(), visiting = new Set();
    function visit(id) {
      if (visiting.has(id)) throw new Error('Step connections cannot form a loop.');
      if (done.has(id)) return;
      visiting.add(id);
      for (const child of byId.get(id).children) visit(child);
      visiting.delete(id); done.add(id);
    }
    visit(roots[0].id);
    if (done.size !== steps.length) throw new Error('All steps must be reachable from the start.');
    return { byId, incoming, root: roots[0].id };
  }

  function validPath(graph, path) {
    return Array.isArray(path) && path.length > 0 && path[0] === graph.root &&
      path.every((id, i) => graph.byId.has(id) && (!i || graph.byId.get(path[i - 1]).children.includes(id))) &&
      new Set(path).size === path.length;
  }

  // Place nodes in topological columns, reusing rows that are free in each column.
  // Reserve intermediate cells for edges that jump over columns so a node does not hide them.
  function layout(graph) {
    const depth = new Map([[graph.root, 0]]), remaining = new Map(), order = [];
    graph.incoming.forEach((parents, id) => remaining.set(id, parents.length));
    const queue = [graph.root];
    while (queue.length) {
      const id = queue.shift(); order.push(id);
      for (const child of graph.byId.get(id).children) {
        depth.set(child, Math.max(depth.get(child) || 0, depth.get(id) + 1));
        remaining.set(child, remaining.get(child) - 1);
        if (!remaining.get(child)) queue.push(child);
      }
    }
    order.sort((a, b) => depth.get(a) - depth.get(b));
    const rows = new Map(), occupied = new Map(); let maxRow = 0;
    const cells = column => { if (!occupied.has(column)) occupied.set(column, new Set()); return occupied.get(column); };
    for (const id of order) {
      const column = depth.get(id), parents = graph.incoming.get(id);
      const preferred = parents.length ? rows.get(parents[0]) : 0;
      let row = preferred;
      if (cells(column).has(row)) {
        const choices = Array.from({length:maxRow + 2}, (_, i) => i).filter(i => !cells(column).has(i));
        choices.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred) || a - b);
        row = choices[0];
      }
      rows.set(id, row); cells(column).add(row); maxRow = Math.max(maxRow, row);
      for (const child of graph.byId.get(id).children) {
        for (let c = column + 1; c < depth.get(child); c++) cells(c).add(row);
      }
    }
    return { depth, rows, rowCount: maxRow + 1 };
  }

  // Legacy plans are copied before links are added; the original snapshots are untouched.
  function migrate(plan) {
    if (!plan || !Array.isArray(plan.steps) || !plan.steps.length) throw new Error('A plan must contain steps.');
    const steps = plan.steps.map(step => ({ ...step, children: Array.isArray(step.children) ? step.children.slice() : undefined }));
    const hasLinks = steps.some(step => step.children !== undefined);
    if (!hasLinks) steps.forEach((step, i) => { step.children = i + 1 < steps.length ? [steps[i + 1].id] : []; });
    else steps.forEach(step => { if (!step.children) step.children = []; });
    const graph = inspect(steps);
    let path = Array.isArray(plan.path) ? plan.path.slice() : [];
    if (!validPath(graph, path)) path = [graph.root];
    path = completePath(graph, path);
    return { ...plan, steps, path };
  }

  function completePath(graph, prefix) {
    if (!validPath(graph, prefix)) throw new Error('Invalid route.');
    const path = prefix.slice();
    while (graph.byId.get(path[path.length - 1]).children.length) {
      path.push(graph.byId.get(path[path.length - 1]).children[0]);
    }
    return path;
  }

  // Prefer the current route up to the selected branch point, then follow that edge.
  function chooseEdge(graph, path, from, to) {
    if (!validPath(graph, path)) throw new Error('Invalid route.');
    const index = path.indexOf(from);
    if (index < 0 || !graph.byId.get(from).children.includes(to)) throw new Error('Invalid branch choice.');
    return completePath(graph, path.slice(0, index + 1).concat(to));
  }

  function canConnect(graph, from, to) {
    if (!graph.byId.has(from) || !graph.byId.has(to) || from === to || graph.byId.get(from).children.includes(to)) return false;
    const seen = new Set(), stack = [to];
    while (stack.length) {
      const id = stack.pop();
      if (id === from) return false;
      if (seen.has(id)) continue;
      seen.add(id); stack.push(...graph.byId.get(id).children);
    }
    return true;
  }

  function connect(steps, from, to) {
    const graph = inspect(steps);
    if (!canConnect(graph, from, to)) throw new Error('Invalid step connection.');
    const result = steps.map(step => ({ ...step, children: step.children.slice() }));
    result.find(step => step.id === from).children.push(to);
    inspect(result);
    return result;
  }

  function disconnect(steps, from, to) {
    const graph = inspect(steps);
    const source = graph.byId.get(from);
    if (!source || !source.children.includes(to)) throw new Error('Connection does not exist.');
    const result = steps.map(step => ({ ...step, children: step.children.filter(id => step.id !== from || id !== to) }));
    inspect(result); // Reject disconnecting a route in a way that strands steps.
    return result;
  }

  function removeStep(steps, id) {
    const graph = inspect(steps), step = graph.byId.get(id);
    if (!step || id === graph.root) throw new Error('The starting step cannot be deleted.');
    const parents = new Set(graph.incoming.get(id));
    const result = steps.filter(s => s.id !== id).map(s => {
      let children = s.children.slice();
      if (parents.has(s.id)) {
        children = children.flatMap(child => child === id ? step.children : [child]);
        children = [...new Set(children)];
      }
      return { ...s, children };
    });
    inspect(result);
    return result;
  }

  function swapAdjacent(steps, first, second) {
    const graph = inspect(steps), a = graph.byId.get(first), b = graph.byId.get(second);
    if (!a || !b || a.children.length !== 1 || a.children[0] !== second || b.children.length > 1 ||
        graph.incoming.get(first).length > 1 || graph.incoming.get(second).length !== 1) {
      throw new Error('Cannot reorder across a branch or shared step.');
    }
    const parent = graph.incoming.get(first)[0];
    const result = steps.map(s => {
      let children = s.children.slice();
      if (s.id === parent) children = children.map(id => id === first ? second : id);
      if (s.id === first) children = b.children.slice();
      if (s.id === second) children = [first];
      return { ...s, children };
    });
    inspect(result);
    return result;
  }

  function moveToLeaf(steps, id, destination) {
    const graph = inspect(steps), source = graph.byId.get(id), dest = graph.byId.get(destination);
    if (!source || !dest || id === graph.root || graph.incoming.get(id).length !== 1 ||
        source.children.length > 1 || dest.children.length || !canConnect(graph, destination, id)) {
      throw new Error('Cannot move this step to that branch.');
    }
    const without = removeStep(steps, id);
    const result = without.map(s => s.id === destination ? { ...s, children: [id] } : s);
    result.push({ ...source, children: [] });
    inspect(result);
    return result;
  }

  function moveBefore(steps, id, parentId, targetId, continuations) {
    const graph = inspect(steps), source = graph.byId.get(id), parent = graph.byId.get(parentId);
    if (!source || id === graph.root || !parent || !parent.children.includes(targetId) ||
        id === parentId || id === targetId || !Array.isArray(continuations) ||
        new Set(continuations).size !== continuations.length || continuations.some(c => !source.children.includes(c))) {
      throw new Error('Invalid step move.');
    }
    const parents = new Set(graph.incoming.get(id));
    const result = steps.map(s => {
      let children = s.children.slice();
      if (parents.has(s.id)) children = children.flatMap(child => child === id ? continuations : [child]);
      children = [...new Set(children)];
      if (s.id === parentId) {
        const index = children.indexOf(targetId);
        if (index < 0) throw new Error('The target connection no longer exists after detaching the step.');
        children[index] = id;
      }
      if (s.id === id) children = [targetId];
      return { ...s, children };
    });
    inspect(result);
    return result;
  }

  function pathTo(graph, target, preferred) {
    if (!graph.byId.has(target)) throw new Error('Step not found.');
    const search = (id, path) => {
      const next = path.concat(id);
      if (id === target) return next;
      const children = graph.byId.get(id).children.slice();
      const i = Array.isArray(preferred) ? preferred.indexOf(id) : -1;
      if (i >= 0 && children.includes(preferred[i + 1])) children.sort((a, b) => (b === preferred[i + 1]) - (a === preferred[i + 1]));
      for (const child of children) { const found = search(child, next); if (found) return found; }
      return null;
    };
    const result = search(graph.root, []);
    if (!result) throw new Error('Step is unreachable.');
    return result;
  }

  // Stop before joins: neither the shared snapshot nor its descendants are visited.
  function propagate(graph, start, callback) {
    if (!graph.byId.has(start)) return;
    const seen = new Set([start]);
    function visit(id) {
      for (const child of graph.byId.get(id).children) {
        if (seen.has(child) || graph.incoming.get(child).length > 1) continue;
        seen.add(child);
        if (callback(graph.byId.get(child)) !== false) visit(child);
      }
    }
    visit(start);
  }

  return { inspect, validPath, layout, migrate, completePath, chooseEdge, canConnect, connect, disconnect, removeStep, swapAdjacent, moveToLeaf, moveBefore, pathTo, propagate };
});
