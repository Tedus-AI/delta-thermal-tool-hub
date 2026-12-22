/* The exhibits: one working model per tool.

   Every model lives in a unit sphere, +Z towards the visitor, +Y up, standing
   on y = `floor`. A maker returns
     { group, floor, yaw, pitch, plume, warmth, update(t, dt, on) }
   where t is seconds, `on` 0..1 tells how far the model is on stage. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

  TW.createModels = function (THREE, kit, tools = {}) {
    const { Parts, surface, surfaceDepth, glow, box, cyl, lathe, prism, ring, tube, polyTube, rod, roundRect, chamferRect, circle, TEX } = kit;
    const V3 = THREE.Vector3;
    const TAU = Math.PI * 2,
      HALF = Math.PI / 2;
    const { clamp, lerp, smooth } = TW;
    const ALU = "#d5dadd",
      ALU_DARK = "#aeb7bd",
      TEAL = "#14b4bd",
      BLUE = "#0b7fd0",
      BLACK = "#23262b",
      GOLD = "#e0ad4e",
      COPPER = "#e2a07c",
      GREEN = "#0f6b45";

    // Loop helper: position in a cycle of `len` seconds.
    const cycle = (t, len) => (t % len) / len;
    // Smooth pulse: up during [a, b], down during [c, d].
    const gate = (x, a, b, c, d) => smooth(a, b, x) * (1 - smooth(c, d, x));

    // ---- thin lines and arrow heads whose end points move every frame ----
    const UP = new V3(0, 1, 0),
      A = new V3(),
      B = new V3(),
      Q = new THREE.Quaternion(),
      S = new V3(),
      M = new THREE.Matrix4();
    function Lines(n, style, mat) {
      const g = new Parts()
        .add(new THREE.CylinderGeometry(1, 1, 1, 7, 1, true).translate(0, 0.5, 0), style)
        .geometry();
      const mesh = new THREE.InstancedMesh(g, mat, n);
      mesh.frustumCulled = false;
      return {
        mesh,
        set(i, a, b, r) {
          A.set(...a);
          B.set(...b).sub(A);
          const l = B.length();
          Q.setFromUnitVectors(UP, l > 1e-6 ? B.divideScalar(l) : UP);
          M.compose(A, Q, S.set(r, Math.max(l, 1e-5), r));
          mesh.setMatrixAt(i, M);
          mesh.instanceMatrix.needsUpdate = true;
        },
      };
    }
    function Arrows(n, style, mat) {
      const g = new Parts().add(new THREE.ConeGeometry(0.42, 1, 10).translate(0, -0.5, 0), style).geometry();
      const mesh = new THREE.InstancedMesh(g, mat, n);
      mesh.frustumCulled = false;
      return {
        mesh,
        set(i, tip, dir, size) {
          Q.setFromUnitVectors(UP, B.set(...dir).normalize());
          M.compose(A.set(...tip), Q, S.setScalar(size));
          mesh.setMatrixAt(i, M);
          mesh.instanceMatrix.needsUpdate = true;
        },
      };
    }
    // Dimension line with arrow heads and extension lines.
    function Dimensions(n, mat, color = TEAL) {
      const st = { c: color, r: 0.5, m: 0, e: 0.75, t: 25 },
        L = Lines(n * 3, st, mat),
        H = Arrows(n * 2, st, mat);
      const g = new THREE.Group();
      g.add(L.mesh, H.mesh);
      return {
        group: g,
        // a, b: ends; back: vector from the line to the measured part
        set(i, a, b, back, r = 0.0052, head = 0.05) {
          const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          L.set(i * 3, a, b, r);
          const over = 0.22;
          for (const [k, p] of [[1, a], [2, b]])
            L.set(
              i * 3 + k,
              [p[0] - back[0] * over, p[1] - back[1] * over, p[2] - back[2] * over],
              [p[0] + back[0], p[1] + back[1], p[2] + back[2]],
              r * 0.7,
            );
          H.set(i * 2, a, [-d[0], -d[1], -d[2]], head);
          H.set(i * 2 + 1, b, d, head);
        },
      };
    }

    // ---- streams of air: ribbons with light running along them ----
    const FLOW_VERT = /* glsl */ `
      attribute float aAlong, aSide, aSeed;
      uniform float uTime, uWide;
      varying float vA, vS, vSeed;
      varying vec3 vP;
      void main() {
        vA = aAlong; vS = aSide; vSeed = aSeed;
        vec3 p = position;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vec3 t = normalize((modelViewMatrix * vec4(normal, 0.0)).xyz);
        vec3 s = normalize(cross(t, normalize(-mv.xyz)));
        mv.xyz += s * aSide * uWide * length(modelMatrix[0].xyz) * (0.35 + 0.65 * sin(3.14159 * clamp(aAlong, 0.0, 1.0)));
        vP = position;
        gl_Position = projectionMatrix * mv;
      }`;
    function streams(paths, { width = 0.02, speed = 0.5, cool = "#19b9c4", hot = "#ff9a3d", gain = 1, dash = 1.4 } = {}) {
      const pos = [],
        dir = [],
        along = [],
        side = [],
        seed = [],
        idx = [];
      const rnd = TW.random(paths.length * 7 + 3);
      for (const pts of paths) {
        const curve = new THREE.CatmullRomCurve3(pts.map((p) => new V3(...p))),
          n = 40,
          sd = rnd();
        const base = pos.length / 3;
        for (let i = 0; i <= n; i++) {
          const p = curve.getPoint(i / n),
            t = curve.getTangent(i / n);
          for (const s of [-1, 1]) {
            pos.push(p.x, p.y, p.z);
            dir.push(t.x, t.y, t.z);
            along.push(i / n);
            side.push(s);
            seed.push(sd);
          }
          if (i < n) {
            const a = base + i * 2;
            idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(dir, 3));
      g.setAttribute("aAlong", new THREE.Float32BufferAttribute(along, 1));
      g.setAttribute("aSide", new THREE.Float32BufferAttribute(side, 1));
      g.setAttribute("aSeed", new THREE.Float32BufferAttribute(seed, 1));
      g.setIndex(idx);
      const u = {
        uWide: { value: width },
        uSpeed: { value: speed },
        uCool: { value: new THREE.Color(cool) },
        uHot: { value: new THREE.Color(hot) },
        uGain: { value: gain },
        uDash: { value: dash },
        uOn: { value: 1 },
      };
      const m = new THREE.Mesh(
        g,
        new THREE.ShaderMaterial({
          uniforms: { ...kit.shared, ...u },
          vertexShader: FLOW_VERT,
          fragmentShader: /* glsl */ `
            uniform float uTime, uSpeed, uGain, uDash, uOn;
            uniform vec3 uCool, uHot;
            varying float vA, vS, vSeed;
            void main() {
              float f = fract(vA * uDash - uTime * uSpeed + vSeed);
              float comet = smoothstep(0.0, 0.85, f) * smoothstep(1.0, 0.94, f);
              float body = 1.0 - vS * vS;
              float a = body * (0.10 + 0.90 * comet) * smoothstep(0.0, 0.12, vA) * smoothstep(1.0, 0.82, vA) * uOn;
              vec3 c = mix(uCool, uHot, smoothstep(0.1, 0.95, vA));
              // mostly opaque colour, so that it also reads against a bright sky
              gl_FragColor = vec4(c * a * (0.85 + uGain * comet), a * 0.85);
            }`,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor,
          blendSrcAlpha: THREE.ZeroFactor,
          blendDstAlpha: THREE.OneFactor,
        }),
      );
      m.frustumCulled = false;
      m.renderOrder = 5;
      m.userData.u = u;
      return m;
    }
    const solid = (mesh) => {
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    };
    const heatAt = (mat, i, p, radius, amount) => {
      const u = mat.userData.u;
      u.uHeatAt.value[i].set(p[0], p[1], p[2], radius);
      u.uHeat.value.setComponent(i, amount);
    };
    // hex socket screw
    function screw(P, p, r = 0.03, axis = [0, 0, 0], t = 40) {
      const R = new THREE.Euler(...axis),
        q = new THREE.Quaternion().setFromEuler(R),
        at = new THREE.Matrix4().compose(new V3(...p), q, new V3(1, 1, 1));
      const put = (geo, st, y) =>
        P.add(geo, st, at.clone().multiply(new THREE.Matrix4().makeTranslation(0, y, 0)));
      put(cyl(r, r * 0.55, 16, r * 0.16), { c: "#b9c2c8", r: 0.28, m: 0.9, t }, r * 0.27);
      put(cyl(r * 0.48, 0.002, 6, 0), { c: "#3a4249", r: 0.6, m: 0.5, t, ao: 0.5 }, r * 0.55);
    }

    // =========================================================================================
    // 1  Quick volume evaluation: an RRU that grows with its heat load
    // =========================================================================================
    function rru() {
      const g = new THREE.Group(),
        mat = surface(),
        W = 0.86,
        H = 1.36;
      const warm = (x, y) => 47 + 13 * smooth(-0.8, 0.8, y);
      const P = new Parts();
      P.add(prism(chamferRect(W, H, 0.075), 0.2, { bevel: 0.016 }), { c: ALU, r: 0.62, m: 0.35, x: TEX.cast, t: warm }, { p: [0, 0, -0.24] })
        .add(prism(chamferRect(W + 0.05, H + 0.05, 0.09), 0.05, { bevel: 0.012 }), { c: "#e2e6e8", r: 0.5, m: 0.4, x: TEX.cast, t: warm }, { p: [0, 0, -0.045] })
        .add(prism(chamferRect(W - 0.02, H - 0.02, 0.07), 0.028, { bevel: 0.008 }), { c: ALU_DARK, r: 0.6, m: 0.4, x: TEX.cast, t: warm, ao: 0.62 }, { p: [0, 0, 0.004] })
        // sun shade ribs on the back half
        .add(box(W + 0.012, 0.012, 0.13, 0.004), { c: ALU_DARK, r: 0.6, m: 0.4, t: warm }, { p: [0, 0.3, -0.14] })
        .add(box(W + 0.012, 0.012, 0.13, 0.004), { c: ALU_DARK, r: 0.6, m: 0.4, t: warm }, { p: [0, -0.3, -0.14] });
      for (const sx of [1, -1])
        for (const y of [-0.6, -0.3, 0, 0.3, 0.6]) screw(P, [sx * (W / 2 + 0.004), y, 0.004], 0.019, [HALF, 0, 0], 48);
      for (const sy of [1, -1]) for (const x of [-0.26, 0.26]) screw(P, [x, sy * (H / 2 + 0.004), 0.004], 0.019, [HALF, 0, 0], 48);
      // N connectors, weather caps and the status lamp
      for (const x of [-0.31, -0.105, 0.105, 0.31]) {
        const at = (y) => ({ p: [x, -H / 2 - y, -0.13] });
        P.add(cyl(0.056, 0.022, 6, 0.004), { c: "#c9c2b4", r: 0.28, m: 1, t: 44 }, at(0.012))
          .add(cyl(0.041, 0.05, 24, 0.004), { c: "#d8d1c4", r: 0.22, m: 1, t: 42 }, at(0.045));
        for (let k = 0; k < 4; k++) P.add(ring(0.037, 0.006, 24, 6), { c: "#b9b1a2", r: 0.3, m: 1, t: 41 }, { ...at(0.078 + k * 0.013), r: [HALF, 0, 0] });
        P.add(cyl(0.035, 0.062, 24, 0.004), { c: "#a79f90", r: 0.3, m: 1, t: 40 }, at(0.1))
          .add(cyl(0.013, 0.07, 12, 0.004), { c: GOLD, r: 0.25, m: 1, t: 40 }, at(0.105));
      }
      P.add(cyl(0.012, 0.012, 12, 0.003), { c: "#6dff8a", r: 0.4, m: 0, e: 2.2, t: 46 }, { p: [0.4, -H / 2 - 0.005, -0.2] });
      // pole brackets on the right-hand side
      for (const y of [0.34, -0.36]) {
        const outline = [[0, -0.11], [0.085, -0.075], [0.085, 0.075], [0, 0.11]];
        P.add(prism(outline, 0.05, { bevel: 0.008, holes: [circle(0.026, 20, 0.05, 0).reverse()] }), { c: "#c6cdd2", r: 0.45, m: 0.6, t: 45 }, { p: [W / 2 - 0.002, y, -0.2] });
      }
      const body = solid(P.mesh(mat));
      body.customDepthMaterial = surfaceDepth(mat);
      g.add(body);

      // fins: one instance each, so pitch and height can follow the size
      const FINS = 13,
        fh = 0.19;
      const blade = prism([[-0.5, 0], [0.5, 0], [0.5, 0.72], [0.462, 1], [-0.462, 1], [-0.5, 0.72]], 1, { bevel: 0 });
      // outline (y, z) extruded along x: rotate the prism axes into place
      blade.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, -0.5, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
      const finGeo = new Parts()
        .add(blade, {
          c: "#e6eaec", r: 0.5, m: 0.45, x: TEX.plain,
          t: (x, y, z) => 46 + 13 * smooth(-0.5, 0.5, y) + 5 * (1 - z),
          ao: (x, y, z) => lerp(0.34, 1, Math.pow(clamp(z, 0, 1), 0.7)),
        })
        .geometry();
      const fins = solid(new THREE.InstancedMesh(finGeo, mat, FINS));
      fins.frustumCulled = false;
      g.add(fins);

      const dims = Dimensions(3, mat);
      g.add(dims.group);
      const air = streams(
        [-0.27, -0.09, 0.1, 0.28].map((x, i) => [
          [x, -0.82, 0.13],
          [x, -0.3, 0.15],
          [x + 0.012, 0.2, 0.18],
          [x - 0.03 + i * 0.01, 0.62, 0.24],
          [x + 0.04, 0.95, 0.27],
          [x - 0.01, 1.22, 0.25],
        ]),
        { width: 0.021, speed: 0.42, gain: 1.3 },
      );
      g.add(air);
      heatAt(mat, 0, [0, 0.12, -0.05], 0.42, 26);
      heatAt(mat, 1, [-0.2, -0.3, -0.05], 0.3, 16);

      let size = 1;
      return {
        group: g, floor: -0.86, yaw: -0.52, pitch: 0.16, sway: 0.42, plume: 1.5, warmth: 26, mats: [mat],
        update(t, dt, on) {
          // heat load up -> more volume; settles in between
          const x = cycle(t, 11);
          const want = 1 - 0.85 * gate(x, 0.05, 0.2, 0.42, 0.6) * on;
          size += (want - size) * (1 - Math.exp(-dt * 3));
          const dw = 0.055 * (size - 1),
            dh = 0.10 * (size - 1);
          const u = mat.userData.u;
          u.uStretch.value.set(dw, dh, 0);
          const w = W / 2 + dw,
            h = H / 2 + dh,
            fin = fh * lerp(0.62, 1, size);
          u.uPower.value = (0.35 + 0.65 * on) * lerp(1.25, 1, size);
          const span = w - 0.045;
          for (let i = 0; i < FINS; i++) {
            const fx = lerp(-span, span, i / (FINS - 1));
            // the instance cancels the vertex stretch, which is meant for the housing
            const sx = 0.0155,
              sy = (h - 0.035) * 2,
              sz = fin;
            M.makeScale(sx, sy, sz).setPosition(fx, 0, 0.03);
            fins.setMatrixAt(i, M);
          }
          fins.instanceMatrix.needsUpdate = true;
          const hw = w + 0.025,
            hh = h + 0.025,
            zf = 0.03 + fin;
          dims.set(0, [-hw, hh + 0.12, 0.01], [hw, hh + 0.12, 0.01], [0, -0.09, 0]);
          dims.set(1, [-hw - 0.12, -hh, 0.01], [-hw - 0.12, hh, 0.01], [0.09, 0, 0]);
          dims.set(2, [hw + 0.1, hh + 0.02, -0.24], [hw + 0.1, hh + 0.02, zf], [-0.08, 0, 0]);
          air.userData.u.uOn.value = 0.25 + 0.75 * on;
        },
      };
    }

    // =========================================================================================
    // 2  Component management: a card file of parts
    // =========================================================================================
    function files() {
      const g = new THREE.Group(),
        mat = surface();
      const W = 1.16,
        H = 1.1;
      const folderOutline = (x0, w) => {
        // rounded sheet with a slanted tab on top
        const base = roundRect(W, H, 0.07, 5),
          out = [];
        const top = H / 2;
        base.forEach((p, i) => {
          out.push(p);
          if (i === 5) {
            // between the top-right and top-left corner
            const a = x0 + w / 2,
              b = x0 - w / 2;
            if (a < W / 2 - 0.08) out.push([a + 0.055, top]);
            out.push([Math.min(a, W / 2 - 0.08), top + 0.085], [Math.min(a, W / 2 - 0.08) - 0.03, top + 0.105], [b + 0.03, top + 0.105], [b, top + 0.085], [b - 0.055, top]);
          }
        });
        return out;
      };
      const inner = roundRect(W - 0.1, H - 0.12, 0.05, 5).map(([x, y]) => [x, y - 0.012]);
      const tabs = [
        [0.33, BLUE],
        [0.0, "#2fbfc6"],
        [-0.33, "#a6d63c"],
      ];
      const sheets = tabs.map(([x0, c], k) => {
        const P = new Parts();
        P.add(prism(folderOutline(x0, 0.32), 0.05, { bevel: 0.01, holes: [inner.slice().reverse()] }), {
          c: "#d3dade", r: 0.36, m: 0.85, x: TEX.brushX, t: 25,
        })
          .add(prism(inner, 0.02, { bevel: 0.002 }), { c: k ? "#b9d3e0" : "#cfe1ea", r: 0.2, m: 0, t: 24, ao: k ? 0.8 : 1 }, { p: [0, 0, 0.008] })
          .add(
            prism([[x0 + 0.13, H / 2 + 0.012], [x0 + 0.118, H / 2 + 0.082], [x0 - 0.118, H / 2 + 0.082], [x0 - 0.135, H / 2 + 0.012]], 0.012, { bevel: 0.004 }),
            { c, r: 0.35, m: 0, e: 0.12, t: 25 },
            { p: [0, 0, 0.046] },
          );
        const m = solid(P.mesh(mat));
        g.add(m);
        return m;
      });
      // the front card: three trays
      const front = new THREE.Group();
      sheets[0].add(front);
      const F = new Parts();
      const rows = [0.315, -0.012, -0.34];
      rows.forEach((y, i) => {
        F.add(prism(roundRect(0.36, 0.27, 0.035), 0.022, { bevel: 0.006, holes: [roundRect(0.32, 0.23, 0.028).reverse()] }), { c: "#eef3f5", r: 0.35, m: 0.1, t: 24 }, { p: [-0.31, y, 0.028] })
          .add(prism(roundRect(0.32, 0.23, 0.028), 0.004, { bevel: 0 }), { c: "#b4cbd7", r: 0.4, m: 0, t: 24, ao: 0.82 }, { p: [-0.31, y, 0.028] });
        if (i < 2) F.add(box(W - 0.14, 0.006, 0.004, 0.002), { c: "#9fb8c5", r: 0.6, m: 0, t: 24 }, { p: [0, y - 0.163, 0.03] });
      });
      front.add(solid(F.mesh(mat)));
      const bars = [];
      rows.forEach((y) => {
        for (const [dy, c] of [[0.045, "#9aa8b1"], [-0.045, "#0b86b4"]]) {
          const b = solid(
            new Parts()
              .add(box(0.5, 0.046, 0.022, 0.011).translate(0.25, 0, 0), { c, r: 0.32, m: c === "#9aa8b1" ? 0.7 : 0.05, t: 25 })
              .mesh(mat),
          );
          b.position.set(-0.06, y + dy, 0.036);
          front.add(b);
          bars.push(b);
        }
      });
      // parts: QFN controller, flanged RF transistor, power inductor
      const parts = [];
      {
        const P = new Parts()
          .add(box(0.19, 0.19, 0.046, 0.008), { c: "#2b2e33", r: 0.5, m: 0, t: 58 }, { p: [0, 0, 0.034] })
          .add(cyl(0.009, 0.003, 14, 0.001), { c: "#7b8087", r: 0.6, m: 0, t: 58 }, { p: [-0.068, 0.068, 0.0575], r: [HALF, 0, 0] })
          .add(box(0.07, 0.008, 0.002, 0.0008), { c: "#777c83", r: 0.6, m: 0, t: 58 }, { p: [0.005, 0.012, 0.0575] })
          .add(box(0.05, 0.008, 0.002, 0.0008), { c: "#777c83", r: 0.6, m: 0, t: 58 }, { p: [-0.005, -0.012, 0.0575] });
        for (let i = 0; i < 9; i++)
          for (const s of [1, -1]) {
            const u = -0.076 + i * 0.019;
            P.add(box(0.011, 0.02, 0.012, 0.002), { c: GOLD, r: 0.3, m: 1, t: 50 }, { p: [u, s * 0.096, 0.012] })
              .add(box(0.02, 0.011, 0.012, 0.002), { c: GOLD, r: 0.3, m: 1, t: 50 }, { p: [s * 0.096, u, 0.012] });
          }
        parts.push(P);
      }
      {
        const flange = [];
        const R = 0.085,
          e = 0.125,
          r = 0.042;
        for (let i = 0; i <= 10; i++) { const a = -0.9 + (i / 10) * 1.8; flange.push([e + r * Math.cos(a), r * Math.sin(a)]); }
        for (let i = 0; i <= 10; i++) { const a = 0.75 + (i / 10) * (Math.PI - 1.5); flange.push([R * Math.cos(a), R * Math.sin(a)]); }
        for (let i = 0; i <= 10; i++) { const a = Math.PI - 0.9 + (i / 10) * 1.8; flange.push([-e + r * Math.cos(a), r * Math.sin(a)]); }
        for (let i = 0; i <= 10; i++) { const a = Math.PI + 0.75 + (i / 10) * (Math.PI - 1.5); flange.push([R * Math.cos(a), R * Math.sin(a)]); }
        const P = new Parts()
          .add(prism(flange, 0.022, { bevel: 0.004, holes: [circle(0.019, 18, e, 0).reverse(), circle(0.019, 18, -e, 0).reverse()] }), { c: "#e6cf9e", r: 0.26, m: 1, t: 62 })
          .add(cyl(0.074, 0.03, 40, 0.004), { c: "#f3efe6", r: 0.5, m: 0, t: 66 }, { p: [0, 0, 0.035], r: [HALF, 0, 0] })
          .add(cyl(0.066, 0.022, 40, 0.007), { c: "#dfe3e6", r: 0.2, m: 1, t: 72 }, { p: [0, 0, 0.058], r: [HALF, 0, 0] });
        for (const x of [-0.036, 0, 0.036]) P.add(box(0.02, 0.07, 0.006, 0.002), { c: GOLD, r: 0.25, m: 1, t: 56 }, { p: [x, -0.1, 0.03] });
        P.add(box(0.026, 0.07, 0.006, 0.002), { c: GOLD, r: 0.25, m: 1, t: 56 }, { p: [0, 0.1, 0.03] });
        parts.push(P);
      }
      {
        const oct = chamferRect(0.2, 0.2, 0.055);
        const P = new Parts()
          .add(prism(oct, 0.03, { bevel: 0.006 }), { c: "#3a3d42", r: 0.7, m: 0.1, x: TEX.cast, t: 52 }, { p: [0, 0, 0.005] })
          .add(prism(oct, 0.034, { bevel: 0.01 }), { c: "#42454a", r: 0.7, m: 0.1, x: TEX.cast, t: 55 }, { p: [0, 0, 0.108] });
        for (let i = 0; i < 6; i++) P.add(ring(0.083 - (i % 2) * 0.004, 0.0068, 40, 8), { c: COPPER, r: 0.24, m: 1, t: 68 }, { p: [0, 0, 0.041 + i * 0.0125] });
        P.add(cyl(0.07, 0.08, 24, 0.002), { c: "#8a4f33", r: 0.4, m: 0.8, t: 66, ao: 0.6 }, { p: [0, 0, 0.07], r: [HALF, 0, 0] })
          .add(box(0.05, 0.13, 0.012, 0.003), { c: "#dfe3e6", r: 0.25, m: 1, t: 50 }, { p: [-0.088, 0, 0.004] })
          .add(box(0.05, 0.13, 0.012, 0.003), { c: "#dfe3e6", r: 0.25, m: 1, t: 50 }, { p: [0.088, 0, 0.004] });
        parts.push(P);
      }
      const chips = parts.map((P, i) => {
        const m = solid(P.mesh(mat));
        front.add(m);
        m.position.set(-0.31, rows[i], 0.034);
        return m;
      });
      let open = 0;
      return {
        group: g, floor: -0.72, yaw: -0.36, pitch: 0.12, sway: 0.34, plume: 0.25, warmth: 9, mats: [mat],
        update(t, dt, on) {
          open += (on - open) * (1 - Math.exp(-dt * 2.6));
          const breathe = 0.5 + 0.5 * Math.sin(t * 0.55);
          sheets.forEach((m, k) => {
            const gap = lerp(0.085, 0.2 + 0.035 * breathe, open);
            m.position.set(-k * lerp(0.035, 0.07, open), k * lerp(0.025, 0.05, open), 0.12 - k * gap);
            m.rotation.y = -k * 0.03 * open;
          });
          const x = cycle(t, 9) * 3;
          chips.forEach((m, i) => {
            const f = gate(x - i, 0.02, 0.28, 0.72, 0.98) * on;
            m.position.z = 0.034 + 0.2 * f;
            m.rotation.set(-0.95 * f, 0.55 * f, f * 0.5 + 0);
            m.scale.setScalar(1 + 0.22 * f);
          });
          bars.forEach((b, i) => {
            const row = i >> 1,
              f = smooth(row + 0.1 + (i % 2) * 0.1, row + 0.62 + (i % 2) * 0.1, x),
              done = x < row + 0.1 ? 1 : f;
            const full = [0.94, 0.86, 0.9, 0.98, 0.84, 0.92][i];
            b.scale.x = lerp(full, full * lerp(0.22, 1, done), on);
          });
        },
      };
    }

    // =========================================================================================
    // 3  Test report: photo and thermal image on one sheet, thermocouples attached
    // =========================================================================================
    // The board exists once as data; photo and thermal picture are drawn from it.
    const CHIPS = [
      // x, y, w, h (0..1 of the picture), watts
      [0.40, 0.55, 0.30, 0.34, 1.0],
      [0.77, 0.36, 0.17, 0.2, 0.42],
      [0.77, 0.72, 0.17, 0.2, 0.46],
      [0.12, 0.3, 0.08, 0.12, 0.1],
      [0.12, 0.62, 0.08, 0.12, 0.12],
    ];
    function reportTextures() {
      const W = 1024,
        H = 704;
      const page = document.createElement("canvas"),
        hot = document.createElement("canvas");
      page.width = hot.width = W;
      page.height = hot.height = H;
      const a = page.getContext("2d"),
        b = hot.getContext("2d");
      const rnd = TW.random(5);
      const pic = { x: 62, y: 150, w: 900, h: 330 };
      const frame = (c) => {
        c.fillStyle = "#fbfcfd";
        c.fillRect(0, 0, W, H);
        c.fillStyle = BLUE;
        c.beginPath();
        c.moveTo(62, 62); c.lineTo(330, 62); c.lineTo(300, 104); c.lineTo(62, 104);
        c.fill();
        c.fillStyle = "#2fbfc6";
        c.fillRect(324, 90, 638, 12);
        c.fillStyle = "#c9d3da";
        for (let i = 0; i < 3; i++) c.fillRect(62, 514 + i * 24, [250, 300, 210][i], 8);
        c.fillStyle = "#dfe6ea";
        for (let i = 0; i < 4; i++) c.fillRect(62, 592 + i * 20, [310, 280, 330, 190][i], 5);
        // chart axes, the curves are drawn in 3D on top
        c.strokeStyle = "#8c9ba5";
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(470, 512); c.lineTo(470, 666); c.lineTo(962, 666);
        c.stroke();
        c.strokeStyle = "#dde5e9";
        c.lineWidth = 2;
        for (let i = 1; i < 4; i++) {
          c.beginPath();
          c.moveTo(472, 666 - i * 40); c.lineTo(962, 666 - i * 40);
          c.stroke();
        }
      };
      frame(a);
      frame(b);
      // photo of the board
      const px = (u) => pic.x + u * pic.w,
        py = (v) => pic.y + v * pic.h;
      a.save();
      a.beginPath();
      a.rect(pic.x, pic.y, pic.w, pic.h);
      a.clip();
      a.fillStyle = "#1c5f45";
      a.fillRect(pic.x, pic.y, pic.w, pic.h);
      a.lineWidth = 3;
      for (let i = 0; i < 130; i++) {
        let x = px(rnd()), y = py(rnd());
        a.strokeStyle = rnd() < 0.5 ? "#2b7a5a" : "#174f3a";
        a.beginPath();
        a.moveTo(x, y);
        for (let k = 0; k < 4; k++) {
          const l = 20 + rnd() * 70, d = Math.floor(rnd() * 8) * 0.785;
          x += Math.cos(d) * l; y += Math.sin(d) * l;
          a.lineTo(x, y);
        }
        a.stroke();
      }
      for (let i = 0; i < 190; i++) {
        const x = px(rnd()), y = py(rnd()), h = rnd() < 0.5;
        const w = h ? 14 : 8, k = h ? 8 : 14;
        a.fillStyle = "#c9cfd2";
        a.fillRect(x - w / 2, y - k / 2, w, k);
        a.fillStyle = ["#6b4b36", "#26282c", "#a0764f"][(rnd() * 3) | 0];
        if (h) a.fillRect(x - w / 2 + 3, y - k / 2, w - 6, k);
        else a.fillRect(x - w / 2, y - k / 2 + 3, w, k - 6);
      }
      for (const [u, v] of [[0.03, 0.08], [0.97, 0.08], [0.03, 0.92], [0.97, 0.92]]) {
        a.fillStyle = "#cfae62"; a.beginPath(); a.arc(px(u), py(v), 13, 0, TAU); a.fill();
        a.fillStyle = "#10241c"; a.beginPath(); a.arc(px(u), py(v), 6, 0, TAU); a.fill();
      }
      CHIPS.forEach(([u, v, w, h], i) => {
        const x = px(u - w / 2), y = py(v - h / 2 * 1.35), ww = w * pic.w, hh = h * pic.h * 1.35;
        a.fillStyle = "#c7ccd0";
        for (let k = 0; k < 14; k++) {
          a.fillRect(x + (k + 0.3) * (ww / 14), y - 6, ww / 28, hh + 12);
          a.fillRect(x - 6, y + (k + 0.3) * (hh / 14), ww + 12, hh / 28);
        }
        a.fillStyle = i ? "#2a2c30" : "#33363b";
        a.fillRect(x, y, ww, hh);
        if (!i) {
          const gr = a.createLinearGradient(x, y, x + ww, y + hh);
          gr.addColorStop(0, "#d9dcde"); gr.addColorStop(0.5, "#b2b6b9"); gr.addColorStop(1, "#e2e5e6");
          a.fillStyle = gr;
          a.fillRect(x + 16, y + 16, ww - 32, hh - 32);
        } else {
          a.fillStyle = "#6c7076";
          a.fillRect(x + 12, y + hh * 0.4, ww * 0.5, 5);
          a.fillRect(x + 12, y + hh * 0.55, ww * 0.36, 5);
        }
      });
      a.restore();
      // thermal picture: steady conduction in the board, relaxed on a grid
      const nx = 120, ny = 44, T = new Float32Array(nx * ny), q = new Float32Array(nx * ny);
      for (const [u, v, w, h, p] of CHIPS)
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
          if (Math.abs((i + 0.5) / nx - u) < w / 2 && Math.abs((j + 0.5) / ny - v) < (h / 2) * 1.35) q[j * nx + i] += p;
      for (let s = 0; s < 420; s++)
        for (let j = 0; j < ny; j++) for (let i = (j + s) & 1; i < nx; i += 2) {
          const c = j * nx + i;
          const e = T[i < nx - 1 ? c + 1 : c], w = T[i ? c - 1 : c], n = T[j ? c - nx : c], d = T[j < ny - 1 ? c + nx : c];
          T[c] = (e + w + n + d + q[c] * 0.11) / 4.022;
        }
      const max = T.reduce((m, v) => Math.max(m, v), 1e-6);
      const small = document.createElement("canvas");
      small.width = nx; small.height = ny;
      const sc = small.getContext("2d"), im = sc.createImageData(nx, ny);
      const K = [[3, 2, 14], [23, 8, 74], [69, 6, 128], [133, 10, 143], [194, 33, 107], [235, 84, 38], [251, 150, 13], [255, 214, 64], [255, 251, 224]];
      for (let i = 0; i < nx * ny; i++) {
        const x = clamp(0.1 + 0.9 * Math.pow(T[i] / max, 0.8), 0, 0.999) * 8, k = Math.floor(x), f = x - k;
        for (let c = 0; c < 3; c++) im.data[i * 4 + c] = lerp(K[k][c], K[k + 1][c], f);
        im.data[i * 4 + 3] = 255;
      }
      sc.putImageData(im, 0, 0);
      b.imageSmoothingQuality = "high";
      b.drawImage(small, pic.x, pic.y, pic.w, pic.h);
      // component outlines, as the camera software overlays them
      b.globalAlpha = 0.22;
      b.globalCompositeOperation = "overlay";
      b.drawImage(page, pic.x, pic.y, pic.w, pic.h, pic.x, pic.y, pic.w, pic.h);
      b.globalAlpha = 1;
      b.globalCompositeOperation = "source-over";
      const tex = (c) => {
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        return t;
      };
      return { page: tex(page), hot: tex(hot), pic: [pic.x / W, 1 - (pic.y + pic.h) / H, pic.w / W, pic.h / H] };
    }
    function report() {
      const g = new THREE.Group(),
        mat = surface({ side: THREE.DoubleSide });
      const W = 1.46,
        H = W * (704 / 1024);
      const bend = (x, y, k = 1) => 0.055 * k * (x / 0.73) * (x / 0.73) - 0.014 * k * Math.sin(y * 2.4);
      const sheet = (k) => {
        const s = new THREE.PlaneGeometry(W, H, 26, 8),
          p = s.attributes.position;
        for (let i = 0; i < p.count; i++) p.setZ(i, bend(p.getX(i), p.getY(i), k));
        s.computeVertexNormals();
        return s;
      };
      const T = reportTextures();
      const u = { uWipe: { value: 0.5 }, tHot: { value: T.hot }, uPic: { value: new THREE.Vector4(...T.pic) } };
      const paper = new THREE.MeshStandardMaterial({ map: T.page, roughness: 0.62, metalness: 0, side: THREE.DoubleSide });
      paper.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, u);
        s.fragmentShader = s.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform float uWipe; uniform sampler2D tHot; uniform vec4 uPic; float gHeat;")
          .replace(
            "#include <map_fragment>",
            `#include <map_fragment>
            gHeat = 24.0;
            {
              vec2 q = (vMapUv - uPic.xy) / uPic.zw;
              float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
              vec3 hot = texture2D(tHot, vMapUv).rgb;
              float cut = smoothstep(-0.002, 0.002, q.x - uWipe);
              diffuseColor.rgb = mix(diffuseColor.rgb, hot, inside * cut);
              float bar = inside * smoothstep(0.0055, 0.0035, abs(q.x - uWipe));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), bar);
              if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.93, 0.95, 0.96);
              gHeat += inside * cut * 3.0;
            }`,
          )
          .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += diffuseColor.rgb * 0.10;")
          .replace("#include <dithering_fragment>", "gl_FragColor.a = (gHeat + 20.0) / 140.0;");
      };
      paper.customProgramCacheKey = () => "tw-report";
      const top = solid(new THREE.Mesh(sheet(1), paper));
      g.add(top);
      const under = [];
      for (let k = 1; k <= 3; k++) {
        const m = solid(
          new Parts()
            .add(sheet(1), { c: "#f1f5f8", r: 0.7, m: 0, x: TEX.paper, t: 24 })
            .add(box(0.36, 0.05, 0.001, 0.0004), { c: BLUE, r: 0.6, m: 0, t: 24 }, { p: [-0.42, H / 2 - 0.085, 0.022] })
            .add(box(0.7, 0.016, 0.001, 0.0004), { c: "#2fbfc6", r: 0.6, m: 0, t: 24 }, { p: [0.2, H / 2 - 0.1, 0.012] })
            .mesh(mat),
        );
        g.add(m);
        under.push(m);
      }
      // curves of temperature rise, drawn while the test runs
      const chart = new THREE.Group();
      top.add(chart);
      const sx = (u0) => ((470 + u0 * 480) / 1024 - 0.5) * W,
        sy = (v) => (0.5 - (662 - v * 138) / 704) * H;
      const curves = [[0.95, 0.26, "#e8772e"], [0.66, 0.2, BLUE], [0.45, 0.33, "#17a7a0"]].map(([end, tau, c]) => {
        const pts = [];
        for (let i = 0; i <= 40; i++) {
          const x = i / 40, X = sx(x), Y = sy(0.05 + end * (1 - Math.exp(-x / tau)));
          pts.push(new V3(X, Y, bend(X, Y) + 0.006));
        }
        const geo = new Parts().add(tube(pts, 0.0062, { seg: 90, sides: 6 }), { c, r: 0.4, m: 0, e: 0.45, t: 25 }).geometry();
        const m = new THREE.Mesh(geo, mat);
        m.userData.full = geo.index.count;
        m.userData.per = 6 * 6;
        chart.add(m);
        return m;
      });
      // thermocouples: bead on the part, twisted pair, miniature plug
      const TC = new Parts();
      const at = (c) => {
        const x = ((62 + c[0] * 900) / 1024 - 0.5) * W, y = (0.5 - (150 + c[1] * 330) / 704) * H;
        return [x, y, bend(x, y)];
      };
      [[0, [0.86, 0.62, 0.34], 0], [1, [0.98, 0.42, 0.30], 0.4], [2, [1.02, 0.2, 0.27], 0.9]].forEach(([i, end, tw]) => {
        const [x, y, z] = at(CHIPS[i]);
        const path = [[x, y, z + 0.008], [x + 0.05, y + 0.02, z + 0.06], [lerp(x, end[0], 0.45), lerp(y, end[1], 0.4) + 0.05, 0.2 + tw * 0.03], [end[0] - 0.12, end[1], end[2]], end];
        TC.add(new THREE.SphereGeometry(0.013, 12, 8), { c: "#d8dde0", r: 0.25, m: 1, t: 70 - i * 9 }, { p: path[0] });
        for (const s of [1, -1])
          TC.add(tube(path.map((p, k) => [p[0], p[1] + s * 0.0045 * (k ? 1 : 0), p[2] + s * 0.004]), 0.0042, { seg: 46, sides: 6 }), { c: s > 0 ? "#d9a63a" : "#c4452f", r: 0.5, m: 0, t: (px) => lerp(62 - i * 8, 25, smooth(x, end[0], px)) });
        TC.add(box(0.085, 0.066, 0.03, 0.007), { c: "#f1c232", r: 0.45, m: 0, t: 25 }, { p: [end[0] + 0.03, end[1], end[2]] });
        for (const s of [1, -1]) TC.add(box(0.05, s > 0 ? 0.013 : 0.018, 0.005, 0.001), { c: "#d5dadd", r: 0.3, m: 1, t: 25 }, { p: [end[0] + 0.095, end[1] + s * 0.017, end[2]] });
      });
      const wires = solid(TC.mesh(mat));
      g.add(wires);
      let fan = 0;
      g.position.x = -0.08;
      const holder = new THREE.Group();
      holder.add(g);
      return {
        group: holder, floor: -0.66, yaw: -0.26, pitch: 0.2, sway: 0.3, plume: 0.2, warmth: 8, mats: [mat],
        update(t, dt, on) {
          fan += (on - fan) * (1 - Math.exp(-dt * 2.4));
          under.forEach((m, i) => {
            const k = i + 1;
            m.position.set(-0.012 * k - 0.02 * k * fan, 0.012 * k + 0.034 * k * fan, -0.022 * k - 0.055 * k * fan);
            m.rotation.z = 0.024 * k + 0.034 * k * fan;
          });
          const x = cycle(t, 9);
          u.uWipe.value = lerp(0.5, 0.5 - 0.46 * Math.sin(x * TAU), 0.25 + 0.75 * on);
          const draw = on > 0.02 ? smooth(0.03, 0.62, cycle(t, 9)) * (1 - smooth(0.955, 1, cycle(t, 9))) : 1;
          curves.forEach((m) => {
            const n = Math.floor((m.userData.full / m.userData.per) * clamp(draw, 0.02, 1)) * m.userData.per;
            m.geometry.setDrawRange(0, n);
          });
        },
      };
    }

    // =========================================================================================
    // 4  TIM management: pads leave the sample tray and land on their chips
    // =========================================================================================
    function tim() {
      const g = new THREE.Group(),
        mat = surface();
      const W = 1.2,
        D = 0.98,
        HH = 0.3;
      const inner = roundRect(W - 0.13, D - 0.13, 0.05, 4);
      const P = new Parts();
      const lay = { r: [-HALF, 0, 0] };
      P.add(prism(roundRect(W, D, 0.07, 5), HH, { bevel: 0.012, holes: [inner.slice().reverse()] }), { c: ALU, r: 0.48, m: 0.6, x: TEX.cast, t: 39 }, lay)
        .add(prism(roundRect(W - 0.06, D - 0.06, 0.05), 0.05, { bevel: 0.006 }), { c: ALU_DARK, r: 0.55, m: 0.6, t: 41, ao: 0.5 }, lay)
        .add(prism(roundRect(W - 0.16, D - 0.16, 0.03), 0.026, { bevel: 0.003 }), {
          c: "#0c5548", r: 0.42, m: 0, x: TEX.pcb, t: 48,
          ao: (x, y, z) => lerp(0.42, 1, smooth(0, 0.16, Math.min(W / 2 - 0.07 - Math.abs(x), D / 2 - 0.07 - Math.abs(z)))),
        }, { ...lay, p: [0, 0.1, 0] });
      for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        P.add(cyl(0.062, HH - 0.02, 24, 0.008), { c: ALU, r: 0.45, m: 0.6, t: 39 }, { p: [x * (W / 2 - 0.085), HH / 2, z * (D / 2 - 0.085)] })
          .add(cyl(0.028, 0.004, 20, 0), { c: "#4b545b", r: 0.6, m: 0.6, t: 38, ao: 0.4 }, { p: [x * (W / 2 - 0.085), HH - 0.008, z * (D / 2 - 0.085)] });
      }
      for (let i = 0; i < 13; i++) P.add(box(0.03, 0.13, 0.014, 0.004), { c: "#39434b", r: 0.8, m: 0.2, t: 42, ao: 0.5 }, { p: [-0.36 + i * 0.06, 0.15, D / 2 - 0.002] });
      for (let i = 0; i < 9; i++) P.add(box(0.014, 0.13, 0.03, 0.004), { c: "#39434b", r: 0.8, m: 0.2, t: 42, ao: 0.5 }, { p: [W / 2 - 0.002, 0.15, -0.24 + i * 0.06] });
      const y0 = 0.126;
      const chip = (x, z, w, d, h, t, lid) => {
        P.add(box(w, h, d, 0.006), { c: "#292c31", r: 0.55, m: 0, t }, { p: [x, y0 + h / 2, z] });
        for (let i = 0; i < Math.round(w / 0.024); i++)
          for (const s of [1, -1]) P.add(box(0.011, 0.008, 0.02, 0.002), { c: "#cfd4d7", r: 0.3, m: 1, t: t - 6 }, { p: [x - w / 2 + 0.014 + i * 0.024, y0 + 0.005, z + s * (d / 2 + 0.006)] });
        if (lid) P.add(box(w * 0.8, 0.018, d * 0.8, 0.005), { c: "#c4cacd", r: 0.3, m: 1, t: t + 4 }, { p: [x, y0 + h + 0.006, z] });
      };
      chip(-0.2, 0.12, 0.34, 0.34, 0.05, 78, true);
      for (let i = 0; i < 4; i++) chip(-0.14 + i * 0.155, -0.24, 0.13, 0.2, 0.045, 62);
      chip(0.31, 0.2, 0.2, 0.2, 0.04, 66);
      chip(-0.42, -0.26, 0.1, 0.12, 0.035, 55);
      chip(0.12, 0.32, 0.11, 0.08, 0.03, 52);
      const rnd = TW.random(9);
      for (let i = 0; i < 46; i++) {
        const x = (rnd() - 0.5) * 0.94, z = (rnd() - 0.5) * 0.72;
        if (Math.abs(x + 0.2) < 0.21 && Math.abs(z - 0.12) < 0.21) continue;
        if (z < -0.12 && z > -0.36 && x > -0.5 && x < 0.42) continue;
        if (Math.abs(x - 0.31) < 0.13 && Math.abs(z - 0.2) < 0.13) continue;
        const v = rnd() < 0.5;
        P.add(box(v ? 0.032 : 0.017, 0.015, v ? 0.017 : 0.032, 0.003), { c: ["#a77a50", "#30343a", "#c9b08a"][(rnd() * 3) | 0], r: 0.5, m: 0.1, t: 50 }, { p: [x, y0 + 0.008, z] });
      }
      const house = solid(P.mesh(mat));
      house.position.x = -0.24;
      g.add(house);
      // sample tray
      const tw = 0.36, td = 0.98;
      const holes = [[0.3, 0.2], [-0.03, 0.34], [-0.34, 0.18]];
      const Tn = new Parts();
      Tn.add(prism(roundRect(tw, td, 0.06), 0.075, { bevel: 0.01, holes: holes.map(([z, d]) => roundRect(0.23, d, 0.03, 4).map(([x, y]) => [x, y + z]).reverse()) }), { c: "#e0e5e8", r: 0.4, m: 0.7, x: TEX.brushY, t: 25 }, lay)
        .add(prism(roundRect(tw - 0.02, td - 0.02, 0.05), 0.03, { bevel: 0.002 }), { c: "#a9b4bb", r: 0.5, m: 0.6, t: 25, ao: 0.6 }, lay);
      const tray = solid(Tn.mesh(mat));
      tray.position.set(0.68, 0, 0);
      g.add(tray);
      const pads = [
        ["#3fc6cd", 0.18, 0.15, [0.68, -0.3], [-0.44, 0.12], [0.28, 0.28], 0.074],
        ["#b7a3ea", 0.18, 0.29, [0.68, 0.03], [-0.147, -0.24], [0.62, 0.2], 0.047],
        ["#a9b0b5", 0.18, 0.13, [0.68, 0.34], [0.07, 0.2], [0.18, 0.18], 0.042],
      ].map(([c, w, d, from, to, size, lift], i) => {
        const m = solid(new Parts().add(box(1, 1, 1, 0.035, 2), { c, r: 0.88, m: 0, x: TEX.foam, t: 27 }).mesh(surface()));
        g.add(m);
        return { m, w, d, from, to, size, lift, i };
      });
      const hot = pads.map((p) => p.m.material);
      g.position.y = -0.3;
      const holder = new THREE.Group();
      holder.add(g);
      heatAt(mat, 0, [-0.2, 0.18, 0.12], 0.26, 22);
      heatAt(mat, 1, [0.09, 0.18, -0.24], 0.3, 12);
      return {
        group: holder, floor: -0.31, yaw: -0.5, pitch: 0.6, sway: 0.4, plume: 0.35, warmth: 14, mats: [mat, ...hot],
        update(t, dt, on) {
          const x = cycle(t, 10);
          for (const p of pads) {
            const s = p.i * 0.075;
            const f = on * gate(x, 0.05 + s, 0.3 + s, 0.72 + s * 0.5, 0.92 + s * 0.4) + (1 - on) * (p.i ? 1 : 1) * 1;
            const e = f * f * (3 - 2 * f),
              press = smooth(0.9, 1, f);
            const w = lerp(p.w, p.size[0], smooth(0.2, 0.8, f)),
              d = lerp(p.d, p.size[1], smooth(0.2, 0.8, f)),
              h = lerp(0.055, 0.036, press);
            const yA = 0.03 + h / 2,
              yB = y0 + p.lift + h / 2;
            p.m.position.set(lerp(p.from[0], p.to[0], e), lerp(yA, yB, e) + Math.sin(Math.PI * e) * 0.42, lerp(p.from[1], p.to[1], e));
            p.m.scale.set(w * (1 + 0.05 * press), h, d * (1 + 0.05 * press));
            p.m.rotation.set(Math.sin(Math.PI * e) * 0.35, Math.sin(Math.PI * e) * -0.5, 0);
            const u = p.m.material.userData.u;
            u.uHeat.value.set(press * [44, 30, 34][p.i] * (0.4 + 0.6 * on), 0, 0, 0);
            u.uHeatAt.value[0].set(0, -0.2, 0, 1.1);
          }
        },
      };
    }

    // =========================================================================================
    // 5  PA soldering: package, preform, solder mask and coin come together
    // =========================================================================================
    function solder() {
      const g = new THREE.Group(),
        mat = surface(),
        lay = [-HALF, 0, 0];
      const W = 1.36, D = 0.78;
      // copper coin with pedestal and two fixing holes
      const C = new Parts();
      const holes = [[-W / 2 + 0.13, D / 2 - 0.13], [W / 2 - 0.13, -D / 2 + 0.13]];
      C.add(prism(roundRect(W, D, 0.1, 6), 0.1, { bevel: 0.014, holes: holes.map(([x, y]) => circle(0.048, 28, x, y).reverse()) }), { c: COPPER, r: 0.33, m: 1, x: TEX.brushX, t: 44 }, { r: lay })
        .add(prism(roundRect(W * 0.66, D * 0.62, 0.05, 5), 0.075, { bevel: 0.014 }), { c: "#ecb08d", r: 0.27, m: 1, x: TEX.brushX, t: 47 }, { r: lay, p: [0, 0.098, 0] });
      for (const [x, y] of holes) {
        C.add(ring(0.05, 0.007, 32, 8), { c: "#f2c3a4", r: 0.22, m: 1, t: 44 }, { p: [x, 0.1, -y], r: [HALF, 0, 0] })
          .add(cyl(0.047, 0.09, 24, 0), { c: "#4d2a1c", r: 0.7, m: 0.4, t: 42, ao: 0.35 }, { p: [x, 0.046, -y] });
      }
      const coin = solid(C.mesh(mat));
      const mask = solid(
        new Parts()
          .add(prism(roundRect(W * 0.94, D * 0.92, 0.03, 4), 0.024, { bevel: 0.005, holes: [roundRect(W * 0.7, D * 0.66, 0.05, 5).reverse()] }), { c: "#12804f", r: 0.32, m: 0, t: 40, x: TEX.plain }, { r: lay })
          .add(prism(roundRect(W * 0.72, D * 0.68, 0.055, 5), 0.004, { bevel: 0, holes: [roundRect(W * 0.7, D * 0.66, 0.05, 5).reverse()] }), { c: "#f0f4f2", r: 0.6, m: 0, t: 40 }, { r: lay, p: [0, 0.0225, 0] })
          .mesh(mat),
      );
      const foilMat = surface();
      const foil = solid(
        new Parts()
          .add(prism(chamferRect(W * 0.64, D * 0.58, 0.035), 0.014, { bevel: 0.003 }), { c: "#cfd3d6", r: 0.26, m: 1, x: TEX.brushX, t: 32 }, { r: lay })
          .mesh(foilMat),
      );
      const K = new Parts();
      K.add(box(W * 0.8, 0.2, D * 0.52, 0.014, 2), { c: "#2c2f35", r: 0.52, m: 0, x: TEX.cast, t: 58 }, { p: [0, 0.115, 0] })
        .add(box(W * 0.62, 0.024, D * 0.46, 0.004), { c: "#d5b27a", r: 0.3, m: 1, t: 60 }, { p: [0, 0.012, 0] })
        .add(cyl(0.02, 0.003, 18, 0.001), { c: "#6d727a", r: 0.6, m: 0, t: 58 }, { p: [-W * 0.35, 0.2155, D * 0.19] })
        .add(box(0.3, 0.002, 0.014, 0.0008), { c: "#6d727a", r: 0.6, m: 0, t: 58 }, { p: [0.02, 0.2155, -0.03] })
        .add(box(0.2, 0.002, 0.014, 0.0008), { c: "#6d727a", r: 0.6, m: 0, t: 58 }, { p: [-0.03, 0.2155, 0.03] });
      const lead = (x, z, w, s) =>
        K.add(box(w, 0.012, 0.17, 0.003), { c: "#efbd55", r: 0.24, m: 1, t: 50 }, { p: [x, 0.06, z + s * 0.085] });
      for (const s of [1, -1]) {
        lead(-0.24, (s * D * 0.52) / 2, 0.2, s);
        lead(0.24, (s * D * 0.52) / 2, 0.2, s);
        lead(-0.46, (s * D * 0.52) / 2, 0.05, s);
        lead(0.46, (s * D * 0.52) / 2, 0.05, s);
      }
      const pkgMat = surface(),
        pkg = solid(K.mesh(pkgMat));
      heatAt(pkgMat, 0, [0.18, 0.1, 0], 0.26, 34);
      heatAt(pkgMat, 1, [-0.18, 0.1, 0], 0.26, 34);
      heatAt(mat, 0, [0, 0.16, 0], 0.5, 0);
      heatAt(foilMat, 0, [0, 0, 0], 0.7, 0);
      g.add(coin, mask, foil, pkg);
      const dims = Dimensions(2, mat);
      dims.set(0, [-W / 2, 0.02, D / 2 + 0.14], [W / 2, 0.02, D / 2 + 0.14], [0, 0, -0.11]);
      dims.set(1, [W / 2 + 0.14, 0.02, D / 2], [W / 2 + 0.14, 0.02, -D / 2], [-0.11, 0, 0]);
      g.add(dims.group);
      // guide lines between the corners while the stack is open
      const guides = Lines(4, { c: "#7f97a5", r: 0.6, m: 0, e: 0.1, t: 25 }, mat);
      g.add(guides.mesh);
      const seam = new THREE.Mesh(
        new THREE.PlaneGeometry(W * 0.98, D * 0.98),
        glow(
          { uOn: { value: 0 } },
          `varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
          `uniform float uOn; varying vec2 vUv;
           void main() { vec2 q = abs(vUv); float e = max(q.x, q.y); float g = smoothstep(1.0, 0.55, e); gl_FragColor = vec4(vec3(1.0, 0.42, 0.10) * g * uOn * 1.4, 1.0); }`,
        ),
      );
      seam.rotation.x = -HALF;
      g.add(seam);
      const holder = new THREE.Group();
      holder.add(g);
      let gap = 1;
      return {
        group: holder, floor: -0.62, yaw: -0.56, pitch: 0.4, sway: 0.42, plume: 0.8, warmth: 15, mats: [mat, foilMat, pkgMat],
        update(t, dt, on) {
          const x = cycle(t, 10);
          const want = 1 - gate(x, 0.34, 0.5, 0.78, 0.94) * on;
          gap += (want - gap) * (1 - Math.exp(-dt * 5));
          const k = gap;
          coin.position.y = 0;
          mask.position.y = 0.102 + 0.24 * k;
          foil.position.y = 0.174 + 0.47 * k;
          pkg.position.y = 0.188 + 0.72 * k;
          g.position.y = -0.36 - 0.24 * k;
          // reflow: the seam glows once everything has met
          const re = gate(x, 0.5, 0.58, 0.68, 0.84) * on;
          seam.position.y = 0.18;
          seam.material.uniforms.uOn.value = re;
          mat.userData.u.uHeat.value.x = 60 * re;
          foilMat.userData.u.uHeat.value.x = 100 * re;
          const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
          c.forEach(([a, b], i) => {
            const px = a * W * 0.33, pz = b * D * 0.27;
            guides.set(i, [px, 0.17, pz], [px, 0.17 + 0.74 * k, pz], 0.0028 * smooth(0.05, 0.3, k) + 1e-5);
          });
        },
      };
    }

    // =========================================================================================
    // 6  TIM dispensing: needle, serpentine bead, and the spread under a glass plate
    // =========================================================================================
    function dispense() {
      const g = new THREE.Group(),
        mat = surface();
      const lay = { r: [-HALF, 0, 0] };
      const F = new Parts();
      const W = 0.98, D = 0.8;
      F.add(prism(roundRect(W, D, 0.06, 5), 0.13, { bevel: 0.014 }), { c: ALU, r: 0.4, m: 0.8, x: TEX.brushX, t: 30 }, lay)
        .add(prism(roundRect(W * 0.76, D * 0.74, 0.03, 4), 0.024, { bevel: 0.006 }), { c: "#2e3238", r: 0.45, m: 0.1, x: TEX.cast, t: 34 }, { ...lay, p: [0, 0.126, 0] });
      for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) screw(F, [x * (W / 2 - 0.065), 0.13, z * (D / 2 - 0.065)], 0.032, [0, 0, 0], 30);
      const bed = solid(F.mesh(mat));
      g.add(bed);
      // bead: serpentine with round turns
      const xs = 0.27, rows = 5, dz = 0.112, r = 0.027;
      const pts = [];
      for (let i = 0; i < rows; i++) {
        const z = (i - (rows - 1) / 2) * dz, dir = i % 2 ? -1 : 1;
        for (let k = 0; k <= 10; k++) pts.push([dir * lerp(-xs, xs, k / 10), 0, z]);
        if (i < rows - 1)
          for (let k = 1; k < 7; k++) {
            const a = (k / 7) * Math.PI;
            pts.push([dir * (xs + Math.sin(a) * dz * 0.5), 0, z + (1 - Math.cos(a)) * dz * 0.5]);
          }
      }
      const path = new THREE.CatmullRomCurve3(pts.map((p) => new V3(p[0], 0.15 + r * 0.82, p[2])), false, "centripetal");
      path.arcLengthDivisions = 600;
      const SEG = 420, SIDES = 9;
      const beadGeo = new Parts()
        .add(new THREE.TubeGeometry(path, SEG, r, SIDES, false), { c: "#8f979d", r: 0.36, m: 0, x: TEX.plain, t: 26 })
        .geometry();
      const bead = solid(new THREE.Mesh(beadGeo, mat));
      g.add(bead);
      const tip = solid(new Parts().add(new THREE.SphereGeometry(r * 1.04, 16, 12), { c: "#8f979d", r: 0.36, m: 0, t: 26 }).mesh(mat));
      g.add(tip);

      // dispensing head
      const head = new THREE.Group();
      g.add(head);
      const N = new Parts();
      N.add(cyl(0.0085, 0.24, 14, 0.001), { c: "#d9dee1", r: 0.18, m: 1, t: 26 }, { p: [0, 0.12, 0] })
        .add(cyl(0.03, 0.05, 20, 0.006, 0.036), { c: "#0fa3ad", r: 0.32, m: 0, t: 26 }, { p: [0, 0.255, 0] })
        .add(cyl(0.05, 0.05, 12, 0.008), { c: "#14b4bd", r: 0.3, m: 0, t: 26 }, { p: [0, 0.3, 0] })
        .add(cyl(0.028, 0.05, 20, 0.004), { c: "#e8f2f5", r: 0.25, m: 0, t: 26 }, { p: [0, 0.345, 0] });
      // clamp and slide
      N.add(box(0.3, 0.15, 0.2, 0.02), { c: "#30353b", r: 0.42, m: 0.35, t: 28 }, { p: [0, 0.44, -0.04] })
        .add(box(0.12, 0.62, 0.07, 0.012), { c: "#383e45", r: 0.42, m: 0.35, t: 28 }, { p: [0, 0.72, -0.16] })
        .add(box(0.24, 0.22, 0.06, 0.012), { c: "#30353b", r: 0.35, m: 0.6, t: 28 }, { p: [0, 0.8, -0.225] })
        .add(box(0.3, 0.06, 0.2, 0.012), { c: "#30353b", r: 0.42, m: 0.35, t: 28 }, { p: [0, 0.97, -0.04] });
      for (const s of [1, -1]) screw(N, [s * 0.11, 0.44, 0.062], 0.022, [HALF, 0, 0], 28);
      // paste and plunger inside the barrel
      N.add(cyl(0.068, 0.3, 32, 0.012), { c: "#8f979d", r: 0.45, m: 0, t: 26 }, { p: [0, 0.6, 0] })
        .add(cyl(0.069, 0.035, 32, 0.006), { c: "#2f3a44", r: 0.6, m: 0, t: 26 }, { p: [0, 0.77, 0] })
        .add(cyl(0.02, 0.2, 14, 0.004), { c: "#cfd6da", r: 0.3, m: 0.9, t: 26 }, { p: [0, 0.88, 0] });
      head.add(solid(N.mesh(mat)));
      // portal: the beam travels in z, the head slides along it in x
      const portal = new THREE.Group();
      g.add(portal);
      const Q0 = new Parts();
      Q0.add(box(1.3, 0.1, 0.075, 0.012), { c: ALU, r: 0.35, m: 0.85, x: TEX.brushX, t: 28 }, { p: [0, 0.86, -0.31] })
        .add(box(1.2, 0.018, 0.012, 0.003), { c: "#59646d", r: 0.3, m: 0.9, t: 29 }, { p: [0, 0.885, -0.268] })
        .add(box(1.2, 0.018, 0.012, 0.003), { c: "#59646d", r: 0.3, m: 0.9, t: 29 }, { p: [0, 0.835, -0.268] });
      for (const s of [1, -1]) {
        Q0.add(box(0.07, 0.9, 0.085, 0.012), { c: "#383e45", r: 0.42, m: 0.35, t: 28 }, { p: [s * 0.6, 0.45, -0.31] })
          .add(box(0.1, 0.07, 0.17, 0.012), { c: TEAL, r: 0.35, m: 0.1, t: 30 }, { p: [s * 0.6, 0.035, -0.31] });
        screw(Q0, [s * 0.6, 0.86, -0.27], 0.02, [HALF, 0, 0], 28);
      }
      portal.add(solid(Q0.mesh(mat)));
      const barrel = new THREE.Mesh(lathe([[0.03, 0.375], [0.082, 0.42], [0.082, 0.95], [0.1, 0.955], [0.1, 0.975]], 36, 0.6), glassMaterial());
      barrel.renderOrder = 4;
      head.add(barrel);

      // press station: the bead squeezed under glass
      const press = new THREE.Group();
      press.position.set(0.8, 0, 0.12);
      press.rotation.y = -0.12;
      g.add(press);
      const B0 = new Parts();
      const w2 = 0.5;
      B0.add(box(w2, 0.07, w2, 0.012), { c: "#3a4047", r: 0.5, m: 0.3, t: 30 }, { p: [0, 0.035, 0] });
      for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) B0.add(box(0.055, 0.05, 0.055, 0.008), { c: "#cfd5d9", r: 0.35, m: 0.8, t: 28 }, { p: [x * 0.2, 0.09, z * 0.2] });
      press.add(solid(B0.mesh(mat)));
      const spreadU = { uWide: { value: 0.03 }, uAir: { value: 1 } };
      const spread = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0 });
      spread.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, spreadU);
        s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vQ;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvQ = position.xy;");
        s.fragmentShader = s.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
            varying vec2 vQ;
            uniform float uWide, uAir;
            // distance to the serpentine: five runs joined by half circles
            float serp(vec2 p) {
              float d = 1e3;
              const float dz = 0.068, xs = 0.13;
              for (int i = 0; i < 5; i++) {
                float z = (float(i) - 2.0) * dz;
                vec2 q = vec2(max(abs(p.x) - xs, 0.0), p.y - z);
                d = min(d, length(q));
                if (i < 4) {
                  float s = i % 2 == 0 ? 1.0 : -1.0;
                  vec2 c = p - vec2(s * xs, z + dz * 0.5);
                  if (c.x * s > 0.0) d = min(d, abs(length(c) - dz * 0.5));
                }
              }
              return d;
            }`,
          )
          .replace(
            "#include <color_fragment>",
            `float dist = serp(vQ) - uWide;
            float paste = smoothstep(0.0018, -0.0018, dist);
            // gaps closed in between two runs are trapped air
            float inside = step(abs(vQ.y), 0.150) * step(abs(vQ.x), 0.16);
            vec3 base = vec3(0.045, 0.050, 0.058);
            vec3 air = vec3(0.10, 0.62, 0.95);
            vec3 col = mix(base, mix(base, air, 0.75 * uAir), inside);
            col = mix(col, vec3(0.27, 0.30, 0.325) * (0.86 + 0.14 * smoothstep(0.0, -0.02, dist)), paste);
            diffuseColor.rgb = col;`,
          )
          .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += air * inside * (1.0 - paste) * 0.28 * uAir;")
          .replace("#include <dithering_fragment>", "gl_FragColor.a = (mix(30.0, 34.0, paste) + 20.0) / 140.0;");
      };
      spread.customProgramCacheKey = () => "tw-spread";
      const film = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.44), spread);
      film.rotation.x = -HALF;
      film.position.y = 0.0715;
      film.receiveShadow = true;
      press.add(film);
      const plate = new THREE.Mesh(box(0.47, 0.03, 0.47, 0.006), glassMaterial(1));
      plate.renderOrder = 4;
      press.add(plate);
      const holder = new THREE.Group();
      g.position.set(-0.3, -0.48, 0);
      holder.add(g);
      const p3 = new V3();
      return {
        group: holder, floor: -0.49, yaw: -0.38, pitch: 0.42, sway: 0.34, plume: 0.2, warmth: 7, mats: [mat],
        update(t, dt, on) {
          const x = cycle(t, 12);
          const run = on > 0.02 ? smooth(0.04, 0.10, x) * clamp((x - 0.05) / 0.60, 0, 1) : 0.62;
          const done = Math.min(1, run);
          const lift = on > 0.02 ? Math.max(1 - smooth(0.0, 0.05, x), smooth(0.66, 0.73, x)) : 0;
          const n = Math.max(1, Math.floor(SEG * done));
          const fade = smooth(0.95, 1, x) * on;
          beadGeo.setDrawRange(0, n * SIDES * 6);
          bead.scale.set(1, 1, 1);
          bead.visible = tip.visible = fade < 0.98;
          path.getPointAt(clamp(n / SEG, 0, 1), p3);
          // TubeGeometry is sampled by arc length as well, so tip and bead agree
          tip.position.copy(p3);
          const back = smooth(0.8, 1, x) * on;
          head.position.set(lerp(p3.x, pts[0][0], back), 0.15 + r * 0.9 + lift * 0.2, lerp(p3.z, pts[0][2], back));
          portal.position.z = head.position.z;
          // squeeze at the second station
          const sq = on > 0.02 ? gate(x, 0.25, 0.7, 0.9, 1) : 0.45;
          spreadU.uWide.value = lerp(0.011, 0.041, sq);
          spreadU.uAir.value = smooth(0.02, 0.2, sq);
          plate.position.y = lerp(0.2, 0.096, smooth(0, 0.3, sq));
        },
      };
    }
    // Clear glass or plastic: thin reflections, almost no body colour.
    function glassMaterial(kind = 0) {
      return new THREE.ShaderMaterial({
        uniforms: { uEdge: { value: kind } },
        vertexShader: `varying vec3 vN, vV, vP; void main() { vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -normalize(mv.xyz); vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: /* glsl */ `
          uniform float uEdge;
          varying vec3 vN, vV, vP;
          void main() {
            vec3 n = normalize(vN), v = normalize(vV);
            float c = abs(dot(n, v));
            float f = 0.05 + 0.95 * pow(1.0 - c, 3.5);
            vec3 r = reflect(-v, n);
            float soft = smoothstep(0.55, 0.9, dot(r, normalize(vec3(-0.45, 0.75, 0.5))));
            vec3 col = mix(vec3(0.70, 0.88, 0.95), vec3(0.62, 0.95, 0.96), uEdge) * f * 0.75 + vec3(1.0) * soft * 0.42;
            float a = clamp(f * 0.75 + soft * 0.32 + 0.05, 0.0, 0.92);
            gl_FragColor = vec4(col, a);
          }`,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
      });
    }

    // =========================================================================================
    // 7  Thermal network: die, vias, board, TIM and heat sink as a chain of resistances
    // =========================================================================================
    function network() {
      const g = new THREE.Group(),
        mat = surface();
      const W = 1.02, D = 0.62;
      const P = new Parts();
      // heat sink
      P.add(box(W, 0.12, D, 0.01), { c: "#d8dde0", r: 0.42, m: 0.7, x: TEX.brushX, t: 46 }, { p: [0, 0, 0] });
      for (let i = 0; i < 10; i++)
        P.add(box(0.03, 0.42, D, 0.006), {
          c: "#dfe4e7", r: 0.42, m: 0.7, x: TEX.brushY,
          t: (x, y) => lerp(33, 45, smooth(-0.48, -0.06, y)),
          ao: (x, y) => lerp(1, 0.4, smooth(-0.42, -0.06, y)),
        }, { p: [-W / 2 + 0.03 + (i * (W - 0.06)) / 9, -0.26, 0] });
      // thermal interface
      P.add(box(W * 0.99, 0.03, D * 0.99, 0.008), { c: "#1fc3d6", r: 0.5, m: 0, e: 0.12, x: TEX.foam, t: 54 }, { p: [0, 0.075, 0] });
      // board, cut open at the front so that the vias show
      const cut = 0.17;
      P.add(box(W * 0.96, 0.15, D * 0.94 - cut, 0.006), { c: "#1c8a45", r: 0.45, m: 0, t: 60, x: TEX.pcb }, { p: [0, 0.165, -cut / 2] })
        .add(box(0.16, 0.15, cut, 0.004), { c: "#1f9a4c", r: 0.5, m: 0, t: 56 }, { p: [-W * 0.4, 0.165, D * 0.47 - cut / 2] })
        .add(box(0.16, 0.15, cut, 0.004), { c: "#1f9a4c", r: 0.5, m: 0, t: 56 }, { p: [W * 0.4, 0.165, D * 0.47 - cut / 2] })
        .add(box(0.68, 0.012, 0.42, 0.002), { c: "#d9875f", r: 0.3, m: 1, t: 72 }, { p: [0, 0.246, 0.05] })
        .add(box(0.7, 0.012, 0.44, 0.002), { c: "#d9875f", r: 0.3, m: 1, t: 58 }, { p: [0, 0.094, 0.05] });
      for (let i = 0; i < 12; i++) {
        const x = -0.3 + i * (0.6 / 11);
        P.add(cyl(0.017, 0.146, 14, 0), { c: "#e58d5f", r: 0.26, m: 1, e: 0.05, t: (px, y) => lerp(58, 74, smooth(0.09, 0.24, y)) }, { p: [x, 0.168, D * 0.47 - cut + 0.03] });
        if (i % 2) P.add(cyl(0.017, 0.146, 14, 0), { c: "#c97449", r: 0.3, m: 1, t: 64, ao: 0.6 }, { p: [x - 0.027, 0.168, D * 0.47 - cut + 0.085] });
      }
      // package: moulding with a window onto the die
      const mould = [[-0.38, 0], [-0.24, 0], [-0.2, 0.11], [0.2, 0.11], [0.24, 0], [0.38, 0], [0.38, 0.2], [0.345, 0.235], [-0.345, 0.235], [-0.38, 0.2]];
      P.add(prism(mould, 0.44, { bevel: 0.008 }), { c: "#2e3137", r: 0.5, m: 0, x: TEX.cast, t: 66, ao: (x, y, z) => (Math.abs(x) < 0.24 && y < 0.385 ? 0.6 : 1) }, { p: [0, 0.27, -0.16] })
        .add(box(0.7, 0.024, 0.4, 0.004), { c: "#cfd5d8", r: 0.28, m: 1, t: 78 }, { p: [0, 0.264, 0.06] })
        .add(box(0.4, 0.105, 0.02, 0.002), { c: "#2a1a14", r: 0.8, m: 0, t: 90, ao: 0.5 }, { p: [0, 0.325, 0.0] });
      const body = solid(P.mesh(mat));
      g.add(body);
      const dieMat = surface();
      const die = solid(
        new Parts()
          .add(box(0.3, 0.032, 0.2, 0.004), { c: "#ff8a2a", r: 0.35, m: 0.1, e: 1.6, t: 112 }, { p: [0, 0.294, 0.14] })
          .add(box(0.34, 0.012, 0.23, 0.003), { c: "#ffc27a", r: 0.35, m: 0.4, e: 0.35, t: 100 }, { p: [0, 0.28, 0.14] })
          .mesh(dieMat),
      );
      g.add(die);
      for (const x of [-0.16, 0.16]) {
        const w = tube([[x * 0.8, 0.31, 0.2], [x * 1.05, 0.36, 0.21], [x * 1.42, 0.35, 0.22], [x * 1.75, 0.285, 0.23]], 0.005, { seg: 20, sides: 6 });
        g.add(new Parts().add(w, { c: GOLD, r: 0.2, m: 1, t: 95 }).mesh(mat));
      }

      // resistor ladder at the left
      const LX = -0.86, LZ = 0.16;
      const nodes = [0.56, 0.31, 0.07, -0.16, -0.5];
      const colours = ["#ff7a2a", "#e2553a", "#16a79a", "#1fae7c", "#1b86d6"];
      const R = new Parts();
      nodes.forEach((y, i) => {
        R.add(new THREE.SphereGeometry(0.03, 20, 14), { c: "#ffffff", r: 0.35, m: 0, e: 0.25, t: [104, 82, 62, 48, 27][i] }, { p: [LX, y, LZ] })
          .add(ring(0.03, 0.009, 28, 8), { c: colours[i], r: 0.4, m: 0, e: 0.5, t: 40 }, { p: [LX, y, LZ] });
      });
      const zig = (y0, y1, c, t) => {
        const L = y0 - y1, pts = [[LX, y0 - 0.03, LZ], [LX, y0 - L * 0.24, LZ]];
        const n = 6;
        for (let k = 0; k < n; k++) pts.push([LX + (k % 2 ? 0.05 : -0.05), y0 - L * (0.24 + (0.52 * (k + 0.5)) / n), LZ]);
        pts.push([LX, y0 - L * 0.76, LZ], [LX, y1 + 0.03, LZ]);
        return polyTube(pts, 0.0105, { corner: 0.012, sides: 8 });
      };
      const chain = [];
      for (let i = 0; i < 4; i++) {
        const m = surface();
        const mesh = solid(new Parts().add(zig(nodes[i], nodes[i + 1]), { c: colours[i === 3 ? 4 : i + (i ? 0 : 0)], r: 0.4, m: 0, e: 0.45, t: [96, 74, 56, 38][i] }).mesh(m));
        g.add(mesh);
        chain.push(m);
      }
      // leaders from each node to its layer
      const lead = (i, pts) => {
        const c = new THREE.CurvePath();
        for (let k = 0; k < pts.length - 1; k++) c.add(new THREE.LineCurve3(new V3(...pts[k]), new V3(...pts[k + 1])));
        const n = Math.round(c.getLength() / 0.032);
        for (let k = 0; k < n; k += 1) {
          const a = c.getPoint((k + 0.12) / n), b = c.getPoint((k + 0.66) / n);
          R.add(rod(a, b, 0.0038, 5), { c: colours[i], r: 0.5, m: 0, e: 0.5, t: 27 });
        }
        R.add(new THREE.SphereGeometry(0.014, 12, 8), { c: colours[i], r: 0.4, m: 0, e: 0.6, t: 30 }, { p: pts[pts.length - 1] });
      };
      const Z1 = D * 0.47 + 0.02;
      lead(0, [[LX + 0.045, nodes[0], LZ], [-0.42, nodes[0], LZ + 0.1], [-0.13, 0.31, 0.245]]);
      lead(1, [[LX + 0.045, nodes[1], LZ], [-0.56, nodes[1], Z1], [-0.345, 0.262, Z1 - 0.02]]);
      lead(2, [[LX + 0.045, nodes[2], LZ], [-0.62, nodes[2], Z1], [-0.5, 0.076, Z1 + 0.01]]);
      lead(3, [[LX + 0.045, nodes[3], LZ], [-0.64, nodes[3], Z1], [-0.505, 0.0, D / 2 + 0.005]]);
      g.add(solid(R.mesh(mat)));
      // ambient sink symbol
      const wind = streams(
        [[0, 0.035], [-0.05, 0], [0.0, -0.035]].map(([dx, dy]) => [[LX - 0.03 + dx, -0.6 + dy, LZ], [LX + 0.06 + dx, -0.6 + dy, LZ], [LX + 0.15 + dx, -0.6 + dy + 0.01, LZ]]),
        { width: 0.007, speed: 0.6, cool: "#1b86d6", hot: "#1b86d6", gain: 0.6, dash: 1 },
      );
      g.add(wind);
      // heat pulses running down the ladder
      const beads = new THREE.InstancedMesh(new Parts().add(new THREE.SphereGeometry(0.019, 12, 10), { c: "#ffd08a", r: 0.4, m: 0, e: 2.6, t: 90 }).geometry(), mat, 9);
      beads.frustumCulled = false;
      g.add(beads);
      const air = streams(
        [-0.42, -0.2, 0.02, 0.24, 0.44].map((x) => [[x, -0.78, 0.36], [x, -0.45, 0.37], [x + 0.01, -0.1, 0.42], [x + 0.03, 0.2, 0.5], [x - 0.01, 0.42, 0.56]]),
        { width: 0.013, speed: 0.38, gain: 0.8 },
      );
      g.add(air);
      heatAt(mat, 0, [0, 0.26, 0.12], 0.3, 26);
      heatAt(mat, 1, [0, 0.02, 0.1], 0.5, 9);
      const holder = new THREE.Group();
      g.position.set(0.16, 0.03, 0);
      holder.add(g);
      const col = new THREE.Color();
      return {
        group: holder, floor: -0.5, yaw: 0.34, pitch: 0.2, sway: 0.3, plume: 1.1, warmth: 24, mats: [mat, dieMat, ...chain],
        update(t, dt, on) {
          const beat = 0.5 + 0.5 * Math.sin(t * 2.2);
          dieMat.userData.u.uEmit.value = lerp(0.6, 0.95 + 0.35 * beat, on);
          for (let i = 0; i < 9; i++) {
            const f = cycle(t * 0.55 + i * (4 / 9), 4) * 4,
              k = Math.min(3, Math.floor(f)),
              s = f - k;
            // slower through the largest resistance
            const y = lerp(nodes[k], nodes[k + 1], s);
            M.makeScale(1, 1, 1).setPosition(LX, y, LZ + 0.03);
            const size = on * smooth(0, 0.12, s) * smooth(1, 0.88, s) + 1e-3;
            M.scale(S.setScalar(size));
            beads.setMatrixAt(i, M);
            beads.setColorAt(i, col.set(colours[k === 3 ? 4 : k]).lerp(new THREE.Color("#ffffff"), 0.45));
          }
          beads.instanceMatrix.needsUpdate = true;
          if (beads.instanceColor) beads.instanceColor.needsUpdate = true;
          // the bottleneck draws attention to itself
          const hot = 0.5 + 0.5 * Math.sin(t * 3.4);
          chain.forEach((m, i) => (m.userData.u.uEmit.value = i === 3 ? lerp(1, 1 + 2.6 * hot, on) : 1));
          air.userData.u.uOn.value = 0.2 + 0.8 * on;
        },
      };
    }

    // =========================================================================================
    // +  Empty exhibit: a drawn, not yet built, box
    // =========================================================================================
    function blank() {
      const g = new THREE.Group(),
        mat = surface();
      const s = 0.62;
      const P = new Parts();
      const V = [-1, 1];
      const dash = (a, b) => {
        const n = 9;
        for (let k = 0; k < n; k++) {
          const f = (t) => a.map((v, i) => lerp(v, b[i], t));
          P.add(rod(f((k + 0.14) / n), f((k + 0.86) / n), 0.011, 6), { c: "#1d8fd6", r: 0.4, m: 0, e: 0.6, t: 24 });
        }
      };
      for (const a of V)
        for (const b of V) {
          dash([-s, a * s, b * s], [s, a * s, b * s]);
          dash([a * s, -s, b * s], [a * s, s, b * s]);
          dash([a * s, b * s, -s], [a * s, b * s, s]);
          for (const c of V) P.add(new THREE.SphereGeometry(0.026, 14, 10), { c: "#8fe0f2", r: 0.3, m: 0, e: 0.6, t: 25 }, { p: [a * s, b * s, c * s] });
        }
      g.add(P.mesh(mat));
      const X = new Parts()
        .add(box(0.62, 0.15, 0.15, 0.045, 3), { c: "#0a84d8", r: 0.26, m: 0, e: 0.3, t: 30 })
        .add(box(0.15, 0.62, 0.15, 0.045, 3), { c: "#0a84d8", r: 0.26, m: 0, e: 0.3, t: 30 });
      const plus = solid(X.mesh(mat));
      g.add(plus);
      return {
        group: g, floor: -0.72, yaw: -0.6, pitch: 0.34, sway: 0.5, plume: 0, warmth: 2, mats: [mat],
        update(t, dt, on) {
          plus.rotation.y = t * 0.5;
          plus.scale.setScalar(0.94 + 0.06 * Math.sin(t * 1.6) * on);
        },
      };
    }

    // =========================================================================================
    // *  Added tools: their picture (or the Delta mark) in a machined frame
    // =========================================================================================
    function custom(tool) {
      const g = new THREE.Group(),
        mat = surface();
      const W = 1.34, H = 1.0;
      const P = new Parts()
        .add(prism(roundRect(W, H, 0.09, 6), 0.075, { bevel: 0.014, holes: [roundRect(W - 0.1, H - 0.1, 0.06, 6).reverse()] }), { c: ALU, r: 0.34, m: 0.85, x: TEX.brushX, t: 26 }, { p: [0, 0, -0.03] })
        .add(prism(roundRect(W - 0.08, H - 0.08, 0.06, 6), 0.03, { bevel: 0.003 }), { c: "#dfe9ee", r: 0.4, m: 0, t: 25 }, { p: [0, 0, -0.022] })
        .add(box(0.5, 0.05, 0.36, 0.014), { c: ALU, r: 0.35, m: 0.85, x: TEX.brushX, t: 26 }, { p: [0, -H / 2 - 0.09, -0.02] })
        .add(box(0.16, 0.12, 0.05, 0.01), { c: ALU_DARK, r: 0.4, m: 0.8, t: 26 }, { p: [0, -H / 2 - 0.03, -0.01] });
      for (const [x, y] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) screw(P, [x * (W / 2 - 0.028), y * (H / 2 - 0.028), 0.044], 0.014, [HALF, 0, 0], 26);
      g.add(solid(P.mesh(mat)));
      const face = new THREE.MeshStandardMaterial({ color: 0xf2f7fa, roughness: 0.4, metalness: 0, transparent: false });
      const u = { tPic: { value: null }, uHas: { value: 0 }, uFit: { value: new THREE.Vector2(1, 1) } };
      face.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, u);
        s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vQ;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvQ = uv - 0.5;");
        s.fragmentShader = s.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying vec2 vQ; uniform sampler2D tPic; uniform float uHas; uniform vec2 uFit;")
          .replace(
            "#include <color_fragment>",
            `vec2 q = vQ / uFit + 0.5;
            float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0) * uHas;
            vec4 pic = texture2D(tPic, q);
            diffuseColor.rgb = mix(diffuseColor.rgb, pic.rgb, pic.a * inside);`,
          )
          .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += diffuseColor.rgb * 0.16;")
          .replace("#include <dithering_fragment>", "gl_FragColor.a = 46.0 / 140.0;");
      };
      face.customProgramCacheKey = () => "tw-panel";
      const w = W - 0.13, h = H - 0.13;
      const shape = new THREE.PlaneGeometry(w, h);
      const panel = new THREE.Mesh(shape, face);
      panel.position.z = 0.0095;
      panel.receiveShadow = true;
      g.add(panel);
      let texture = null;
      function setImage(src) {
        const img = new Image();
        img.onload = () => {
          texture?.dispose();
          texture = new THREE.Texture(img);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = 8;
          texture.needsUpdate = true;
          u.tPic.value = texture;
          u.uHas.value = 1;
          // contain, with a little air around logos
          const pad = src === tool.image ? 0.94 : 0.62,
            k = Math.min((w * pad) / img.naturalWidth, (h * pad) / img.naturalHeight);
          u.uFit.value.set((img.naturalWidth * k) / w, (img.naturalHeight * k) / h);
        };
        img.onerror = () => src !== "assets/delta.png" && setImage("assets/delta.png");
        img.src = src;
      }
      setImage(tool.image || "assets/delta.png");
      g.position.y = 0.08;
      const holder = new THREE.Group();
      holder.add(g);
      return {
        group: holder, floor: -0.55, yaw: -0.34, pitch: 0.12, sway: 0.34, plume: 0, warmth: 5, mats: [mat],
        update() {},
        setImage,
        dispose: () => texture?.dispose(),
      };
    }

    const makers = [rru, files, report, tim, solder, dispense, network];
    return {
      // kind: 1..7 for the built-in tools, "+" for the empty slot, otherwise a tool record
      make(kind, tool) {
        const m = kind === "+" ? blank() : makers[kind - 1] ? makers[kind - 1]() : custom(tool || {});
        m.group.traverse((o) => {
          if (o.isMesh && o.material.blending === THREE.NoBlending) o.receiveShadow = true;
        });
        m.update(3, 0.016, 0);
        return m;
      },
    };
  };
})();
