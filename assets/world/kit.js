/* 3D hub toolkit: geometry builders and the one "surface" material.

   Every solid object in the hub is drawn with the same shader program. What
   makes a part look like brushed copper, cast aluminium or a TIM pad is stored
   per vertex:
     color  rgb = base colour (linear), a = ambient occlusion
     aMat   x = roughness, y = metalness, z = temperature, w = emission
     aTex   surface pattern (TEX below)
   The temperature leaves the shader through the alpha channel of the HDR frame,
   so the thermal camera is only another way of reading the same picture. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

  // Temperature scale of the alpha channel: 0..1 = -20..120 degC.
  TW.T_MIN = -20;
  TW.T_SPAN = 140;
  TW.unitT = (celsius) => (celsius - TW.T_MIN) / TW.T_SPAN;

  TW.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  TW.lerp = (a, b, t) => a + (b - a) * t;
  TW.smooth = (a, b, v) => {
    const t = TW.clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  // Seeded random numbers: every visit builds the same world.
  TW.random = (seed) => {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  const TEX = {
    plain: 0,
    brushX: 1,
    brushY: 2,
    brushZ: 3,
    cast: 4,
    pcb: 5,
    foam: 6,
    paper: 7,
  };

  TW.createKit = function (THREE) {
    const V3 = THREE.Vector3;

    // ---- noise -------------------------------------------------------------
    // One tileable texture feeds clouds, water, brushed metal and mist.
    // r, g: two fractal noises; b: white noise; a: finer fractal noise.
    function makeNoise(size = 256) {
      const rnd = TW.random(7);
      const layer = (base, octaves) => {
        const out = new Float32Array(size * size);
        let amp = 1,
          total = 0;
        for (let o = 0, f = base; o < octaves; o++, f *= 2, amp *= 0.5) {
          const grid = new Float32Array(f * f * 2);
          for (let i = 0; i < f * f; i++) {
            const a = rnd() * Math.PI * 2;
            grid[i * 2] = Math.cos(a);
            grid[i * 2 + 1] = Math.sin(a);
          }
          const step = f / size;
          for (let y = 0; y < size; y++) {
            const gy = y * step,
              y0 = Math.floor(gy),
              fy = gy - y0,
              v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
            const r0 = (y0 % f) * f,
              r1 = ((y0 + 1) % f) * f;
            for (let x = 0; x < size; x++) {
              const gx = x * step,
                x0 = Math.floor(gx),
                fx = gx - x0,
                u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
              const c0 = x0 % f,
                c1 = (x0 + 1) % f;
              const dot = (i, dx, dy) => grid[i * 2] * dx + grid[i * 2 + 1] * dy;
              const a = dot(r0 + c0, fx, fy),
                b = dot(r0 + c1, fx - 1, fy),
                c = dot(r1 + c0, fx, fy - 1),
                d = dot(r1 + c1, fx - 1, fy - 1);
              const top = a + (b - a) * u;
              out[y * size + x] += amp * (top + (c + (d - c) * u - top) * v);
            }
          }
          total += amp;
        }
        for (let i = 0; i < out.length; i++) out[i] = 0.5 + (out[i] / total) * 1.25;
        return out;
      };
      const r = layer(4, 5),
        g = layer(6, 4),
        a = layer(24, 3);
      const data = new Uint8Array(size * size * 4);
      for (let i = 0; i < size * size; i++) {
        data[i * 4] = TW.clamp(r[i], 0, 1) * 255;
        data[i * 4 + 1] = TW.clamp(g[i], 0, 1) * 255;
        data[i * 4 + 2] = rnd() * 255;
        data[i * 4 + 3] = TW.clamp(a[i], 0, 1) * 255;
      }
      const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = 4;
      t.needsUpdate = true;
      return t;
    }
    const noise = makeNoise();

    // Uniforms shared by every material in the world.
    const shared = {
      uTime: { value: 0 },
      uNoise: { value: noise },
    };

    // ---- outlines (2D polygons, counter-clockwise) ---------------------------
    function roundRect(w, h, r, seg = 5) {
      const out = [];
      const hw = w / 2,
        hh = h / 2;
      r = Math.min(r, hw, hh);
      const corner = (cx, cy, from) => {
        for (let i = 0; i <= seg; i++) {
          const a = from + (i / seg) * (Math.PI / 2);
          out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
      };
      corner(hw - r, hh - r, 0);
      corner(-hw + r, hh - r, Math.PI / 2);
      corner(-hw + r, -hh + r, Math.PI);
      corner(hw - r, -hh + r, Math.PI * 1.5);
      return out;
    }
    function chamferRect(w, h, c) {
      const x = w / 2,
        y = h / 2;
      return [
        [x, y - c],
        [x - c, y],
        [-x + c, y],
        [-x, y - c],
        [-x, -y + c],
        [-x + c, -y],
        [x - c, -y],
        [x, -y + c],
      ];
    }
    function circle(r, seg = 32, cx = 0, cy = 0) {
      const out = [];
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      return out;
    }

    // ---- solids ----------------------------------------------------------------
    function finish(pos, nor, idx) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      g.setIndex(idx);
      return g;
    }

    // Box with rounded edges; one segment is enough to catch a highlight.
    function box(w, h, d, r = 0.02, seg = 1) {
      const half = [w / 2, h / 2, d / 2];
      r = Math.max(1e-4, Math.min(r, half[0], half[1], half[2]));
      const pos = [],
        nor = [],
        idx = [];
      const faces = [
        [2, 0, 1, 1],
        [2, 1, 0, -1],
        [0, 1, 2, 1],
        [0, 2, 1, -1],
        [1, 2, 0, 1],
        [1, 0, 2, -1],
      ];
      const line = (H) => {
        const out = [];
        for (let i = 0; i <= seg; i++)
          out.push([-H + r - r * Math.tan(((1 - i / seg) * Math.PI) / 4), -H + r]);
        for (let i = 0; i <= seg; i++)
          out.push([H - r + r * Math.tan(((i / seg) * Math.PI) / 4), H - r]);
        return out;
      };
      for (const [n, u, v, s] of faces) {
        const U = line(half[u]),
          V = line(half[v]),
          base = pos.length / 3,
          cols = U.length;
        for (const [pv, cv] of V)
          for (const [pu, cu] of U) {
            const du = pu - cu,
              dv = pv - cv,
              len = Math.hypot(du, dv, r);
            const p = [0, 0, 0],
              q = [0, 0, 0];
            q[u] = du / len;
            q[v] = dv / len;
            q[n] = (s * r) / len;
            p[u] = cu + q[u] * r;
            p[v] = cv + q[v] * r;
            p[n] = s * (half[n] - r) + q[n] * r;
            pos.push(...p);
            nor.push(...q);
          }
        for (let j = 0; j < V.length - 1; j++)
          for (let i = 0; i < cols - 1; i++) {
            const a = base + j * cols + i;
            idx.push(a, a + 1, a + cols + 1, a, a + cols + 1, a + cols);
          }
      }
      return finish(pos, nor, idx);
    }

    // Solid of revolution about Y. Profile runs bottom to top along the outside;
    // corners sharper than `crease` stay sharp.
    function lathe(profile, seg = 28, crease = 0.6, arc = Math.PI * 2, from = 0) {
      const pos = [],
        nor = [],
        idx = [];
      const dirs = [];
      for (let i = 0; i < profile.length - 1; i++) {
        const dr = profile[i + 1][0] - profile[i][0],
          dy = profile[i + 1][1] - profile[i][1],
          l = Math.hypot(dr, dy) || 1;
        dirs.push([dy / l, -dr / l]);
      }
      const blend = (a, b) => {
        if (!b || Math.acos(TW.clamp(a[0] * b[0] + a[1] * b[1], -1, 1)) > crease) return a;
        const x = a[0] + b[0],
          y = a[1] + b[1],
          l = Math.hypot(x, y) || 1;
        return [x / l, y / l];
      };
      for (let i = 0; i < dirs.length; i++) {
        const n0 = blend(dirs[i], dirs[i - 1]),
          n1 = blend(dirs[i], dirs[i + 1]);
        const base = pos.length / 3;
        for (let k = 0; k <= seg; k++) {
          const a = from + (k / seg) * arc,
            c = Math.cos(a),
            s = Math.sin(a);
          for (const [p, n] of [
            [profile[i], n0],
            [profile[i + 1], n1],
          ]) {
            pos.push(p[0] * c, p[1], p[0] * s);
            nor.push(n[0] * c, n[1], n[0] * s);
          }
        }
        for (let k = 0; k < seg; k++) {
          const a = base + k * 2;
          if (profile[i][0] > 1e-6) idx.push(a, a + 1, a + 2);
          if (profile[i + 1][0] > 1e-6) idx.push(a + 1, a + 3, a + 2);
        }
      }
      return finish(pos, nor, idx);
    }
    function cyl(r, h, seg = 24, bevel = 0.01, rTop = r) {
      const b = Math.min(bevel, h / 2, r);
      return lathe(
        [
          [0, -h / 2],
          [r - b, -h / 2],
          [r, -h / 2 + b],
          [rTop, h / 2 - b],
          [rTop - b, h / 2],
          [0, h / 2],
        ],
        seg,
      );
    }
    function ring(R, r, seg = 48, sides = 10) {
      return new THREE.TorusGeometry(R, r, sides, seg);
    }

    // Prism from an outline (and holes) between z = 0 and z = h, with bevels.
    function prism(outline, h, { bevel = 0.015, holes = [], crease = 0.7 } = {}) {
      const pos = [],
        nor = [],
        idx = [];
      const b = Math.min(bevel, h / 2);
      const edgeNormals = (ring, sign) => {
        const n = ring.length,
          out = [];
        for (let i = 0; i < n; i++) {
          const [x0, y0] = ring[i],
            [x1, y1] = ring[(i + 1) % n],
            l = Math.hypot(x1 - x0, y1 - y0) || 1;
          out.push([((y1 - y0) / l) * sign, (-(x1 - x0) / l) * sign]);
        }
        return out;
      };
      const inset = (ring, normals, amount) =>
        ring.map(([x, y], i) => {
          const a = normals[(i + ring.length - 1) % ring.length],
            c = normals[i];
          const mx = a[0] + c[0],
            my = a[1] + c[1],
            k = amount / Math.max(0.35, (mx * mx + my * my) / 2);
          return [x - mx * k, y - my * k];
        });
      const caps = [];
      const wall = (ring, sign) => {
        const n = ring.length,
          normals = edgeNormals(ring, sign),
          tight = b > 0 ? inset(ring, normals, b) : ring;
        caps.push(tight);
        const at = (i, e) => {
          const own = normals[e],
            other = normals[i === e ? (e + n - 1) % n : (e + 1) % n];
          if (Math.acos(TW.clamp(own[0] * other[0] + own[1] * other[1], -1, 1)) > crease)
            return own;
          const x = own[0] + other[0],
            y = own[1] + other[1],
            l = Math.hypot(x, y) || 1;
          return [x / l, y / l];
        };
        for (let e = 0; e < n; e++) {
          const i = e,
            j = (e + 1) % n,
            ni = at(i, e),
            nj = at(j, e),
            base = pos.length / 3;
          const rows = b > 0 ? 4 : 2;
          for (const [k, m] of [
            [i, ni],
            [j, nj],
          ]) {
            if (b > 0) {
              pos.push(tight[k][0], tight[k][1], 0);
              nor.push(0, 0, -1);
            }
            pos.push(ring[k][0], ring[k][1], b);
            nor.push(m[0], m[1], 0);
            pos.push(ring[k][0], ring[k][1], h - b);
            nor.push(m[0], m[1], 0);
            if (b > 0) {
              pos.push(tight[k][0], tight[k][1], h);
              nor.push(0, 0, 1);
            }
          }
          for (let r = 0; r < rows - 1; r++) {
            const a = base + r,
              c = base + rows + r;
            if (sign > 0) idx.push(a, c, c + 1, a, c + 1, a + 1);
            else idx.push(a, c + 1, c, a, a + 1, c + 1);
          }
        }
      };
      wall(outline, 1);
      holes.forEach((hole) => wall(hole, -1));
      const contour = caps[0].map(([x, y]) => new THREE.Vector2(x, y)),
        inner = caps.slice(1).map((c) => c.map(([x, y]) => new THREE.Vector2(x, y)));
      const tris = THREE.ShapeUtils.triangulateShape(contour, inner);
      const flat = [contour, ...inner].flat();
      for (const [z, s] of [
        [0, -1],
        [h, 1],
      ]) {
        const base = pos.length / 3;
        flat.forEach((p) => {
          pos.push(p.x, p.y, z);
          nor.push(0, 0, s);
        });
        tris.forEach(([a, c, d]) => {
          const A = flat[a],
            C = flat[c],
            D = flat[d],
            ccw = (C.x - A.x) * (D.y - A.y) - (D.x - A.x) * (C.y - A.y) > 0;
          if (ccw === s > 0) idx.push(base + a, base + c, base + d);
          else idx.push(base + a, base + d, base + c);
        });
      }
      return finish(pos, nor, idx);
    }

    // Tube along points; `closed` joins the ends.
    function tube(points, r, { seg = points.length * 6, sides = 8, closed = false, tension } = {}) {
      const curve = new THREE.CatmullRomCurve3(
        points.map((p) => (p.isVector3 ? p : new V3(...p))),
        closed,
        tension === undefined ? "centripetal" : "catmullrom",
        tension,
      );
      return new THREE.TubeGeometry(curve, seg, r, sides, closed);
    }
    function polyTube(points, r, { corner = 0.05, sides = 8 } = {}) {
      // Straight runs with small rounded corners (leads, resistor zigzags).
      const path = new THREE.CurvePath(),
        P = points.map((p) => (p.isVector3 ? p : new V3(...p)));
      let last = P[0];
      for (let i = 1; i < P.length - 1; i++) {
        const a = P[i].clone().sub(P[i - 1]),
          b = P[i + 1].clone().sub(P[i]);
        const c = Math.min(corner, a.length() / 2, b.length() / 2);
        const s = P[i].clone().addScaledVector(a.normalize(), -c),
          e = P[i].clone().addScaledVector(b.normalize(), c);
        path.add(new THREE.LineCurve3(last, s));
        path.add(new THREE.QuadraticBezierCurve3(s, P[i], e));
        last = e;
      }
      path.add(new THREE.LineCurve3(last, P[P.length - 1]));
      return new THREE.TubeGeometry(path, P.length * 9, r, sides, false);
    }
    function rod(a, b, r, sides = 8) {
      const A = a.isVector3 ? a : new V3(...a),
        B = b.isVector3 ? b : new V3(...b);
      const g = new THREE.CylinderGeometry(r, r, A.distanceTo(B), sides, 1, false);
      const q = new THREE.Quaternion().setFromUnitVectors(
        new V3(0, 1, 0),
        B.clone().sub(A).normalize(),
      );
      g.applyMatrix4(
        new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new V3(1, 1, 1)),
      );
      return g;
    }

    // ---- merging parts -----------------------------------------------------------
    // new Parts().add(geometry, style, place).add(...).mesh(material)
    // style: c colour, r roughness, m metalness, e emission, x pattern;
    //        t temperature (degC) and ao occlusion: number or (x, y, z) => number
    // place: p position, r rotation (rad), s scale
    const tmpM = new THREE.Matrix4(),
      tmpN = new THREE.Matrix3(),
      tmpV = new V3();
    class Parts {
      constructor() {
        this.pos = [];
        this.nor = [];
        this.col = [];
        this.mat = [];
        this.tex = [];
        this.idx = [];
      }
      add(geo, style = {}, place = {}) {
        if (place.isMatrix4) tmpM.copy(place);
        else {
          const { p = [0, 0, 0], r = [0, 0, 0], s = 1 } = place;
          tmpM.compose(
            new V3(...p),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)),
            Array.isArray(s) ? new V3(...s) : new V3(s, s, s),
          );
        }
        tmpN.getNormalMatrix(tmpM);
        const base = this.pos.length / 3,
          P = geo.attributes.position,
          N = geo.attributes.normal;
        const c = new THREE.Color(style.c ?? 0xffffff);
        const { r = 0.5, m = 0, t = 26, e = 0, x = 0, ao = 1 } = style;
        for (let i = 0; i < P.count; i++) {
          tmpV.fromBufferAttribute(P, i).applyMatrix4(tmpM);
          this.pos.push(tmpV.x, tmpV.y, tmpV.z);
          const shade = typeof ao === "function" ? ao(tmpV.x, tmpV.y, tmpV.z) : ao,
            temp = TW.unitT(typeof t === "function" ? t(tmpV.x, tmpV.y, tmpV.z) : t);
          tmpV.fromBufferAttribute(N, i).applyMatrix3(tmpN).normalize();
          this.nor.push(tmpV.x, tmpV.y, tmpV.z);
          this.col.push(c.r, c.g, c.b, shade);
          this.mat.push(r, m, temp, e);
          this.tex.push(x);
        }
        const flip = tmpM.determinant() < 0;
        const index = geo.index ? geo.index.array : null,
          count = index ? index.length : P.count;
        for (let i = 0; i < count; i += 3) {
          const a = index ? index[i] : i,
            b = index ? index[i + 1] : i + 1,
            d = index ? index[i + 2] : i + 2;
          if (flip) this.idx.push(base + a, base + d, base + b);
          else this.idx.push(base + a, base + b, base + d);
        }
        return this;
      }
      geometry() {
        const g = finish(this.pos, this.nor, this.idx);
        g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 4));
        g.setAttribute("aMat", new THREE.Float32BufferAttribute(this.mat, 4));
        g.setAttribute("aTex", new THREE.Float32BufferAttribute(this.tex, 1));
        return g;
      }
      mesh(material, shadow = true) {
        const m = new THREE.Mesh(this.geometry(), material);
        m.castShadow = m.receiveShadow = shadow;
        return m;
      }
    }

    // ---- the surface material ------------------------------------------------------
    const PATTERN = /* glsl */ `
      uniform sampler2D uNoise;
      uniform float uTime;
      uniform vec4 uHeatAt[4];
      uniform vec4 uHeat;
      uniform float uPower, uEmit;
      uniform vec3 uGlowCol;
      varying vec4 vMat;
      varying float vTex;
      varying vec3 vObj;
      varying vec3 vObjN;
      varying vec3 vAxis;
      #ifdef STRUT
        varying vec4 vInst;
      #endif
      float gRough, gTilt, gGrain;
      vec2 gridLine(vec2 p, float w) {
        vec2 g = abs(fract(p) - 0.5), a = fwidth(p) * 1.2;
        return smoothstep(vec2(w) + a, vec2(w), g);
      }
      void surfacePattern(inout vec3 col) {
        gRough = 1.0; gTilt = 0.0; gGrain = 0.0;
        if (vTex < 0.5) return;
        vec3 an = abs(vObjN);
        vec2 pl = an.z > an.x && an.z > an.y ? vObj.xy : (an.y > an.x ? vObj.xz : vObj.zy);
        if (vTex < 3.5) {
          float along, across;
          if (vTex < 1.5) { along = vObj.x; across = an.y > an.z ? vObj.z : vObj.y; }
          else if (vTex < 2.5) { along = vObj.y; across = an.x > an.z ? vObj.z : vObj.x; }
          else { along = vObj.z; across = an.y > an.x ? vObj.x : vObj.y; }
          float s = texture2D(uNoise, vec2(along * 0.045, across * 2.6)).a * 0.6
                  + texture2D(uNoise, vec2(along * 0.02 + 0.37, across * 0.7)).a * 0.4;
          gTilt = (s - 0.5) * 0.55;
          gRough = 0.86 + 0.45 * s;
          col *= 0.86 + 0.28 * s;
        } else if (vTex < 4.5) {
          float s = texture2D(uNoise, pl * 1.9).b * 0.5 + texture2D(uNoise, pl * 1.1).a * 0.5;
          gRough = 0.9 + 0.22 * s;
          col *= 0.95 + 0.1 * s;
        } else if (vTex < 5.5) {
          // solder mask over copper traces: 45 and 90 degree runs
          vec2 q = pl * 7.0;
          vec4 n = texture2D(uNoise, floor(q * 0.5) / 64.0 + 0.004);
          vec2 d = n.b > 0.66 ? vec2(q.x + q.y, q.x - q.y) * 0.7071 : (n.b > 0.33 ? q : q.yx);
          float t = gridLine(vec2(d.x * 2.0, 0.0), 0.16).x * step(0.35, n.g);
          float via = 1.0 - smoothstep(0.10, 0.10 + fwidth(q.x) * 1.5, length(fract(q) - 0.5));
          via *= step(0.8, texture2D(uNoise, floor(q) / 64.0 + 0.012).b);
          col = mix(col, col * 1.7 + vec3(0.004, 0.02, 0.012), t * 0.55);
          col = mix(col, vec3(0.45, 0.40, 0.24), via * 0.75);
          gRough = 1.0 - 0.18 * t;
        } else if (vTex < 6.5) {
          float s = texture2D(uNoise, pl * 1.4).a * 0.65 + texture2D(uNoise, pl * 2.6).b * 0.35;
          col *= 0.88 + 0.24 * s;
          gGrain = s - 0.5;
        } else {
          float s = texture2D(uNoise, pl * 1.7).a;
          col *= 0.965 + 0.07 * s;
        }
      }
      float surfaceHeat() {
        float t = vMat.z;
        for (int i = 0; i < 4; i++) {
          vec3 d = vObj - uHeatAt[i].xyz;
          t += uPower * uHeat[i] / 140.0 * exp(-dot(d, d) / (uHeatAt[i].w * uHeatAt[i].w));
        }
        return t;
      }
    `;

    function surface(options = {}) {
      const u = {
        uStretch: { value: new V3() },
        // four heat sources in object space: xyz centre, w radius; amounts in degC
        uHeatAt: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 1)) },
        uHeat: { value: new THREE.Vector4() },
        uPower: { value: 1 },
        uGlowCol: { value: new THREE.Color(0, 0, 0) },
        uBuild: { value: 1 },
        uEmit: { value: 1 }, // gain of the per-vertex emission
        ...options.uniforms,
      };
      const strut = !!options.strut;
      const mat = new THREE.MeshStandardMaterial({
        roughness: 1,
        metalness: 1,
        vertexColors: true,
        side: options.side ?? THREE.FrontSide,
      });
      if (strut) mat.defines = { ...mat.defines, STRUT: "" };
      mat.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, shared, u);
        s.vertexShader = s.vertexShader
          .replace(
            "#include <common>",
            `#include <common>
            attribute vec4 aMat;
            attribute float aTex;
            uniform vec3 uStretch;
            varying vec4 vMat;
            varying float vTex;
            varying vec3 vObj;
            varying vec3 vObjN;
            varying vec3 vAxis;
            #ifdef STRUT
              attribute vec4 aInst;
              uniform float uBuild;
              varying vec4 vInst;
            #endif`,
          )
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            transformed += sign(position) * uStretch * step(vec3(1e-3), abs(position));
            vMat = aMat;
            vTex = aTex;
            vObj = transformed;
            vObjN = objectNormal;
            vec3 run = aTex < 1.5 ? vec3(1., 0., 0.) : (aTex < 2.5 ? vec3(0., 1., 0.) : vec3(0., 0., 1.));
            vAxis = normalMatrix * cross(objectNormal, run);
            #ifdef STRUT
              vInst = aInst;
              // struts grow from their first end once the build wave reaches them
              float grown = clamp((uBuild * 1.35 - aInst.x) / 0.35, 0.0, 1.0);
              grown = 1.0 - pow(1.0 - grown, 3.0);
              transformed.y *= grown;
              transformed.xz *= step(0.001, grown);
            #endif`,
          );
        s.fragmentShader = s.fragmentShader
          .replace("#include <common>", "#include <common>\n" + PATTERN)
          .replace(
            "#include <color_fragment>",
            `diffuseColor.rgb *= vColor.rgb;
            surfacePattern(diffuseColor.rgb);
            #ifdef STRUT
              diffuseColor.rgb *= vInst.y;
            #endif`,
          )
          .replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(vMat.x * gRough, 0.05, 1.0);")
          .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vMat.y;")
          .replace(
            "#include <normal_fragment_maps>",
            `normal = normalize(normal + vAxis * gTilt * 0.22);
            if (gGrain != 0.0) normal = normalize(normal + vec3(dFdx(gGrain), dFdy(gGrain), 0.0) * 0.6);`,
          )
          .replace(
            "#include <emissivemap_fragment>",
            `totalEmissiveRadiance += vColor.rgb * vMat.w * uEmit;
            // light of the LED strings, fading where the surface turns away
            totalEmissiveRadiance += vColor.rgb * uGlowCol * (0.22 + 0.78 * normal.z * normal.z);`,
          )
          .replace(
            "#include <aomap_fragment>",
            `float ao = vColor.a;
            reflectedLight.indirectDiffuse *= ao;
            reflectedLight.indirectSpecular *= mix(ao, 1.0, 0.25 * (1.0 - vMat.x));
            reflectedLight.directDiffuse *= mix(1.0, ao, 0.45);
            reflectedLight.directSpecular *= mix(1.0, ao, 0.6);`,
          )
          .replace(
            "#include <dithering_fragment>",
            `gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(40.0));
            gl_FragColor.a = clamp(surfaceHeat(), 0.0, 1.0);`,
          );
      };
      mat.customProgramCacheKey = () => "tw-surface";
      mat.userData.u = u;
      return mat;
    }

    // Shadow pass counterpart for surfaces that use uStretch.
    function surfaceDepth(source) {
      const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      m.onBeforeCompile = (s) => {
        s.uniforms.uStretch = source.userData.u.uStretch;
        s.vertexShader = s.vertexShader
          .replace("#include <common>", "#include <common>\nuniform vec3 uStretch;")
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            transformed += sign(position) * uStretch * step(vec3(1e-3), abs(position));`,
          );
      };
      m.customProgramCacheKey = () => "tw-surface-depth";
      return m;
    }

    // ---- unlit glow material: colour in, light out ------------------------------------
    // Adds light without touching the temperature already in the frame.
    const ADD = {
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    };
    function glow(uniforms, vertexShader, fragmentShader, extra = {}) {
      return new THREE.ShaderMaterial({
        uniforms: { ...shared, ...uniforms },
        vertexShader,
        fragmentShader,
        ...ADD,
        ...extra,
      });
    }

    return {
      TEX,
      shared,
      noise,
      roundRect,
      chamferRect,
      circle,
      box,
      lathe,
      cyl,
      ring,
      prism,
      tube,
      polyTube,
      rod,
      Parts,
      surface,
      surfaceDepth,
      glow,
      ADD,
    };
  };
})();
