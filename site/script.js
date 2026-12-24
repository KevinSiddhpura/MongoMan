// Each part plays once when it comes into view: loose squares gather into a shape for the job, cover the place of
// its picture, and let go again once the picture is there. On phones that happens inside the place of the picture.
// For people who turned movement off, the page is plain.
const root = document.documentElement;
const roomy = window.matchMedia('(min-width: 68rem) and (min-height: 36rem) and (prefers-reduced-motion: no-preference)');
const narrow = window.matchMedia('(max-width: 60rem) and (prefers-reduced-motion: no-preference)');
const [BLUE, AMBER, WHITE] = ['#6fa3ff', '#dda56c', '#f1f2f4'];
const [COLUMNS, ROWS] = [32, 20]; // As wide and high as a picture.
const COUNT = COLUMNS * ROWS;
const PLAY = 2400; // How long a job takes, in milliseconds.
const GATHER = 900; // How long a shape takes that stays.

const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (from, to, v) => { const t = clamp((v - from) / (to - from)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// ---------- the shapes, as cells of [x, y, colour] ----------
function cells(w, h, colour) {
  const list = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = colour(x, y); if (c) list.push([x, y, c]); }
  return { w, h, list };
}
const block = (x, y, left, top, size = 6) => x >= left && x < left + size && y >= top && y < top + size;
const BEAT = [9, 9, 9, 9, 9, 9, 9, 9, 7, 4, 1, 5, 10, 15, 17, 13, 9, 9, 9, 7, 7, 9, 9, 9, 9, 9, 9, 9];
const SHAPES = {
  mark: cells(22, 16, (x, y) => (block(x, y, 0, 0) || block(x, y, 0, 10) ? AMBER : block(x, y, 16, 0) || block(x, y, 16, 10) ? BLUE : block(x, y, 8, 5) ? WHITE : null)),
  look: cells(22, 22, (x, y) => {
    const d = Math.hypot(x - 8, y - 8);
    if (d >= 6.4 && d < 8.6) return BLUE;
    if (x > 12 && x + y > 27 && Math.abs(x - y) < 2) return BLUE;
    return y === 8 && x > 3 && x < 13 ? AMBER : (y === 6 || y === 10) && x > 4 && x < 11 ? '#4a5262' : null;
  }),
  move: cells(26, 10, (x) => (x < 8 ? AMBER : null)),
  backup: cells(22, 20, (x, y) => {
    if (y >= 13 && (x < 3 || x > 18 || y >= 17)) return BLUE;
    if (y < 7 && x >= 9 && x <= 12) return AMBER;
    return y >= 7 && y < 13 && Math.abs(x - 10.5) <= 12.5 - y ? AMBER : null;
  }),
  health: cells(28, 19, (x, y) => {
    const [now, next] = [BEAT[x], BEAT[x + 1] ?? 9];
    return y >= Math.min(now, next) && y <= Math.max(now, next) + 1 ? (x > 7 && x < 16 ? AMBER : BLUE) : null;
  }),
  import: cells(23, 17, (x, y) => (x % 6 === 5 || y % 3 === 2 ? null : y < 2 ? AMBER : (x * 7 + Math.floor(y / 3) * 5) % 11 < 9 ? BLUE : null)),
  lock: cells(18, 20, (x, y) => {
    if (y >= 8) return x >= 7 && x <= 10 && y >= 11 && y <= 15 ? null : BLUE;
    const d = Math.hypot(x - 8.5, Math.min(0, y - 6.5));
    return d >= 4 && d < 6.6 ? AMBER : null;
  }),
};

// ---------- the squares ----------
const squares = Array.from({ length: COUNT }, (_, i) => {
  const kind = Math.random();
  return { x: Math.random(), y: Math.random(), late: Math.random(), fall: 4 + Math.random() * 10, size: 2 + Math.random() * 3, seen: i % 8 === 0 ? 0.5 : 0, cover: kind < 0.64 ? '#1b202a' : kind < 0.84 ? '#252d3c' : kind < 0.94 ? BLUE : AMBER, loose: i % 3 ? BLUE : AMBER, place: i };
});
// Which square covers which part of the picture is mixed up, so shapes come apart instead of stretching.
for (let i = COUNT - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [squares[i].place, squares[j].place] = [squares[j].place, squares[i].place]; }

const canvas = Object.assign(document.createElement('canvas'), { className: 'data' });
canvas.setAttribute('aria-hidden', 'true');
const draw = canvas.getContext('2d');
const parts = [...document.querySelectorAll('main > section')].map((el) => ({ el, stage: el.querySelector('.stage'), shape: SHAPES[el.dataset.shape], job: el.classList.contains('job'), moves: el.dataset.shape === 'move', time: 0 }));
const rail = Object.assign(document.createElement('ul'), { className: 'rail' });
rail.setAttribute('aria-label', 'Parts of this page');
for (const [i, part] of parts.entries()) {
  part.link = Object.assign(document.createElement('a'), { href: `#${part.el.id || 'main'}`, textContent: part.el.dataset.name });
  part.link.addEventListener('click', (e) => { e.preventDefault(); goTo(i); });
  part.item = document.createElement('li');
  part.item.append(part.link);
  rail.append(part.item);
}
const headerHeight = () => document.querySelector('.top').offsetHeight;
function goTo(i) {
  const start = parts[i].el.getBoundingClientRect().top + window.scrollY - headerHeight();
  window.scrollTo({ top: i ? start : 0, behavior: roomy.matches ? 'smooth' : 'auto' });
}
for (const link of document.querySelectorAll('.top nav a[href^="#"]')) link.addEventListener('click', (e) => { if (!root.classList.contains('live')) return; e.preventDefault(); goTo(parts.findIndex((p) => `#${p.el.id}` === link.hash)); });

let running = 0;
let scrolled = 0; // Follows the real position a little behind, so a mouse wheel feels smooth.
let before = 0;
let busy = null; // The part that has the squares. The next one waits until they are free.
let current = -1;

function placeNames(chosen, height) {
  current = chosen;
  const line = parseFloat(getComputedStyle(root).fontSize) * 1.6;
  parts.forEach((part, i) => {
    const y = i < chosen ? line * (i + 0.7) : i === chosen ? line * (i + 1.1) : height - line * (parts.length - i + 0.9);
    part.item.style.transform = `translateY(${y}px)`;
    if (i === chosen) part.link.setAttribute('aria-current', 'true'); else part.link.removeAttribute('aria-current');
  });
}

/** Lets the part in view play, and says how far its squares are. */
function play(chosen, passed) {
  if (!busy && chosen.shape && !(chosen.job && chosen.time >= PLAY)) busy = chosen;
  if (!busy) return null;
  const part = busy;
  const here = part === chosen;
  if (part.job) {
    part.time += passed * (here ? 1 : 3); // Hurries up once it's scrolled past.
    const p = clamp(part.time / PLAY);
    part.el.classList.toggle('shown', p >= 0.8);
    part.el.style.setProperty('--p', p.toFixed(3));
    part.el.style.setProperty('--cut', ease(0.3, 0.75, p).toFixed(3));
    if (p >= 1) { part.el.classList.add('done'); busy = null; }
    return { part, p, gather: ease(0, 0.32, p), spread: ease(0.54, 0.8, p), free: ease(0.8, 1, p) };
  }
  part.time = Math.min(GATHER, Math.max(0, part.time + passed * (here ? 1 : -2.5)));
  if (!here && !part.time) { busy = null; return null; }
  return { part, p: 0, gather: ease(0, GATHER, part.time), spread: 0, free: 0 };
}

function frame(now) {
  running = requestAnimationFrame(frame);
  const [width, height, top] = [root.clientWidth, window.innerHeight, headerHeight()];
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) { canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale); canvas.style.width = `${width}px`; current = -1; }
  draw.setTransform(scale, 0, 0, scale, 0, 0);
  draw.clearRect(0, 0, width, height);
  scrolled += (window.scrollY - scrolled) * 0.16;
  if (Math.abs(window.scrollY - scrolled) < 0.3 || Math.abs(window.scrollY - scrolled) > height * 3) scrolled = window.scrollY;

  let chosen = 0;
  parts.forEach((part, i) => { if (part.el.getBoundingClientRect().top < height * 0.5) chosen = i; });
  const active = play(parts[chosen], Math.min(now - before, 50));
  before = now;
  if (chosen !== current) placeNames(chosen, height - top);

  let cellsNow = null;
  if (active) {
    const { part: { shape, stage }, p } = active;
    const box = stage.getBoundingClientRect();
    const size = Math.min((box.width * 0.86) / shape.w, (box.height * 0.92) / shape.h, 24);
    const [x, y] = [box.left + (box.width - shape.w * size) / 2, box.top + (box.height - shape.h * size) / 2];
    cellsNow = { shape, box, size, x, y, sent: ease(0.26, 0.58, p) };
    if (active.part.moves) { // Both servers, with the places that are empty now.
      draw.strokeStyle = '#3b4250';
      draw.globalAlpha = active.gather * (1 - active.spread);
      for (const [cx, cy] of shape.list) for (const over of [0, 18]) draw.strokeRect(x + (cx + over) * size + 1.5, y + cy * size + 1.5, size - 4, size - 4);
    }
  }
  const seconds = now / 1000;
  squares.forEach((s, i) => {
    const loose = { x: s.x * width, y: (((s.y * height + seconds * s.fall - scrolled * (0.05 + s.late * 0.12)) % height) + height) % height };
    let shown = s.seen;
    if (cellsNow) {
      const { shape, box, size, x, y, sent } = cellsNow;
      const cell = shape.list[i];
      const gather = cell ? ease(s.late * 0.45, 0.55 + s.late * 0.45, active.gather) : 0;
      const spread = ease(s.late * 0.4, 0.6 + s.late * 0.4, active.spread);
      const free = ease(s.late * 0.6, 0.4 + s.late * 0.6, active.free);
      let place = loose;
      let side = s.size;
      let colour = s.loose;
      let alpha = s.seen;
      if (cell) {
        let [cx, cy, c] = cell;
        if (active.part.moves) { const t = ease((i / shape.list.length) * 0.7, (i / shape.list.length) * 0.7 + 0.3, sent); cx += 18 * t; cy += Math.sin(t * Math.PI) * (s.late - 0.5) * 5; if (t > 0.5) c = BLUE; }
        place = { x: mix(loose.x, x + cx * size, gather), y: mix(loose.y, y + cy * size, gather) };
        side = mix(s.size, size - 1, gather);
        alpha = mix(s.seen, 1, gather);
        if (gather > 0.35) colour = c;
      }
      if (spread > 0) {
        const [w, h] = [box.width / COLUMNS, box.height / ROWS];
        const target = { x: box.left + (s.place % COLUMNS) * w, y: box.top + Math.floor(s.place / COLUMNS) * h };
        const full = mix(side, Math.max(w, h) + 0.8, spread) * (1 - free);
        const inset = ((Math.max(w, h) + 0.8) - full) / 2 * free;
        if (full > 0.2) {
          draw.globalAlpha = mix(alpha, 1, spread);
          draw.fillStyle = spread > 0.6 ? s.cover : colour;
          draw.fillRect(mix(place.x, target.x, spread) + inset, mix(place.y, target.y, spread) + inset, full, full);
        }
        shown = s.seen * free;
      } else if (gather > 0) {
        draw.globalAlpha = alpha;
        draw.fillStyle = colour;
        draw.fillRect(place.x, place.y, side, side);
        shown = 0;
      }
    }
    if (!shown || (cellsNow && active.spread && loose.x > cellsNow.box.left - 6 && loose.x < cellsNow.box.right && loose.y > cellsNow.box.top - 6 && loose.y < cellsNow.box.bottom)) return; // Never over a picture.
    draw.globalAlpha = shown;
    draw.fillStyle = s.loose;
    draw.fillRect(loose.x, loose.y, s.size, s.size);
  });

  // Along the edge: how much of the page has moved to the other side.
  const steps = Math.floor((height - top) / 14);
  const done = clamp(scrolled / (root.scrollHeight - height)) * steps;
  draw.globalAlpha = 1;
  for (let i = 0; i < steps; i++) { draw.fillStyle = i < done - 1 ? BLUE : i < done ? AMBER : '#2a303b'; draw.fillRect(width - 14, top + 6 + i * 14, 6, 6); }
}

// ---------- phones: every part has its own squares, so they never lag behind the scrolling ----------
const SIDE = 20; // Squares along each side of a picture.
let watcher = null;
function playSmall(part) {
  const { el, stage, shape, job, moves } = part;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  stage.querySelector('canvas')?.remove();
  stage.append(canvas);
  const draw = canvas.getContext('2d');
  const accent = getComputedStyle(el).getPropertyValue('--accent').trim() || BLUE;
  const own = moves ? BLUE : accent; // A move keeps both colours: from orange to blue.
  const count = job ? SIDE * SIDE : shape.list.length + 24;
  const dots = squares.slice(0, count).map((s, i) => ({ ...s, place: i, cover: s.cover === BLUE ? own : s.cover }));
  for (let i = count - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [dots[i].place, dots[j].place] = [dots[j].place, dots[i].place]; }
  const long = job ? PLAY : GATHER * 1.3;
  let time = 0;
  let last = performance.now();
  const step = (now) => {
    if (!canvas.isConnected) return;
    const [width, height] = [stage.clientWidth, stage.clientHeight];
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) { canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale); }
    draw.setTransform(scale, 0, 0, scale, 0, 0);
    draw.clearRect(0, 0, width, height);
    time += Math.min(now - last, 50);
    last = now;
    const p = clamp(time / long);
    const [gather, sent, spread, free] = job ? [ease(0, 0.32, p), ease(0.26, 0.58, p), ease(0.54, 0.8, p), ease(0.8, 1, p)] : [p, 0, 0, 0];
    if (job && p >= 0.8) el.classList.add('shown');
    const size = Math.min((width * 0.8) / shape.w, (height * 0.86) / shape.h, 22);
    const [x, y] = [(width - shape.w * size) / 2, (height - shape.h * size) / 2];
    if (moves) {
      draw.strokeStyle = '#3b4250';
      draw.globalAlpha = gather * (1 - spread);
      for (const [cx, cy] of shape.list) for (const over of [0, 18]) draw.strokeRect(x + (cx + over) * size + 1, y + cy * size + 1, size - 3, size - 3);
    }
    dots.forEach((s, i) => {
      const cell = shape.list[i];
      const near = cell ? ease(s.late * 0.45, 0.55 + s.late * 0.45, gather) : 0;
      let at = [s.x * width, s.y * height];
      let side = s.size;
      let colour = s.loose === BLUE ? own : s.loose;
      let alpha = cell ? 0.6 : 0.35;
      if (cell) {
        let [cx, cy, c] = cell;
        if (moves) { const k = i / shape.list.length; const t = ease(k * 0.7, k * 0.7 + 0.3, sent); cx += 18 * t; cy += Math.sin(t * Math.PI) * (s.late - 0.5) * 5; if (t > 0.5) c = BLUE; }
        at = [mix(at[0], x + cx * size, near), mix(at[1], y + cy * size, near)];
        side = mix(side, size - 1, near);
        alpha = mix(alpha, 1, near);
        if (near > 0.35) colour = c === BLUE && el.classList.contains('hero') ? BLUE : c === BLUE ? own : c;
      }
      const over = ease(s.late * 0.4, 0.6 + s.late * 0.4, spread);
      if (over > 0) {
        const cover = width / SIDE;
        const full = mix(side, cover + 0.8, over) * (1 - ease(s.late * 0.6, 0.4 + s.late * 0.6, free));
        const inset = free ? (cover + 0.8 - full) / 2 : 0;
        at = [mix(at[0], (s.place % SIDE) * cover, over) + inset, mix(at[1], Math.floor(s.place / SIDE) * cover, over) + inset];
        side = full;
        alpha = mix(alpha, 1, over);
        if (over > 0.6) colour = s.cover;
      }
      if (side < 0.2) return;
      draw.globalAlpha = alpha;
      draw.fillStyle = colour;
      draw.fillRect(at[0], at[1], side, side);
    });
    if (p < 1) requestAnimationFrame(step); else if (job) canvas.remove();
  };
  requestAnimationFrame(step);
}
function arrangeSmall(on) {
  watcher?.disconnect();
  root.classList.toggle('phone', on);
  for (const { el, stage } of parts) { stage?.querySelector('canvas')?.remove(); el.classList.remove('shown'); }
  if (!on) return;
  watcher = new IntersectionObserver((seen) => {
    for (const { target, isIntersecting } of seen) if (isIntersecting) { watcher.unobserve(target); playSmall(parts.find((p) => p.stage === target)); }
  }, { threshold: 0.35 });
  for (const { stage, shape, el } of parts) if (shape && el.id !== 'start') watcher.observe(stage);
}
parts[0].stage.addEventListener('click', () => { if (root.classList.contains('phone')) playSmall(parts[0]); });

// MongoMan runs on Windows, so on a phone the useful thing is to send the link to a computer.
if (window.matchMedia('(pointer: coarse)').matches && !/Windows/.test(navigator.userAgent) && (navigator.share || navigator.clipboard)) {
  const said = document.querySelector('.sent');
  for (const button of document.querySelectorAll('.send')) {
    button.hidden = false;
    button.addEventListener('click', async () => {
      const link = document.querySelector('link[rel=canonical]').href;
      try {
        if (navigator.share) { await navigator.share({ title: 'MongoMan', text: 'MongoDB without the command line, for Windows', url: link }); return; }
        await navigator.clipboard.writeText(link);
        button.textContent = 'Link copied';
        said.textContent = 'Paste it in a message to yourself, then open it on your computer.';
      } catch (e) { if (e.name !== 'AbortError') said.textContent = `Open ${link.replace('https://', '')} on your computer.`; }
    });
  }
}

function arrange() {
  cancelAnimationFrame(running);
  root.classList.toggle('live', roomy.matches);
  arrangeSmall(narrow.matches);
  if (!roomy.matches) { canvas.remove(); rail.remove(); return; }
  document.body.append(canvas, rail);
  before = performance.now();
  scrolled = window.scrollY;
  current = -1;
  running = requestAnimationFrame(frame);
}
roomy.addEventListener('change', arrange);
narrow.addEventListener('change', arrange);
arrange();
