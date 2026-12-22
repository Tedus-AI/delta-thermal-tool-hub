/* Three of the hub's locations, built as large models around the water:
   riverside city, harbour and mountain ridge. (The Delta building is the hub's
   own picture, see photo.js.)

   Everything solid in a location is one mesh with one shader. Facades are
   drawn from wall coordinates, so windows switch on one by one as it gets dark;
   distance fades into the sky colour behind it. Positions are given as azimuth
   (degrees, 24 = towards the wheel) and distance from the visitor. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

  const EYE = [-28.47, 63.95]; // where the camera rests (x, z)
  const D2R = Math.PI / 180;
  const STYLE = { plain: 0, grid: 1, curtain: 2, fins: 3, foliage: 4, land: 5, lamp: 6, ribs: 7, bands: 8 };

  TW.createPlaces = function (THREE, kit, sky) {
    const V3 = THREE.Vector3;
    const group = new THREE.Group();
    const polar = (az, d) => [EYE[0] + Math.sin(az * D2R) * d, EYE[1] - Math.cos(az * D2R) * d];

    // ---- solid scenery ---------------------------------------------------------------
    const SCENERY_VERT = /* glsl */ `
      attribute vec4 aWall;  // wall coordinate u, v, seed, style
      attribute vec4 aCol;   // colour, warmth (degC above ambient / 50)
      uniform float uRise;
      varying vec3 vW;
      varying vec3 vN;
      varying vec4 vWall;
      varying vec4 vCol;
      void main() {
        vec3 p = position;
        // the place grows out of the water, piece by piece
        float t = clamp(uRise * 1.7 - fract(aWall.z * 7.31) * 0.7, 0.0, 1.0);
        t = 1.0 - pow(1.0 - t, 4.0);
        p.y = p.y * t - (1.0 - t) * 3.0;
        vec4 w = modelMatrix * vec4(p, 1.0);
        vW = w.xyz;
        vN = mat3(modelMatrix) * normal;
        vWall = aWall;
        vCol = aCol;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`;
    const SCENERY_FRAG = /* glsl */ `
      ${TW.SKY_GLSL}
      uniform vec3 uWater, uSunCol, uKey, uHaze;
      uniform float uLit, uNight, uFog;
      varying vec3 vW;
      varying vec3 vN;
      varying vec4 vWall;
      varying vec4 vCol;
      float h21(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      // Windows in a grid of cells: x = glass cover, y = lit amount, z = tint
      vec3 windows(vec2 p, vec2 cell, vec2 part, float dens, float seed) {
        vec2 q = p / cell, f = fract(q), w = fwidth(q) * 0.8 + 1e-4;
        vec2 id = floor(q);
        vec2 e = smoothstep((1.0 - part) * 0.5 - w, (1.0 - part) * 0.5 + w, f) * smoothstep((1.0 - part) * 0.5 - w, (1.0 - part) * 0.5 + w, 1.0 - f);
        float m = e.x * e.y;
        float r = h21(id + seed * 91.7), r2 = h21(id * 1.7 + seed * 13.1 + 5.0);
        // people come and go: every window gets a new state now and then
        r = fract(r + floor(uTime * 0.025 + r2 * 9.0) * 0.377);
        float on = step(r, dens * uLit);
        float mean = part.x * part.y, k = smoothstep(0.45, 1.1, max(w.x, w.y));
        return vec3(mix(m, mean, k), mix(m * on * (0.35 + 1.1 * r2), mean * dens * uLit * 0.9, k), mix(r2, 0.4, k));
      }
      void main() {
        vec3 toEye = cameraPosition - vW;
        float dist = length(toEye);
        vec3 v = toEye / dist, N = normalize(vN);
        float ndl = clamp(dot(N, uKey), 0.0, 1.0);
        vec3 amb = mix(uHor * 0.30 + uWater * 0.25, uMid * 0.62 + uTop * 0.22 + uHor * 0.12, N.y * 0.5 + 0.5);
        vec3 base = vCol.rgb, emit = vec3(0.0);
        float style = vWall.w, seed = vWall.z;
        float heat = 20.0 + vCol.a * 50.0 + 13.0 * ndl * min(uSunCol.r, 1.0) * (1.0 - uNight);
        float gloss = 0.0;
        vec3 win = vec3(0.0);
        if (style > 0.5 && style < 3.5 && abs(N.y) < 0.6) {
          if (style < 1.5) win = windows(vWall.xy, vec2(1.55, 1.35), vec2(0.50, 0.56), 0.16 + 0.30 * fract(seed * 5.3), seed);
          else if (style < 2.5) win = windows(vWall.xy, vec2(1.9, 1.35), vec2(0.86, 0.60), 0.14 + 0.34 * fract(seed * 3.7), seed);
          else win = windows(vWall.xy, vec2(1.36, 1.5), vec2(0.62, 0.86), 0.42, seed);
          vec3 r = reflect(-v, N);
          vec3 mirror = skyBase(vec3(r.x, abs(r.y) + 0.12, r.z)) * (style < 1.5 ? 0.5 : 0.78);
          float f = 0.35 + 0.65 * pow(1.0 - clamp(dot(N, v), 0.0, 1.0), 3.0);
          vec3 glass = mix(base * vec3(0.24, 0.32, 0.38) * (amb + 0.1), mirror, f);
          gloss = win.x;
          vec3 lampCol = win.z < 0.68 ? vec3(1.0, 0.66, 0.30) : (win.z < 0.9 ? vec3(1.0, 0.86, 0.66) : vec3(0.62, 0.84, 1.0));
          emit = lampCol * win.y * 1.9;
          base = base * (amb * 1.05 + uSunCol * ndl * 0.318);
          base = mix(base, glass, gloss);
          heat += win.y * 5.0;
        } else if (style > 3.5 && style < 5.5) {
          float a = texture2D(uNoise, vWall.xy * (style < 4.5 ? 0.21 : 0.010)).a;
          float b = texture2D(uNoise, vWall.xy * (style < 4.5 ? 0.47 : 0.037)).r;
          float s = a * 0.6 + b * 0.4;
          base *= 0.55 + 0.95 * s;
          base *= amb * 1.05 + uSunCol * 0.318 * clamp(ndl + (s - 0.5) * 0.5, 0.0, 1.0);
          heat -= 2.5;
        } else if (style > 5.5 && style < 6.5) {
          emit = vCol.rgb * mix(0.25, 1.9, uLit);
          base *= 0.5;
        } else if (style > 6.5 && style < 7.5) {
          base *= 0.86 + 0.14 * sin(vWall.x * 9.0);
          base *= amb * 1.05 + uSunCol * ndl * 0.318;
        } else {
          if (style > 7.5) base *= mix(1.0, 0.72, smoothstep(0.42, 0.5, abs(fract(vWall.y / 1.35) - 0.5)));
          base *= amb * 1.05 + uSunCol * ndl * 0.318;
        }
        // air between here and there
        float fog = 1.0 - exp(-pow(dist * uFog, 1.25));
        float low = exp(-max(vW.y, 0.0) * 0.045) * 0.35 * (1.0 - exp(-dist * 0.0022));
        fog = clamp(fog + low * (1.0 - fog), 0.0, 0.985);
        vec3 air = skyBase(normalize(vec3(-v.x, 0.02, -v.z)));
        vec3 c = mix(base, air, fog) + emit * (1.0 - fog * 0.72);
        gl_FragColor = vec4(c, clamp((mix(heat, 14.0, fog * 0.6) + 20.0) / 140.0, 0.0, 1.0));
      }`;

    class Model {
      constructor(seed) {
        this.pos = [];
        this.nor = [];
        this.wall = [];
        this.col = [];
        this.idx = [];
        this.rnd = TW.random(seed);
        this.lights = [];
      }
      quad(a, b, c, d, n, uv, col, seed, style, warm = 0) {
        const i = this.pos.length / 3;
        for (const p of [a, b, c, d]) this.pos.push(...p);
        for (let k = 0; k < 4; k++) {
          this.nor.push(...n);
          this.wall.push(uv[k][0], uv[k][1], seed, style);
          this.col.push(col.r, col.g, col.b, warm);
        }
        this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
      }
      // Tapering box: (x, z) centre, w x d at the bottom, scaled by `top` at y1.
      block(x, z, w, d, y0, y1, o = {}) {
        const { rot = 0, top = 1, c = "#dfe6ea", style = STYLE.plain, seed = this.rnd(), warm = 0, topD = top } = o;
        const col = new THREE.Color(c),
          cs = Math.cos(rot),
          sn = Math.sin(rot);
        const at = (u, v, y) => [x + u * cs + v * sn, y, z - u * sn + v * cs];
        const C = [
          [-w / 2, d / 2],
          [w / 2, d / 2],
          [w / 2, -d / 2],
          [-w / 2, -d / 2],
        ];
        for (let i = 0; i < 4; i++) {
          const [u0, v0] = C[i],
            [u1, v1] = C[(i + 1) % 4],
            L = Math.hypot(u1 - u0, v1 - v0);
          const a = at(u0, v0, y0),
            b = at(u1, v1, y0),
            e = at(u1 * top, v1 * topD, y1),
            f = at(u0 * top, v0 * topD, y1);
          const n = new V3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
            .cross(new V3(f[0] - a[0], f[1] - a[1], f[2] - a[2]))
            .normalize();
          this.quad(a, b, e, f, n.toArray(), [
            [i * 37, y0],
            [i * 37 + L, y0],
            [i * 37 + L, y1],
            [i * 37, y1],
          ], col, seed, style, warm);
        }
        const T = C.map(([u, v]) => at(u * top, v * topD, y1));
        this.quad(T[0], T[1], T[2], T[3], [0, 1, 0], C, col, seed, STYLE.plain, warm);
        return this;
      }
      beam(a, b, r, c, seed = this.rnd(), style = 0, warm = 0) {
        const A = new V3(...a),
          B = new V3(...b),
          dir = B.clone().sub(A).normalize();
        const s = new V3(Math.abs(dir.y) > 0.9 ? 1 : 0, Math.abs(dir.y) > 0.9 ? 0 : 1, 0).cross(dir).normalize(),
          t = dir.clone().cross(s);
        const col = new THREE.Color(c);
        const off = [
          [1, 1],
          [-1, 1],
          [-1, -1],
          [1, -1],
        ].map(([p, q]) => s.clone().multiplyScalar(p * r).addScaledVector(t, q * r));
        for (let i = 0; i < 4; i++) {
          const o0 = off[i],
            o1 = off[(i + 1) % 4],
            n = o0.clone().add(o1).normalize();
          this.quad(
            A.clone().add(o0).toArray(),
            A.clone().add(o1).toArray(),
            B.clone().add(o1).toArray(),
            B.clone().add(o0).toArray(),
            n.toArray(),
            [[0, 0], [1, 0], [1, 1], [0, 1]],
            col, seed, style, warm,
          );
          const j = this.idx.length;
          // winding follows the outward normal
          const p = this.pos, k = p.length / 3 - 4;
          const e1 = new V3(p[(k + 1) * 3] - p[k * 3], p[(k + 1) * 3 + 1] - p[k * 3 + 1], p[(k + 1) * 3 + 2] - p[k * 3 + 2]),
            e2 = new V3(p[(k + 3) * 3] - p[k * 3], p[(k + 3) * 3 + 1] - p[k * 3 + 1], p[(k + 3) * 3 + 2] - p[k * 3 + 2]);
          if (e1.cross(e2).dot(n) < 0) this.idx.splice(j - 6, 6, k, k + 2, k + 1, k, k + 3, k + 2);
        }
        return this;
      }
      blob(x, y, z, r, c, squash = 0.85, seed = this.rnd(), detail = 1) {
        const g = (Model.ico ||= {})[detail] || (Model.ico[detail] = new THREE.IcosahedronGeometry(1, detail));
        const P = g.attributes.position,
          base = this.pos.length / 3,
          col = new THREE.Color(c);
        for (let i = 0; i < P.count; i++) {
          const nx = P.getX(i),
            ny = P.getY(i),
            nz = P.getZ(i);
          const j = 1 + 0.16 * Math.sin(nx * 5.1 + seed * 40) * Math.sin(ny * 4.3 + seed * 9) + 0.1 * Math.sin(nz * 6.7);
          this.pos.push(x + nx * r * j, y + ny * r * squash * j, z + nz * r * j);
          this.nor.push(nx, ny, nz);
          this.wall.push(nx * r + x, ny * r + y, seed, STYLE.foliage);
          this.col.push(col.r, col.g, col.b, 0);
          this.idx.push(base + i);
        }
        return this;
      }
      // Heightfield between two distances: hills, shores, islands.
      land({ az0, az1, d0, d1, cols, rows, height, c, seed = 0.5, style = STYLE.land }) {
        const base = this.pos.length / 3,
          col = new THREE.Color(c),
          Y = [];
        const at = (i, j) => {
          const az = TW.lerp(az0, az1, i / cols),
            d = TW.lerp(d0, d1, j / rows),
            [x, z] = polar(az, d);
          return [x, height(az, j / rows), z];
        };
        for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) Y.push(at(i, j));
        const W = cols + 1;
        for (let j = 0; j <= rows; j++)
          for (let i = 0; i <= cols; i++) {
            const p = Y[j * W + i],
              l = Y[j * W + Math.max(0, i - 1)],
              r = Y[j * W + Math.min(cols, i + 1)],
              f = Y[Math.max(0, j - 1) * W + i],
              b = Y[Math.min(rows, j + 1) * W + i];
            const n = new V3(r[0] - l[0], r[1] - l[1], r[2] - l[2])
              .cross(new V3(b[0] - f[0], b[1] - f[1], b[2] - f[2]))
              .normalize();
            if (n.y < 0) n.negate();
            this.pos.push(...p);
            this.nor.push(n.x, n.y, n.z);
            this.wall.push(p[0] * 0.7 + p[2] * 0.3, p[1] * 1.6 + p[2] * 0.4, seed, style);
            this.col.push(col.r, col.g, col.b, 0);
          }
        for (let j = 0; j < rows; j++)
          for (let i = 0; i < cols; i++) {
            const a = base + j * W + i;
            this.idx.push(a, a + 1, a + W + 1, a, a + W + 1, a + W);
          }
        return this;
      }
      // colour, size, kind: 0 steady, 1 beacon, 2 travelling from p to q
      light(p, c, size, { kind = 0, q = p, speed = 0, day = 0, phase = this.rnd() } = {}) {
        this.lights.push([p, q, new THREE.Color(c), size, kind, speed, phase, day]);
        return this;
      }
      build() {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
        g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
        g.setAttribute("aWall", new THREE.Float32BufferAttribute(this.wall, 4));
        g.setAttribute("aCol", new THREE.Float32BufferAttribute(this.col, 4));
        g.setIndex(this.idx);
        const U = {
          ...sky.U,
          uRise: { value: 0 },
          uFog: { value: 1 / 1150 },
        };
        const mesh = new THREE.Mesh(
          g,
          new THREE.ShaderMaterial({ uniforms: U, vertexShader: SCENERY_VERT, fragmentShader: SCENERY_FRAG }),
        );
        mesh.frustumCulled = false;
        const holder = new THREE.Group();
        holder.add(mesh);
        if (this.lights.length) holder.add(lightPoints(this.lights, U));
        return { group: holder, U, rise: 0, want: 0 };
      }
    }

    // ---- lights of a place ---------------------------------------------------------------
    function lightPoints(list, U) {
      const n = list.length,
        F = (k) => new Float32Array(n * k);
      const p = F(3),
        q = F(3),
        c = F(3),
        s = F(4),
        d = F(1);
      list.forEach(([a, b, col, size, kind, speed, phase, day], i) => {
        p.set(a, i * 3);
        q.set(b, i * 3);
        c.set([col.r, col.g, col.b], i * 3);
        s.set([size, kind, speed, phase], i * 4);
        d[i] = day;
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(p, 3));
      g.setAttribute("aTo", new THREE.BufferAttribute(q, 3));
      g.setAttribute("aCol", new THREE.BufferAttribute(c, 3));
      g.setAttribute("aSet", new THREE.BufferAttribute(s, 4));
      g.setAttribute("aDay", new THREE.BufferAttribute(d, 1));
      const m = kit.glow(
        { uLit: sky.U.uLit, uRise: U.uRise, uPx: { value: 900 }, uFogL: { value: 1 / 1500 } },
        /* glsl */ `
          attribute vec3 aTo, aCol;
          attribute vec4 aSet;
          attribute float aDay;
          uniform float uTime, uLit, uRise, uPx, uFogL;
          varying vec3 vCol;
          void main() {
            float kind = aSet.y, level = 1.0;
            vec3 p = position;
            if (kind > 1.5) {
              float t = fract(uTime * aSet.z + aSet.w);
              p = mix(position, aTo, t);
              level = smoothstep(0.0, 0.03, t) * smoothstep(1.0, 0.97, t);
            } else if (kind > 0.5) {
              float t = fract(uTime * 0.55 + aSet.w);
              level = 0.12 + 1.6 * exp(-pow((t - 0.2) * 9.0, 2.0));
            } else level = 0.88 + 0.12 * sin(uTime * (0.7 + aSet.w * 2.0) + aSet.w * 40.0);
            float rise = clamp(uRise * 1.4 - 0.4, 0.0, 1.0);
            p.y *= rise;
            vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            float px = aSet.x * uPx / -mv.z;
            gl_PointSize = clamp(px, 2.2, 90.0);
            float on = max(smoothstep(aSet.w * 0.35, aSet.w * 0.35 + 0.3, uLit), aDay);
            vCol = aCol * level * on * rise * min(1.0, px / 2.2) * exp(mv.z * uFogL) * 2.0;
          }`,
        /* glsl */ `
          varying vec3 vCol;
          void main() {
            vec2 p = gl_PointCoord * 2.0 - 1.0;
            float d = dot(p, p);
            if (d > 1.0) discard;
            gl_FragColor = vec4(vCol * (exp(-d * 9.0) * 2.6 + exp(-d * 2.4) * 0.20 * (1.0 - d)), 1.0);
          }`,
      );
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false;
      pts.renderOrder = 1100; // after the sky, which fills the gaps
      pts.onBeforeRender = (renderer, scene, camera) => {
        const t = renderer.getRenderTarget();
        m.uniforms.uPx.value =
          camera.projectionMatrix.elements[5] * 0.5 * (t ? t.height : renderer.domElement.height);
        m.uniformsNeedUpdate = true;
      };
      return pts;
    }

    const wave = (x, ...p) => p.reduce((s, [a, f, o]) => s + a * Math.sin(x * f + o), 0);
    const WARM = "#ffb765",
      COOL = "#a9d8ff",
      RED = "#ff3524";

    // Shore wall with promenade, trees, lamps and traffic.
    function shore(M, d, az0, az1, { lamps = 2.4, trees = 1.6, cars = 26, wall = 2.2 } = {}) {
      for (let az = az0; az < az1; az += 2) {
        const a = polar(az, d),
          b = polar(az + 2.02, d),
          L = Math.hypot(b[0] - a[0], b[1] - a[1]),
          rot = -Math.atan2(b[1] - a[1], b[0] - a[0]);
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        M.block(m[0], m[1], L, 26, -1, wall, { rot, c: "#cfd8dc", style: STYLE.plain, seed: 0.02 });
        M.block(m[0], m[1] + 0.0, L, 27, wall - 0.5, wall - 0.2, { rot, c: "#f0f4f6", seed: 0.02 });
      }
      for (let az = az0; az < az1; az += trees * (0.6 + M.rnd() * 0.8)) {
        const [x, z] = polar(az, d + 1 + M.rnd() * 7),
          r = 2 + M.rnd() * 1.6;
        const c = ["#5f9a55", "#4c8a57", "#79a95c", "#3f7d55"][(M.rnd() * 4) | 0];
        M.blob(x, wall + r * 0.95, z, r, c, 0.95);
        if (M.rnd() < 0.6) M.blob(x + r * 0.8, wall + r * 0.7, z + 0.5, r * 0.72, c, 0.9);
      }
      for (let az = az0; az < az1; az += lamps) {
        const [x, z] = polar(az, d - 11.5);
        M.beam([x, wall, z], [x, wall + 3.4, z], 0.09, "#64757f");
        M.light([x, wall + 3.6, z], WARM, 2.5);
      }
      for (let i = 0; i < cars; i++) {
        const right = i % 2,
          s = 4 + M.rnd() * 3;
        const from = polar(az0 + (i % 6) * ((az1 - az0) / 6), d + (right ? 5 : 7)),
          to = polar(az0 + ((i % 6) + 1) * ((az1 - az0) / 6), d + (right ? 5 : 7));
        const A = [from[0], wall + 1, from[1]],
          B = [to[0], wall + 1, to[1]];
        M.light(right ? A : B, right ? "#fff1d6" : "#ff4a30", 1.35, { kind: 2, q: right ? B : A, speed: s / 260 });
      }
    }

    // ---- city --------------------------------------------------------------------------------
    function city() {
      const M = new Model(11),
        R = M.rnd;
      const skin = ["#e4e9ec", "#d3dde3", "#c4d2da", "#e9dfd2", "#b7c9d4", "#dcd7d0", "#9fb8c6"];
      // taller towards the gaps of the page: beside the wheel and at the right edge
      const crown = (az) =>
        0.55 + 0.75 * Math.exp(-(((az - 35.5) / 6.5) ** 2)) + 0.45 * Math.exp(-(((az - 14) / 8) ** 2)) +
        0.35 * Math.exp(-(((az - 57) / 6) ** 2)) - 0.12 * Math.exp(-(((az - 46) / 5) ** 2));
      const row = (d, n, wMin, wMax, hMin, hMax, styles) => {
        for (let i = 0; i < n; i++) {
          const az = -12 + (88 * (i + R() * 0.7)) / n,
            [x, z] = polar(az, d + (R() - 0.5) * 90);
          const w = wMin + R() * (wMax - wMin),
            dep = wMin + R() * (wMax - wMin),
            h = (hMin + (hMax - hMin) * Math.pow(R(), 1.7)) * crown(az);
          const style = styles[(R() * styles.length) | 0],
            c = skin[(R() * skin.length) | 0],
            seed = R(),
            rot = (24 - az) * D2R * 0.5 + (R() - 0.5) * 0.5;
          const kind = R();
          if (kind < 0.42 || h < 22) M.block(x, z, w, dep, 0, h, { rot, c, style, seed });
          else if (kind < 0.72) {
            // stepped tower
            M.block(x, z, w * 1.25, dep * 1.25, 0, h * 0.3, { rot, c, style, seed });
            M.block(x, z, w, dep, h * 0.3, h * 0.82, { rot, c, style, seed });
            M.block(x, z, w * 0.66, dep * 0.66, h * 0.82, h, { rot, c, style, seed });
          } else if (kind < 0.88) {
            // two slabs with a gap
            M.block(x, z, w, dep * 0.55, 0, h, { rot, c, style, seed });
            M.block(x + w * 0.5, z - dep * 0.55, w * 0.9, dep * 0.5, 0, h * 0.86, { rot, c, style, seed });
          } else M.block(x, z, w, dep, 0, h, { rot, c, style, seed, top: 0.72 });
          if (R() < 0.5) M.block(x, z, w * 0.35, dep * 0.3, h, h + 1.5 + R() * 2.5, { rot, c: "#aebcc5", seed });
          if (h > 46) {
            const y = h + 5 + R() * 9;
            M.beam([x, h, z], [x, y, z], 0.22, "#8c9ca6", seed);
            M.light([x, y + 0.4, z], RED, 3.4, { kind: 1 });
          }
        }
      };
      row(1250, 74, 22, 44, 40, 150, [2, 1]);
      row(860, 86, 16, 32, 24, 112, [1, 2, 2]);
      row(590, 74, 12, 26, 14, 74, [1, 2, 1]);
      row(432, 58, 10, 20, 8, 30, [1, 1, 2]);
      // landmark: eight flared storeys on a tapered base, spire on top
      {
        const [x, z] = polar(34.6, 700),
          rot = 0.35,
          c = "#8fc0bd",
          o = { rot, c, style: STYLE.curtain, seed: 0.31 };
        M.block(x, z, 25, 25, 0, 30, { ...o, top: 0.7 });
        for (let i = 0; i < 8; i++) {
          M.block(x, z, 15.5, 15.5, 30 + i * 9.4, 30 + i * 9.4 + 8.8, { ...o, top: 1.24, seed: 0.31 });
          M.block(x, z, 19.4, 19.4, 30 + i * 9.4 + 8.8, 30 + i * 9.4 + 9.4, { rot, c: "#ffdf9e", style: STYLE.lamp, seed: 0.31 });
        }
        M.block(x, z, 12, 12, 105.2, 111, { ...o, top: 0.8 });
        M.block(x, z, 7, 7, 111, 117, { ...o, top: 0.6 });
        M.beam([x, 117, z], [x, 138, z], 0.55, "#c7d3d8", 0.31);
        M.light([x, 138.5, z], RED, 5, { kind: 1 });
      }
      // cable-stayed bridge leaving the picture on the right
      {
        const A = polar(47, 470),
          B = polar(74, 300),
          y = 9,
          at = (t, h = y) => [A[0] + (B[0] - A[0]) * t, h, A[1] + (B[1] - A[1]) * t];
        for (let i = 0; i < 26; i++) M.beam(at(i / 26), at((i + 1) / 26), 0.62, "#dfe7eb", 0.6);
        for (const t of [0.24, 0.62]) {
          const foot = at(t, 0),
            top = at(t, 50);
          for (const s of [1, -1]) M.beam([foot[0] + s * 3.2, 0, foot[2] + s], [top[0] + s * 0.4, 50, top[2]], 0.8, "#f2f6f8", 0.6);
          M.light([top[0], 51.5, top[2]], RED, 3.4, { kind: 1 });
          for (let k = 1; k <= 11; k++)
            for (const s of [1, -1]) {
              const e = at(TW.clamp(t + s * k * 0.0185, 0, 1));
              M.beam([top[0], 48.5 - k * 1.25, top[2]], e, 0.09, "#eef3f5", 0.6);
              M.light([e[0], y + 1.5, e[2]], COOL, 1.5);
            }
          for (let k = 0; k < 12; k++)
            for (const s of [1, -1]) M.light([foot[0] + s * (3.2 - k * 0.25), 2 + k * 4, foot[2]], "#7fd6ff", 1.7);
        }
        for (let i = 0; i < 16; i++)
          M.light(at(0, y + 1.2), i % 2 ? "#fff1d6" : "#ff4a30", 1.5, {
            kind: 2, q: at(1, y + 1.2), speed: 0.03 + R() * 0.012,
          });
      }
      shore(M, 372, -12, 74);
      ferry(M, 27, 44, 250, 0.0021);
      return M.build();
    }
    // A small lit boat crossing the water: only its lights move, on a dark hull line.
    function ferry(M, az0, az1, d, speed) {
      const [x0, z0] = polar(az0, d),
        [x1, z1] = polar(az1, d);
      for (let i = 0; i < 13; i++) {
        const o = i * 0.0052;
        M.light([x0, 1.5, z0], i % 4 === 3 ? COOL : WARM, 1.5, { kind: 2, q: [x1, 1.5, z1], speed, phase: 0.45 + o });
        if (i > 3 && i < 11) M.light([x0, 3.1, z0], WARM, 1.2, { kind: 2, q: [x1, 3.1, z1], speed, phase: 0.45 + o });
      }
    }

    // ---- harbour ------------------------------------------------------------------------------
    function harbor() {
      const M = new Model(23),
        R = M.rnd;
      const hill = (seedA, amp, base) => (az, t) =>
        Math.max(
          -2,
          (base + wave(az, [amp, 0.115, seedA], [amp * 0.5, 0.27, seedA * 2.1], [amp * 0.16, 0.83, seedA * 3.3], [amp * 0.05, 2.7, seedA])) *
            Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5) - (t === 0 ? 4 : 0),
        );
      M.land({ az0: -14, az1: 80, d0: 1700, d1: 2100, cols: 150, rows: 5, height: hill(0.6, 58, 118), c: "#5e8b93", seed: 0.11 });
      M.land({ az0: -14, az1: 80, d0: 1050, d1: 1350, cols: 170, rows: 6, height: hill(2.4, 40, 52), c: "#4c8074", seed: 0.13 });
      M.land({ az0: -14, az1: 26, d0: 640, d1: 820, cols: 90, rows: 6, height: (az, t) => hill(4.0, 17, 24)(az, t) * TW.smooth(26, 17, az), c: "#4e8462", seed: 0.17 });
      // village on the left slope
      for (let i = 0; i < 90; i++) {
        const az = -10 + R() * 30,
          d = 640 + R() * 70,
          [x, z] = polar(az, d),
          y = 3 + (d - 640) * 0.2;
        M.block(x, z, 6 + R() * 6, 6, 0, y + 4 + R() * 4, { rot: R(), c: ["#efe7dc", "#e3ebef", "#e8d6c6"][(R() * 3) | 0], style: STYLE.grid });
        if (R() < 0.5) M.light([x, y + 4, z], R() < 0.7 ? WARM : COOL, 2.2);
      }
      // quay
      const quay = 400;
      for (let az = 26; az < 76; az += 2) {
        const a = polar(az, quay),
          b = polar(az + 2.02, quay),
          rot = -Math.atan2(b[1] - a[1], b[0] - a[0]);
        M.block((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(b[0] - a[0], b[1] - a[1]), 60, -1, 3.2, { rot, c: "#b9c4ca", seed: 0.02 });
      }
      // ship-to-shore gantry cranes
      const crane = (az, d, s, up) => {
        const [x, z] = polar(az, d),
          a = (24 - az) * D2R * 0.6,
          c = "#2f8fd0",
          seed = R();
        const at = (u, y, v) => [x + (u * Math.cos(a) + v * Math.sin(a)) * s, 3 + y * s, z + (-u * Math.sin(a) + v * Math.cos(a)) * s];
        for (const u of [-7, 7]) {
          for (const v of [-8, 8]) M.beam(at(u, 0, v), at(u, 30, v), 0.62 * s, c, seed);
          M.beam(at(u, 30, -8), at(u, 30, 8), 0.62 * s, c, seed);
          M.beam(at(u, 12, -8), at(u, 12, 8), 0.5 * s, c, seed);
          M.beam(at(u, 12, -8), at(u, 30, 8), 0.3 * s, c, seed);
          M.beam(at(u, 30, -3), at(0, 46, -1), 0.45 * s, c, seed);
        }
        M.beam(at(-7, 12, 8), at(7, 12, 8), 0.4 * s, c, seed);
        const tip = up ? [0, 62, 30] : [0, 31.5, 46];
        M.beam(at(0, 31, -24), at(0, 31, 8), 0.95 * s, "#eef3f5", seed);
        M.beam(at(0, 31, 8), at(...tip), 0.85 * s, "#eef3f5", seed);
        M.beam(at(0, 46, -1), at(0, up ? 52 : 31.5, up ? 22 : 34), 0.2 * s, "#eef3f5", seed);
        M.beam(at(0, 46, -1), at(0, 31, -23), 0.2 * s, "#eef3f5", seed);
        M.block(...[at(0, 0, -14)[0], at(0, 0, -14)[2]], 7 * s, 6 * s, 3 + 31 * s, 3 + 36 * s, { rot: a, c: "#eef3f5", seed });
        M.light(at(0, 48, -1), RED, 3.6, { kind: 1 });
        M.light(at(...tip), RED, 3, { kind: 1 });
        for (let i = 0; i < 6; i++) M.light(at(0, 30, -20 + i * 5.2), "#fff0cf", 2.8);
        for (const u of [-7, 7]) M.light(at(u, 13, 8.5), "#ffe9c0", 2.6);
      };
      crane(35, 402, 1.05, true);
      crane(39.4, 404, 1.05, false);
      crane(51.5, 404, 1.0, false);
      crane(56, 406, 1.0, true);
      // container yard
      const box = ["#d9603b", "#2f7fb5", "#e3b23c", "#4d9a78", "#c9d4da", "#7f4d86", "#26566f"];
      for (let i = 0; i < 230; i++) {
        const az = 31 + R() * 42,
          [x, z] = polar(az, quay + 8 + R() * 46),
          n = 1 + ((R() * 4) | 0),
          rot = (24 - az) * D2R * 0.6;
        for (let k = 0; k < n; k++)
          M.block(x, z, 9, 3, 3.2 + k * 3, 6.1 + k * 3, { rot, c: box[(R() * box.length) | 0], style: STYLE.ribs });
      }
      // container ship alongside
      {
        const [cx, cz] = polar(43.5, 352),
          rot = (24 - 43.5) * D2R * 0.35 + 0.05;
        const at = (u, v = 0) => [cx + u * Math.cos(rot) + v * Math.sin(rot), cz - u * Math.sin(rot) + v * Math.cos(rot)];
        const [hx, hz] = at(0);
        M.block(hx, hz, 104, 15, -1, 3.2, { rot, c: "#9b3a2e", seed: 0.4, top: 1.02, topD: 1.02 });
        M.block(hx, hz, 107, 15.4, 3.2, 8.4, { rot, c: "#1f4e70", seed: 0.4, top: 1.05, topD: 1.02 });
        for (let u = -44; u <= 40; u += 9.6) {
          if (u > 26 && u < 36) continue;
          const n = 3 + ((R() * 3) | 0);
          for (let k = 0; k < n; k++)
            for (const v of [-4, 0, 4]) {
              const [x, z] = at(u, v);
              M.block(x, z, 9, 3.6, 8.4 + k * 3, 11.3 + k * 3, { rot, c: box[(R() * box.length) | 0], style: STYLE.ribs });
            }
        }
        const [bx, bz] = at(31);
        M.block(bx, bz, 7, 13, 8.4, 29, { rot, c: "#f2f5f6", style: STYLE.bands, seed: 0.4 });
        M.block(bx, bz, 8, 16, 29, 32, { rot, c: "#dfe7ea", style: STYLE.curtain, seed: 0.4 });
        const [fx, fz] = at(38.5);
        M.block(fx, fz, 4, 5, 8.4, 30, { rot, c: "#0b77c2", seed: 0.4, warm: 1.1 });
        M.light([bx, 36, bz], RED, 3.2, { kind: 1 });
        for (let i = 0; i < 22; i++) {
          const [x, z] = at(-50 + i * 4.7, 8);
          M.light([x, 9.4, z], "#ffe2b0", 1.6);
        }
        for (let i = 0; i < 6; i++) {
          const [x, z] = at(28 + i * 1.3, 7);
          M.light([x, 14 + (i % 3) * 5, z], WARM, 1.7);
        }
      }
      // breakwater and lighthouse
      {
        for (let az = 30.5; az < 34.4; az += 0.5) {
          const [x, z] = polar(az, 236);
          M.blob(x, 0.2, z, 2.2 + R() * 1.4, "#8b979c", 0.55, R(), 0);
        }
        const [x, z] = polar(33.3, 236);
        M.block(x, z, 5, 5, 0, 2.6, { c: "#d3dadd", seed: 0.05 });
        for (let i = 0; i < 5; i++)
          M.block(x, z, 2.7 - i * 0.22, 2.7 - i * 0.22, 2.6 + i * 3, 5.6 + i * 3, { rot: 0.4, c: i % 2 ? "#e2573d" : "#f4f7f8", top: 0.92, seed: 0.05 });
        M.block(x, z, 2.6, 2.6, 17.6, 18, { rot: 0.4, c: "#45555e", seed: 0.05 });
        M.block(x, z, 1.4, 1.4, 18, 19.6, { rot: 0.4, c: "#ffe9b0", style: STYLE.lamp, seed: 0.05 });
        M.block(x, z, 1.9, 1.9, 19.6, 20.6, { rot: 0.4, c: "#c8452f", top: 0.1, seed: 0.05 });
        M.light([x, 18.8, z], "#fff2cc", 9, { kind: 1, phase: 0.1 });
      }
      // sail boats
      for (const [az, d, s] of [[26.5, 300, 1], [29.6, 262, 1.15], [48, 210, 1], [57, 262, 1.2]]) {
        const [x, z] = polar(az, d);
        M.block(x, z, 5.4 * s, 1.5 * s, 0, 0.9 * s, { rot: 0.4, c: "#f4f7f8", top: 1.12, seed: 0.3 });
        M.beam([x, 0.8, z], [x, 10.5 * s, z], 0.09, "#aebbc2", 0.3);
        const n = [0.36, 0.05, 0.93],
          col = new THREE.Color("#ffffff");
        M.quad([x + 0.25, 1.8, z], [x + 3.5 * s, 1.8, z - 1.2], [x + 0.6, 10 * s, z - 0.1], [x + 0.25, 10 * s, z], n, [[0, 0], [1, 0], [1, 1], [0, 1]], col, 0.3, 0);
        M.quad([x - 3 * s, 1.6, z + 0.9], [x - 0.2, 1.8, z], [x - 0.2, 8.6 * s, z], [x - 0.3, 8.6 * s, z], n, [[0, 0], [1, 0], [1, 1], [0, 1]], col, 0.3, 0);
        M.light([x, 10.7 * s, z], "#fff2d8", 1.7);
      }
      // festoon lights along the far promenade
      for (let i = 0; i < 9; i++) {
        const a0 = 2 + i * 2.7;
        for (let k = 0; k <= 12; k++) {
          const t = k / 12,
            [x, z] = polar(a0 + t * 2.7, 520);
          M.light([x, 13 - 5.5 * (1 - (2 * t - 1) ** 2), z], WARM, 2.3);
        }
      }
      shore(M, 545, -12, 27, { cars: 10, lamps: 2 });
      const P = M.build();
      P.U.uFog.value = 1 / 1350;
      return P;
    }

    // ---- ridge ---------------------------------------------------------------------------------
    function ridge() {
      const M = new Model(37),
        R = M.rnd;
      const crest = (az, k) =>
        wave(az, [1, 0.13, k], [0.55, 0.29, k * 1.7], [0.24, 0.71, k * 2.9], [0.10, 1.63, k * 4.1], [0.045, 3.9, k * 5.3]);
      const layer = (d0, d1, base, amp, k, c, cols, extra = () => 0) =>
        M.land({
          az0: -16, az1: 82, d0, d1, cols, rows: 9, c, seed: 0.1 + k * 0.05,
          height: (az, t) => {
            const h = base + amp * crest(az, k) + extra(az);
            const rib = 0.10 * amp * wave(az * 3.1 + t * 4, [1, 1.0, k], [0.6, 2.3, k * 2]);
            return Math.max(-3, h * Math.pow(Math.sin(Math.min(1, t * 1.16) * 1.5708), 0.85) + rib * Math.sin(t * 3.14)) - (t === 0 ? 4 : 0);
          },
        });
      const peak = (c, w, h) => (az) => h * Math.exp(-(((az - c) / w) ** 2));
      layer(2300, 2900, 250, 70, 0.7, "#6f98ab", 170, (az) => peak(33, 7, 150)(az) + peak(56, 9, 90)(az));
      layer(1500, 1900, 130, 44, 1.9, "#5b8c93", 180, (az) => peak(44, 8, 60)(az));
      layer(880, 1120, 62, 22, 3.1, "#4a8273", 190, (az) => peak(36.4, 5, 34)(az) + peak(12, 9, 24)(az));
      layer(520, 640, 20, 10, 4.7, "#3d7560", 190, (az) => peak(52, 6, 26)(az) + peak(24, 7, 6)(az));
      // lattice towers with sector antennas
      const tower = (az, d, y0, h, lights) => {
        const [x, z] = polar(az, d),
          c = "#d4dde2",
          seed = 0.2,
          w = h * 0.075;
        const leg = (i, t) => {
          const s = w * (1 - 0.8 * t),
            [a, b] = [[1, 1], [-1, 1], [-1, -1], [1, -1]][i % 4];
          return [x + a * s, y0 + h * t, z + b * s];
        };
        const n = 11,
          thick = h * 0.0042 + 0.06;
        for (let k = 0; k < n; k++) {
          const t0 = k / n,
            t1 = (k + 1) / n;
          for (let i = 0; i < 4; i++) {
            const col = k % 2 ? "#e9eef0" : "#d9583c";
            M.beam(leg(i, t0), leg(i, t1), thick * 1.5, k > n - 5 ? col : c, seed);
            M.beam(leg(i, t0), leg(i + 1, t1), thick * 0.8, c, seed);
            M.beam(leg(i, t1), leg(i + 1, t1), thick * 0.8, c, seed);
          }
        }
        M.beam([x, y0 + h, z], [x, y0 + h * 1.12, z], thick * 1.6, c, seed);
        for (const [t, r] of [[0.99, 0.036], [0.86, 0.042]])
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * 6.283 + 0.4,
              px = x + Math.cos(a) * h * r,
              pz = z + Math.sin(a) * h * r;
            M.block(px, pz, h * 0.016, h * 0.009, y0 + h * (t - 0.052), y0 + h * (t + 0.012), { rot: -a + 1.57, c: "#f6f9fa", seed, warm: 0.42 });
          }
        for (const t of lights) M.light([x, y0 + h * t, z], RED, h * 0.075, { kind: 1, phase: 0.1 + az * 0.013 });
      };
      tower(36.4, 1000, 92, 118, [1.13, 0.62, 0.3]);
      tower(51.8, 585, 43, 62, [1.13, 0.6]);
      tower(14.5, 1000, 84, 70, [1.13]);
      tower(45.4, 1700, 176, 92, [1.13, 0.5]);
      // lakeside town
      for (let i = 0; i < 190; i++) {
        const az = -10 + R() * 86,
          d = 455 + Math.pow(R(), 1.6) * 90,
          [x, z] = polar(az, d),
          h = 4 + R() * 7;
        M.block(x, z, 5 + R() * 7, 5 + R() * 4, 0, h, { rot: R() * 1.2, c: ["#efe6da", "#e6ecee", "#dccdbd", "#d5dfe4"][(R() * 4) | 0], style: STYLE.grid });
        if (R() < 0.35) M.block(x, z, 6 + R() * 6, 5, h, h + 2.6, { rot: R(), c: ["#a7543f", "#5a6f7b"][(R() * 2) | 0], top: 0.1 });
        if (R() < 0.8) M.light([x, h + 0.6, z], R() < 0.76 ? WARM : COOL, 2.1 + R() * 1.4);
      }
      for (let i = 0; i < 60; i++) {
        const az = 40 + R() * 24,
          t = R(),
          [x, z] = polar(az, 560 + t * 60);
        M.light([x, 8 + t * 22, z], WARM, 2.0);
      }
      // conifers at the water
      for (let i = 0; i < 150; i++) {
        const az = -12 + R() * 88,
          [x, z] = polar(az, 436 + R() * 26),
          h = 6 + R() * 7,
          c = ["#2f6650", "#3a7355", "#285a4b"][(R() * 3) | 0],
          seed = R();
        for (let k = 0; k < 3; k++)
          M.block(x, z, h * (0.52 - k * 0.12), h * (0.52 - k * 0.12), 1 + h * (0.12 + k * 0.26), 1 + h * (0.56 + k * 0.24), { rot: R(), c, style: STYLE.foliage, top: 0.06, seed });
      }
      shore(M, 442, -12, 76, { cars: 12, lamps: 3.1, trees: 3.4, wall: 1.4 });
      const P = M.build();
      P.U.uFog.value = 1 / 1700;
      P.group.add(mist([[700, 26, 0.75], [1250, 52, 0.85], [2000, 90, 0.8]], P.U));
      return P;
    }
    // Banks of mist lying between the ridges.
    function mist(layers, U) {
      const g = new THREE.Group();
      for (const [d, h, a] of layers) {
        const n = 40,
          pos = [],
          uv = [],
          idx = [];
        for (let i = 0; i <= n; i++) {
          const az = TW.lerp(-16, 82, i / n),
            [x, z] = polar(az, d);
          pos.push(x, 0, z, x, h, z);
          uv.push(az, 0, az, 1);
          if (i < n) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
        const m = new THREE.Mesh(
          geo,
          new THREE.ShaderMaterial({
            uniforms: { ...sky.U, uRise: U.uRise, uAmount: { value: a } },
            vertexShader: `varying vec2 vUv; varying vec3 vW; void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
            fragmentShader: /* glsl */ `
              ${TW.SKY_GLSL}
              uniform float uRise, uAmount, uNight;
              varying vec2 vUv;
              varying vec3 vW;
              void main() {
                float n = texture2D(uNoise, vec2(vUv.x * 0.031 + uTime * 0.0011, vUv.y * 0.16)).r * 0.65
                        + texture2D(uNoise, vec2(vUv.x * 0.083 - uTime * 0.0017, vUv.y * 0.33 + 0.4)).g * 0.35;
                float a = smoothstep(1.0, 0.12, vUv.y + (n - 0.5) * 0.9) * smoothstep(0.0, 0.12, vUv.y + 0.08);
                vec3 v = normalize(vW - cameraPosition);
                vec3 c = skyBase(normalize(vec3(v.x, 0.03, v.z)));
                a *= uAmount * uRise * (1.0 - 0.35 * uNight);
                gl_FragColor = vec4(c * a, a);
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
        m.renderOrder = 1050 - d / 100;
        g.add(m);
      }
      return g;
    }

    // ---- hot-air balloons --------------------------------------------------------------------------
    const FLEET = [
      // az, dist, height above the horizon (deg), size, colours, drift phase
      [38.3, 230, 10.6, 5.2, ["#0a7fd0", "#f7fafb", "#64cfd2"], 0],
      [17.5, 420, 15.5, 5.4, ["#64cfd2", "#f7fafb", "#0a7fd0"], 1.9],
      [55.5, 330, 17.2, 5.6, ["#f7fafb", "#a8d84f", "#0a7fd0"], 3.1],
      [31.0, 640, 7.0, 6.4, ["#a8d84f", "#f7fafb", "#2f9fd8"], 4.4],
      [50.4, 760, 7.2, 6.6, ["#f4a33a", "#f7fafb", "#d9583c"], 5.3],
    ];
    const profile = [];
    for (let i = 0; i <= 22; i++) {
      const t = i / 22,
        a = t * Math.PI * 0.86;
      const r = Math.sin(a) * (1 - 0.10 * t);
      profile.push([Math.max(0, r * (t > 0.62 ? 1 - 0.5 * Math.pow((t - 0.62) / 0.38, 1.6) : 1)), Math.cos(a) * 1.0 - (t > 0.62 ? 0.34 * Math.pow((t - 0.62) / 0.38, 1.5) : 0)]);
    }
    const envelope = kit.lathe(profile.slice().reverse(), 32, 3);
    const balloonU = { ...sky.U };
    const balloonGeo = envelope;
    const basket = new kit.Parts()
      .add(kit.box(0.25, 0.19, 0.25, 0.03), { c: "#9a6b3f", r: 0.9, m: 0, t: 24 }, { p: [0, -1.74, 0] })
      .add(kit.box(0.27, 0.035, 0.27, 0.01), { c: "#5f4128", r: 0.8, m: 0, t: 24 }, { p: [0, -1.64, 0] })
      .add(kit.box(0.11, 0.06, 0.11, 0.015), { c: "#dfe5e9", r: 0.3, m: 0.7, t: 118 }, { p: [0, -1.4, 0] });
    for (const x of [-1, 1])
      for (const z of [-1, 1])
        basket.add(kit.box(0.026, 0.42, 0.026, 0.004), { c: "#6d5a48", r: 0.9, m: 0, t: 26 }, {
          p: [x * 0.125, -1.44, z * 0.125],
          r: [z * -0.07, 0, x * 0.07],
        });
    const balloons = new THREE.InstancedMesh(
      balloonGeo,
      new THREE.ShaderMaterial({
        uniforms: balloonU,
        vertexShader: /* glsl */ `
          attribute vec3 aA, aB, aC;
          attribute float aFire;
          varying vec3 vL, vN, vW, vA, vB, vC;
          varying float vFire;
          void main() {
            vL = position; vA = aA; vB = aB; vC = aC; vFire = aFire;
            vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vW = w.xyz;
            vN = normalize(mat3(instanceMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: /* glsl */ `
          ${TW.SKY_GLSL}
          uniform vec3 uKey, uSunCol, uWater;
          uniform float uLit, uNight;
          varying vec3 vL, vN, vW, vA, vB, vC;
          varying float vFire;
          void main() {
            // 16 gores in two colours and a belt; every edge is one pixel soft
            float a = atan(vL.z, vL.x) / 6.2831853 * 8.0;
            float wa = max(fwidth(vL.x), fwidth(vL.z)) / max(length(vL.xz), 0.05) * 1.3, wy = fwidth(vL.y) + 0.004;
            float zig = abs(fract(a) - 0.5), y = vL.y + 0.10 * zig;
            float band = smoothstep(0.13 - wy, 0.13 + wy, y) - smoothstep(0.53 - wy, 0.53 + wy, vL.y);
            vec3 base = mix(mix(vA, vB, smoothstep(-wa, wa, zig - 0.25)), vC, band);
            base *= 1.0 - 0.16 * smoothstep(0.05 + wa, wa * 0.5, abs(zig - 0.25)) * smoothstep(0.5, 0.1, wa);
            vec3 N = normalize(vN), v = normalize(cameraPosition - vW);
            float ndl = clamp(dot(N, uKey), 0.0, 1.0);
            vec3 amb = mix(uHor * 0.4 + uWater * 0.2, uMid * 0.6 + uTop * 0.25 + uHor * 0.15, N.y * 0.5 + 0.5);
            // thin cloth: light shines through from behind
            float back = clamp(dot(-N, uKey), 0.0, 1.0) * 0.35;
            vec3 c = base * (amb * 1.1 + uSunCol * 0.318 * (ndl + back));
            float fire = vFire * (0.4 + 0.6 * smoothstep(-1.4, -0.2, vL.y)) * exp(-max(vL.y + 0.9, 0.0) * 0.75);
            c += base * vec3(1.0, 0.50, 0.17) * fire * mix(0.35, 2.4, uLit);
            float dist = distance(cameraPosition, vW);
            float fog = 1.0 - exp(-pow(dist / 1500.0, 1.25));
            c = mix(c, skyBase(normalize(vec3(-v.x, max(-v.y, 0.02), -v.z))), fog);
            // the crown holds the hottest air
            float heat = mix(34.0, 92.0, smoothstep(-1.2, 1.0, vL.y));
            gl_FragColor = vec4(c, clamp((heat + 20.0) / 140.0, 0.0, 1.0));
          }`,
      }),
      FLEET.length,
    );
    const baskets = new THREE.InstancedMesh(basket.geometry(), kit.surface(), FLEET.length);
    {
      const col = (k) => {
        const a = new Float32Array(FLEET.length * 3);
        FLEET.forEach((f, i) => new THREE.Color(f[4][k]).toArray(a, i * 3));
        return new THREE.InstancedBufferAttribute(a, 3);
      };
      balloonGeo.setAttribute("aA", col(0));
      balloonGeo.setAttribute("aB", col(1));
      balloonGeo.setAttribute("aC", col(2));
      balloonGeo.setAttribute("aFire", new THREE.InstancedBufferAttribute(new Float32Array(FLEET.length), 1));
      balloons.frustumCulled = baskets.frustumCulled = false;
    }
    const sails = new THREE.Group();
    sails.add(balloons, baskets);
    group.add(sails);
    const M4 = new THREE.Matrix4(),
      Q = new THREE.Quaternion(),
      P3 = new V3(),
      S3 = new V3();
    function fly(time) {
      const fire = balloonGeo.attributes.aFire;
      FLEET.forEach(([az, d, el, size, , ph], i) => {
        const a = az + Math.sin(time * 0.021 + ph) * 1.1,
          [x, z] = polar(a, d);
        const y = 5 + Math.tan(el * D2R) * d + Math.sin(time * 0.13 + ph * 2) * size * 0.35;
        P3.set(x, y, z);
        Q.setFromAxisAngle(S3.set(0, 1, 0), time * 0.03 + ph);
        M4.compose(P3, Q, S3.setScalar(size));
        balloons.setMatrixAt(i, M4);
        baskets.setMatrixAt(i, M4);
        // burner: a few seconds on, then a long glide
        const t = (time * 0.09 + ph * 0.37) % 1;
        fire.array[i] = 0.28 + 1.1 * TW.smooth(0, 0.04, t) * TW.smooth(0.34, 0.24, t) * (0.85 + 0.15 * Math.sin(time * 31 + i));
      });
      fire.needsUpdate = true;
      balloons.instanceMatrix.needsUpdate = baskets.instanceMatrix.needsUpdate = true;
    }
    fly(0);

    // ---- switching ------------------------------------------------------------------------------------
    const makers = { city, harbor, ridge };
    const built = {};
    let current = "none",
      still = false;
    function show(name) {
      current = name;
      for (const [k, p] of Object.entries(built)) p.want = k === name ? 1 : 0;
      if (makers[name]) {
        if (!built[name]) {
          built[name] = makers[name]();
          group.add(built[name].group);
        }
        built[name].want = 1;
      }
      sails.visible = !!makers[name];
    }
    function update(dt, time) {
      for (const p of Object.values(built)) {
        // the old place sinks quickly, then the new one rises
        const others = Object.values(built).some((q) => q !== p && q.want === 0 && q.rise > 0.25);
        const step = p.want ? (others ? 0 : dt / 2.1) : -dt / 0.55;
        p.rise = still ? p.want : TW.clamp(p.rise + step, 0, 1);
        p.U.uRise.value = p.rise;
        p.group.visible = p.rise > 0.001;
      }
      if (sails.visible) fly(time);
    }
    return {
      group,
      show,
      update,
      built,
      settle() {
        for (const p of Object.values(built)) p.rise = p.want;
      },
      setStill(v) {
        still = v;
      },
      // narrow screens look at a slightly different part of the horizon
      setShift(deg) {
        const a = -deg * D2R;
        group.rotation.y = a;
        group.position.set(
          EYE[0] - (EYE[0] * Math.cos(a) + EYE[1] * Math.sin(a)),
          0,
          EYE[1] - (-EYE[0] * Math.sin(a) + EYE[1] * Math.cos(a)),
        );
      },
      get current() {
        return current;
      },
    };
  };
})();
