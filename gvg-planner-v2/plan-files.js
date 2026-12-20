// Public strategies use fixed board slots. Named copies include only assigned players.
'use strict';
window.GVG_FILES = (() => {
  const towers = ['bT', 'bM', 'bB'];
  const requireValue = ok => { if (!ok) throw new Error('Invalid plan'); };
  const string = x => { requireValue(typeof x === 'string'); return x; };
  const id = x => { requireValue(/^[a-z][a-z0-9_-]*$/i.test(string(x))); return x; };
  const number = x => { requireValue(Number.isFinite(x)); return x; };
  const point = p => { requireValue(Array.isArray(p) && p.length === 2); return p.map(number); };
  const color = x => { requireValue(/^#[0-9a-f]{6}$/i.test(string(x))); return x; };
  const player = x => /^p(?:[1-9]|[12]\d|30)$/.test(x);
  const enemy = x => /^e[1-9]\d*$/.test(x);
  const token = x => { requireValue(typeof x === 'string' && (player(x) || enemy(x))); return x; };
  const fields = (obj, keys, read) => Object.fromEntries(keys.map(k => [k, read(obj[k])]));
  const pieces = (obj, read) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [token(k), read(v)]));
  const choice = options => x => { requireValue(options.includes(x)); return x; };
  function tree(r) {
    if (r == null) return null;
    const slow = r.slow === undefined ? {} : {slow:!!r.slow};
    if (r.s === 'carried') return {s:r.s, by:token(r.by), ...slow};
    requireValue(r.s === 'ground');
    return {s:r.s, x:number(r.x), y:number(r.y), ...slow};
  }
  // Rebuild known fields so metadata from past imports cannot hitch a ride.
  function cleanStep(s) {
    const briefing = {};
    if (s.phase) briefing.phase = choice(['jungle','boss','bulwark','goose','tree'])(s.phase);
    if (s.skills !== undefined) {
      requireValue(Array.isArray(s.skills));
      briefing.skills=s.skills.map(name=>{
        requireValue(string(name).trim().length>0 && name.length<=36);
        return name;
      });
    }
    if (s.props !== undefined) {
      requireValue(Array.isArray(s.props));
      const ids=new Set();
      briefing.props=s.props.map(m=>{
        const x=number(m.x), y=number(m.y);
        requireValue(x>=0 && x<=window.GVG.W && y>=0 && y<=window.GVG.H);
        requireValue(!ids.has(id(m.id)) && string(m.label).length<=24);
        ids.add(m.id);
        return {id:m.id,kind:choice(window.GVG.PROPS)(m.kind),x,y,label:m.label};
      });
    }
    if (s.instruction) briefing.instruction = string(s.instruction).slice(0,400);
    if (s.objectives) {
      const valid = choice(window.GVG.TARGETS.map(t=>t.id));
      briefing.objectives = Object.fromEntries(Object.entries(s.objectives).map(([team,target])=>{
        requireValue(/^t[1-6]$/.test(team));
        return [team,valid(target)];
      }));
    }
    // Strategy tree links (optional, for branching plans)
    const branchFields = {};
    if ('parent' in s || 'children' in s) {
      branchFields.parent = s.parent == null ? null : id(s.parent);
      branchFields.children = Array.isArray(s.children) ? s.children.map(id) : [];
    }
    return {
      ...branchFields,
      ...briefing,
      id:id(s.id), label:string(s.label), at:s.at == null ? null : number(s.at),
      pos:pieces(s.pos,point), down:pieces(s.down,Boolean), chickens:pieces(s.chickens || {},Boolean),
      geese:fields(s.geese,['blue','red'],Boolean),
      bulwarks:fields(s.bulwarks,[...towers,'rT','rM','rB'],Boolean),
      bosses:fields(s.bosses,['top','bottom'],choice(['','up','dead'])),
      outposts:fields(s.outposts || {top:'',bottom:''},['top','bottom'],choice(['','blue','red'])),
      trees:fields(s.trees,['blue','red'],tree),
      notes:s.notes.map(n => ({id:id(n.id),x:number(n.x),y:number(n.y),text:string(n.text)})),
      arrows:s.arrows.map(a => ({id:id(a.id),a:point(a.a),b:point(a.b),color:color(a.color)})),
      drawings:(s.drawings || []).map(d => {
        const result = {id:id(d.id),pts:d.pts.map(point),w:number(d.w || 5),color:color(d.color)};
        if (d.shape) { result.shape = choice(['rect','ellipse'])(d.shape); requireValue(result.pts.length === 2 && typeof d.fill === 'boolean'); result.fill = d.fill; }
        return result;
      }),
    };
  }
  function strategy(pl, privateBackup=false) {
    requireValue(Array.isArray(pl.steps) && pl.steps.length);
    const result = {id:id(pl.id),name:string(pl.name),steps:pl.steps.map(cleanStep)};
    if (window.GVG_STEP_GRAPH && result.steps.every(s => Array.isArray(s.children))) {
      const counts = new Map(result.steps.map(s => [s.id, 0]));
      result.steps.forEach(s => s.children.forEach(child => { if (counts.has(child)) counts.set(child, counts.get(child) + 1); }));
      if ([...counts.values()].some(n => n > 1)) {
        const graph = window.GVG_STEP_GRAPH.inspect(result.steps);
        if (Array.isArray(pl.path)) requireValue(window.GVG_STEP_GRAPH.validPath(graph, pl.path));
      }
    }
    if (Array.isArray(pl.path)) {
      const ids = new Set(result.steps.map(s => s.id));
      const path = pl.path.filter(x => typeof x === 'string' && ids.has(x));
      if (path.length) result.path = path;
    }
    if (pl.guards) result.guards = fields(pl.guards,towers,slots => {
      requireValue(Array.isArray(slots) && slots.length === 3);
      return slots.map(x => { requireValue(x === '' || player(string(x))); return x; });
    });
    if (pl.guardLink) result.guardLink = fields(pl.guardLink,towers,Boolean);
    if (pl.duties) result.duties = Object.fromEntries(Object.entries(pl.duties).map(([slot,list])=>{
      requireValue(player(slot) && Array.isArray(list));
      return [slot,[...new Set(list.map(choice(window.GVG.DUTIES)))]];
    }));
    if (privateBackup) {
      if (pl.opponent) result.opponent = string(pl.opponent).slice(0,80);
      if (pl.intel) result.intel = string(pl.intel).slice(0,1200);
    }
    return result;
  }
  function enemies(plan) {
    const used = new Set();
    for (const s of plan.steps) {
      for (const map of [s.pos,s.down,s.chickens]) Object.keys(map).filter(enemy).forEach(key => used.add(key));
      for (const r of Object.values(s.trees)) if (r && enemy(r.by)) used.add(r.by);
    }
    return [...used].map(key => ({id:key,name:'Enemy '+key.slice(1)}));
  }
  function slotBuild(p) {
    const result = {};
    const weapons = w => { requireValue(Array.isArray(w) && w.length <= 2); return w.map(a => { requireValue(!a || (typeof a === 'string' && Object.hasOwn(window.GVG.ARTS, a))); return a || ''; }); };
    if (p.w) result.w = weapons(p.w);
    if (p.phaseW) result.phaseW = Object.fromEntries(Object.entries(p.phaseW).map(([phase, w]) => {
      requireValue(['jungle','boss','bulwark','goose','tree'].includes(phase)); return [phase, weapons(w)];
    }));
    return result;
  }
  function share(doc) {
    const plan = strategy(doc.plans[doc.active]);
    const teams = doc.teams.map((tm,i) => ({
      id:'t'+(i+1), name:'Team '+(i+1), color:window.GVG.TEAM_COLORS[i], linked:true,
      players:tm.players.map((p,j) => ({id:'p'+(5*i+j+1),member:null,...slotBuild(p)})),
    }));
    return {v:2,kind:'plan',active:0,plans:[plan],teams,members:[],enemies:enemies(plan),buildMode:doc.buildMode === 'slot' ? 'slot' : 'member'};
  }
  function append(doc, file, newId) {
    requireValue(file.v === 2 && file.kind === 'plan' && file.plans.length === 1);
    const plan = strategy(file.plans[0]);
    plan.id = newId;
    const extra = enemies(plan).filter(e => !doc.enemies.some(x => x.id === e.id));
    return {...doc, active:doc.plans.length, plans:[...doc.plans,plan], enemies:[...doc.enemies,...extra]};
  }
  // Rebuild both outbound and incoming guild files. Do not copy account IDs,
  // unassigned substitutes, team names, enemy names, or other workspace metadata.
  function guild(doc) {
    const out = share(doc);
    out.kind = 'guild';
    const members = new Map(doc.members.map(m=>[id(m.id),m]));
    const assigned = new Set();
    out.teams.forEach((tm,i)=>tm.players.forEach((p,j)=>{
      const key = doc.teams[i].players[j].member;
      if (!key) return;
      const m = members.get(key);
      requireValue(m && !assigned.has(key));
      assigned.add(key);
      p.member = 'm'+p.id.slice(1);
      const clean = {id:p.member,name:string(m.name)};
      if (m.role) clean.role = choice(['tank','healer','dps'])(m.role);
      if (m.classIcon) clean.classIcon = true;
      if (m.w) {
        requireValue(Array.isArray(m.w) && m.w.length<=2);
        clean.w=m.w.map(a=>{requireValue(!a || (typeof a==='string' && Object.hasOwn(window.GVG.ARTS,a)));return a||'';});
      }
      if (m.phaseW) {
        clean.phaseW = Object.fromEntries(Object.entries(m.phaseW).map(([phase, weapons]) => {
          requireValue(['jungle','boss','bulwark','goose','tree'].includes(phase) && Array.isArray(weapons) && weapons.length <= 2);
          return [phase, weapons.map(a => { requireValue(!a || (typeof a === 'string' && Object.hasOwn(window.GVG.ARTS,a))); return a || ''; })];
        }));
      }
      out.members.push(clean);
    }));
    return out;
  }
  function openGuild(file) {
    requireValue(file.kind==='guild' && file.active===0 && file.plans.length===1);
    return guild(restore({...file,kind:'backup'}));
  }
  function restore(file) {
    requireValue(file.v === 2 && (!file.kind || file.kind === 'backup'));
    requireValue(Array.isArray(file.plans) && file.plans.length && file.teams.length === 6);
    requireValue(Array.isArray(file.members) && Array.isArray(file.enemies));
    file.teams.forEach((tm,i) => {
      requireValue(tm.id === 't'+(i+1) && tm.players.length === 5);
      string(tm.name); color(tm.color);
      tm.players.forEach((p,j) => {
        requireValue(p.id === 'p'+(i*5+j+1));
        if (p.member) id(p.member);
        slotBuild(p);
      });
    });
    for (const member of file.members) {
      id(member.id); string(member.name);
      if (member.w) requireValue(Array.isArray(member.w) && member.w.every(x => typeof x === 'string'));
    }
    file.enemies.forEach(e => { requireValue(enemy(id(e.id))); string(e.name); });
    const active = file.active ?? 0;
    requireValue(Number.isInteger(active) && active >= 0 && active < file.plans.length);
    requireValue(!file.buildMode || ['member','slot'].includes(file.buildMode));
    return {v:2,active,plans:file.plans.map(pl=>strategy(pl,true)),teams:file.teams,members:file.members,enemies:file.enemies,buildMode:file.buildMode || 'member'};
  }
  return {share,guild,openGuild,append,restore};
})();
