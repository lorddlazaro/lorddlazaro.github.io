// GvG planner: fixed map spots and the demo plan.
// The original 810 x 535 map is displayed at 2x in the 1620 x 1070 board coordinates.
// Spots were read off JubTse's maps (2026-11-21); adjust here if they're off.
'use strict';

window.GVG = (function () {
  const W = 1620, H = 1070, MATCH = 1800; // board size, match length in seconds (clock counts down 30:00 -> 0:00)

  const SIDES = {
    blue: { name: 'Our side', color: '#3b82f6' },
    red: { name: 'Enemy side', color: '#ef4444' },
  };

  // Jungle camps (the black ninja mobs). A-D on our half, E-H on theirs. Ask JubTse what commanders call them.
  const CAMPS = [
    { id: 'A', at: [558, 437] }, { id: 'B', at: [691, 437] }, { id: 'C', at: [543, 633] }, { id: 'D', at: [688, 716] },
    { id: 'E', at: [927, 354] }, { id: 'F', at: [1063, 437] }, { id: 'G', at: [923, 633] }, { id: 'H', at: [1060, 623] },
  ];

  const TEMPLATE = {
    geese: { blue: [220, 532], red: [1378, 532] },
    bulwarks: [
      // Each tower stands with its foot on the road (icon 48 tall, centred on `at`). Measured on the map art 2026-11-22:
      // roads run at y 272-286 (top), 522-538 (middle), 780-794 (bottom). The bottom towers were at 804 and covered
      // the building below the road (owner: "feels a bit misaligned").
      { id: 'bT', side: 'blue', name: 'Our top Bulwark', at: [631, 258] },
      { id: 'bM', side: 'blue', name: 'Our middle Bulwark', at: [631, 512] },
      { id: 'bB', side: 'blue', name: 'Our bottom Bulwark', at: [631, 768] },
      { id: 'rT', side: 'red', name: 'Enemy top Bulwark', at: [995, 258] },
      { id: 'rM', side: 'red', name: 'Enemy middle Bulwark', at: [997, 512] },
      { id: 'rB', side: 'red', name: 'Enemy bottom Bulwark', at: [1001, 768] },
    ],
    camps: CAMPS,
    gates: [ // where a boss can spawn
      // centred on the square building in each gate compound, mirror of the outposts (owner, 2026-11-21: was too high)
      { id: 'top', name: 'Top boss gate', at: [722, 97] },
      { id: 'bottom', name: 'Bottom boss gate', at: [893, 955] }, // measured on the map art (not a mirror of the top)
    ],
    // Outposts: beat the miniboss to take one, it becomes that team's spawn point (~1 min before the other side can
    // contest it). Each sits opposite the boss spot in the same gate compound (synthesis08's map, 2026-11-21).
    outposts: [
      { id: 'top', at: [890, 97] },
      { id: 'bottom', at: [725, 955] },
    ],
    // Match clock facts, shown as optional info on steps that have a time
    bossWindows: [{ name: 'Boss 1', from: 1560, to: 1440 }, { name: 'Boss 2', from: 960, to: 840 }],
    halfTime: 1200,
    mobEvery: 300,
  };

  // Everything a team can be sent to or snap onto. `key`/`vars` name it in the page's language (i18n.js).
  const TARGETS = []
    .concat(CAMPS.map((c) => ({ id: 'camp-' + c.id, kind: 'camp', key: 'camp', vars: { id: c.id }, at: c.at })))
    .concat(TEMPLATE.gates.map((g) => ({ id: 'gate-' + g.id, kind: 'gate', key: 'gate.' + g.id, at: g.at })))
    .concat(TEMPLATE.outposts.map((o) => ({ id: 'outpost-' + o.id, kind: 'outpost', key: 'outpost.' + o.id, at: o.at })))
    .concat(TEMPLATE.bulwarks.map((b) => ({ id: 'bw-' + b.id, kind: 'bulwark', key: 'bw.' + b.id, at: b.at })))
    .concat(['blue', 'red'].map((s) => ({ id: 'goose-' + s, kind: 'goose', key: 'goose.' + s, at: TEMPLATE.geese[s] })));

  const DUTIES = ['commander','captain','duelist','scout','carrier','escort'];
  const PROPS = ['trap','decoy','custom'];
  const TEAM_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#f472b6'];
  const DEMO_NAMES = [
    ['Ash', 'Bo', 'Cy', 'Dee', 'Eli'], ['Fay', 'Gus', 'Hal', 'Ivy', 'Jo'], ['Kai', 'Lu', 'Max', 'Nia', 'Oz'],
    ['Pip', 'Quin', 'Ray', 'Sky', 'Tia'], ['Uma', 'Vic', 'Wen', 'Xia', 'Yan'], ['Zed', 'Ace', 'Bex', 'Cal', 'Dot'],
  ];

  // Guild members are registered once; team slots just point at a member (Core, 2026-11-21:
  // "My members are registered. I can just pick my members and assign them a spot").
  function roster(names) {
    const members = [];
    const teams = names.map((list, i) => ({
      id: 't' + (i + 1), name: 'Team ' + (i + 1), color: TEAM_COLORS[i], linked: true,
      players: list.map((n, j) => {
        const m = { id: 'm' + (members.length + 1), name: n }; members.push(m);
        return { id: 'p' + (i * 5 + j + 1), member: m.id };
      }),
    }));
    return { teams, members };
  }

  // A step holds the full board at that moment. Adding a step copies the one before it.
  function blankStep(label) {
    return {
      id: 's' + Math.random().toString(36).slice(2, 8), label: label || '', at: null,
      pos: {}, down: {}, chickens: {}, // chickens: players holding one in this step
      parent: null, children: [], // strategy tree: parent step id + child step ids (branches)

      geese: { blue: true, red: true },
      bulwarks: { bT: true, bM: true, bB: true, rT: true, rM: true, rB: true },
      bosses: { top: '', bottom: '' }, // '' none, 'up', 'dead'
      outposts: { top: '', bottom: '' }, // '' neutral, 'blue' ours, 'red' theirs
      trees: { blue: null, red: null }, // null = at its Goose (only shown once that Goose is dead)
      arrows: [], notes: [], drawings: [], // drawings: freehand lines { id, pts, color, w }
    };
  }
  // Build branching fields from a plain linear plan (older plans / imports).
  function linearTree(plan) {
    if (!plan || !Array.isArray(plan.steps)) return plan;
    const steps = plan.steps;
    if (Array.isArray(plan.path) && plan.path.length) {
      steps.forEach((s) => { if (!Array.isArray(s.children)) s.children = []; if (s.parent === undefined) s.parent = null; });
      return plan;
    }
    steps.forEach((st, i) => {
      st.parent = i ? steps[i - 1].id : null;
      st.children = i < steps.length - 1 ? [steps[i + 1].id] : [];
    });
    plan.path = steps.map((s) => s.id);
    return plan;
  }
  function emptyPlan(name, firstLabel) {
    const st = blankStep(firstLabel || 'Opening');
    return { id: 'plan' + Math.random().toString(36).slice(2, 8), name, steps: [st], path: [st.id] };
  }

  function emptyDoc(tr) {
    const teams = TEAM_COLORS.map((color, i) => ({
      id:'t'+(i+1), name:'Team '+(i+1), color, linked:true,
      players:Array.from({length:5}, (_,j)=>({id:'p'+(i*5+j+1),member:null}))
    }));
    const enemies = [1,2,3,4].map(i=>({id:'e'+i,name:'Enemy '+i}));
    return {v:2,teams,enemies,members:[],active:0,plans:[emptyPlan(tr('plan.n',{n:1}),tr('step.opening'))]};
  }

  // Five spots around a point: one in the middle, four around it. Used for the demo's starting groups.
  function box(cx, cy, gap = 44) { return [[cx, cy], [cx - gap, cy - 32], [cx + gap, cy - 32], [cx - gap, cy + 32], [cx + gap, cy + 32]]; }
  // Five spots in a ring around a target, the way "Send team" places them.
  function ring(cx, cy, r = 46) {
    const out = [];
    for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5; out.push([Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r)]); }
    return out;
  }
  function put(pos, teamNo, spots) { spots.forEach((p, j) => { pos['p' + ((teamNo - 1) * 5 + j + 1)] = p; }); }

  // Our own demo: jungle first, then the boss, a Bulwark, their Goose and the tree run home.
  // `tr` gives step labels and notes in the page's language. Team/enemy names stay "Team 1"/"Enemy 1": the page shows
  // those default names in the chosen language.
  function demoDoc(tr) {
    tr = tr || ((k) => k);
    const r = roster(DEMO_NAMES);
    ['Fox', 'Gem', 'Hex', 'Ira'].forEach((n, i) => r.members.push({ id: 'm' + (31 + i), name: n })); // subs not in a team
    // demo roles: each team 1 tank, 1 healer, 3 DPS; the subs a mix
    const pattern = ['dps', 'tank', 'healer', 'dps', 'dps'];
    r.members.forEach((m, i) => { m.role = i < 30 ? pattern[i % 5] : ['healer', 'tank', 'dps', 'dps'][i - 30]; });
    const d = { v: 2, members: r.members, teams: r.teams, enemies: [1, 2, 3, 4].map((i) => ({ id: 'e' + i, name: 'Enemy ' + i })), plans: [], active: 0 };
    const p = { id: 'plan-demo', name: tr('demo.plan'), steps: [] };
    const camp = (id) => CAMPS.find((c) => c.id === id).at;
    const gate = (id) => TEMPLATE.gates.find((g) => g.id === id).at;
    const clone = (s, label, at) => { const n = JSON.parse(JSON.stringify(s)); n.id = 's' + (p.steps.length + 1); n.label = label; n.at = at === undefined ? null : at; n.arrows = []; n.notes = []; n.drawings = []; return n; };

    const s1 = blankStep(tr('demo.s1')); s1.id = 's1'; s1.at = 1800;
    put(s1.pos, 1, box(560, 250)); put(s1.pos, 2, box(470, 410)); put(s1.pos, 3, box(560, 534));
    put(s1.pos, 4, box(470, 660)); put(s1.pos, 5, box(560, 815)); put(s1.pos, 6, box(330, 534, 38));
    Object.assign(s1.pos, { e1: [1060, 260], e2: [1150, 420], e3: [1150, 650], e4: [1060, 810] });
    s1.notes.push({ id: 'n1', x: 380, y: 160, text: tr('demo.n1') });
    p.steps.push(s1);

    const s2 = clone(s1, tr('demo.s2'));
    put(s2.pos, 2, ring(...camp('A'))); put(s2.pos, 4, ring(...camp('C')));
    Object.assign(s2.pos, { e2: [1063, 500], e3: [1000, 640] });
    p.steps.push(s2);

    const s3 = clone(s2, tr('demo.s3'));
    put(s3.pos, 2, ring(...camp('B'))); put(s3.pos, 4, ring(...camp('D')));
    put(s3.pos, 1, box(700, 250));
    Object.assign(s3.pos, { e1: [930, 280], e2: [990, 450] });
    p.steps.push(s3);

    const s4 = clone(s3, tr('demo.s4'), 1500);
    s4.bosses.top = 'up'; s4.outposts.top = 'red'; // they take the top outpost while we fight the boss
    put(s4.pos, 1, ring(...gate('top'), 50)); put(s4.pos, 2, box(760, 200));
    Object.assign(s4.pos, { e1: [935, 150], e2: [930, 230] });
    s4.notes.push({ id: 'n2', x: 790, y: 150, text: tr('demo.n2') });
    p.steps.push(s4);

    const s5 = clone(s4, tr('demo.s5'));
    s5.bosses.top = 'dead'; s5.bulwarks.rT = false;
    put(s5.pos, 1, ring(995, 256, 50)); put(s5.pos, 2, box(900, 330));
    Object.assign(s5.pos, { e1: [1080, 330], e2: [1100, 420] });
    p.steps.push(s5);

    const s6 = clone(s5, tr('demo.s6'), 780);
    s6.geese.red = false;
    put(s6.pos, 1, ring(1378, 532, 52)); put(s6.pos, 2, box(1270, 430)); put(s6.pos, 3, box(1000, 534));
    Object.assign(s6.pos, { e1: [1290, 650], e2: [1230, 690], e3: [1120, 700] });
    p.steps.push(s6);

    const s7 = clone(s6, tr('demo.s7'));
    s7.trees.red = { s: 'carried', by: 'p1' };
    s7.pos.p1 = [1378, 532];
    p.steps.push(s7);

    const s8 = clone(s7, tr('demo.s8'));
    put(s8.pos, 1, box(814, 534)); put(s8.pos, 2, box(820, 430)); put(s8.pos, 3, box(820, 640));
    Object.assign(s8.pos, { e1: [960, 640], e2: [990, 560], e3: [1000, 700] });
    s8.trees.red = { s: 'carried', by: 'p1', slow: true };
    s8.arrows.push({ id: 'a1', a: [1010, 610], b: [880, 560], color: '#f87171' });
    s8.notes.push({ id: 'n3', x: 700, y: 760, text: tr('demo.n3') });
    p.steps.push(s8);

    const s9 = clone(s8, tr('demo.s9'));
    put(s9.pos, 1, box(260, 532)); put(s9.pos, 2, box(420, 430)); put(s9.pos, 3, box(560, 600));
    s9.trees.red = { s: 'carried', by: 'p1', slow: false };
    Object.assign(s9.pos, { e1: [700, 640], e2: [760, 540] });
    p.steps.push(s9);

    p.duties = {p1:['captain','carrier'],p3:['escort'],p6:['scout'],p11:['commander'],p21:['duelist']};
    s1.instruction = tr('demo.split');
    s1.props = [{id:'mtrap',kind:'trap',x:713,y:342,label:''},{id:'mdecoy',kind:'decoy',x:759,y:677,label:''}];
    s1.objectives = {t2:'camp-A',t4:'camp-C'};
    s2.objectives = {...s1.objectives};
    s3.objectives = {t2:'camp-B',t4:'camp-D'};
    s4.objectives = {t1:'gate-top',t2:'gate-top'};
    s4.instruction = tr('demo.bossCall');
    s4.skills = [tr('demo.retry')];
    s4.props = [{id:'mentry',kind:'trap',x:884,y:221,label:''}];
    s5.objectives = {t1:'bw-rT',t2:'bw-rT'};
    s6.objectives = {t1:'goose-red',t2:'goose-red'};
    s7.instruction = tr('demo.escortCall');
    s7.objectives = {t1:'goose-blue',t2:'goose-blue',t3:'goose-blue'};
    s8.objectives = {...s7.objectives};
    s9.objectives = {...s7.objectives};

    linearTree(p);
    d.plans.push(p);
    d.plans.push(emptyPlan(tr('plan.n').replace('{n}', '2'), tr('step.opening')));
    return d;
  }

  // The game's martial arts (weapons), by path. In GvG a player's "class" is the two martial arts they bring, and
  // players mix them freely, so the Team setup page picks two from this list. English names from the game,
  // Traditional names from the owner's screenshots (same list as CLASS_WEAPONS in bot.py), Simplified converted.
  const PATHS = [
    { id: 'bamboocut', en: 'Bamboocut', hans: '破竹', hant: '破竹', arts: [
      ['everspring-umbrella', 'Everspring Umbrella', '醉梦游春', '醉夢遊春'],
      ['unfettered-rope-dart', 'Unfettered Rope Dart', '粟子行云', '粟子行雲'],
      ['infernal-twinblades', 'Infernal Twinblades', '泥犁三垢', '泥犁三垢'],
      ['mortal-rope-dart', 'Mortal Rope Dart', '粟子游尘', '粟子遊塵'],
      ['skystrike-gauntlets', 'Skystrike Gauntlets', '悬身拳法', '懸身拳法'],
      ['riven-twinblades', 'Riven Twinblades', '断水双诀', '斷水雙訣'],
      ['heavenwill-gauntlets', 'Heavenwill Gauntlets', '天志垂象', '天志垂象'],
      ['skygrasp-rope-dart', 'Skygrasp Rope Dart', '千机索天', '千機索天'],
    ] },
    { id: 'stonesplit', en: 'Stonesplit', hans: '裂石', hant: '裂石', arts: [
      ['thundercry-blade', 'Thundercry Blade', '嗟夫刀法', '嗟夫刀法'],
      ['stormbreaker-spear', 'Stormbreaker Spear', '八方风雷枪', '八方風雷槍'],
      ['phalanxbane-blade', 'Phalanxbane Blade', '十方破阵', '十方破陣'],
      ['snowparting-blade', 'Snowparting Blade', '斩雪刀法', '斬雪刀法'],
    ] },
    { id: 'silkbind', en: 'Silkbind', hans: '牵丝', hant: '牽絲', arts: [
      ['panacea-fan', 'Panacea Fan', '明川药典', '明川藥典'],
      ['soulshade-umbrella', 'Soulshade Umbrella', '千香引魂蛊', '千香引魂蠱'],
      ['willowbend-fan', 'Willowbend Fan', '杏游草野', '杏遊草野'],
      ['museflow-waist-drum', 'Museflow Waist Drum', '文动霓裳', '文動霓裳'],
      ['vernal-umbrella', 'Vernal Umbrella', '九重春色', '九重春色'],
      ['inkwell-fan', 'Inkwell Fan', '青山执笔', '青山執筆'],
    ] },
    { id: 'bellstrike', en: 'Bellstrike', hans: '鸣金', hant: '鳴金', arts: [
      ['strategic-sword', 'Strategic Sword', '积矩九剑', '積矩九劍'],
      ['heavenquaker-spear', 'Heavenquaker Spear', '九曲惊神枪', '九曲驚神槍'],
      ['nameless-sword', 'Nameless Sword', '无名剑法', '無名劍法'],
      ['nameless-spear', 'Nameless Spear', '无名枪法', '無名槍法'],
      ['trialedge-spear', 'Trialedge Spear', '决狱悬锋枪', '決獄懸鋒槍'],
      ['peakwane-spear', 'Peakwane Spear', '拨山取月枪', '撥山取月槍'],
    ] },
  ];
  const ARTS = {};
  PATHS.forEach((p) => p.arts.forEach(([id, en, hans, hant]) => { ARTS[id] = { id, path: p.id, en, hans, hant }; }));

  // Path/build icon shown for a member, chosen by their first martial art.
  const ART_BUILD = {
    'thundercry-blade': 'stonesplit-might',
    'stormbreaker-spear': 'stonesplit-might',
    'snowparting-blade': 'stonesplit-strength',
    'phalanxbane-blade': 'stonesplit-strength',
    'nameless-sword': 'bellstrike-splendor',
    'nameless-spear': 'bellstrike-splendor',
    'strategic-sword': 'bellstrike-umbra',
    'heavenquaker-spear': 'bellstrike-umbra',
    'infernal-twinblades': 'bamboocut-wind',
    'mortal-rope-dart': 'bamboocut-wind',
    'everspring-umbrella': 'bamboocut-dust',
    'unfettered-rope-dart': 'bamboocut-dust',
    'vernal-umbrella': 'silkbind-jade',
    'inkwell-fan': 'silkbind-jade',
    'panacea-fan': 'silkbind-deluge',
    'soulshade-umbrella': 'silkbind-deluge',
    'heavenwill-gauntlets': 'bamboocut-kite',
    'skygrasp-rope-dart': 'bamboocut-kite',
    'skystrike-gauntlets': 'bamboocut-draught',
    'riven-twinblades': 'bamboocut-draught',
    'museflow-waist-drum': 'silkbind-wings',
    'willowbend-fan': 'silkbind-wings',
    'trialedge-spear': 'bellstrike-bolt',
    'peakwane-spear': 'bellstrike-bolt',
  };
  const BUILD_LABELS = {
    'stonesplit-might': 'Stonesplit - Might',
    'stonesplit-strength': 'Stonesplit - Strength',
    'bellstrike-splendor': 'Bellstrike - Splendor',
    'bellstrike-umbra': 'Bellstrike - Umbra',
    'bellstrike-bolt': 'Bellstrike - Bolt',
    'bamboocut-wind': 'Bamboocut - Wind',
    'bamboocut-dust': 'Bamboocut - Dust',
    'bamboocut-kite': 'Bamboocut - Kite',
    'bamboocut-draught': 'Bamboocut - Draught',
    'silkbind-jade': 'Silkbind - Jade',
    'silkbind-deluge': 'Silkbind - Deluge',
    'silkbind-wings': 'Silkbind - Wings',
  };
  const BUILD_ICONS = {
    'stonesplit-might': 'path-icons/stonesplit-might.png',
    'stonesplit-strength': 'path-icons/stonesplit-strength.png',
    'bellstrike-splendor': 'path-icons/bellstrike-splendor.png',
    'bellstrike-umbra': 'path-icons/bellstrike-umbra.png',
    'bellstrike-bolt': 'path-icons/bellstrike-bolt.png',
    'bamboocut-wind': 'path-icons/bamboocut-wind.png',
    'bamboocut-dust': 'path-icons/bamboocut-dust.webp',
    'bamboocut-draught': 'path-icons/bamboocut-draught.png',
    'bamboocut-kite': 'path-icons/bamboocut-kite.png',
    'silkbind-jade': 'path-icons/silkbind-jade.png',
    'silkbind-deluge': 'path-icons/silkbind-deluge.png',
    'silkbind-wings': 'path-icons/silkbind-wings.png',
  };

  return { W, H, MATCH, SIDES, TEMPLATE, TARGETS, DUTIES, PROPS, TEAM_COLORS, PATHS, ARTS, ART_BUILD, BUILD_LABELS, BUILD_ICONS, blankStep, linearTree, emptyPlan, emptyDoc, ring, demoDoc };
})();
