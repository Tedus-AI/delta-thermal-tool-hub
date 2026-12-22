/* The ferris wheel: truss rim, cable spokes, glass cabins, the lit bowl with
   the Delta tetrahedron, LED strings and the pier it stands on.

   Wheel space: hub at the origin, wheel plane = XY, +Z faces the visitor.
   The LED strings are coloured by a temperature field: a polar grid on which
   the heat equation is solved every frame (HeatDisc below). The pointer and
   every tool selection inject heat into it. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

  const HUB_Y = 14, // hub height above the water
    R_CABIN = 10, // circle the cabins hang on
    R_GLOBE = 2.06, // glass globe
    R_RING = 2.32, // gimbal ring around it
    R_OUT = 7.58, // rim truss: two outer chords ...
    R_IN = 6.62, // ... and one inner chord
    RIM_Z = 0.52,
    R_FLANGE = 2.86,
    FLANGE_Z = 1.15;
  TW.WHEEL = { HUB_Y, R_CABIN, R_GLOBE, R_RING, R_OUT };

  // Blue -> teal -> lime -> white, the colour loop of the Delta mark.
  const PALETTE_GLSL = /* glsl */ `
    vec3 brandLoop(float x) {
      x = fract(x) * 4.0;
      vec3 a = vec3(0.045, 0.36, 1.0), b = vec3(0.10, 0.78, 0.74), c = vec3(0.50, 0.92, 0.12), d = vec3(0.80, 0.93, 1.0);
      if (x < 1.0) return mix(a, b, x);
      if (x < 2.0) return mix(b, c, x - 1.0);
      if (x < 3.0) return mix(c, d, x - 2.0);
      return mix(d, a, x - 3.0);
    }
    // incandescence: dull red -> amber -> white
    vec3 ember(float t) {
      return mix(mix(vec3(1.0, 0.13, 0.015), vec3(1.0, 0.46, 0.06), smoothstep(0.05, 0.42, t)),
                 vec3(1.0, 0.90, 0.68), smoothstep(0.45, 1.0, t));
    }`;
  TW.PALETTE_GLSL = PALETTE_GLSL;

  /* dT/dt = a (T_rr + T_r / r + T_qq / r^2) - h T, explicit in time.
     Adiabatic at the hub, convective loss at the rim. */
  class HeatDisc {
    constructor(THREE, r0, r1, nr = 20, na = 128) {
      Object.assign(this, { r0, r1, nr, na });
      this.T = new Float32Array(nr * na);
      this.N = new Float32Array(nr * na);
      this.dr = (r1 - r0) / (nr - 1);
      this.dq = (Math.PI * 2) / na;
      this.alpha = 1.15; // units^2 / s
      this.loss = 0.42; // 1 / s
      this.biot = 0.5;
      const worst = 1 / (this.dr * this.dr) + 1 / (r0 * this.dq * (r0 * this.dq));
      this.dtMax = 0.9 / (2 * this.alpha * worst);
      this.bytes = new Uint8Array(nr * na);
      this.texture = new THREE.DataTexture(this.bytes, na, nr, THREE.RedFormat);
      this.texture.wrapS = THREE.RepeatWrapping;
      this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
      this.texture.needsUpdate = true;
    }
    // Heat a round spot; `q` is the temperature rise at its centre.
    inject(x, y, q, spot = 0.7) {
      const r = Math.hypot(x, y);
      if (r < this.r0 - 1 || r > this.r1 + 3.4) return;
      const { nr, na, r0, dr, dq, T } = this,
        cr = Math.min(r, this.r1),
        ca = Math.atan2(y, x);
      const reach = spot * 2.2,
        i0 = Math.max(0, Math.floor((cr - reach - r0) / dr)),
        i1 = Math.min(nr - 1, Math.ceil((cr + reach - r0) / dr)),
        span = Math.min(na / 2, Math.ceil(reach / (cr * dq)));
      const jc = Math.round(ca / dq);
      for (let i = i0; i <= i1; i++)
        for (let k = -span; k <= span; k++) {
          const a = (jc + k) * dq,
            ri = r0 + i * dr;
          const dx = ri * Math.cos(a) - cr * Math.cos(ca),
            dy = ri * Math.sin(a) - cr * Math.sin(ca);
          const w = Math.exp(-(dx * dx + dy * dy) / (spot * spot));
          const c = i * na + ((((jc + k) % na) + na) % na);
          T[c] = Math.min(1.25, T[c] + q * w);
        }
    }
    step(dt) {
      const { nr, na, r0, dr, dq, alpha, loss, biot } = this;
      const n = Math.min(10, Math.ceil(dt / this.dtMax));
      if (!n) return;
      const h = Math.min(this.dtMax, dt / n),
        k = 1 / (dr * dr);
      let peak = 0;
      for (let s = 0; s < n; s++) {
        const T = this.T,
          N = this.N;
        for (let i = 0; i < nr; i++) {
          const r = r0 + i * dr,
            row = i * na,
            c = 1 / (r * dq * (r * dq)),
            g = 1 / (2 * dr * r);
          for (let j = 0; j < na; j++) {
            const t = T[row + j],
              up = i < nr - 1 ? T[row + na + j] : T[row - na + j] - 2 * dr * biot * t,
              dn = i > 0 ? T[row - na + j] : T[row + na + j],
              e = T[row + (j + 1 === na ? 0 : j + 1)],
              w = T[row + (j ? j - 1 : na - 1)];
            const v =
              t +
              h * (alpha * ((up - 2 * t + dn) * k + (up - dn) * g + (e - 2 * t + w) * c) - loss * t);
            N[row + j] = v > 0 ? v : 0;
          }
        }
        this.T = N;
        this.N = T;
      }
      const T = this.T,
        B = this.bytes;
      for (let i = 0; i < B.length; i++) {
        const v = T[i];
        if (v > peak) peak = v;
        B[i] = v >= 1.25 ? 255 : v * 204;
      }
      this.peak = peak;
      this.texture.needsUpdate = true;
    }
  }
  TW.HeatDisc = HeatDisc;

  TW.createWheel = function (THREE, kit, sky) {
    const { Parts, surface, glow, lathe, cyl, ring, box, prism, circle, TEX } = kit;
    const V3 = THREE.Vector3;
    const group = new THREE.Group(); // everything opaque plus LEDs
    group.position.y = HUB_Y;
    const rotor = new THREE.Group();
    group.add(rotor);
    const glassGroup = new THREE.Group(); // drawn after the exhibits
    glassGroup.position.y = HUB_Y;

    const steel = "#e6edf2",
      dark = "#22384a";
    const strutMat = surface({ strut: true }),
      solid = surface(),
      cabinMat = surface();
    const lit = [strutMat, solid, cabinMat]; // materials that pick up the LED glow

    // ---- struts: every tube of the wheel is one instance of a unit cylinder ----
    const strutGeo = new Parts()
      .add(new THREE.CylinderGeometry(1, 1, 1, 9, 1, true).translate(0, 0.5, 0), {
        c: steel,
        r: 0.34,
        m: 0.25,
        t: 27,
      })
      .geometry();
    class Struts {
      constructor() {
        this.list = [];
      }
      // birth 0..1: when the build-up wave reaches the part
      add(a, b, r, birth = 0, shade = 1) {
        this.list.push([a, b, r, birth, shade]);
        return this;
      }
      mesh() {
        const g = strutGeo.clone(),
          n = this.list.length,
          inst = new Float32Array(n * 4),
          mesh = new THREE.InstancedMesh(g, strutMat, n);
        const m = new THREE.Matrix4(),
          y = new V3(),
          x = new V3(),
          z = new V3();
        this.list.forEach(([a, b, r, birth, shade], i) => {
          y.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          const len = y.length();
          x.set(Math.abs(y.x) > 0.9 * len ? 0 : 1, Math.abs(y.x) > 0.9 * len ? 1 : 0, 0);
          z.crossVectors(x, y).normalize().multiplyScalar(r);
          x.crossVectors(y, z).normalize().multiplyScalar(r);
          m.makeBasis(x, y, z).setPosition(...a);
          mesh.setMatrixAt(i, m);
          inst.set([birth, shade, 0, 0], i * 4);
        });
        g.setAttribute("aInst", new THREE.InstancedBufferAttribute(inst, 4));
        mesh.frustumCulled = false;
        return mesh;
      }
    }
    const at = (r, a, z = 0) => [r * Math.sin(a), r * Math.cos(a), z]; // clockwise from 12

    // ---- LED strings -----------------------------------------------------------------
    const heat = new HeatDisc(THREE, R_FLANGE, R_OUT);
    const ledU = {
      tHeat: { value: heat.texture },
      uMode: { value: 1 },
      uLed: { value: 1 },
      uBuild: { value: 1 },
      uPx: { value: 900 },
      uActive: { value: 0 },
      uCount: { value: 8 },
      uPulse: { value: new THREE.Vector2(-10, 0) }, // age of the last selection, strength
    };
    const ledMat = glow(
      ledU,
      /* glsl */ `
        attribute vec4 aLed;  // r, angle (clockwise from 12), kind, random
        attribute float aSize;
        uniform sampler2D tHeat;
        uniform float uTime, uLed, uBuild, uPx, uActive, uCount;
        uniform vec2 uPulse;
        uniform int uMode;
        varying vec3 vCol;
        varying float vSoft;
        ${PALETTE_GLSL}
        void main() {
          float r = aLed.x, q = aLed.y / 6.2831853;
          float kind = aLed.z, rnd = aLed.w;
          vec3 c;
          float level = 1.0;
          if (uMode == 0) {
            c = vec3(0.70, 0.88, 1.0);
            level = 0.80 + 0.20 * sin(uTime * 0.5 + rnd * 6.28);
          } else if (uMode == 1) {
            float flow = q + r * 0.052 - uTime * 0.045;
            c = brandLoop(flow * 1.0);
            // light runs outwards along the spokes and round the rim
            float run = fract((kind < 0.5 ? r * 0.16 : q * 3.0) - uTime * 0.22 + (kind < 0.5 ? floor(q * 8.0 + 0.5) * 0.125 : 0.0));
            level = 0.62 + 0.85 * pow(run, 5.0);
          } else {
            float ph = uTime / 3.2;
            float b = pow(sin(3.14159 * fract(ph)), 2.0);
            c = brandLoop(floor(ph) * 0.25);
            level = 0.22 + 1.05 * smoothstep(0.0, 1.0, b * 1.3 - (r - 2.8) * 0.06);
          }
          // the selected cabin's own ring and arm
          float slot = floor(q * uCount + 0.5);
          float mine = step(abs(mod(slot - uActive + uCount * 0.5, uCount) - uCount * 0.5), 0.1);
          if (kind > 2.5 && kind < 3.5) {
            c = mix(c, vec3(1.0, 0.62, 0.22), mine);
            level *= mix(0.6, 1.5, mine);
          }
          // temperature from the conduction solver
          float T = texture2D(tHeat, vec2(0.25 - q, clamp((r - ${R_FLANGE.toFixed(3)}) / ${(R_OUT - R_FLANGE).toFixed(3)}, 0.0, 1.0) * 0.95 + 0.025)).r * 1.25;
          if (kind > 2.5) T *= 0.55;
          float hot = smoothstep(0.025, 0.30, T);
          c = mix(c, ember(T), hot);
          level = mix(level, 1.1 + 1.9 * T, hot);
          // lit from the hub outwards during the intro
          float on = smoothstep(0.0, 0.06, uBuild * 1.25 - 0.18 - r * 0.075 - rnd * 0.05);
          level *= on * (1.0 + 3.0 * (1.0 - smoothstep(0.0, 0.25, uBuild * 1.25 - 0.18 - r * 0.075)));
          vCol = c * level * uLed * 2.3;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float px = aSize * uPx / -mv.z * (0.85 + 0.35 * hot);
          vSoft = clamp(px / 3.0, 0.25, 1.0);
          gl_PointSize = max(px, 2.4);
          vCol *= min(1.0, px / 2.4);
        }`,
      /* glsl */ `
        varying vec3 vCol;
        varying float vSoft;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = dot(p, p);
          if (d > 1.0) discard;
          float core = exp(-d * 6.0) * 2.8 + exp(-d * 1.8) * 0.30 * (1.0 - d);
          gl_FragColor = vec4(vCol * core, 1.0);
        }`,
    );
    const measure = (material) => (renderer, scene, camera) => {
      const t = renderer.getRenderTarget();
      material.uniforms.uPx.value =
        camera.projectionMatrix.elements[5] * 0.5 * (t ? t.height : renderer.domElement.height);
      material.uniformsNeedUpdate = true;
    };
    function points(list, material = ledMat) {
      const g = new THREE.BufferGeometry(),
        n = list.length,
        pos = new Float32Array(n * 3),
        led = new Float32Array(n * 4),
        size = new Float32Array(n);
      const rnd = TW.random(n);
      list.forEach(([p, r, a, kind, s], i) => {
        pos.set(p, i * 3);
        led.set([r, a, kind, rnd()], i * 4);
        size[i] = s;
      });
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("aLed", new THREE.BufferAttribute(led, 4));
      g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
      const m = new THREE.Points(g, material);
      m.frustumCulled = false;
      m.renderOrder = 20;
      m.onBeforeRender = measure(material);
      return m;
    }

    // ---- rotor: rebuilt when the number of cabins changes ----------------------------------
    let count = 0,
      rotorParts = [];
    function setCount(n) {
      if (n === count) return;
      count = n;
      ledU.uCount.value = n;
      rotorParts.forEach((m) => {
        rotor.remove(m);
        m.geometry.dispose();
      });
      const S = new Struts(),
        TAU = Math.PI * 2;
      const turn = (a) => (((a / TAU) % 1) + 1) % 1;
      // rim chords, drawn on in both directions from the top
      const seg = 96;
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * TAU,
          b = ((i + 1) / seg) * TAU,
          when = 0.42 + 0.36 * (1 - Math.abs(1 - 2 * turn(a)));
        S.add(at(R_OUT, a, RIM_Z), at(R_OUT, b, RIM_Z), 0.098, when);
        S.add(at(R_OUT, a, -RIM_Z), at(R_OUT, b, -RIM_Z), 0.098, when, 0.9);
        S.add(at(R_IN, a), at(R_IN, b), 0.112, when - 0.05);
      }
      // lacing
      const bays = 48;
      for (let i = 0; i < bays; i++) {
        const a = (i / bays) * TAU,
          m = ((i + 0.5) / bays) * TAU,
          b = ((i + 1) / bays) * TAU,
          when = 0.5 + 0.36 * (1 - Math.abs(1 - 2 * turn(a)));
        for (const z of [RIM_Z, -RIM_Z]) {
          S.add(at(R_OUT, a, z), at(R_IN, m), 0.04, when, z > 0 ? 1 : 0.82);
          S.add(at(R_IN, m), at(R_OUT, b, z), 0.04, when + 0.01, z > 0 ? 1 : 0.82);
        }
        S.add(at(R_OUT, a, RIM_Z), at(R_OUT, a, -RIM_Z), 0.036, when, 0.9);
      }
      // tension cables, laced tangentially like a bicycle wheel
      const cables = 56;
      for (let i = 0; i < cables; i++) {
        const a = ((i + 0.5) / cables) * TAU,
          z = i % 2 ? FLANGE_Z : -FLANGE_Z,
          lean = i % 4 < 2 ? 0.42 : -0.42;
        S.add(at(R_FLANGE - 0.05, a + lean, z), at(R_IN, a), 0.021, 0.06 + 0.2 * turn(a * 3), 0.85);
      }
      // main arms: one twin-tube arm per cabin
      const leds = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU,
          t = [Math.cos(a), -Math.sin(a)]; // tangent
        const off = (p, d) => [p[0] + t[0] * d, p[1] + t[1] * d, p[2]];
        for (const z of [1, -1]) {
          const foot = at(R_FLANGE, a, FLANGE_Z * z),
            head = at(R_IN, a, 0.06 * z);
          for (const d of [1, -1])
            S.add(off(foot, 0.34 * d), off(head, 0.1 * d), 0.052, 0.02 + i * 0.012, z > 0 ? 1 : 0.85);
          for (let k = 1; k < 7; k++) {
            const f = k / 7,
              p = foot.map((v, j) => v + (head[j] - v) * f),
              w = 0.34 - 0.24 * f;
            S.add(off(p, w), off(p, -w), 0.022, 0.1 + f * 0.2, 0.9);
          }
        }
        for (let k = 0; k <= 34; k++) {
          const f = k / 34,
            r = R_FLANGE + 0.1 + (R_IN - R_FLANGE - 0.2) * f;
          leds.push([at(r, a, FLANGE_Z + 0.08 + (0.1 - FLANGE_Z) * f), r, a, 0, 0.17]);
        }
        // cradle: rim to gimbal ring
        const c = at(R_CABIN, a);
        for (const d of [1, -1]) {
          const q = Math.PI + 0.92 * d, // point on the ring, measured from "outwards"
            p = at(R_CABIN + R_RING * Math.cos(q), a);
          const g = [p[0] + t[0] * R_RING * Math.sin(q), p[1] + t[1] * R_RING * Math.sin(q), 0];
          S.add(at(R_OUT, a - 0.235 * d, RIM_Z), g, 0.05, 0.86);
          S.add(at(R_OUT, a - 0.235 * d, -RIM_Z), g, 0.05, 0.86, 0.85);
        }
        for (const z of [RIM_Z, -RIM_Z]) S.add(at(R_OUT, a, z), at(R_CABIN - R_RING, a), 0.075, 0.84);
        for (let k = 0; k < 60; k++) {
          const q = (k / 60) * TAU;
          leds.push([
            [c[0] + (R_RING + 0.01) * Math.cos(q), c[1] + (R_RING + 0.01) * Math.sin(q), 0.115],
            R_OUT + 0.8,
            a,
            3,
            0.12,
          ]);
        }
      }
      for (let i = 0; i < cables; i += 1) {
        // sparser strings along the front cables
        if (i % 2 === 0) continue;
        const a = ((i + 0.5) / cables) * TAU,
          lean = i % 4 < 2 ? 0.42 : -0.42;
        const f0 = at(R_FLANGE - 0.05, a + lean, FLANGE_Z + 0.03),
          f1 = at(R_IN, a, 0.03);
        for (let k = 1; k < 20; k++) {
          const f = k / 20,
            p = f0.map((v, j) => v + (f1[j] - v) * f);
          leds.push([p, Math.hypot(p[0], p[1]), Math.atan2(p[0], p[1]), 0, 0.085]);
        }
      }
      for (let i = 0; i < 288; i++) {
        const a = (i / 288) * TAU;
        leds.push([at(R_OUT + 0.02, a, RIM_Z + 0.1), R_OUT, a, 1, 0.155]);
        if (i % 2) leds.push([at(R_IN - 0.02, a, 0.13), R_IN, a, 1, 0.13]);
      }
      for (let i = 0; i < 120; i++) {
        const a = (i / 120) * TAU;
        leds.push([at(R_FLANGE + 0.13, a, FLANGE_Z + 0.16), R_FLANGE, a, 2, 0.12]);
      }
      rotorParts = [S.mesh(), points(leds)];
      rotor.add(...rotorParts);
    }

    // hub flanges turn with the wheel
    const flange = (z, flip) => {
      const p = [
        [2.42, -0.12],
        [2.98, -0.1],
        [3.02, -0.05],
        [3.02, 0.05],
        [2.94, 0.12],
        [2.42, 0.14],
        [2.42, -0.12],
      ];
      return [
        lathe(p, 72, 0.6),
        { c: "#dfe7ec", r: 0.3, m: 0.55, x: TEX.plain, t: 31 },
        { p: [0, 0, z], r: [flip ? -Math.PI / 2 : Math.PI / 2, 0, 0] },
      ];
    };
    const spin = new Parts().add(...flange(FLANGE_Z, false)).add(...flange(-FLANGE_Z, true));
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      spin.add(cyl(0.045, 0.06, 6, 0.012), { c: "#8fa3b0", r: 0.3, m: 0.9, t: 31 }, {
        p: at(2.7, a, FLANGE_Z + 0.155),
        r: [Math.PI / 2, 0, 0],
      });
    }
    spin.add(
      lathe(
        [
          [2.46, -FLANGE_Z],
          [2.46, FLANGE_Z],
        ],
        64,
      ),
      { c: "#b9c7d0", r: 0.4, m: 0.5, t: 31, ao: 0.6 },
      { r: [Math.PI / 2, 0, 0] },
    );
    const flanges = spin.mesh(solid, false);
    rotor.add(flanges);

    // ---- the lit bowl and the tetrahedron ----------------------------------------------------
    const bowl = new THREE.Group();
    group.add(bowl);
    const bowlU = { uLed: ledU.uLed, uMode: ledU.uMode, uOn: { value: 1 } };
    const bowlIn = new THREE.ShaderMaterial({
      uniforms: { ...sky.U, ...bowlU },
      side: THREE.BackSide,
      vertexShader: `varying vec3 vP; varying vec3 vN; void main() { vP = position; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uLed, uOn, uNight, uTime;
        uniform int uMode;
        uniform vec3 uSunCol, uSun, uMid;
        varying vec3 vP;
        varying vec3 vN;
        ${PALETTE_GLSL}
        void main() {
          float r = length(vP.xy);
          float edge = smoothstep(1.35, 2.25, r);
          // milk-glass bowl: daylight plus its own lamp
          vec3 day = vec3(0.86, 0.90, 0.93) * (0.40 + 0.42 * max(dot(-vN, uSun), 0.0) * min(uSunCol, vec3(1.0)) + 0.24 * uMid);
          vec3 lamp = vec3(0.93, 0.97, 1.0) * (0.86 - 0.20 * edge);
          float q = atan(vP.x, vP.y) / 6.2831853;
          vec3 brand = uMode == 0 ? vec3(0.75, 0.9, 1.0) : brandLoop(uMode == 1 ? q - uTime * 0.045 + 0.15 : floor(uTime / 3.2) * 0.25);
          vec3 c = mix(day, lamp, clamp(uLed * 0.72, 0.0, 0.9) * uOn);
          c = mix(c, c * mix(vec3(1.0), brand, 0.55) + brand * 0.18 * uLed, edge * edge * uOn);
          gl_FragColor = vec4(c, (34.0 + 6.0 * uOn - 4.0 * edge + 20.0) / 140.0);
        }`,
    });
    const R_BOWL = 2.34;
    const bowlMesh = new THREE.Mesh(
      new THREE.SphereGeometry(R_BOWL, 56, 24, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)
        .rotateX(Math.PI / 2), // closed side at -Z, opening at +Z
      bowlIn,
    );
    // lit collar from the bowl to the front flange: the inside of the hub
    const collar = new THREE.CylinderGeometry(2.42, R_BOWL, FLANGE_Z, 56, 1, true);
    collar.rotateX(Math.PI / 2).translate(0, 0, FLANGE_Z / 2);
    bowl.add(bowlMesh, new THREE.Mesh(collar, bowlIn));
    const shell = new Parts();
    shell.add(
      lathe(
        [
          [2.06, 0.02],
          [2.12, 0.1],
          [2.24, 0.16],
          [2.36, 0.12],
          [2.4, 0.02],
          [2.4, -0.3],
          [2.1, -1.35],
          [1.2, -2.2],
          [0, -2.42],
        ].reverse(),
        72,
        0.75,
      ),
      { c: "#eef3f6", r: 0.22, m: 0.75, t: 33 },
      { r: [Math.PI / 2, 0, 0], p: [0, 0, 0.02] },
    );
    bowl.add(shell.mesh(solid, false));

    // halo around the bowl in the colours of the mark
    const haloU = { ...bowlU, uStrength: { value: 1 } };
    const halo = new THREE.Mesh(
      new THREE.PlaneGeometry(11, 11),
      glow(
        haloU,
        `varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        /* glsl */ `
          uniform float uLed, uOn, uTime, uStrength;
          uniform int uMode;
          varying vec2 vP;
          ${PALETTE_GLSL}
          void main() {
            float r = length(vP);
            float q = atan(vP.x, vP.y) / 6.2831853;
            vec3 c = uMode == 0 ? vec3(0.6, 0.85, 1.0) : brandLoop(uMode == 1 ? q - uTime * 0.045 + 0.15 : floor(uTime / 3.2) * 0.25);
            float breath = uMode == 2 ? pow(sin(3.14159 * fract(uTime / 3.2)), 2.0) : 1.0;
            float g = exp(-max(r - 2.4, 0.0) * 1.25) * smoothstep(2.30, 2.46, r) * smoothstep(5.4, 3.6, r);
            gl_FragColor = vec4(c * g * 0.75 * uStrength * uLed * uOn * (0.35 + 0.65 * breath), 1.0);
          }`,
      ),
    );
    halo.position.z = -0.35;
    halo.renderOrder = 18;
    bowl.add(halo);

    const tetraU = { uTime: { value: 0 }, uMode: { value: 1 } };
    const tetra = new THREE.Group();
    bowl.add(tetra);
    const T3 = window.DeltaTetra;
    let tetraMeshes = [],
      tetraMats = null;
    const withHeat = (mat, celsius, key) => {
      const base = mat.onBeforeCompile;
      mat.onBeforeCompile = (s, r) => {
        base?.call(mat, s, r);
        s.fragmentShader = s.fragmentShader.replace(
          "#include <dithering_fragment>",
          `gl_FragColor.a = ${TW.unitT(celsius).toFixed(4)};`,
        );
      };
      mat.customProgramCacheKey = () => key;
      return mat;
    };
    function setTetraRadius(r) {
      if (!tetraMats) {
        tetraMats = T3.makeMaterials(THREE, tetraU);
        withHeat(tetraMats.face, 52, "tw-tetra-face");
        withHeat(tetraMats.edge, 50, "tw-tetra-edge");
      }
      tetraMeshes.forEach((m) => {
        tetra.remove(m);
        m.geometry.dispose();
      });
      const g = T3.buildGeometry(THREE, r);
      tetraMeshes = [new THREE.Mesh(g.flat, tetraMats.face), new THREE.Mesh(g.round, tetraMats.edge)];
      tetra.add(...tetraMeshes);
      // Same framing rule as the flat hub: in the front view the three (rounded)
      // corners touch the white circle.
      const k = (0.75 * Math.sqrt(2 / 3) - 2 * r) / (0.75 * Math.sqrt(2 / 3)),
        ya = 0.6124 * k,
        yb = -0.2041 * k;
      const c = (ya * ya - 0.25 * k * k - yb * yb) / (2 * (ya - yb)),
        fit = 2.04 / (ya - c);
      tetra.scale.setScalar(fit);
      tetra.position.y = -c * fit;
    }

    // ---- static structure: axle, legs, pier ----------------------------------------------------
    const fixed = new Parts();
    const deckTop = 1.02 - HUB_Y;
    fixed
      .add(cyl(1.15, 2.1, 40, 0.06, 0.95), { c: "#cfd9e0", r: 0.35, m: 0.6, t: 34 }, {
        p: [0, 0, -3.45], // ends behind the bowl
        r: [-Math.PI / 2, 0, 0],
      })
      .add(cyl(1.5, 0.42, 48, 0.08), { c: "#f1f5f8", r: 0.3, m: 0.3, t: 33 }, {
        p: [0, 0, -4.45],
        r: [Math.PI / 2, 0, 0],
      });
    const leg = (side) => {
      const a = new V3(side * 0.85, -0.2, -4.0),
        b = new V3(side * 7.1, deckTop, -6.6),
        L = a.distanceTo(b);
      const profile = [];
      for (let i = 0; i <= 14; i++) {
        const t = i / 14;
        profile.push([0.3 + 0.38 * Math.pow(Math.sin(Math.PI * (0.08 + 0.86 * t)), 0.8), (t - 0.5) * L]);
      }
      const q = new THREE.Quaternion().setFromUnitVectors(
        new V3(0, 1, 0),
        a.clone().sub(b).normalize(),
      );
      fixed.add(
        lathe(profile, 28, 2),
        { c: "#f4f7f9", r: 0.32, m: 0.1, t: 27, ao: (x, y) => TW.lerp(0.72, 1, TW.smooth(deckTop, deckTop + 3, y)) },
        new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new V3(1, 1, 1)),
      );
      fixed.add(cyl(0.95, 0.5, 32, 0.08, 0.7), { c: "#c3ced6", r: 0.5, m: 0.4, t: 25 }, {
        p: [b.x, deckTop + 0.2, b.z],
      });
    };
    leg(1);
    leg(-1);
    // deck
    const deckW = 33,
      deckF = 4.2,
      deckB = -9.4,
      deckD = deckF - deckB,
      deckZ = (deckF + deckB) / 2;
    fixed
      .add(box(deckW, 0.34, deckD, 0.05), { c: "#a8967f", r: 0.78, m: 0, t: 22, x: TEX.brushX }, {
        p: [0, deckTop - 0.17, deckZ],
      })
      .add(box(deckW + 0.5, 0.42, deckD + 0.5, 0.06), { c: "#e9eef1", r: 0.5, m: 0.05, t: 22 }, {
        p: [0, deckTop - 0.5, deckZ],
      });
    const pier = new Parts(); // stands in the water; on the plaza a podium takes its place
    for (let i = -7; i <= 7; i++)
      for (const z of [deckF - 0.6, deckF - 4.6])
        pier.add(cyl(0.2, 0.9, 12, 0.02), { c: "#5d7180", r: 0.7, m: 0.1, t: 19, ao: 0.6 }, {
          p: [i * 2.26, 0.2 - HUB_Y, z],
        });
    const piles = pier.mesh(solid, false);
    piles.frustumCulled = false;
    group.add(piles);
    // boarding steps under the lowest cabin
    fixed
      .add(box(6.4, 0.16, 2.6, 0.04), { c: "#f2f5f7", r: 0.45, m: 0, t: 23 }, { p: [0, deckTop + 0.08, 0] })
      .add(box(5.4, 0.14, 1.9, 0.04), { c: "#ffffff", r: 0.4, m: 0, t: 23 }, { p: [0, deckTop + 0.23, 0] });
    // ticket pavilion on the left and planters, for scale
    fixed
      .add(box(3.4, 0.14, 2.2, 0.06), { c: "#f7fafb", r: 0.35, m: 0, t: 24 }, { p: [-12.6, deckTop + 1.62, -1.4] })
      .add(box(2.7, 1.5, 1.6, 0.04), { c: "#4d6d80", r: 0.16, m: 0.2, t: 25 }, { p: [-12.6, deckTop + 0.8, -1.5] })
      .add(box(2.75, 0.5, 1.64, 0.04), { c: "#eef3f6", r: 0.5, m: 0, t: 24 }, { p: [-12.6, deckTop + 0.3, -1.5] });
    const rnd = TW.random(21);
    for (const [x, z] of [
      [-9.4, 2.6],
      [-6.2, 2.8],
      [9.2, 2.7],
      [13.4, 2.2],
      [14.6, -3.8],
      [-14.9, -5.2],
    ]) {
      fixed.add(box(1.3, 0.34, 0.7, 0.05), { c: "#dfe6ea", r: 0.7, m: 0, t: 22 }, { p: [x, deckTop + 0.17, z] });
      for (let i = 0; i < 5; i++)
        fixed.add(
          new THREE.IcosahedronGeometry(0.22 + rnd() * 0.16, 1),
          { c: ["#4f8a4a", "#6aa053", "#3f7a4c"][i % 3], r: 0.95, m: 0, t: 21, x: TEX.foam, ao: 0.85 },
          { p: [x + (i - 2) * 0.24, deckTop + 0.46 + rnd() * 0.1, z + (rnd() - 0.5) * 0.25] },
        );
    }
    const fixedMesh = fixed.mesh(solid, false);
    fixedMesh.frustumCulled = false;
    group.add(fixedMesh);

    const F = new Struts();
    const railY = deckTop + 0.52;
    for (const y of [railY, deckTop + 0.3]) {
      F.add([-deckW / 2 + 0.2, y, deckF - 0.15], [deckW / 2 - 0.2, y, deckF - 0.15], y === railY ? 0.03 : 0.016, 0);
      F.add([-deckW / 2 + 0.2, y, deckB + 0.2], [deckW / 2 - 0.2, y, deckB + 0.2], 0.025, 0, 0.8);
      for (const s of [1, -1])
        F.add([s * (deckW / 2 - 0.2), y, deckF - 0.15], [s * (deckW / 2 - 0.2), y, deckB + 0.2], 0.025, 0);
    }
    for (let i = 0; i <= 26; i++) {
      const x = -deckW / 2 + 0.2 + ((deckW - 0.4) * i) / 26;
      F.add([x, deckTop, deckF - 0.15], [x, railY, deckF - 0.15], 0.024, 0);
    }
    // back stays keep the cantilevered hub in balance
    for (const s of [1, -1]) F.add([s * 0.7, 0.3, -4.6], [s * 3.2, deckTop, deckB + 0.6], 0.06, 0, 0.9);
    const lampX = [-15.6, -10.4, -5.2, 5.2, 10.4, 15.6];
    for (const x of lampX) F.add([x, deckTop, deckF - 0.45], [x, deckTop + 1.9, deckF - 0.45], 0.035, 0, 0.7);
    group.add(F.mesh());

    // pier lights: lamp globes, a strip along the deck edge, marks under the legs
    const pierLeds = [];
    for (const x of lampX) pierLeds.push([[x, deckTop + 2.0, deckF - 0.45], 3, 0, 5, 0.62]);
    for (let i = 0; i <= 150; i++)
      pierLeds.push([[-deckW / 2 + (deckW * i) / 150, deckTop - 0.38, deckF + 0.27], 4, i * 0.02, 6, 0.11]);
    for (let i = 0; i < 14; i++) pierLeds.push([[-13.9 + i * 0.2, deckTop + 1.53, -0.36], 3, 0, 5, 0.12]);
    const pierMat = glow(
      { uLed: ledU.uLed, uPx: { value: 900 }, uMode: ledU.uMode, uNight: sky.U.uLit },
      /* glsl */ `
        attribute vec4 aLed;
        attribute float aSize;
        uniform float uTime, uLed, uPx, uNight;
        uniform int uMode;
        varying vec3 vCol;
        ${PALETTE_GLSL}
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float px = aSize * uPx / -mv.z;
          gl_PointSize = max(px, 2.2);
          if (aLed.z < 5.5) vCol = vec3(1.0, 0.72, 0.40) * 1.5 * uNight;
          else vCol = (uMode == 0 ? vec3(0.7, 0.88, 1.0) : brandLoop(aLed.y * 0.33 - uTime * 0.05)) * 0.8 * uLed;
          vCol *= min(1.0, px / 2.2);
        }`,
      /* glsl */ `
        varying vec3 vCol;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = dot(p, p);
          if (d > 1.0) discard;
          gl_FragColor = vec4(vCol * (exp(-d * 9.0) * 2.8 + exp(-d * 2.5) * 0.22 * (1.0 - d)), 1.0);
        }`,
    );
    group.add(points(pierLeds, pierMat));

    // visitors: a few figures give the wheel its size
    const person = new Parts()
      .add(new THREE.CapsuleGeometry(0.085, 0.24, 3, 8), { c: "#ffffff", r: 0.85, m: 0, t: 33 }, { p: [0, 0.4, 0] })
      .add(new THREE.CapsuleGeometry(0.045, 0.2, 2, 6), { c: "#39434d", r: 0.9, m: 0, t: 31 }, { p: [-0.045, 0.13, 0] })
      .add(new THREE.CapsuleGeometry(0.045, 0.2, 2, 6), { c: "#39434d", r: 0.9, m: 0, t: 31 }, { p: [0.045, 0.13, 0] })
      .add(new THREE.SphereGeometry(0.075, 10, 8), { c: "#d9a988", r: 0.8, m: 0, t: 36 }, { p: [0, 0.68, 0] })
      .geometry();
    const crowd = [];
    const shirts = ["#2f7fc1", "#e8edf0", "#e2a13b", "#3f9a8f", "#7a5aa8", "#c9d4db", "#4c5b69"];
    const people = new THREE.InstancedMesh(person, solid, 16);
    people.frustumCulled = false;
    for (let i = 0; i < 16; i++) {
      crowd.push({
        x: (rnd() - 0.5) * 29,
        z: i < 11 ? 1.9 + rnd() * 1.6 : -2 - rnd() * 4,
        v: i % 3 === 0 ? 0 : (rnd() < 0.5 ? -1 : 1) * (0.22 + rnd() * 0.22),
        face: rnd() * 6.28,
        k: rnd() * 6,
      });
      people.setColorAt(i, new THREE.Color(shirts[i % shirts.length]));
    }
    // three multiplies instance colours into vColor; heads and legs stay readable
    group.add(people);

    // ---- cabins ---------------------------------------------------------------------------------
    const MAX = 8;
    const body = new Parts();
    const shellProfile = [];
    for (let i = 0; i <= 12; i++) {
      const y = -R_GLOBE - 0.02 + (i / 12) * (R_GLOBE - 1.27);
      shellProfile.push([Math.sqrt(Math.max(0, (R_GLOBE + 0.02) ** 2 - y * y)), y]);
    }
    body
      .add(lathe(shellProfile, 48, 2), { c: "#eef5f8", r: 0.28, m: 0, e: 0.34, t: 27 })
      .add(
        lathe(
          [
            [1.6, -1.27],
            [1.66, -1.3],
            [1.7, -1.24],
            [1.69, -1.16],
            [1.62, -1.13],
            [1.58, -1.18],
            [1.02, -1.2],
            [1.0, -1.13],
            [0.94, -1.1],
            [0, -1.1],
          ],
          48,
          0.5,
        ),
        { c: "#dde6ec", r: 0.3, m: 0.45, t: 28, ao: (x, y, z) => (Math.hypot(x, z) > 1.05 && y < -1.12 ? 0.75 : 1) },
      )
      .add(
        lathe(
          [
            [0.62, 1.965],
            [0.6, 2.05],
            [0.3, 2.13],
            [0, 2.15],
          ],
          32,
          0.8,
        ),
        { c: "#eef5f8", r: 0.28, m: 0, e: 0.3, t: 27 },
      )
      .add(new THREE.TorusGeometry(1.655, 0.026, 6, 60), { c: "#cfeeff", r: 0.4, m: 0, e: 2.4, t: 30 }, {
        p: [0, -1.12, 0],
        r: [Math.PI / 2, 0, 0],
      });
    const bodies = new THREE.InstancedMesh(body.geometry(), cabinMat, MAX);
    const frame = new Parts().add(ring(R_RING, 0.085, 72, 10), { c: steel, r: 0.3, m: 0.4, t: 27 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      frame.add(box(0.2, 0.17, 0.3, 0.03), { c: "#8b9fac", r: 0.4, m: 0.7, t: 30 }, {
        p: [Math.cos(a) * 2.2, Math.sin(a) * 2.2, 0],
        r: [0, 0, a],
      });
    }
    frame.add(box(0.3, 0.62, 1.16, 0.05), { c: "#ccd7de", r: 0.35, m: 0.5, t: 28 }, { p: [0, -R_RING - 0.04, 0] });
    const frames = new THREE.InstancedMesh(frame.geometry(), solid, MAX);
    bodies.frustumCulled = frames.frustumCulled = false;
    group.add(bodies, frames);

    // glass: reflections by angle, a sun glint, and a faint tint
    const glassU = {
      ...sky.U,
      uLed: ledU.uLed,
      uInner: { value: new Float32Array(MAX) }, // warmth of the exhibit inside
      uActiveCabin: { value: 0 },
      uHover: { value: new Float32Array(MAX) },
    };
    const glassVert = /* glsl */ `
      varying vec3 vN;
      varying vec3 vW;
      varying vec3 vL;
      flat varying int vI;
      void main() {
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vL = position;
        vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vI = gl_InstanceID;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`;
    const glassMat = new THREE.ShaderMaterial({
      uniforms: glassU,
      vertexShader: glassVert,
      fragmentShader: /* glsl */ `
        ${TW.SKY_GLSL}
        uniform vec3 uWater, uSunCol;
        uniform float uLed, uLit, uHover[${MAX}], uActiveCabin;
        varying vec3 vN;
        varying vec3 vW;
        varying vec3 vL;
        flat varying int vI;
        vec3 around(vec3 d) {
          vec3 up = skyBase(vec3(d.x, abs(d.y), d.z));
          vec4 cl = skyClouds(vec3(d.x, abs(d.y), d.z));
          up = mix(up, cl.rgb, cl.a);
          return mix(mix(up * 0.45, uWater, 0.5), up, smoothstep(-0.08, 0.03, d.y));
        }
        void main() {
          vec3 n = normalize(vN), v = normalize(cameraPosition - vW);
          float c = clamp(dot(n, v), 0.0, 1.0);
          float f = 0.035 + 0.965 * pow(1.0 - c, 4.2);
          vec3 r = reflect(-v, n);
          vec3 col = around(r) * f;
          // second reflection from the inside of the far wall
          vec3 r2 = reflect(-v, -normalize(n * vec3(0.55, 0.55, 0.55) - v * 0.62));
          col += around(r2) * 0.030;
          float s = max(dot(r, uSun), 0.0);
          col += uSunCol * (pow(s, 900.0) * 14.0 + pow(s, 60.0) * 0.16);
          // softbox-like window glint, upper left
          vec3 key = normalize(vec3(-0.50, 0.62, 0.60));
          float g = max(dot(r, key), 0.0);
          col += mix(vec3(1.0), uMid + 0.35, 0.4) * smoothstep(0.955, 0.985, g) * 0.20 * (0.45 + 0.55 * (1.0 - uLit));
          // lamps of the rim show up along the edge
          col += vec3(0.25, 0.75, 0.95) * uLed * 0.10 * pow(1.0 - c, 2.5);
          // interior lamp fog, warmer for the selected cabin
          float chosen = 1.0 - step(0.5, abs(float(vI) - uActiveCabin));
          vec3 inner = mix(vec3(0.55, 0.80, 1.0), vec3(1.0, 0.72, 0.42), chosen);
          float low = smoothstep(0.9, -1.4, vL.y);
          col += inner * uLit * (0.018 + 0.055 * low) * (1.0 + 1.2 * chosen);
          col += vec3(0.65, 0.85, 1.0) * uHover[vI] * (0.05 + 0.5 * pow(1.0 - c, 3.0));
          gl_FragColor = vec4(col, clamp(f * 0.92 + 0.035, 0.0, 1.0));
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    // Glass is opaque in the infrared: a second draw writes its own temperature.
    const glassHeat = new THREE.ShaderMaterial({
      uniforms: glassU,
      vertexShader: glassVert,
      fragmentShader: /* glsl */ `
        uniform float uInner[${MAX}];
        varying vec3 vN;
        varying vec3 vW;
        varying vec3 vL;
        flat varying int vI;
        void main() {
          vec3 v = normalize(cameraPosition - vW);
          float c = clamp(dot(normalize(vN), v), 0.0, 1.0);
          float t = 19.0 + uInner[vI] * pow(c, 2.4) * (0.75 + 0.25 * smoothstep(-1.4, 1.6, vL.y));
          gl_FragColor = vec4(0.0, 0.0, 0.0, clamp((t + 20.0) / 140.0, 0.0, 1.0));
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.ZeroFactor,
    });
    const globeGeo = new THREE.SphereGeometry(R_GLOBE, 48, 32, 0, Math.PI * 2, 0, 2.23);
    const globes = new THREE.InstancedMesh(globeGeo, glassMat, MAX),
      warmth = new THREE.InstancedMesh(globeGeo, glassHeat, MAX);
    warmth.instanceMatrix = globes.instanceMatrix;
    globes.frustumCulled = warmth.frustumCulled = false;
    warmth.renderOrder = 1;
    globes.renderOrder = 2;
    glassGroup.add(warmth, globes);

    const cabins = Array.from({ length: MAX }, () => ({
      center: new V3(),
      world: new V3(),
      swing: 0,
      rate: 0,
      scale: 1,
      hover: 0,
      quat: new THREE.Quaternion(),
    }));

    // ---- per frame ---------------------------------------------------------------------------------
    const M = new THREE.Matrix4(),
      Q = new THREE.Quaternion(),
      Z = new V3(0, 0, 1),
      P = new V3(),
      Y = new V3(0, 1, 0),
      S3 = new V3(1, 1, 1);
    let lastRotation = 0,
      lastOmega = 0,
      yaw = 0;
    const opt = { period: 50, mode: 1 };

    function update(dt, s) {
      // s: rotation (clockwise, rad), build 0..1, moving (reduced motion = false), active, inner[]
      rotor.rotation.z = -s.rotation;
      const step = s.rotation - lastRotation,
        omega = dt > 0 && Math.abs(step) < 1 ? step / dt : 0,
        accel = dt > 0 ? TW.clamp((omega - lastOmega) / dt, -14, 14) : 0;
      lastRotation = s.rotation;
      lastOmega = TW.lerp(lastOmega, omega, Math.min(1, dt * 14));
      const build = s.build ?? 1;
      strutMat.userData.u.uBuild.value = build;
      ledU.uBuild.value = build;
      ledU.uActive.value = s.active;
      glassU.uActiveCabin.value = s.active;
      for (let i = 0; i < MAX; i++) {
        const c = cabins[i],
          a = (i / count) * Math.PI * 2 + s.rotation;
        c.center.set(R_CABIN * Math.sin(a), R_CABIN * Math.cos(a), 0);
        c.world.set(c.center.x, c.center.y + HUB_Y, 0);
        // pendulum: the pivot's horizontal acceleration drives the swing
        if (s.moving !== false && dt > 0) {
          const push = -(accel * Math.cos(a) - omega * omega * Math.sin(a)) * 0.55;
          const h = Math.min(dt, 0.04);
          c.rate += (push - 9.2 * Math.sin(c.swing) - 1.5 * c.rate) * h;
          c.swing = TW.clamp(c.swing + c.rate * h, -0.5, 0.5);
        } else c.swing = c.rate = 0;
        const shown = i < count ? TW.smooth(0.8 + i * 0.015, 0.93 + i * 0.01, build) * c.scale : 0;
        S3.setScalar(Math.max(shown, 1e-4));
        c.quat.setFromAxisAngle(Z, c.swing);
        M.compose(c.center, c.quat, S3);
        bodies.setMatrixAt(i, M);
        globes.setMatrixAt(i, M);
        M.compose(c.center, Q.setFromAxisAngle(Z, -a), S3);
        frames.setMatrixAt(i, M);
        glassU.uHover.value[i] = c.hover;
        glassU.uInner.value[i] = i < count ? (s.inner?.[i] ?? 8) : 0;
      }
      bodies.instanceMatrix.needsUpdate = frames.instanceMatrix.needsUpdate = true;
      globes.instanceMatrix.needsUpdate = true;

      if (s.moving !== false) {
        yaw += dt * ((Math.PI * 2) / opt.period);
        tetraU.uTime.value += dt;
        for (let i = 0; i < crowd.length; i++) {
          const p = crowd[i];
          p.x += p.v * dt;
          if (Math.abs(p.x) > 15) p.v *= -1;
        }
      }
      crowd.forEach((p, i) => {
        const bob = p.v ? Math.abs(Math.sin(kit.shared.uTime.value * 5 + p.k)) * 0.025 : 0;
        M.compose(
          P.set(p.x, deckTop + bob, p.z),
          Q.setFromAxisAngle(Y, p.v ? Math.sign(p.v) * 1.57 : p.face),
          S3.setScalar(1.05),
        );
        people.setMatrixAt(i, M);
      });
      people.instanceMatrix.needsUpdate = true;
      tetra.rotation.y = yaw;
      if (s.moving !== false) heat.step(Math.min(dt, 0.05));
    }

    // A pulse of heat travels from the hub to the chosen cabin; `t` 0..1 is
    // how far along the arm it has come.
    function pulseAt(i, t, strength = 1) {
      const a = (i / count) * Math.PI * 2,
        r = R_FLANGE + (R_OUT - R_FLANGE) * t;
      heat.inject(r * Math.sin(a), r * Math.cos(a), 0.16 * strength, 0.45);
    }

    const glowCol = new THREE.Color();
    function setLight(led, night) {
      ledU.uLed.value = led;
      glowCol.setRGB(0.20, 0.50, 0.62).multiplyScalar(0.34 * led * night);
      lit.forEach((m) => m.userData.u.uGlowCol.value.copy(glowCol));
      cabinMat.userData.u.uEmit.value = night;
    }
    // The mark keeps its colours at any hour: it is lit by the studio, not the sky.
    function setStudio(texture) {
      for (const m of [tetraMats.face, tetraMats.edge]) {
        m.envMap = texture;
        m.envMapIntensity = 0.55;
      }
    }

    setCount(8);
    setTetraRadius(0.005);
    return {
      group,
      glassGroup,
      rotor,
      cabins,
      heat,
      ledU,
      glassU,
      halo,
      piles,
      tetra,
      setCount,
      setLight,
      setStudio,
      update,
      pulseAt,
      setTetraRadius,
      setTetraPeriod: (s) => (opt.period = s),
      setMode(mode) {
        const m = { static: 0, wave: 1, breathe: 2 }[mode] ?? 1;
        ledU.uMode.value = m;
        tetraU.uMode.value = m;
      },
      get count() {
        return count;
      },
      get yaw() {
        return yaw;
      },
      set yaw(v) {
        yaw = v;
      },
    };
  };
})();
