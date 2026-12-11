'use strict';

/*
  Turn-by-turn directions for a route.

  The drive itself already follows the map's own road centrelines (NQRoads.route). This
  walks that line, names the street under each piece of it (NQMap.streetAt), and reads the
  corners as words: "Turn left onto Elm St · 0.3 mi". Each stop gets its own line, in
  order, so the list doubles as the running order for a driver with no portal in front
  of them.

  Usage:
    await NQRoads.load();
    const D = await NQMap.load();
    const { steps, metres, routed, turns } = NQDirections.build(D, routeOverlay(r).overlay);
    // steps: [{ kind, key, text, dist, metres, street, stop }]
    //   kind:  'depart' | 'turn' | 'continue' | 'arrive'
    //   key:   which arrow to draw: NQDirections.arrow(key) gives the SVG paths
    //   stop:  on an 'arrive' step, the waypoint reached

  The map is drawn with x running east and z (y here) running south, so north is -y:
  a heading's compass point is atan2(dx, -dy), and a turn to the right is a positive
  cross product. Street names come from the named streets in bartlett.json; a stretch of
  road with no name (a lot, a service drive) is left unnamed rather than guessed at.
*/

window.NQDirections = (() => {
  const LOOK = 25;  // m: how far either side of a corner to read the heading, so curves don't fool it
  const TINY = 15;  // m: less than this on a street is corner geometry, not a street you drove down
  const GAP = 45;   // m: a nameless stretch this short is a junction or an apron, not a road
  const BRIDGE = 400; // m: a nameless stretch between two runs of one street is a gap in it
  const NEAR = 3;   // m: how far off a street's surface a point may be and still be on it
  const WIDE = 12;  // m: a second, looser try, for junctions that sit just off the centreline
  const FT = 3.280839895;

  const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

  // Arrow paths for each step, in the 24x24 box the portal's icons use.
  const ARROWS = {
    depart: '<circle cx="5.5" cy="18.5" r="2.5"/><path d="M8 16 18.5 5.5"/><path d="M12.5 5h6.5v6.5"/>',
    continue: '<path d="M12 21V5"/><path d="m6 11 6-6 6 6"/>',
    'slight-left': '<path d="M14 21v-7.5L8.7 8.2"/><path d="M8 13.5v-6h6"/>',
    'slight-right': '<path d="M10 21v-7.5l5.3-5.3"/><path d="M16 13.5v-6h-6"/>',
    left: '<path d="M16 21v-9a4 4 0 0 0-4-4H5.5"/><path d="m9 4.5-3.5 3.5 3.5 3.5"/>',
    right: '<path d="M8 21v-9a4 4 0 0 1 4-4h6.5"/><path d="m15 4.5 3.5 3.5-3.5 3.5"/>',
    uturn: '<path d="M8 21V11.5a4 4 0 0 1 8 0V17"/><path d="m12.5 13.5 3.5 3.5 3.5-3.5"/>',
    arrive: '<path d="M12 21s-6-5.4-6-10a6 6 0 0 1 12 0c0 4.6-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/>',
  };
  const arrow = (key) => ARROWS[key] || ARROWS[key === 'sharp-left' ? 'left' : key === 'sharp-right' ? 'right' : 'continue'];

  // Short distances read better in feet: a driver can't use "0.0 mi".
  const fmt = (m) => (m < 160 ? `${Math.max(10, Math.round((m * FT) / 10) * 10)} ft` : `${(m / 1609.344).toFixed(1)} mi`);

  const headingOf = (dx, dy) => (Math.atan2(dy, dx) * 180) / Math.PI;
  const compass = (dx, dy) => POINTS[Math.round((((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360) / 45) % 8];

  // How far ahead of point i to look, so a short jog isn't read as the way the road goes.
  function ahead(pts, i) {
    let j = i, got = 0;
    while (j + 1 < pts.length && got < LOOK) { got += Math.hypot(pts[j + 1][0] - pts[j][0], pts[j + 1][1] - pts[j][1]); j++; }
    return j;
  }

  /* The corner at point i, read as a turn. Positive is to the right, because the map's
     y runs south. Anything under a few degrees is the same road carrying on. */
  function cornerAt(pts, i) {
    let a = i, b = i, got = 0;
    while (a > 0 && got < LOOK) { got += Math.hypot(pts[a][0] - pts[a - 1][0], pts[a][1] - pts[a - 1][1]); a--; }
    got = 0;
    while (b + 1 < pts.length && got < LOOK) { got += Math.hypot(pts[b + 1][0] - pts[b][0], pts[b + 1][1] - pts[b][1]); b++; }
    if (a === i || b === i) return { key: 'continue', word: '' };
    const into = headingOf(pts[i][0] - pts[a][0], pts[i][1] - pts[a][1]);
    const away = headingOf(pts[b][0] - pts[i][0], pts[b][1] - pts[i][1]);
    const off = (((away - into + 540) % 360) - 180);
    const side = off > 0 ? 'right' : 'left';
    const size = Math.abs(off);
    if (size <= 25) return { key: 'continue', word: '' };
    if (size <= 55) return { key: `slight-${side}`, word: `slight ${side}` };
    if (size <= 135) return { key: side, word: side };
    if (size <= 165) return { key: `sharp-${side}`, word: `sharp ${side}` };
    return { key: 'uturn', word: 'U-turn' };
  }

  // Runs of the same street name, with how far the drive stays on each.
  function runsOf(names, lens) {
    const runs = [];
    for (let i = 0; i < names.length; i++) {
      const last = runs[runs.length - 1];
      if (last && last.name === names[i]) { last.to = i + 1; last.len += lens[i]; }
      else runs.push({ name: names[i], from: i, to: i + 1, len: lens[i] });
    }
    return runs;
  }

  /* Three things look like a street but aren't one someone drove down: a few metres of the
     cross street where a corner is clipped, the aprons at a junction, which sit just off the
     street they belong to, and a gap in the map's street lines in the middle of one street.
     Each is handed to the street on either side, so none of them becomes a step. */
  function smooth(names, lens) {
    for (let pass = 0; pass < 3; pass++) {
      const runs = runsOf(names, lens);
      if (runs.length < 2) return;
      let moved = false;
      runs.forEach((run, k) => {
        const before = runs[k - 1], after = runs[k + 1];
        const between = before && after && before.name && before.name === after.name ? before.name : null;
        let take;
        if (!run.name) take = between && run.len < BRIDGE ? between : run.len < GAP ? (before || after || run).name : null;
        else if (run.len < TINY) take = between || (before || after || run).name;
        if (!take || take === run.name) return;
        for (let i = run.from; i < run.to; i++) names[i] = take;
        moved = true;
      });
      if (!moved) return;
    }
  }

  /* Every street the drive uses, in order, with the stops in their places.
     `overlay` is what the map draws: the lot, the stops, the lot again. */
  function build(D, overlay) {
    const ways = [overlay && overlay.start, ...((overlay && overlay.stops) || []), overlay && overlay.end]
      .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    if (ways.length < 2 || !NQRoads.ready()) return { steps: [], metres: 0, routed: false, turns: 0 };

    // one leg at a time, so each stop can be called out where the drive reaches it
    const pts = [];
    const reached = new Map(); // point index -> the waypoint reached there
    let routed = true;
    for (let k = 1; k < ways.length; k++) {
      const leg = NQRoads.route([ways[k - 1], ways[k]]);
      routed = routed && leg.routed;
      if (!pts.length) pts.push(leg.path[0]);
      for (let i = 1; i < leg.path.length; i++) pts.push(leg.path[i]);
      reached.set(pts.length - 1, ways[k]);
    }
    if (pts.length < 2) return { steps: [], metres: 0, routed: false, turns: 0 };

    const lens = [], names = [];
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0], ay = pts[i - 1][1], bx = pts[i][0], by = pts[i][1];
      lens.push(Math.hypot(bx - ax, by - ay));
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      names.push(NQMap.streetAt(D, mx, my, NEAR) || NQMap.streetAt(D, mx, my, WIDE) || null);
    }
    smooth(names, lens);

    // the drive broken at every change of street and at every stop
    const legs = [];
    let cur = null;
    const flush = () => { if (cur) legs.push(cur); cur = null; };
    for (let i = 0; i < names.length; i++) {
      if (!cur || cur.name !== names[i]) { flush(); cur = { name: names[i], at: i, len: 0 }; }
      cur.len += lens[i];
      const stop = reached.get(i + 1);
      if (stop) { flush(); legs.push({ stop }); }
    }
    flush();

    const steps = [];
    let metres = 0, turns = 0, last = null, started = false;
    for (const part of legs) {
      if (part.stop) {
        const s = part.stop;
        const name = s.name || 'the stop';
        steps.push({
          kind: 'arrive', key: 'arrive', stop: s, street: null, metres: 0, dist: '',
          text: s.label && s.kind !== 'school' ? `Stop ${s.label} · ${name}` : `Arrive at ${name}`,
        });
        continue;
      }
      metres += part.len;
      const on = part.name ? ` on ${part.name}` : '';
      const onto = part.name ? ` onto ${part.name}` : '';
      if (!started) {
        started = true;
        const from = ways[0];
        const j = ahead(pts, 0);
        const head = compass(pts[j][0] - pts[0][0], pts[j][1] - pts[0][1]);
        steps.push({
          kind: 'depart', key: 'depart', street: part.name, metres: part.len, dist: fmt(part.len),
          text: `${from.name ? `Leave ${from.name} and head` : 'Head'} ${head}${on}`,
        });
      } else {
        const corner = cornerAt(pts, part.at);
        const same = part.name && part.name === last;
        if (corner.key === 'continue') {
          steps.push({
            kind: 'continue', key: 'continue', street: part.name, metres: part.len, dist: fmt(part.len),
            text: !part.name ? 'Keep straight on' : same ? `Carry on${on}` : `Carry on${onto}`,
          });
        } else {
          turns++;
          steps.push({
            kind: 'turn', key: corner.key, street: part.name, metres: part.len, dist: fmt(part.len),
            text: corner.key === 'uturn' ? `Turn around${on}` : `Turn ${corner.word}${onto}`,
          });
        }
      }
      last = part.name;
    }
    return { steps, metres, routed, turns };
  }

  return { build, arrow, fmt };
})();
