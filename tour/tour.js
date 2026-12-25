/* 360° tour viewer: one full-screen quad, cube maps sampled per pixel (WebGL 2). */
(() => {
'use strict';
const ORDER = ['reception', 'dining', 'lobby', 'corridor', 'kitchen', 'kitchen-cooking', 'master-bedroom', 'girls-bedroom', 'kids-bedroom', 'bathroom', 'toilet'];
const FACES = ['r', 'l', 'u', 'd', 'f', 'b'];           // +X -X +Y -Y +Z -Z
const $ = id => document.getElementById(id);
const RAD = Math.PI / 180, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const wrap = a => ((a + 180) % 360 + 360) % 360 - 180;
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(pointer: coarse)').matches;
const rooms = new Map(ORDER.map(s => {
  const r = window.ROOMS.find(r => r.slug === s);
  return [s, r];
}));

const canvas = $('view'), stage = $('stage'), body = document.body;
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
if (!gl) { location.replace('classic.htm'); return; }

/* ---------- drawing ---------- */
const VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p; gl_Position = vec4(p, 0., 1.); }`;
const FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform samplerCube aLo, aHi, bLo, bHi;
uniform mat3 aM, bM;           // view -> image direction, already scaled by field of view
uniform float aSharp, bSharp, mixAB, grade, seed;
vec3 room(samplerCube lo, samplerCube hi, float s, vec3 d){
  return mix(texture(lo, d).rgb, texture(hi, d).rgb, s);
}
void main(){
  vec3 da = aM * vec3(uv, 1.), db = bM * vec3(uv, 1.);
  vec3 c = mix(room(aLo, aHi, aSharp, da), room(bLo, bHi, bSharp, db), mixAB);
  vec3 halo = mix(textureLod(aLo, da, 4.).rgb, textureLod(bLo, db, 4.).rgb, mixAB);
  // Balanced look: ease the orange cast, open the mid-tones, add gentle contrast and light glow.
  vec3 l = pow(c, vec3(2.2)) * vec3(.99, 1.04, 1.16) * 1.1;
  l = l * (1. + l * .16) / (1. + l * .28);
  vec3 g = pow(l, vec3(1. / 2.2));
  g = mix(g, g * g * (3. - 2. * g), .32);
  g = mix(vec3(dot(g, vec3(.2126, .7152, .0722))), g, 1.08);
  g += smoothstep(.72, 1., halo) * .07;
  g *= 1. - .10 * smoothstep(.6, 2., dot(uv, uv));
  c = mix(c, g, grade);
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + seed) * 43758.5453) - .5) / 255.;
  o = vec4(c, 1.);
}`;
const prog = gl.createProgram();
for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
  gl.attachShader(prog, s);
}
gl.bindAttribLocation(prog, 0, 'p'); gl.linkProgram(prog); gl.useProgram(prog);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
const U = {}; for (const n of ['aLo', 'aHi', 'bLo', 'bHi', 'aM', 'bM', 'aSharp', 'bSharp', 'mixAB', 'grade', 'seed']) U[n] = gl.getUniformLocation(prog, n);
['aLo', 'aHi', 'bLo', 'bHi'].forEach((n, i) => gl.uniform1i(U[n], i));
const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
canvas.addEventListener('webglcontextlost', e => e.preventDefault());
canvas.addEventListener('webglcontextrestored', () => location.reload());

/* ---------- loading ---------- */
const HI_SIZE = touch ? 1280 : 2048, KEEP = touch ? 2 : 3;
const frame = () => new Promise(r => requestAnimationFrame(r));
async function loadCube(urls, size, gentle, tick) {
  const images = await Promise.all(urls.map(async u => {
    const res = await fetch(u); if (!res.ok) throw new Error(u + ' ' + res.status);
    const blob = await res.blob();
    const img = await createImageBitmap(blob, size ? { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' } : undefined);
    if (tick) tick(); return img;
  }));
  const tex = gl.createTexture(), n = images[0].width;
  const bind = () => { gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex); };
  bind();
  gl.texStorage2D(gl.TEXTURE_CUBE_MAP, Math.log2(n) + 1 | 0, gl.RGBA8, n, n);
  for (let i = 0; i < 6; i++) {
    if (gentle) await frame();                           // one side per frame keeps motion smooth
    bind(); gl.texSubImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, images[i]);
    images[i].close();
  }
  if (gentle) await frame();
  bind(); gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  if (aniso) gl.texParameterf(gl.TEXTURE_CUBE_MAP, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  return tex;
}
const once = (r, key, make) => r[key] || (r[key] = make().catch(e => { r[key] = null; throw e; }));
const loadLo = (r, tick) => once(r, 'loP', async () => r.lo = await loadCube(FACES.map(f => `media/${r.id}_0/${f}/1/0_0.jpg`), 0, false, tick));
const loadHi = r => once(r, 'hiP', async () => {
  r.hi = await loadCube(FACES.map(f => `tour/img/${r.slug}/${f}.webp`), HI_SIZE === 2048 ? 0 : HI_SIZE, true);
  r.sharp = 0; r.used = performance.now(); trim();
});
function trim() {                                        // free graphics memory of rooms left behind
  const old = [...rooms.values()].filter(r => r.hi && r !== cur && r !== next).sort((a, b) => a.used - b.used);
  while (old.length > KEEP - 1) { const r = old.shift(); gl.deleteTexture(r.hi); r.hi = r.hiP = null; r.sharp = 0; }
}

/* ---------- camera ---------- */
let cur = null, next = null, trans = null, busy = false;
const view = { yaw: 0, pitch: 0, fov: 65 }, goal = { yaw: 0, pitch: 0, fov: 65 }, vel = { yaw: 0, pitch: 0 };
let spin = !calm, spinRate = 0, lastTouch = -1e9, grade = 1, gradeGoal = 1, W = 1, H = 1;
const homeFov = () => W < H ? 82 : 66;
function resize() {
  const d = Math.min(devicePixelRatio || 1, touch ? 1.75 : 2);
  W = stage.clientWidth || 1; H = stage.clientHeight || 1;
  canvas.width = Math.round(W * d); canvas.height = Math.round(H * d);
  gl.viewport(0, 0, canvas.width, canvas.height);
}
function basis(yaw, pitch) {
  const y = yaw * RAD, p = pitch * RAD, cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p);
  return { r: [cy, 0, -sy], u: [-sy * sp, cp, -cy * sp], f: [sy * cp, sp, cy * cp] };
}
function matrix(room, yaw, pitch, fov) {
  const b = basis(yaw, pitch), t = Math.tan(fov * RAD / 2), L = room.level, out = [];
  for (const [v, s] of [[b.r, t * W / H], [b.u, t], [b.f, 1]])
    for (let i = 0; i < 3; i++) out.push((L[i * 3] * v[0] + L[i * 3 + 1] * v[1] + L[i * 3 + 2] * v[2]) * s);
  return out;                                            // column-major
}
function bindRoom(r, unit, M, S, m) {
  gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_CUBE_MAP, r.lo);
  gl.activeTexture(gl.TEXTURE1 + unit); gl.bindTexture(gl.TEXTURE_CUBE_MAP, r.hi || r.lo);
  gl.uniformMatrix3fv(M, false, m); gl.uniform1f(S, r.hi ? r.sharp : 0);
}

/* ---------- doorways ---------- */
let doors = [];
function buildDoors() {
  $('doors').textContent = '';
  doors = cur.links.map(l => {
    const b = document.createElement('button'), name = rooms.get(l.to).name;
    b.className = 'door'; b.setAttribute('aria-label', 'Go to ' + name);
    b.innerHTML = '<span><i><svg viewBox="0 0 24 24"><path d="M12 19V6M6 11l6-6 6 6"/></svg></i></span>';
    b.firstChild.append(name);
    b.onclick = () => { if (!moved) go(l.to, l); };
    $('doors').append(b);
    const y = l.yaw * RAD, p = clamp(l.pitch, -26, 20) * RAD;
    return { b, d: [Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)] };
  });
}
function placeDoors() {
  const c = basis(view.yaw, view.pitch), k = H / 2 / Math.tan(view.fov * RAD / 2), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const { b, d } of doors) {
    const z = dot(d, c.f), x = W / 2 + dot(d, c.r) / z * k, y = H / 2 - dot(d, c.u) / z * k;
    const on = z > .1 && x > -160 && x < W + 40 && y > -40 && y < H + 40;
    if (b.hidden === on) b.hidden = !on;
    if (on) b.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  }
}

/* ---------- moving between rooms ---------- */
function arrive(r) {
  cur = r; r.used = performance.now();
  $('roomName').textContent = r.name;
  document.title = r.name + ' – Ewas Residence Virtual Tour';
  history.replaceState(null, '', '#' + r.slug);
  for (const b of $('rooms').children) {
    const on = b.dataset.room === r.slug; b.setAttribute('aria-current', on);
    if (on) $('rooms').scrollTo({ left: b.offsetLeft - (W - b.offsetWidth) / 2, behavior: calm ? 'auto' : 'smooth' });
  }
  buildDoors();
}
async function settle() {                                // sharpen this room, then prepare the neighbours
  const r = cur;
  try {
    await loadHi(r);
    for (const l of r.links) { if (cur !== r) return; await loadLo(rooms.get(l.to)); }
  } catch (e) { console.warn(e); }
}
const animate = (ms, fn) => new Promise(done => { trans = { t0: performance.now(), ms: calm ? Math.min(ms, 250) : ms, fn, done }; });
async function go(slug, link) {
  const r = rooms.get(slug);
  if (!r || busy || r === cur) return;
  busy = true; vel.yaw = vel.pitch = 0; body.classList.add('moving');
  try {
    const ready = loadLo(r); ready.catch(() => {});
    loadHi(r).catch(e => console.warn(e));
    const y0 = view.yaw, p0 = view.pitch, f0 = view.fov;
    if (link && !calm) {                                 // turn to face the doorway
      const dy = wrap(link.yaw - y0), dp = clamp(link.pitch, -12, 8) - p0;
      await animate(260 + Math.abs(dy) * 5, t => { const e = ease(t); view.yaw = y0 + dy * e; view.pitch = p0 + dp * e; });
    }
    await ready;
    next = r;
    const y1 = link ? link.arrive : r.yaw, a = { yaw: view.yaw, pitch: view.pitch }, f1 = homeFov(), walk = link && !calm;
    await animate(walk ? 1050 : 700, t => {              // step forward while the next room fades in
      const e = ease(t);
      trans.a = [a.yaw, a.pitch, walk ? f0 * (1 - .38 * e) : f0];
      trans.b = [y1, a.pitch * (1 - e), walk ? f1 * (1.2 - .2 * e) : f1];
      trans.mix = walk ? ease(clamp((t - .15) / .7, 0, 1)) : e;
    });
    Object.assign(view, { yaw: y1, pitch: 0, fov: f1 }); Object.assign(goal, view);
    next = null; arrive(r); settle();
  } catch (e) {
    console.error(e); next = null; Object.assign(goal, view); toast('That room could not be loaded. Please try again.');
  }
  trans = null; busy = false; lastTouch = performance.now(); body.classList.remove('moving');
}

/* ---------- main loop ---------- */
let last = performance.now();
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min((now - last) / 1000, .05); last = now;
  if (!cur) return;
  let A = null, B = null, mix = 0;
  if (trans) {
    const T = trans, t = clamp((now - T.t0) / T.ms, 0, 1); T.fn(t);
    A = T.a; B = T.b; mix = T.mix || 0;
    if (t === 1) T.done && (T.done(), T.done = null);
  } else {
    if (!pointers.size) {                                // glide after release
      goal.yaw += vel.yaw * dt; goal.pitch += vel.pitch * dt;
      const f = Math.exp(-dt * 3.2); vel.yaw *= f; vel.pitch *= f;
      if (keys.size) { const s = view.fov * .9 * dt; goal.yaw += s * (keys.has('ArrowRight') - keys.has('ArrowLeft')); goal.pitch += s * (keys.has('ArrowUp') - keys.has('ArrowDown')); lastTouch = now; }
    }
    const idle = spin && !pointers.size && !document.querySelector('.door:hover,.door:focus-visible') && now - lastTouch > 5000;
    spinRate += ((idle ? 3.2 : 0) - spinRate) * (1 - Math.exp(-dt * 1.5)); goal.yaw += spinRate * dt;
    if (spinRate > .5) goal.pitch *= Math.exp(-dt * .35);
    goal.pitch = clamp(goal.pitch, -80, 80);
    const k = 1 - Math.exp(-dt * 16);
    view.yaw += (goal.yaw - view.yaw) * k; view.pitch += (goal.pitch - view.pitch) * k; view.fov += (goal.fov - view.fov) * (1 - Math.exp(-dt * 9));
  }
  for (const r of [cur, next]) if (r && r.hi && r.sharp < 1) r.sharp = Math.min(1, r.sharp + dt * 2.2);
  grade += (gradeGoal - grade) * (1 - Math.exp(-dt * 6));
  A = A || [view.yaw, view.pitch, view.fov];
  bindRoom(cur, 0, U.aM, U.aSharp, matrix(cur, ...A));
  bindRoom(next && B ? next : cur, 2, U.bM, U.bSharp, matrix(next && B ? next : cur, ...(next && B || A)));
  gl.uniform1f(U.mixAB, next && B ? mix : 0); gl.uniform1f(U.grade, grade); gl.uniform1f(U.seed, now % 1000 / 1000);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  if (!trans) placeDoors();
}

/* ---------- input ---------- */
const pointers = new Map(), keys = new Set(); let moved = false, pinch = 0, start = [0, 0];
stage.addEventListener('pointerdown', e => {
  if (busy || e.button) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp }); vel.yaw = vel.pitch = 0;
  if (pointers.size === 1) { moved = false; start = [e.clientX, e.clientY]; Object.assign(goal, { yaw: view.yaw, pitch: view.pitch }); }
  pinch = 0; stage.classList.add('drag');
});
addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId); if (!p || busy) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y, dt = Math.max(e.timeStamp - p.t, 1) / 1000;
  Object.assign(p, { x: e.clientX, y: e.clientY, t: e.timeStamp }); lastTouch = performance.now();
  if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 6) moved = true;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch) zoom(pinch / d); pinch = d; moved = true; return;
  }
  const s = view.fov / H; goal.yaw -= dx * s; goal.pitch += dy * s;
  const k = 1 - Math.exp(-dt * 25);
  vel.yaw += (clamp(-dx * s / dt, -220, 220) - vel.yaw) * k; vel.pitch += (clamp(dy * s / dt, -140, 140) - vel.pitch) * k;
});
const release = e => {
  const p = pointers.get(e.pointerId); if (!p) return;
  if (e.timeStamp - p.t > 80 || pointers.size > 1 || calm) vel.yaw = vel.pitch = 0;
  pointers.delete(e.pointerId); pinch = 0; lastTouch = performance.now();
  if (!pointers.size) stage.classList.remove('drag');
};
addEventListener('pointerup', release); addEventListener('pointercancel', release);
function zoom(f) { goal.fov = clamp(goal.fov * f, 34, 92); lastTouch = performance.now(); }
stage.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY * (e.deltaMode ? 30 : 1), -120, 120) * .0012)); }, { passive: false });
stage.addEventListener('dblclick', e => { if (!e.target.closest('.door')) goal.fov = goal.fov < homeFov() - 8 ? homeFov() : 42; });
addEventListener('keydown', e => {
  if ($('about').open || body.classList.contains('intro') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.startsWith('Arrow') && !e.target.closest('#rooms,#tools')) { keys.add(e.key); e.preventDefault(); }
  else if (e.key === '+' || e.key === '=') zoom(.88); else if (e.key === '-') zoom(1.14);
});
addEventListener('keyup', e => keys.delete(e.key)); addEventListener('blur', () => keys.clear());
addEventListener('resize', resize);
addEventListener('hashchange', () => go(location.hash.slice(1)));

/* ---------- interface ---------- */
let toastTimer; function toast(t) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 2600); }
for (const r of rooms.values()) {
  const b = document.createElement('button'); b.dataset.room = r.slug;
  b.innerHTML = `<img src="tour/img/${r.slug}/thumb.webp" alt="" width="132" height="78" draggable="false">`; b.append(r.name);
  b.onclick = () => go(r.slug); $('rooms').append(b);
}
$('rooms').addEventListener('wheel', e => { $('rooms').scrollLeft += e.deltaY; }, { passive: true });
const press = (b, on) => b.setAttribute('aria-pressed', on);
$('bLight').onclick = () => { gradeGoal = gradeGoal ? 0 : 1; press($('bLight'), !!gradeGoal); toast(gradeGoal ? 'Balanced colours' : 'Original render colours'); };
press($('bSpin'), spin);
$('bSpin').onclick = () => { spin = !spin; press($('bSpin'), spin); if (spin) lastTouch = -1e9; };
let music, fade;
$('bMusic').onclick = async () => {
  if (!music) { music = new Audio('media/audio_25EB6C4C_3F2A_EC93_41CD_02D00743479D.mp3'); music.loop = true; music.volume = 0; }
  const on = $('bMusic').getAttribute('aria-pressed') !== 'true'; press($('bMusic'), on); clearInterval(fade);
  if (on) try { await music.play(); } catch { press($('bMusic'), false); return; }
  fade = setInterval(() => { music.volume = clamp(music.volume + (on ? .02 : -.04), 0, .45); if (on ? music.volume >= .45 : music.volume <= 0) { clearInterval(fade); if (!on) music.pause(); } }, 40);
};
$('bShare').onclick = async () => {
  const d = { title: document.title, url: location.href };
  try { if (touch && navigator.share) await navigator.share(d); else { await navigator.clipboard.writeText(d.url); toast('Link to this room copied'); } }
  catch (e) { if (e.name !== 'AbortError') toast('Copy the link from the address bar'); }
};
$('bInfo').onclick = $('bMark').onclick = () => $('about').showModal();
$('about').addEventListener('click', e => { if (e.target === $('about')) $('about').close(); });
if (document.fullscreenEnabled) $('bFull').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
else $('bFull').hidden = true;
const menu = on => $('bMenu').setAttribute('aria-expanded', on);   // phones only
$('bMenu').onclick = () => menu($('bMenu').getAttribute('aria-expanded') !== 'true');
addEventListener('pointerdown', e => { if (!e.target.closest('#tools,#bMenu')) menu(false); });
addEventListener('keydown', e => { if (e.key === 'Escape') menu(false); });
for (const id of ['bShare', 'bInfo', 'bFull']) $(id).addEventListener('click', () => menu(false));

/* ---------- start ---------- */
(async () => {
  resize();
  const first = rooms.get(location.hash.slice(1)) || rooms.get('reception');
  let n = 0;
  try { await loadLo(first, () => { $('bar').firstElementChild.style.transform = `scaleX(${++n / 6})`; }); }
  catch (e) {
    console.error(e);
    $('start').firstElementChild.textContent = 'Unable to load';
    document.querySelector('#intro p').textContent = location.protocol === 'file:' ? 'This tour must be opened from a web server, not directly from a folder.' : 'Please check your connection and reload the page.';
    return;
  }
  Object.assign(view, { yaw: first.yaw, pitch: 0, fov: homeFov() }); Object.assign(goal, view);
  arrive(first); requestAnimationFrame(tick); settle();
  $('bar').style.opacity = 0; $('start').disabled = false; $('start').firstElementChild.textContent = 'Start the tour';
  $('start').onclick = () => { body.classList.remove('intro'); lastTouch = performance.now(); stage.focus({ preventScroll: true }); };
})();
})();
