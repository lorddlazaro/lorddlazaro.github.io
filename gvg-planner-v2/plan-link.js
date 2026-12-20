// Portable links contain compressed guild-plan data, not secrets or account IDs.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GVG_LINK = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const MAX_BYTES = 1024 * 1024, MAX_URL = 12000;
  const CODEC = 'gvg-step-delta-1';
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const dangerous = key => key === '__proto__' || key === 'prototype' || key === 'constructor';
  const encode64 = bytes => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  // Snapshot deltas exist only inside the link. The planner still receives full snapshots.
  function pack(data) {
    if (!isObject(data) || data.kind !== 'guild' || !Array.isArray(data.plans) || data.plans.length !== 1 ||
        !isObject(data.plans[0]) || !Array.isArray(data.plans[0].steps) || data.plans[0].steps.length < 2) return null;
    const plan = data.plans[0], steps = plan.steps;
    const diff = (before, after, path, out) => {
      if (isObject(before) && isObject(after)) {
        for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) out.push([path.concat(key)]);
        for (const key of Object.keys(after)) {
          if (!Object.hasOwn(before, key)) out.push([path.concat(key), after[key]]);
          else diff(before[key], after[key], path.concat(key), out);
        }
      } else if (JSON.stringify(before) !== JSON.stringify(after)) out.push([path, after]);
    };
    const changes = [];
    for (let i = 1; i < steps.length; i++) {
      const ops = []; diff(steps[i - 1], steps[i], [], ops); changes.push(ops);
    }
    return { codec: CODEC, file: { ...data, plans: [{ ...plan, steps: [] }] }, first: steps[0], changes };
  }
  function unpack(data) {
    if (!isObject(data) || data.codec !== CODEC) return data;
    if (!isObject(data.file) || !Array.isArray(data.file.plans) || data.file.plans.length !== 1 ||
        !isObject(data.file.plans[0]) || !isObject(data.first) || !Array.isArray(data.changes) || data.changes.length > 10000) throw new Error('Invalid compact plan link.');
    const steps = [data.first]; let size = new TextEncoder().encode(JSON.stringify(data.first)).length;
    for (const ops of data.changes) {
      if (!Array.isArray(ops)) throw new Error('Invalid compact plan link.');
      const step = JSON.parse(JSON.stringify(steps[steps.length - 1]));
      for (const op of ops) {
        if (!Array.isArray(op) || (op.length !== 1 && op.length !== 2) || !Array.isArray(op[0]) || !op[0].length || op[0].length > 64 ||
            op[0].some(key => typeof key !== 'string' || dangerous(key))) throw new Error('Invalid compact plan link.');
        let target = step;
        for (const key of op[0].slice(0, -1)) {
          if (!isObject(target) || !Object.hasOwn(target, key) || !isObject(target[key])) throw new Error('Invalid compact plan link.');
          target = target[key];
        }
        if (!isObject(target)) throw new Error('Invalid compact plan link.');
        const key = op[0][op[0].length - 1];
        if (op.length === 1) { if (!Object.hasOwn(target, key)) throw new Error('Invalid compact plan link.'); delete target[key]; }
        else target[key] = op[1];
      }
      size += new TextEncoder().encode(JSON.stringify(step)).length;
      if (size > MAX_BYTES) throw new Error('This plan link expands beyond the size limit.');
      steps.push(step);
    }
    const result = { ...data.file, plans: [{ ...data.file.plans[0], steps }] };
    if (new TextEncoder().encode(JSON.stringify(result)).length > MAX_BYTES) throw new Error('This plan link expands beyond the size limit.');
    return result;
  }
  async function compress(bytes) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  }
  async function encode(data, base) {
    if (typeof CompressionStream === 'undefined') throw new Error('This browser does not support compressed plan links.');
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (bytes.length > MAX_BYTES) throw new Error('This plan is too large for a share link.');
    const compact = pack(data);
    const compactBytes = compact ? new TextEncoder().encode(JSON.stringify(compact)) : null;
    const candidates = await Promise.all([compress(bytes)].concat(compactBytes && compactBytes.length <= MAX_BYTES ? [compress(compactBytes)] : []));
    const compressed = candidates.reduce((best, candidate) => candidate.length < best.length ? candidate : best);
    const url = new URL(base); url.search = ''; url.hash = 'plan=' + encode64(compressed);
    if (url.href.length > MAX_URL) throw new Error('This plan is too large for a reliable link. Ask a Grand Elder for a file export or make the plan smaller.');
    return url.href;
  }
  async function decode(fragment) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser does not support compressed plan links.');
    const match = /^#plan=([A-Za-z0-9_-]+)$/.exec(fragment);
    if (!match || fragment.length > MAX_URL) throw new Error('Invalid or oversized plan link.');
    const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
    const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const chunks = []; let total = 0;
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      total += value.length;
      if (total > MAX_BYTES) { await reader.cancel(); throw new Error('This plan link expands beyond the size limit.'); }
      chunks.push(value);
    }
    const all = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
    return unpack(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all)));
  }
  return { encode, decode };
});
