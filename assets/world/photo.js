/* The Delta building backdrop: the hub's own picture, not a remodelled one.

   The tone curve of the final pass is undone here, so the building, the sign and
   the sky reach the screen in their painted colours. The whole picture is always
   in view, from the sign down to the plaza; on screens wider than the picture
   only its sky, trees and paving go on past its edges. The 3D view adds what
   standing in front of it would add: a podium for the wheel, its shadow and a
   faint reflection on the plaza, and temperatures for the thermal camera. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});
  const W = 1600,
    H = 1000,
    SIGN = 105, // top of the letters on the building
    MARK = [842, 117], // middle of the sign
    PLAZA = 0.885; // where the paving starts, from the top of the picture
  const FILES = ["day", "dusk", "night"].flatMap((p) => [`delta-${p}`, `delta-${p}-lights`]);

  // Picture <-> scene colours. `untone` is the inverse of tone() in post.js.
  TW.PHOTO_GLSL = /* glsl */ `
    uniform sampler2D tDay, tDusk, tNight, tDayL, tDuskL, tNightL;
    uniform vec4 uMap;
    uniform float uPhase;
    vec2 pictureAt(vec2 frag, vec2 res) { return vec2(frag.x, res.y - frag.y) * uMap.xy + uMap.zw; }
    // position in the picture -> texture coordinates, mirrored outside of it
    vec2 texel(vec2 q) { return vec2(1.0 - abs(1.0 - mod(q.x, 2.0)), 1.0 - clamp(q.y, 0.002, 0.992)); }
    vec3 pick(sampler2D a, sampler2D b, sampler2D c, vec2 uv) {
      vec3 s = mix(texture2D(a, uv).rgb, texture2D(b, uv).rgb, clamp(uPhase, 0.0, 1.0));
      return mix(s, texture2D(c, uv).rgb, clamp(uPhase - 1.0, 0.0, 1.0));
    }
    vec3 lamps(vec2 uv) { return pick(tDayL, tDuskL, tNightL, uv); }
    // the sky at that point, averaged over a few pixels so that grain does not streak
    vec3 skyAt(vec2 uv) {
      vec3 s = mix(textureLod(tDay, uv, 3.4).rgb, textureLod(tDusk, uv, 3.4).rgb, clamp(uPhase, 0.0, 1.0));
      return mix(s, textureLod(tNight, uv, 3.4).rgb, clamp(uPhase - 1.0, 0.0, 1.0));
    }
    float leafy(vec3 day) { return smoothstep(0.015, 0.09, day.g - max(day.r, day.b)); }
    // Past the edges: sky that keeps its last gradient, trees and paving in
    // mirror image, never a second building.
    vec3 beyond(vec2 q, vec2 uv, vec3 mirrored, vec3 day) {
      float right = step(1.0, q.x), out1 = max(-q.x, q.x - 1.0);
      float near = 0.05 * (1.0 - exp(-out1 / 0.05));
      vec2 edge = vec2(mix(0.004, 0.996, right), uv.y), inside = vec2(mix(0.004 + near, 0.996 - near, right), uv.y);
      vec3 sky = skyAt(edge);
      float open = 1.0 - smoothstep(mix(0.31, 0.47, right), mix(0.36, 0.52, right), q.y);
      sky += (sky - skyAt(inside)) * open;
      return mix(max(sky, 0.0), mirrored, max(leafy(day) * smoothstep(0.62, 0.68, q.y), smoothstep(0.76, 0.80, q.y)));
    }
    vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
    vec3 toSrgb(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
    vec3 untone(vec3 c) {
      float p0 = max(c.r, max(c.g, c.b));
      if (p0 > 0.76) {
        float q = min(p0, 0.94), d = 0.24, p = d * d / (1.0 - q) - d + 0.76;
        float g = 1.0 - 1.0 / (0.15 * (p - q) + 1.0);
        c = max(c * (q / p0) - q * g, 0.0) / (1.0 - g) * (p / q);
      }
      float m = min(c.r, min(c.g, c.b));
      return c + (m < 0.04 ? sqrt(max(m, 0.0) / 6.25) : m + 0.04) - m;
    }`;

  TW.createPhoto = function (THREE, kit, sky, water, post) {
    const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    blank.needsUpdate = true;

    // ---- temperatures of what the picture shows: red = by day, green = at night ----
    const heat = document.createElement("canvas");
    heat.width = 320;
    heat.height = 200;
    {
      const g = heat.getContext("2d");
      g.scale(0.2, 0.2);
      const v = (t) => Math.round(TW.unitT(t) * 255),
        ink = (d, n) => `rgb(${v(d)},${v(n)},0)`;
      const air = g.createLinearGradient(0, 0, 0, 720);
      air.addColorStop(0, ink(-9, -19));
      air.addColorStop(1, ink(11, -4));
      g.fillStyle = air;
      g.fillRect(0, 0, W, H);
      const sun = g.createRadialGradient(1387, 120, 0, 1387, 120, 300);
      sun.addColorStop(0, `rgba(${v(74)},${v(-19)},0,.95)`);
      sun.addColorStop(1, `rgba(${v(4)},${v(-14)},0,0)`);
      g.fillStyle = sun;
      g.fillRect(1087, 0, 513, 420);
      for (const [x, y, w, h, d, n] of [
        [40, 400, 390, 320, 30, 18],
        [20, 380, 430, 30, 39, 15],
        [433, 620, 194, 110, 29, 18],
        [410, 600, 217, 22, 38, 15],
        [613, 170, 454, 560, 32, 20],
        [603, 53, 472, 110, 36, 21],
        [590, 160, 498, 17, 40, 16],
        [1063, 560, 497, 180, 31, 18],
        [1053, 540, 527, 23, 39, 15],
        [0, 800, W, 200, 41, 22],
      ]) {
        g.fillStyle = ink(d, n);
        g.fillRect(x, y, w, h);
      }
    }
    const heatTex = new THREE.CanvasTexture(heat);
    heatTex.generateMipmaps = false;
    heatTex.minFilter = THREE.LinearFilter;

    const pics = {
      tDay: { value: blank },
      tDusk: { value: blank },
      tNight: { value: blank },
      tDayL: { value: blank },
      tDuskL: { value: blank },
      tNightL: { value: blank },
      uMap: { value: new THREE.Vector4(1, 1, 0, 0) },
      uPhase: { value: 0 },
    };
    const U = {
      ...pics,
      tHeat: { value: heatTex },
      uExposure: post.final.uExposure,
      uNoise: kit.shared.uNoise,
      uRefl: water.uniforms.uRefl,
      uRes: water.uniforms.uRes,
      uSharp: { value: 1 }, // 0 = lamps are added after the defocus
      uStand: { value: 0 }, // shadow and reflection
      uLevel: { value: 0 },
      uEye: { value: new THREE.Vector3() },
      uInv: { value: new THREE.Matrix4() },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: /* glsl */ `
        uniform mat4 uInv;
        uniform vec3 uEye;
        varying vec3 vRay;
        void main() {
          vec4 w = uInv * vec4(position.xy, 1.0, 1.0);
          vRay = w.xyz / w.w - uEye;
          gl_Position = vec4(position.xy, 1.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${TW.PHOTO_GLSL}
        uniform sampler2D tHeat, uNoise, uRefl;
        uniform vec2 uRes;
        uniform vec3 uEye;
        uniform float uExposure, uSharp, uStand, uLevel;
        varying vec3 vRay;
        void main() {
          vec2 q = pictureAt(gl_FragCoord.xy, uRes), uv = texel(q);
          vec3 pic = pick(tDay, tDusk, tNight, uv), lamp = lamps(uv), day = texture2D(tDay, uv).rgb;
          bool past = q.x < 0.0 || q.x > 1.0;
          if (past) pic = beyond(q, uv, pic, day);
          vec3 c = untone(toLinear(1.0 - (1.0 - pic) * (1.0 - lamp * uSharp)));

          float night = clamp(uPhase * 0.5, 0.0, 1.0);
          vec2 zone = texture2D(tHeat, past && q.y < 0.79 ? vec2(0.002, uv.y) : uv).rg * 140.0 - 20.0;
          float t = mix(zone.x, zone.y, night);
          float leaf = leafy(day) * (past ? smoothstep(0.62, 0.68, q.y) : 1.0);
          t = mix(t, mix(22.0, 13.0, night), leaf);
          float light = dot(pic, vec3(0.3, 0.55, 0.15));
          t += (light * 24.0 * smoothstep(0.2, 0.7, light) + dot(lamp, vec3(6.0))) * smoothstep(0.35, 0.9, night) * (1.0 - leaf);

          if (uStand > 0.0 && vRay.y < 0.0) {
            // the paving in front of the trees
            float grey = 1.0 - smoothstep(0.075, 0.135, max(day.r, max(day.g, day.b)) - min(day.r, min(day.g, day.b)));
            float plaza = smoothstep(0.845, 0.885, q.y) * max(grey, smoothstep(0.885, 0.90, q.y)) * uStand;
            if (plaza > 0.001) {
              vec3 at = uEye + vRay * ((uLevel - uEye.y) / vRay.y);
              float away = length(max(abs(at.xz - vec2(0.0, -2.6)) - vec2(16.6, 7.0), 0.0));
              c *= 1.0 - plaza * (0.50 * exp(-away * 1.3) + 0.24 * exp(-away * 0.22));
              t -= plaza * mix(9.0, 1.0, night) * exp(-away * 0.5);
              vec2 s = gl_FragCoord.xy / uRes;
              s.x = 1.0 - s.x;
              float j = textureLod(uNoise, gl_FragCoord.xy / 256.0, 0.0).b, smear = 0.003 + 0.030 * smoothstep(0.0, 14.0, away);
              vec4 sum = vec4(0.0);
              for (int i = 0; i < 9; i++) {
                float k = (float(i) + j) / 9.0 * 2.0 - 1.0;
                vec4 r = textureLod(uRefl, clamp(s + vec2(fract(float(i) * 0.618 + j) - 0.5, k) * vec2(0.35, 1.0) * smear, vec2(0.002), vec2(0.998)), 0.0);
                sum += vec4(min(r.rgb, vec3(8.0)), step(0.0005, r.a));
              }
              sum /= 9.0;
              float shine = plaza * mix(0.20, 0.42, pow(1.0 - clamp(-normalize(vRay).y, 0.0, 1.0), 6.0)) * mix(1.0, 0.55, smoothstep(0.0, 26.0, away));
              c = c * (1.0 - sum.a * shine) + sum.rgb * shine;
            }
          }
          gl_FragColor = vec4(c / uExposure, clamp((t + 20.0) / 140.0, 0.0, 1.0));
        }`,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
      blending: THREE.CustomBlending,
      blendSrc: THREE.ConstantAlphaFactor,
      blendDst: THREE.OneMinusConstantAlphaFactor,
      transparent: true,
    });
    const mesh = new THREE.Mesh(sky.tri, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1300;
    mesh.visible = false;

    // ---- podium: brings the wheel's deck down to the paving on any screen shape ----
    const podium = new THREE.Group();
    {
      const stone = (y) => TW.lerp(0.62, 1, TW.smooth(-1, -0.72, y));
      const P = new kit.Parts();
      P.add(kit.box(33.1, 1, 13.7, 0.02), { c: "#dbe2e6", r: 0.82, m: 0, t: 26, ao: (x, y) => stone(y) }, { p: [0, -0.5, -2.6] });
      for (let i = 0; i < 4; i++)
        P.add(
          kit.box(9.6 - i * 0.02, 1 - (i + 1) * 0.2, 0.62 * (i + 1), 0.01),
          { c: i % 2 ? "#e9eef1" : "#dfe6ea", r: 0.8, m: 0, t: 26, ao: (x, y) => stone(y) },
          { p: [0, -0.5 - (i + 1) * 0.1, 4.25 + 0.31 * (i + 1)] },
        );
      const body = new THREE.Mesh(P.geometry(), kit.surface());
      body.frustumCulled = false;
      podium.add(body);
    }
    podium.visible = false;

    // ---- loading ----
    let ready = false,
      loading = null;
    function load() {
      return (loading ||= Promise.all(
        FILES.map(async (name) => {
          const img = new Image();
          img.src = (TW.PICTURES || "assets/backdrops/") + name + ".webp";
          await img.decode();
          const t = new THREE.Texture(img);
          t.minFilter = THREE.LinearMipmapLinearFilter;
          t.needsUpdate = true;
          return t;
        }),
      ).then(
        (list) => {
          ["tDay", "tDayL", "tDusk", "tDuskL", "tNight", "tNightL"].forEach((k, i) => (pics[k].value = list[i]));
          return (ready = true);
        },
        () => {
          loading = null; // offline: keep what is on screen, try again next time
          return false;
        },
      ));
    }

    // ---- where the picture lies on the screen ----
    // During the entrance the building is a thing that stands this far behind the
    // wheel: it shrinks and drifts as the camera backs off, less than the wheel does.
    const BEHIND = 90;
    function seen(f, r, cam) {
      const far = cam.dist + BEHIND,
        m = (r.dist + BEHIND) / far;
      return {
        m,
        x: cam.hx + (f.x - r.hx) * m,
        y: cam.horizon + ((cam.now - r.now) * r.scale * r.dist) / far + (f.y - r.horizon) * m,
      };
    }
    // It begins with the sign in the open space beside the hub, or above it.
    function approach(f, L, cam) {
      const a = cam.start,
        from = seen(f, cam.rest, a),
        now = seen(f, cam.rest, cam),
        px = f.s * from.m,
        hub = 3.25 * a.scale,
        side = L.W / 2 - hub;
      let x = L.W - side / 2 - MARK[0] * px,
        y = 0;
      if (side < 330 * px) {
        x = a.hx - MARK[0] * px;
        y = Math.min(0, Math.max(a.hy - hub, 0) / 2 - MARK[1] * px);
      }
      const k = (cam.swing * now.m) / from.m;
      return { s: f.s * now.m, x: now.x + (x - from.x) * k, y: now.y + (y - from.y) * k, level: f.level };
    }
    function fit(L, { rest: cam }) {
      const ground = (y) => cam.horizon + (cam.now - y) * cam.scale * 1.05;
      // In low windows the picture gets a little smaller, on the same ground line,
      // so that the header does not cover the sign.
      let s = Math.min(L.H / H, (PLAZA * L.H - 59) / (PLAZA * H - SIGN)),
        x = (L.W - W * s) * 0.5,
        y = PLAZA * (L.H - H * s),
        level = 0;
      if (L.stacked ?? L.W < L.H * 0.8) {
        // Tall screens: the picture stands behind the wheel, its paving runs on
        // below, and the sign shows to the left of the highest cabin.
        s = Math.max((29.5 * cam.scale) / (PLAZA * H), L.W / W);
        x = Math.min(0, (L.hx - 2.5 * L.k) / 2 - 840 * s);
        y = ground(0) - PLAZA * H * s;
      } else {
        const line = Math.min(y + PLAZA * H * s, L.H * 1.06);
        level = Math.min(0, cam.now - (line - cam.horizon) / (cam.scale * 1.05));
      }
      return { s, x, y, level };
    }

    let k = 0,
      want = 0,
      stand = 0,
      still = false;
    const inv = U.uInv.value;
    function update(dt, L, cam, camera, ratio) {
      if (still) {
        k = want && ready ? 1 : 0;
        stand = k;
      } else if (want && ready) {
        k = Math.min(1, k + dt / 1.2);
        if (k === 1) stand = Math.min(1, stand + dt / 0.8);
      } else {
        stand = Math.max(0, stand - dt / 0.25);
        if (!stand) k = Math.max(0, k - dt / 1.2);
      }
      mesh.visible = k > 0;
      podium.visible = k > 0;
      if (!k) return;
      let f = fit(L, cam);
      if (cam.dist < cam.rest.dist) f = approach(f, L, cam);
      const e = k * k * (3 - 2 * k);
      material.blendAlpha = e;
      material.depthTest = k === 1;
      U.uStand.value = stand;
      U.uLevel.value = f.level;
      U.uMap.value.set(1 / (W * f.s * ratio), 1 / (H * f.s * ratio), -f.x / (W * f.s), -f.y / (H * f.s));
      U.uPhase.value = sky.state.phase;
      U.uEye.value.copy(camera.position);
      inv.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      podium.position.y = 0.34;
      podium.scale.y = Math.max(0.02, (0.34 - f.level) * e);
    }

    return {
      mesh,
      podium,
      uniforms: U,
      pics,
      load,
      update,
      show(on) {
        want = on ? 1 : 0;
        if (on) load();
      },
      settle() {
        k = stand = want && ready ? 1 : 0;
      },
      setStill(v) {
        still = v;
      },
      get solid() {
        return k === 1;
      },
      get fading() {
        return k > 0 && k < 1;
      },
      get amount() {
        return k;
      },
      get level() {
        return U.uLevel.value;
      },
      get ready() {
        return ready;
      },
    };
  };
})();
