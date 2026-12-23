/* Sky, light and time of day.

   One number drives everything: phase 0 = day, 1 = dusk, 2 = night. Values in
   between are real moments (golden hour, blue hour), so dragging the scene
   switch from Day to Night plays an actual sunset. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

  // Colours are display colours (sRGB); `glow`, `sun` carry a strength as well.
  // az / el: direction of the light in degrees, az 0 = straight into the picture.
  const KEYS = [
    {
      p: 0,
      top: "#1f6fb8",
      mid: "#7fbfe9",
      hor: "#e4f3fb",
      glow: ["#fff3d2", 0.32],
      sun: ["#fff1dc", 3.7],
      az: 152,
      el: 41,
      disc: 0,
      cloudLit: "#ffffff",
      cloudShade: "#9dbcd6",
      cloud: 0.6,
      haze: "#d8ebf6",
      water: "#1d5f86",
      stars: 0,
      lit: 0,
      led: 0.5,
      env: 1.12,
      bloom: 0.35,
      knee: 1.05,
      moon: 0,
    },
    {
      p: 0.6,
      top: "#33689f",
      mid: "#9ec4d6",
      hor: "#ffe1b4",
      glow: ["#ffd08c", 0.9],
      sun: ["#ffce8e", 2.5],
      az: 66,
      el: 13,
      disc: 1,
      cloudLit: "#fff0d8",
      cloudShade: "#b79fa8",
      cloud: 0.62,
      haze: "#f2dcc0",
      water: "#3c5f74",
      stars: 0,
      lit: 0.12,
      led: 0.6,
      env: 0.92,
      bloom: 0.5,
      knee: 1.0,
      moon: 0,
    },
    {
      p: 1,
      top: "#26305e",
      mid: "#8a5a8c",
      hor: "#ff9a57",
      glow: ["#ffb15a", 1.35],
      sun: ["#ff9850", 1.55],
      az: 32.4,
      el: 5.0,
      disc: 1,
      cloudLit: "#ff9d72",
      cloudShade: "#4d3f70",
      cloud: 0.66,
      haze: "#d98468",
      water: "#33304f",
      stars: 0.08,
      lit: 0.5,
      led: 0.95,
      env: 0.72,
      bloom: 0.75,
      knee: 0.9,
      moon: 0,
    },
    {
      p: 1.45,
      top: "#0b1836",
      mid: "#24407a",
      hor: "#a8717f",
      glow: ["#ff8a55", 0.3],
      sun: ["#7f97d6", 0.3],
      az: 30,
      el: -5,
      disc: 0,
      cloudLit: "#4a5a92",
      cloudShade: "#18244a",
      cloud: 0.55,
      haze: "#544f74",
      water: "#141f3c",
      stars: 0.5,
      lit: 0.85,
      led: 1.1,
      env: 0.42,
      bloom: 0.9,
      knee: 0.75,
      moon: 0.5,
    },
    {
      p: 2,
      top: "#020610",
      mid: "#071429",
      hor: "#143a5e",
      glow: ["#2f6fa8", 0.1],
      sun: ["#b4cdff", 0.42],
      az: 28,
      el: -14,
      disc: 0,
      cloudLit: "#1a3052",
      cloudShade: "#081226",
      cloud: 0.42,
      haze: "#10304e",
      water: "#061326",
      stars: 1,
      lit: 1,
      led: 1.2,
      env: 0.3,
      bloom: 1,
      knee: 0.65,
      moon: 1,
    },
  ];

  const SKY_GLSL = /* glsl */ `
    uniform sampler2D uNoise;
    uniform float uTime;
    uniform vec3 uTop, uMid, uHor, uGlow, uCloudLit, uCloudShade;
    uniform vec3 uSun, uMoon;
    uniform float uDisc, uStars, uMoonOn, uCloud, uDuskness;

    float skyHash(ivec3 p) {
      uvec3 q = uvec3(p + 4096) * uvec3(1597334673u, 3812015801u, 2798796415u);
      uint n = (q.x ^ q.y ^ q.z) * 1597334673u;
      return float(n >> 8) * (1.0 / 16777216.0);
    }
    float skyFbm(vec2 p) {
      return texture2D(uNoise, p).r * 0.56 + texture2D(uNoise, p * 2.17 + 0.31).g * 0.28
           + texture2D(uNoise, p * 4.9 + 0.7).a * 0.16;
    }
    // Gradient and sun glow only: also the colour distant things fade into.
    vec3 skyBase(vec3 d) {
      float h = max(d.y, 0.0);
      vec3 c = mix(uHor, uMid, 1.0 - exp(-h * 8.5));
      c = mix(c, uTop, smoothstep(0.05, 0.6, h));
      float s = max(dot(d, uSun), 0.0);
      c += uGlow * (0.34 * pow(s, 7.0) * exp(-h * 5.5) + 0.42 * pow(s, 48.0) * exp(-h * 2.0));
      return c;
    }
    // Above 0 there is cloud. s = azimuth and height as seen, in radians.
    // soft 1 = only the large billows, for the light that comes through them.
    float cloudField(vec2 s, float el, float soft) {
      // clouds sit in a band above the horizon and thin out towards the zenith
      float band = smoothstep(0.015, 0.09, el) * (1.0 - smoothstep(0.30, 0.62, el));
      float drift = uTime * 0.0009, n = 0.0;
      if (uDuskness < 1.0) {
        // cumulus: wide shapes built from billows that are as high as wide
        vec2 p = vec2(s.x * 0.40 + drift, s.y * 0.95 + 0.13), q = s + vec2(drift * 2.5, 0.0);
        vec2 w = texture2D(uNoise, p * 0.35).rg - 0.5;
        float top = log2(float(textureSize(uNoise, 0).x)); // smallest copy of the noise
        float shape = textureLod(uNoise, p + w * 0.12, top - 5.5).r;
        vec2 b = q * vec2(0.80, 0.95) + w * 0.10;
        float big = textureLod(uNoise, b, top - 6.0).g * 2.0 - 1.0;
        n = shape * 0.66 + sqrt(big * big + 0.010) * 0.34 - mix(0.70, 0.415, band * uCloud / 0.62);
        if (soft < 0.5) {
          // smaller billows curl out of the large ones, finest at the rim
          float mid = textureLod(uNoise, q * vec2(1.9, 2.2) + w * 0.16 + 0.37, top - 6.6).g * 2.0 - 1.0;
          float fine = texture2D(uNoise, q * vec2(4.3, 5.0) + w * 0.3).g * 2.0 - 1.0;
          float rim = 1.0 - smoothstep(0.03, 0.22, n);
          n += (sqrt(mid * mid + 0.02) - 0.24) * 0.15 + (sqrt(fine * fine + 0.02) - 0.22) * mix(0.025, 0.075, rim);
        }
      }
      if (uDuskness > 0.0) {
        // dusk draws them out into long bands
        vec2 k = mix(vec2(0.42, 1.25), vec2(0.17, 2.1), uDuskness), p = vec2(s.x * k.x + drift, s.y * k.y + 0.13);
        vec2 w = texture2D(uNoise, p * 0.35).rg - 0.5;
        n = mix(n, skyFbm(p + w * 0.14) - mix(0.76, 0.47, band * uCloud / 0.62), uDuskness);
      }
      return n;
    }
    // rgb = colour, a = cloud cover
    vec4 skyClouds(vec3 d) {
      float el = d.y / max(length(d.xz), 1e-3);
      if (el < 0.0) return vec4(0.0);
      vec2 s = vec2(atan(d.x, -d.z), el);
      float n = cloudField(s, el, 0.0);
      float cover = smoothstep(0.0, 0.13, n);
      if (cover <= 0.0) return vec4(0.0);
      // light from the side of the sun, as it lies across the line of sight
      vec3 r = normalize(vec3(-d.z, 0.0, d.x));
      vec2 toSun = normalize(vec2(dot(uSun, r), dot(uSun, cross(r, d))) + 1e-4);
      float n2 = cloudField(s + toSun * 0.055, el, 1.0), light = 0.52 + (n - n2) * 5.0 + (0.12 - n) * 0.9;
      if (uDuskness < 1.0) {
        float n0 = cloudField(s, el, 1.0), n3 = cloudField(s + toSun * 0.022, el, 1.0);
        float day = 0.66 + (n0 - n2) * 3.0 + (n0 - n3) * 4.0 + (n - n0) * 2.2 - max(n0 - 0.12, 0.0) * 1.3;
        light = mix(day, light, uDuskness);
      }
      light = clamp(light, 0.0, 1.0);
      vec3 c = mix(uCloudShade, uCloudLit, light);
      c += uGlow * pow(max(dot(d, uSun), 0.0), 14.0) * (0.55 + 0.9 * (1.0 - cover)) * uDisc;
      return vec4(c, cover * 0.94);
    }
    vec3 starLayer(vec3 d, float scale, float density) {
      vec3 p = d * scale;
      ivec3 ip = ivec3(floor(p));
      float h = skyHash(ip);
      if (h > density) return vec3(0.0);
      float h2 = skyHash(ip + 71), h3 = skyHash(ip + 139);
      vec3 c = fract(p) - 0.5 - (vec3(h2, h3, h / density) - 0.5) * 0.6;
      float px = scale * 0.00075;
      float m = smoothstep(px * 1.6, px * 0.2, length(c));
      float tw = 0.72 + 0.28 * sin(uTime * (0.6 + h2 * 2.4) + h3 * 40.0);
      return mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.92, 0.8), h3) * m * tw * (0.25 + 1.6 * h2 * h2 * h2);
    }
    vec3 skyColor(vec3 d) {
      vec3 c = skyBase(d);
      float up = max(d.y, 0.0);
      if (uStars > 0.01) {
        float clear = smoothstep(0.0, 0.1, up) * uStars;
        float milky = skyFbm(vec2(d.x * 0.6 + d.y * 0.9, d.y * 0.5 - d.x * 0.7));
        float lane = exp(-pow((d.y - 0.30 - d.x * 0.28) * 5.0, 2.0));
        c += clear * lane * smoothstep(0.30, 0.95, milky) * vec3(0.010, 0.017, 0.032);
        c += clear * (starLayer(d, 150.0, 0.045 + 0.05 * lane) + 0.6 * starLayer(d.zxy, 230.0, 0.05 + 0.10 * lane));
      }
      vec4 cl = skyClouds(d);
      if (uMoonOn > 0.01) {
        float m = dot(d, uMoon);
        float r = acos(clamp(m, -1.0, 1.0)) / 0.0130;
        if (r < 1.25) {
          vec3 t = normalize(cross(vec3(0.0, 1.0, 0.0), uMoon));
          vec3 b = cross(uMoon, t);
          vec2 q = vec2(dot(d, t), dot(d, b)) / 0.0130;
          float mar = skyFbm(q * 0.11 + 0.2);
          float limb = sqrt(max(0.0, 1.0 - dot(q, q)));
          float lit = smoothstep(-0.25, 0.55, limb * 0.75 + q.x * 0.62);
          vec3 face = vec3(1.0, 0.97, 0.90) * (0.62 + 0.75 * smoothstep(0.35, 0.62, mar)) * lit;
          c = mix(c, face * 1.5, smoothstep(1.0, 0.955, r) * uMoonOn);
        }
        c += uMoonOn * vec3(0.42, 0.62, 0.95) * (0.10 * exp(-r * 0.42) + 0.035 * exp(-r * 0.09));
      }
      if (uDisc > 0.01) {
        float s = dot(d, uSun);
        float disc = smoothstep(0.99984, 0.99991, s);
        c += uDisc * disc * vec3(16.0, 9.0, 3.6) * smoothstep(-0.004, 0.01, d.y);
      }
      c = mix(c, cl.rgb, cl.a);
      return c;
    }
  `;

  TW.SKY_GLSL = SKY_GLSL;

  TW.createSky = function (THREE, kit) {
    const U = {
      uNoise: kit.shared.uNoise,
      uTime: kit.shared.uTime,
      uTop: { value: new THREE.Color() },
      uMid: { value: new THREE.Color() },
      uHor: { value: new THREE.Color() },
      uGlow: { value: new THREE.Color() },
      uCloudLit: { value: new THREE.Color() },
      uCloudShade: { value: new THREE.Color() },
      uHaze: { value: new THREE.Color() },
      uWater: { value: new THREE.Color() },
      uSunCol: { value: new THREE.Color() },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uMoon: { value: new THREE.Vector3(0, 1, 0) },
      uDisc: { value: 0 },
      uStars: { value: 0 },
      uMoonOn: { value: 0 },
      uCloud: { value: 0.6 },
      uDuskness: { value: 0 },
      uLit: { value: 0 },
      uNight: { value: 0 },
      uPlain: { value: 0 },
      uEnv: { value: 1 },
      uKey: { value: new THREE.Vector3(0, 1, 0) }, // whichever lights the scene: sun or moon
    };
    const state = { phase: 0, led: 1, env: 1, bloom: 0.4, knee: 1, light: 1 };

    const keys = KEYS.map((k) => {
      const o = { ...k };
      for (const c of ["top", "mid", "hor", "cloudLit", "cloudShade", "haze", "water"])
        o[c] = new THREE.Color(k[c]);
      o.glow = new THREE.Color(k.glow[0]).multiplyScalar(k.glow[1]);
      o.sunCol = new THREE.Color(k.sun[0]).multiplyScalar(k.sun[1]);
      return o;
    });
    const dir = (az, el, out) => {
      const a = (az * Math.PI) / 180,
        e = (el * Math.PI) / 180;
      return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    };
    const tint = (u, a, b, k, name) => u.value.copy(a[name]).lerp(b[name], k);

    let shift = 0; // turns sun and moon into view on narrow screens
    function setPhase(p) {
      p = TW.clamp(p, 0, 2);
      let i = 0;
      while (i < keys.length - 2 && p > keys[i + 1].p) i++;
      const a = keys[i],
        b = keys[i + 1],
        k = TW.clamp((p - a.p) / (b.p - a.p), 0, 1),
        num = (n) => TW.lerp(a[n], b[n], k);
      tint(U.uTop, a, b, k, "top");
      tint(U.uMid, a, b, k, "mid");
      tint(U.uHor, a, b, k, "hor");
      tint(U.uGlow, a, b, k, "glow");
      tint(U.uCloudLit, a, b, k, "cloudLit");
      tint(U.uCloudShade, a, b, k, "cloudShade");
      tint(U.uHaze, a, b, k, "haze");
      tint(U.uWater, a, b, k, "water");
      tint(U.uSunCol, a, b, k, "sunCol");
      dir(num("az") + shift * (p > 0.3 ? 1 : 0), num("el"), U.uSun.value);
      dir(35.6 + shift, TW.lerp(3, 14.4, TW.smooth(1.2, 2, p)), U.uMoon.value);
      U.uDisc.value = num("disc");
      U.uStars.value = num("stars");
      U.uMoonOn.value = num("moon");
      U.uCloud.value = num("cloud");
      U.uLit.value = num("lit");
      U.uDuskness.value = TW.smooth(0.45, 1, p);
      U.uNight.value = TW.smooth(1, 1.7, p);
      U.uKey.value.copy(U.uSun.value).lerp(U.uMoon.value, U.uNight.value).normalize();
      if (U.uKey.value.y < 0.05) U.uKey.value.setY(0.05).normalize();
      state.phase = p;
      state.led = num("led");
      state.env = U.uEnv.value = num("env");
      state.bloom = num("bloom");
      state.knee = num("knee");
    }
    setPhase(0);

    // Full-screen sky, drawn at the far plane behind everything else.
    const VERT = /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
        vDir = transpose(mat3(viewMatrix)) * (v.xyz / v.w);
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }`;
    const tri = new THREE.BufferGeometry();
    tri.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    );
    const material = new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        ${SKY_GLSL}
        uniform vec3 uHaze;
        uniform float uPlain;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 c = skyColor(d);
          // "None" backdrop: a studio sweep instead of a sky
          if (uPlain > 0.0) {
            float h = clamp(d.y * 2.2, 0.0, 1.0);
            vec3 studio = mix(mix(uHor, uHaze, 0.45), mix(uMid, uTop, 0.35), h * h * (3.0 - 2.0 * h));
            float s = max(dot(d, normalize(vec3(uSun.x, 0.22, uSun.z))), 0.0);
            studio += uGlow * 0.12 * pow(s, 5.0);
            c = mix(c, studio, uPlain);
          }
          gl_FragColor = vec4(c, 1.0);
        }`,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
    });
    const mesh = new THREE.Mesh(tri, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1000;

    // What metal and glass reflect: the same sky above, water colour below.
    const envMaterial = new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        ${SKY_GLSL}
        uniform vec3 uWater, uHaze, uSunCol;
        uniform float uEnv;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 up = skyBase(vec3(d.x, abs(d.y), d.z));
          vec4 cl = skyClouds(vec3(d.x, abs(d.y), d.z));
          up = mix(up, cl.rgb, cl.a * 0.8);
          // broad soft light around the sun: the disc itself is a DirectionalLight
          up += uSunCol * 0.55 * pow(max(dot(d, uSun), 0.0), 24.0);
          vec3 low = mix(up * 0.62, uWater, 0.42);
          gl_FragColor = vec4(mix(low, up, smoothstep(-0.04, 0.02, d.y)) * uEnv, 1.0);
        }`,
      side: THREE.DoubleSide,
      depthWrite: false,
      depthTest: false,
    });
    const envScene = new THREE.Scene();
    const envMesh = new THREE.Mesh(tri, envMaterial);
    envMesh.frustumCulled = false;
    envScene.add(envMesh);

    return {
      U,
      state,
      setPhase,
      setShift(deg) {
        shift = deg;
        setPhase(state.phase);
      },
      mesh,
      envScene,
      tri,
      VERT,
      dir,
      KEYS: keys,
    };
  };
})();
