/* The 3D version of the hub: joins the page (app.js) to the engine (world.js).

   app.js stays in charge of everything it always did: tools, groups, the form,
   links, storage, settings. While this version is on screen it hands over two
   things through `view`: drawing the wheel and turning it. Both are classic
   scripts and share their top-level names (slots, current, rotation, ...). */
(function () {
  "use strict";
  if (window.Hub3D) return;
  const TW = window.ThermalWorld,
    { clamp, lerp, smooth } = TW,
    TAU = Math.PI * 2,
    root = document.documentElement;
  const stage = $("stage"),
    pad = $("exhibit"),
    cars = $("cars");
  let canvas = $("world");
  const upright = matchMedia("(max-width: 560px), (max-aspect-ratio: 1/1)"); // as in hub.css
  const HANG = TW.WHEEL.R_CABIN + TW.WHEEL.R_RING + 0.2; // hub to the top of the highest cabin

  let world = null,
    making = null,
    session = 0, // a new number for every open() and close()
    running = false,
    raf = 0,
    last = 0;

  // ---- own settings ------------------------------------------------------------------
  const own = { quality: "auto" };
  const QUALITY = ["auto", "high", "medium", "low"];
  let found = null; // what "auto" has settled on, on this screen: { tier, screen, at }
  try {
    const saved = JSON.parse(localStorage.getItem("hub3d") || "{}");
    if (QUALITY.includes(saved.quality)) own.quality = saved.quality;
    if (QUALITY.indexOf(saved.found?.tier) > 0) found = saved.found;
    const asked = new URLSearchParams(location.search).get("quality");
    if (QUALITY.includes(asked)) own.quality = asked;
  } catch {}
  const qualityInputs = [...document.querySelectorAll('input[name="quality"]')];
  const syncOwn = () => qualityInputs.forEach((i) => (i.checked = i.value === own.quality));
  function keepOwn() {
    syncOwn();
    try {
      localStorage.setItem("hub3d", JSON.stringify({ ...own, found }));
    } catch {}
  }
  function setQuality(value) {
    own.quality = value;
    found = null; // choosing "auto" again measures again
    keepOwn();
    pace.reset();
    world?.setTier(startTier());
  }
  syncOwn();
  qualityInputs.forEach((i) => i.addEventListener("change", () => setQuality(i.value)));
  $("blur-reset").addEventListener("click", () => running && setQuality("auto"));

  // What the graphics card should manage. The name only decides where to begin;
  // `pace` measures the rest.
  let guess = null;
  function guessTier() {
    if (guess) return guess;
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) return (guess = "draft");
    const info = gl.getExtension("WEBGL_debug_renderer_info"),
      name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    const small = matchMedia("(pointer: coarse)").matches || innerWidth < 700,
      strong = /GeForce|RTX|GTX|Quadro|NVIDIA|Radeon (RX|Pro)|FirePro|Apple M\d/i.test(name) && !/GeForce (MX|GT|\d{3}M)/i.test(name);
    return (guess = strong && !small ? "high" : "medium");
  }
  const DAY = 864e5;
  const screenKey = () => Math.round((innerWidth * innerHeight * devicePixelRatio ** 2) / 4e5);
  const known = () => found && found.screen === screenKey() && Date.now() - found.at < 14 * DAY;
  function startTier() {
    if (own.quality !== "auto") return own.quality;
    return guessTier() !== "draft" && known() ? found.tier : guess;
  }

  // Finds the best quality the graphics card can keep up with. It goes down at the
  // first sign during the entrance, later on only when the picture stays slow; it
  // goes up by one level when everything runs smoothly, once.
  const ORDER = ["high", "medium", "low"],
    COST = { high: 1, medium: 0.55, low: 0.28, draft: 0.1 };
  const pace = {
    reset() {
      Object.assign(this, { times: [], sum: 0, skip: 4, slow: 0, fast: 0, from: null, before: 0, tried: false, done: false });
    },
    settle() {
      this.done = true;
      if (!ORDER.includes(world.tier) || (known() && found.tier === world.tier)) return;
      found = { tier: world.tier, screen: screenKey(), at: Date.now() };
      keepOwn();
    },
    watch(dt) {
      if (own.quality !== "auto" || this.skip-- > 0) return;
      this.sum += dt;
      if (this.times.push(dt) < 12 && this.sum < 0.8) return;
      const typical = this.times.sort((a, b) => a - b)[this.times.length >> 1],
        at = ORDER.indexOf(world.tier);
      this.times = [];
      this.sum = 0;
      if (this.before && typical > this.before * 0.88 && typical < 1 / 27) {
        // no faster after the step down: the display itself is the limit
        world.setTier(this.from);
        this.before = 0;
        this.settle();
        return;
      }
      this.before = 0;
      const slow = typical > 1 / 42;
      this.slow = slow ? this.slow + 1 : 0;
      this.fast = typical < 1 / 50 ? this.fast + 1 : 0;
      if (intro) {
        if (!slow) return;
      } else if (this.fast > 5 && !this.done) {
        // room for more? A level that failed before is not tried again
        if (at < 1 || this.tried || known()) return this.settle();
        this.tried = true;
        this.fast = 0;
        this.skip = 6;
        world.setTier(ORDER[at - 1]);
        return;
      } else if (this.slow < (this.tried && !this.done ? 2 : 5)) return;
      this.slow = this.fast = 0;
      this.skip = 4; // new buffers
      // straight to the level that should fit, not one by one
      const next = ORDER.slice(at + 1).find((t) => typical * (COST[t] / COST[world.tier]) < 1 / 50) || ORDER[ORDER.length - 1];
      if (at >= 0 && next !== world.tier) {
        this.from = world.tier;
        this.before = typical;
        this.tried = true;
        this.done = false;
        world.setTier(next);
        return;
      }
      if (intro) return;
      if (!this.done && typical > 1 / 18) note("這台電腦畫立體版有點吃力。", "改用原版", () => setVersion("classic", true));
      this.settle();
    },
  };
  pace.reset();

  // ---- where things go on the screen --------------------------------------------------------
  const spot = { left: 0, top: 0 }; // the stage, in the picture
  let rest = null, // resting place of the exhibit
    shown = null; // eases towards it when only the text has changed
  // where the wheel belongs, from the page alone
  function locate() {
    const W = root.clientWidth,
      tall = upright.matches,
      s = stage.getBoundingClientRect(),
      p = pad.getBoundingClientRect(),
      lift = tall ? scrollY : 0;
    if (!s.width) return false;
    // as high as the page, in steps: a longer text must not resize the picture
    if (!tall) canvas.style.height = "";
    else {
      const need = Math.ceil(canvas.parentElement.clientHeight / 160) * 160;
      if (need > place.H || W !== place.W || !place.stacked) canvas.style.height = need + "px";
    }
    spot.left = s.left;
    spot.top = s.top + lift;
    let k, hy;
    if (tall) {
      const head = parseFloat(getComputedStyle(root).getPropertyValue("--top")) || 58;
      k = Math.min((s.height - head - 12) / (HANG + 15.4), s.width / 25.8);
      hy = spot.top + head + 8 + HANG * k;
    } else {
      k = Math.min((s.height * 0.735) / 24.7, s.width / 25.8);
      // low windows: the highest cabin stays below the header's middle
      hy = spot.top + Math.max(s.height * 0.455, 44 + HANG * k);
    }
    rest = {
      ex: p.left + p.width / 2,
      ey: p.top + lift + p.height * 0.5,
      er: Math.max(24, Math.min(p.width / 2.45, p.height / 2.5)),
    };
    Object.assign(place, {
      W,
      H: canvas.clientHeight || innerHeight,
      view: innerHeight,
      hx: s.left + s.width / 2,
      hy,
      k,
      stacked: tall,
    });
    return true;
  }
  function measure(snap = true) {
    if (!world || !locate()) return;
    if (snap || !shown) shown = { ...rest };
    measureLabels();
  }
  let labels = []; // half widths, to keep the labels on the screen
  const line = document.createRange();
  function measureLabels() {
    const spans = [...cars.children].map((c) => c.lastElementChild);
    spans.forEach((s) => (s.style.width = ""));
    if (cars.classList.contains("tight")) {
      // a plate with two lines is as wide as the longer one
      const wide = spans.map((s) => {
        line.selectNodeContents(s);
        return Math.max(...[...line.getClientRects()].map((r) => r.width));
      });
      spans.forEach((s, i) => (s.style.width = Math.ceil(wide[i]) + 13 + "px"));
    }
    labels = spans.map((s) => s.offsetWidth / 2 + 5);
  }
  const place = { W: 1, H: 1, view: 1, hx: 0, hy: 0, k: 1, stacked: false };
  // window -> picture: on upright screens the picture scrolls with the page
  const lift = () => (place.stacked ? scrollY : 0);
  let seenPad = 0;
  // With 125 % scaling and the like, only the browser knows how many pixels the
  // canvas really covers; one more or less would blur the whole picture.
  const exact = new ResizeObserver(([entry]) => {
    const box = entry.devicePixelContentBoxSize?.[0];
    if (!box || entry.target !== canvas) return;
    Object.assign(place, { pw: box.inlineSize, ph: box.blockSize });
  });
  function watchPixels() {
    try {
      exact.observe(canvas, { box: "device-pixel-content-box" });
    } catch {} // Safari: the rounded size is right there
  }
  const sizes = new ResizeObserver(() => measure(Math.abs(pad.clientWidth - seenPad) > 1 && ((seenPad = pad.clientWidth), true)));
  addEventListener("resize", () => running && measure());
  addEventListener("scroll", () => running && !place.stacked && measure(), { passive: true });

  // ---- the tools, as exhibits ------------------------------------------------------------------
  const kindOf = (t) => {
    if (t === add) return "+";
    const i = defaults.findIndex((d) => d.id === t.id);
    return i < 0 || i > 6 ? "custom" : i + 1;
  };
  let goal = null, // where the wheel is going, or null while it cruises
    spin = 0, // rad / s
    glide = 0, // 0..1, how much of the cruising speed is reached
    seen = 0, // the rotation drawn last
    said = null, // tool the text shows
    pulse = null;
  // The wheel turns on and on: of all the turns that bring cabin i to the top,
  // the one nearest to `from` (both counted in cabins).
  function nearest(i, from) {
    const n = slots.length;
    let d = mod(i - from, n);
    if (d > n / 2) d -= n;
    return Math.round(from + d);
  }
  function turnTo(i) {
    const gap = TAU / slots.length;
    goal = -nearest(i, -(goal ?? rotation) / gap) * gap;
    if (reduce.matches) {
      rotation = goal;
      goal = null;
      spin = 0;
    }
  }
  const api = {
    // The text and the link change at once; the wheel follows.
    choose(i) {
      current = target = i;
      turnTo(i);
      preview();
    },
    preview(t) {
      if (intro === null || intro.flown) world.show.select(current);
      if (said === t.id) return;
      const first = said === null;
      said = t.id;
      $("name").classList.toggle("long", t.name.length > 24);
      if (!first) say();
      pulse = { i: current, t: 0 };
    },
    // app.js has rebuilt the cabins: another group, a new or a shared tool
    render() {
      rotation = seen;
      goal = null;
      spin = 0;
      fill();
      measure(false);
      turnTo(current);
    },
    scrub(index) {
      hand = index;
    },
  };
  function fill() {
    [...cars.children].forEach((c, i) => c.style.setProperty("--i", i));
    world.wheel.setCount(slots.length);
    world.show.setItems(slots.map((t) => ({ id: t.id, kind: kindOf(t), tool: t })));
  }
  function say() {
    if (reduce.matches || root.dataset.stage !== "live") return;
    const out = "cubic-bezier(.16,1,.3,1)";
    const h = $("name");
    h.classList.add("cooling");
    const a = h.animate([{ backgroundPosition: "100% 0" }, { backgroundPosition: "0% 0" }], {
      duration: 1150,
      easing: "cubic-bezier(.3,.7,.2,1)",
    });
    h.cooling?.cancel();
    h.cooling = a;
    a.onfinish = () => h.classList.remove("cooling");
    [$("fig"), $("category"), $("en"), $("summary"), $("launch")].forEach((el, i) =>
      el.animate(
        [
          { opacity: 0, transform: "translateY(12px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 620, delay: i * 55, easing: out, fill: "backwards" },
      ),
    );
  }

  // ---- hour of the day ----------------------------------------------------------------------------
  const PHASE = { day: 0, dusk: 1, night: 2 };
  let phase = 0,
    drift = 0,
    hand = null; // position of the sliding selector while it is dragged
  function clockPhase(now = new Date()) {
    const h = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
    if (h < 12) return 2 - 2 * smooth(5.2, 6.7, h);
    return smooth(16.5, 17.4, h) + smooth(18.3, 19.2, h);
  }
  function wantedPhase() {
    const now = mode === "auto" ? clockPhase() : PHASE[mode];
    if (hand === null) return now;
    return hand < 1 ? lerp(clockPhase(), 0, hand) : hand - 1;
  }

  // ---- the pointer over the scene -----------------------------------------------------------------------
  let over = false, // the pointer is on the scene, not on a control
    moved = 0,
    pointer = { x: 0, y: 0 };
  const PRINT = "header, .info, .actions, .tool-nav, .settings-panel, dialog, .wheelFoot button, #note, .car span";
  addEventListener("pointermove", (e) => {
    if (!running) return;
    touched(e);
    if (e.pointerType === "touch") return;
    pointer.x = e.clientX;
    pointer.y = e.clientY + lift();
    moved = performance.now();
    over = !(e.target instanceof Element && e.target.closest(PRINT));
    world.state.lookX = clamp((pointer.x / place.W) * 2 - 1, -1, 1);
    world.state.lookY = clamp((pointer.y / place.H) * 2 - 1, -1, 1);
  });
  root.addEventListener("pointerleave", () => {
    over = false;
    if (running) world.state.lookX = world.state.lookY = 0;
  });
  document.addEventListener("keydown", (e) => running && touched(e));

  // ---- turning the wheel by hand ------------------------------------------------------------------------------
  let grip = null;
  const angleAt = (e) => Math.atan2(e.clientX - place.hx, place.hy - e.clientY - lift());
  stage.addEventListener("pointerdown", (e) => {
    if (!running || !e.isPrimary || e.button !== 0) return;
    const r = Math.hypot(e.clientX - place.hx, e.clientY + lift() - place.hy) / place.k;
    grip = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      angle: angleAt(e),
      round: r > 3.4 && r < 13.4, // on the rim the wheel follows the hand around the hub
      from: rotation,
      index: nearest(current, (-rotation * slots.length) / TAU),
      goal,
      time: performance.now(),
      moved: false,
    };
    suppressClick = false;
  });
  addEventListener("pointermove", (e) => {
    if (!running || grip?.id !== e.pointerId) return;
    if (!grip.moved) {
      if (Math.hypot(e.clientX - grip.x, e.clientY - grip.y) < 5) return;
      grip.moved = true;
      grip.angle = angleAt(e);
      grip.lastX = e.clientX;
      grip.from = rotation;
      goal = null;
      spin = 0;
      document.body.classList.add("grabbing");
    }
    const now = performance.now(),
      a = angleAt(e),
      step = grip.round ? mod(a - grip.angle + Math.PI, TAU) - Math.PI : (e.clientX - grip.lastX) / (place.k * 9),
      dt = Math.max(now - grip.time, 4) / 1000;
    rotation += step;
    spin = lerp(spin, clamp(step / dt, -7, 7), clamp(dt * 16, 0.1, 1));
    grip.angle = a;
    grip.lastX = e.clientX;
    grip.time = now;
  });
  function letGo(e) {
    if (!running || grip?.id !== e.pointerId) return;
    const g = grip;
    grip = null;
    document.body.classList.remove("grabbing");
    if (!g.moved) return;
    const gap = TAU / slots.length,
      turned = rotation - g.from,
      far = Math.abs(e.clientX - g.x) > 30 || Math.abs(turned) > gap * 0.4;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 100);
    if (e.type === "pointercancel" || !far || !turned) {
      // a short tug changes nothing
      goal = null;
      turnTo(current);
      return;
    }
    if (performance.now() - g.time > 90) spin = 0; // held still before letting go
    const thrown = Math.round(-(rotation + spin * 0.3) / gap),
      index = turned < 0 ? Math.max(thrown, g.index + 1) : Math.min(thrown, g.index - 1);
    goal = -index * gap;
    if (reduce.matches) {
      rotation = goal;
      goal = null;
      spin = 0;
    }
    current = target = mod(index, slots.length);
    preview();
  }
  addEventListener("pointerup", letGo);
  addEventListener("pointercancel", letGo);

  // ---- turning the exhibit by hand ------------------------------------------------------------------------------------
  let held = null;
  pad.addEventListener("pointerdown", (e) => {
    if (!running || !e.isPrimary || e.button !== 0) return;
    held = { id: e.pointerId, x: e.clientX, y: e.clientY, time: performance.now() };
    pad.setPointerCapture(e.pointerId);
    world.show.grab();
    document.body.classList.add("grabbing");
  });
  pad.addEventListener("pointermove", (e) => {
    if (held?.id !== e.pointerId) return;
    const now = performance.now(),
      r = Math.max(shown.er, 1);
    world.show.drag((e.clientX - held.x) / r, (e.clientY - held.y) / r, (now - held.time) / 1000);
    Object.assign(held, { x: e.clientX, y: e.clientY, time: now });
  });
  for (const type of ["pointerup", "pointercancel"])
    pad.addEventListener(type, (e) => {
      if (held?.id !== e.pointerId) return;
      held = null;
      world.show.release();
      document.body.classList.remove("grabbing");
    });

  // ---- a warm spot under the pointer on the main button --------------------------------------------------------------------
  $("launch").addEventListener("pointermove", (e) => {
    if (!running) return;
    const b = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", e.clientX - b.left + "px");
    e.currentTarget.style.setProperty("--my", e.clientY - b.top + "px");
  });

  // ---- entrance ------------------------------------------------------------------------------------------------------------------
  // The first time the camera starts close to the mark. Later (reloading, coming
  // from the original) the text stays and the wheel goes up where it stands.
  let intro = null;
  const NEAR = 0.86; // the short entrance begins at this part of the way
  function markHub() {
    if (!locate()) return;
    const e = NEAR,
      size = (2 * 2.12 * place.k * 70) / lerp(17, 70, e); // as TW.createWorld's pose()
    root.style.setProperty("--hub-x", lerp(place.W / 2, place.hx, e).toFixed(1) + "px");
    root.style.setProperty("--hub-y", (lerp(place.view * 0.47, place.hy, e) - lift()).toFixed(1) + "px");
    root.style.setProperty("--hub-w", size.toFixed(1) + "px");
  }
  function begin(full) {
    intro = {
      t: 0,
      full,
      rate: 1,
      placed: false,
      flown: false,
      spoken: false,
    };
    world.show.select(-1);
    world.show.settle();
    world.show.wantReady = world.show.ready = 0;
    if (reduce.matches) {
      finish();
      return;
    }
    // The city, harbour and ridge rise out of the sea a moment later; the Delta
    // building is there from the first picture on.
    const name = root.dataset.backdrop;
    if (!full || name === "none" || (name === "delta" && world.photo.ready)) {
      intro.placed = true;
      setPlace();
      world.photo.settle();
      if (!full) world.places.settle();
    }
    act(0);
  }
  function act(dt) {
    const I = intro;
    I.t += dt * I.rate;
    if (!I.full) {
      world.shot.t = lerp(NEAR, 1, smooth(0.2, 1.9, I.t));
      world.shot.soft = 1;
      world.state.build = smooth(0.1, 1.7, I.t);
      if (!I.flown && I.t > 0.8) {
        I.flown = true;
        world.show.wantReady = 1;
        world.show.select(current);
      }
      if (I.t > 0.95) root.dataset.stage = "live"; // the labels follow their cabins
      if (I.t > 2) finish();
      return;
    }
    // the camera backs off at a steady perceived speed
    const u = smooth(0.5, 3.7, I.t),
      e = u * u * (3 - 2 * u) * 0.35 + u * 0.65;
    world.shot.t = (Math.pow(70 / 17, e) - 1) / (70 / 17 - 1);
    world.state.build = smooth(0.6, 3.4, I.t);
    world.shot.soft = smooth(1.5, 3.2, I.t); // the focus moves from the backdrop to the wheel
    if (!I.placed && I.t > 0.8) {
      I.placed = true;
      setPlace();
    }
    if (!I.flown && I.t > 2.75) {
      I.flown = true;
      world.show.wantReady = 1;
      world.show.select(current);
    }
    if (!I.spoken && I.t > 2.55) {
      I.spoken = true;
      root.dataset.stage = "live";
      say();
    }
    if (I.t > 3.8) finish();
  }
  function finish() {
    if (!intro.placed) setPlace();
    intro = null;
    world.shot.t = world.shot.soft = world.state.build = 1;
    world.show.wantReady = 1;
    world.show.select(current);
    if (reduce.matches) world.show.settle();
    root.dataset.stage = "live";
  }
  let placeName = null;
  function setPlace() {
    placeName = root.dataset.backdrop;
    world.setPlace(placeName);
  }
  // any key, click or scroll hurries the entrance along
  let awake = 0;
  function touched(e) {
    awake = performance.now();
    if (intro && e.type !== "pointermove") intro.rate = 6;
  }
  for (const type of ["pointerdown", "wheel"]) addEventListener(type, (e) => running && touched(e), { passive: true });

  // ---- one step ---------------------------------------------------------------------------------------------------------------------
  const TETRA = {};
  function sync() {
    // settings are read where app.js keeps them
    const w = world.wheel;
    if (TETRA.radius !== tetraOpts.radius) w.setTetraRadius((TETRA.radius = tetraOpts.radius));
    if (TETRA.period !== tetraOpts.period) w.setTetraPeriod((TETRA.period = tetraOpts.period));
    if (TETRA.mode !== tetraOpts.mode) w.setMode((TETRA.mode = tetraOpts.mode));
    world.state.blur = blurPct;
    if ((!intro || intro.placed) && placeName !== root.dataset.backdrop) setPlace();
  }
  function turn(dt) {
    const n = slots.length;
    if (grip?.moved) {
      // rotation follows the hand
    } else if (goal !== null) {
      const w = 5.4,
        h = dt / 4;
      for (let i = 0; i < 4; i++) {
        spin += (w * w * (goal - rotation) - 2 * w * spin) * h;
        rotation += spin * h;
      }
      if (Math.abs(goal - rotation) < 3e-4 && Math.abs(spin) < 3e-3) {
        rotation = goal;
        goal = null;
        spin = glide = 0;
      }
    } else {
      const free =
        !intro && !hoveredCar && !held && world.show.turn.idle > 3 && !document.hidden && !$("dialog").open && !reduce.matches;
      glide += ((free ? 1 : 0) - glide) * (1 - Math.exp(-dt * (free ? 1.1 : 7)));
      if (!free && glide < 0.01) glide = 0;
      if (glide) {
        rotation -= (glide * dt * TAU) / (revolutionMs / 1000);
        // the last arrival stays selected until the next cabin crosses twelve o'clock
        const arrived = mod(Math.floor((-rotation * n) / TAU + 1e-6), n);
        if (arrived !== current) {
          current = target = arrived;
          preview();
        }
      }
    }
    seen = rotation;
  }
  const spotOf = {};
  let size = 0;
  function dress(dt) {
    const kids = cars.children,
      ease = 1 - Math.exp(-dt * 11);
    const d = 2 * TW.WHEEL.R_GLOBE * world.cam.scale;
    if (Math.abs(d - size) > 0.4) {
      cars.style.setProperty("--d", (size = d).toFixed(1) + "px");
      cars.classList.toggle("tight", d < 74);
      measureLabels();
    }
    for (let i = 0; i < kids.length; i++) {
      const el = kids[i],
        c = world.wheel.cabins[i];
      const want = hoveredCar === el || el.matches(":focus-visible") ? 1 : 0;
      c.hover += (want - c.hover) * ease;
      c.scale = 1 + 0.07 * c.hover;
      world.cabin(i, spotOf);
      el.style.transform = `translate3d(${(spotOf.x - spot.left - d / 2).toFixed(1)}px,${(spotOf.y - spot.top - d / 2).toFixed(1)}px,0)`;
      const half = labels[i] || 0,
        shift = Math.round(Math.max(0, half - spotOf.x) - Math.max(0, spotOf.x + half - place.W));
      if (el.shift !== shift) el.style.setProperty("--shift", (el.shift = shift) + "px");
    }
  }
  function warm(dt, now) {
    // the pointer warms the lamps of the wheel
    if (over && !intro && now - moved < 3200) {
      const p = world.onWheel(pointer.x, pointer.y),
        r = Math.hypot(p.x, p.y);
      if (r > 2.4 && r < 9) world.wheel.heat.inject(p.x, p.y, 2.6 * dt, 0.8);
    }
    if (pulse) {
      pulse.t += dt / 0.6;
      if (pulse.t < 1) world.wheel.pulseAt(pulse.i, pulse.t, dt * 60);
      else pulse = null;
    }
  }
  function hour(dt) {
    const want = wantedPhase(),
      w = hand === null ? 2.6 : 11;
    if (reduce.matches) {
      if (phase !== want) world.setPhase((phase = want));
      drift = 0;
    } else if (Math.abs(want - phase) > 1e-4 || Math.abs(drift) > 1e-4) {
      const h = dt / 2;
      for (let i = 0; i < 2; i++) {
        drift += (w * w * (want - phase) - 2 * w * drift) * h;
        phase += drift * h;
      }
      if (Math.abs(want - phase) < 6e-4 && Math.abs(drift) < 1e-3) {
        phase = want;
        drift = 0;
      }
      world.setPhase(clamp(phase, 0, 2));
    }
    const tone = phase > 0.6 ? "dark" : "light";
    if (root.dataset.tone !== tone) root.dataset.tone = tone;
  }
  // ---- the glass controls ---------------------------------------------------------------------------------------------------------------
  // The page lays them out and writes on them, the picture draws the glass: see
  // glass.js. Read once per frame, so the panes follow every move of the page.
  const header = document.querySelector("header"),
    [gear, uiSwitch, picker3D] = [".settings-btn", ".ui-switch", ".scene-picker"].map((s) => header.querySelector(s)),
    chosen = [uiSwitch.querySelector('[value="3d"]').parentElement, header.querySelector(".scene-drop i")];
  const pane = { panes: [], drops: [], show: 0, join: 0, dark: 0, t: 0, x: null, vx: 0 };
  const boxOf = (el, grow = 1) => {
    const r = el.getBoundingClientRect(),
      half = r.width / 2;
    return { x: r.left + half, y: r.top + r.height / 2 + lift(), w: half * grow, h: r.height / 2 };
  };
  function glaze(dt) {
    const still = reduce.matches,
      live = root.dataset.stage === "live" || "again" in root.dataset ? 1 : 0;
    pane.t = still ? live : clamp(pane.t + (live ? dt : -dt) / 0.95, 0, 1);
    pane.show = 1 - (1 - pane.t) ** 3;
    // they arrive as one body of water and draw apart
    const apart = smooth(0.05, 1, pane.t);
    pane.join = 34 * (1 - apart);
    pane.panes = [uiSwitch, gear, picker3D].map((el) => boxOf(el, lerp(0.72, 1, apart)));
    pane.drops = chosen.map((el) => boxOf(el, lerp(0.6, 1, apart)));
    if (gear.getAttribute("aria-expanded") === "true") pane.drops.push(boxOf(gear));
    // a drop that hurries along becomes long and thin
    const d = pane.drops[1],
      v = pane.x === null || still ? 0 : clamp((d.x - pane.x) / Math.max(dt, 0.004), -900, 900);
    pane.x = d.x;
    pane.vx += (v - pane.vx) * (1 - Math.exp(-dt * 16));
    const long = Math.abs(pane.vx) / 900;
    d.w += 13 * long;
    d.h -= 3.5 * long;
    d.x -= Math.sign(pane.vx) * 7 * long;
    const dark = root.dataset.tone === "dark" ? 1 : 0;
    pane.dark = still ? dark : clamp(pane.dark + Math.sign(dark - pane.dark) * dt * 3.4, 0, 1);
    if (Math.abs(dark - pane.dark) < 0.02) pane.dark = dark;
    world.state.panes = pane;
    pane.print = [...pane.panes, ...pane.drops].map((b) => Math.round(b.x * 4) + " " + Math.round(b.y * 4)).join() + pane.dark + pane.show;
  }
  // Without motion there is nothing to redraw until something changes.
  let print = "",
    quiet = 0;
  function changed() {
    if (!reduce.matches) return true;
    const s = [phase, rotation, blurPct, placeName, place.W, place.H, place.pw, place.hy, shown.ey, shown.er, current, world.tier, slots.length, TETRA.radius, TETRA.mode, pane.print].join();
    quiet = s === print ? quiet + 1 : 0;
    print = s;
    return quiet < 12 || quiet % 40 === 0;
  }
  let odd = false;
  function tick(now) {
    if (!running) return;
    raf = requestAnimationFrame(tick);
    const real = (now - last) / 1000;
    // nobody has touched anything for a while: every second frame is enough
    odd = !odd;
    if (odd && !intro && goal === null && now - awake > 25000 && real < 0.03) return;
    last = now;
    const dt = clamp(real, 0.001, 0.09);
    step(dt, now);
    if (now - awake < 25000) pace.watch(real);
  }
  function step(dt, now) {
    if (intro) act(dt);
    sync();
    world.state.moving = !reduce.matches;
    world.places.setStill(reduce.matches);
    world.photo.setStill(reduce.matches);
    turn(dt);
    hour(dt);
    const k = reduce.matches ? 1 : 1 - Math.exp(-dt * 7);
    for (const key in rest) shown[key] += (rest[key] - shown[key]) * k;
    world.setLayout({ ...place, ...shown });
    world.state.rotation = rotation;
    world.state.active = current;
    warm(dt, now);
    glaze(dt);
    if (changed()) world.frame(dt);
    dress(dt);
  }

  // ---- on and off ------------------------------------------------------------------------------------------------------------------------
  async function make() {
    const w = await TW.createWorld(canvas, { tier: startTier() });
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      if (world !== w) return;
      // a canvas keeps its lost context: start over on a new one next time
      const fresh = canvas.cloneNode();
      canvas.replaceWith(fresh);
      canvas = fresh;
      close();
      world = making = null;
      if (is3D()) leave3D("顯示卡暫時無法使用，已改用原版。");
    });
    return w;
  }
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function open() {
    const mine = ++session;
    if (running) return;
    root.dataset.stage = "boot";
    const again = "again" in root.dataset;
    if (again) markHub();
    const slow = setTimeout(() => root.toggleAttribute("data-slow", true), 2600);
    try {
      making ||= make();
      world = await making;
    } catch (error) {
      making = null;
      throw error;
    } finally {
      clearTimeout(slow);
    }
    if (mine !== session) return;
    // compile and load what the first picture needs, but do not wait forever
    phase = wantedPhase();
    drift = 0;
    world.setPhase(phase);
    seen = rotation = -mod(-rotation, TAU);
    goal = null;
    spin = glide = 0;
    fill();
    measure();
    world.setLayout({ ...place, ...shown });
    const ready = [world.warm()];
    if (root.dataset.backdrop === "delta") ready.push(world.photo.load());
    await Promise.race([Promise.all(ready), wait(6000)]);
    if (mine !== session) return;
    root.removeAttribute("data-slow");

    view = api;
    running = true;
    epoch++; // stops a step the original is in the middle of
    busy = false;
    target = current;
    said = null;
    placeName = null;
    Object.assign(pane, { t: again ? 1 : 0, x: null, vx: 0, dark: phase > 0.6 ? 1 : 0 });
    try {
      sessionStorage.setItem("hubEntered", "1");
    } catch {}
    begin(!again);
    preview();
    for (const el of [pad, stage, pad.parentElement]) sizes.observe(el);
    watchPixels();
    pace.reset();
    awake = last = performance.now();
    step(0.016, last); // uploads everything while the canvas is still hidden
    if (root.dataset.stage === "boot") root.dataset.stage = "play";
    raf = requestAnimationFrame((now) => {
      last = now;
      tick(now);
    });
  }
  function close() {
    session++;
    if (!running) return;
    running = false;
    root.dataset.again = "";
    cancelAnimationFrame(raf);
    sizes.disconnect();
    exact.disconnect();
    view = null;
    intro = grip = held = pulse = null;
    hoveredCar = null;
    document.body.classList.remove("grabbing");
    rotation = -mod(-(goal ?? rotation), TAU);
    goal = null;
    cars.style.removeProperty("--d");
    cars.classList.remove("tight");
    size = 0;
    for (const c of cars.children) c.style.transform = c.lastElementChild.style.width = "";
    $("name").classList.remove("cooling", "long");
  }
  document.addEventListener("visibilitychange", () => (last = performance.now()));
  document.fonts?.ready.then(() => running && measure(false));

  window.Hub3D = {
    open,
    close,
    get world() {
      return world;
    },
    get running() {
      return running;
    },
    get entering() {
      return !!intro;
    },
    clockPhase,
  };
})();
