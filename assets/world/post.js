/* From the HDR frame to the screen: backdrop defocus, bloom, tone curve and the
   thermal camera. The frame's alpha channel holds temperature (0..1 = -20..120
   degC), so the infrared lens needs no second rendering of the scene. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

  TW.IRON_GLSL = /* glsl */ `
    // "Iron" palette, the usual false colours of a thermal camera
    vec3 iron(float t) {
      const vec3 k[9] = vec3[9](
        vec3(0.012, 0.008, 0.055), vec3(0.090, 0.030, 0.290), vec3(0.270, 0.025, 0.500),
        vec3(0.520, 0.040, 0.560), vec3(0.760, 0.130, 0.420), vec3(0.920, 0.330, 0.150),
        vec3(0.985, 0.590, 0.050), vec3(1.000, 0.840, 0.250), vec3(1.000, 0.985, 0.880));
      float x = clamp(t, 0.0, 0.9999) * 8.0;
      int i = int(x);
      return mix(k[i], k[i + 1], fract(x));
    }`;

  TW.createPost = function (THREE, kit, sky, renderer) {
    const camera = new THREE.Camera(),
      scene = new THREE.Scene(),
      quad = new THREE.Mesh(sky.tri);
    quad.frustumCulled = false;
    scene.add(quad);
    function pass(material, target) {
      quad.material = material;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    }
    const VERT = `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
    const make = (uniforms, fragmentShader, extra) =>
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERT,
        fragmentShader,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
        ...extra,
      });
    const rt = (opts = {}) =>
      new THREE.WebGLRenderTarget(4, 4, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        ...opts,
      });

    const back = rt({ depthBuffer: true }); // sky, scenery, water
    const main = rt({ depthBuffer: true }); // + wheel and exhibits
    const soft = [rt(), rt()];
    const LEVELS = 6;
    const down = Array.from({ length: LEVELS }, () => rt()),
      up = Array.from({ length: LEVELS - 1 }, () => rt());

    // ---- defocus: a disc-shaped gather, so lamps open up into bokeh discs ----
    const blurMat = make(
      {
        tMap: { value: null },
        uTexel: { value: new THREE.Vector2() },
        uRadius: { value: 0 }, // px at half resolution
        uRay: { value: new THREE.Vector4() }, // horizon v, tan per v, camera height, focus
        uSpin: { value: 0 },
      },
      /* glsl */ `
        uniform sampler2D tMap;
        uniform vec2 uTexel;
        uniform float uRadius, uSpin;
        uniform vec4 uRay;
        varying vec2 vUv;
        // Circle of confusion from the view ray: everything at or above the
        // horizon is far away, the water sharpens towards the viewer.
        float coc(float v) {
          float drop = (uRay.x - v) * uRay.y;
          float dist = drop > 0.0005 ? uRay.z / drop : 1e5;
          return clamp(1.0 - uRay.w / dist, 0.0, 1.0);
        }
        void main() {
          float r = uRadius * coc(vUv.y);
          vec4 sum = vec4(0.0);
          float total = 0.0;
          float a = uSpin;
          for (int i = 0; i < 56; i++) {
            float k = sqrt((float(i) + 0.5) / 56.0);
            a += 2.39996323;
            vec2 q = vUv + vec2(cos(a), sin(a)) * k * r * uTexel;
            float reach = uRadius * coc(q.y);
            vec4 t = texture2D(tMap, q);
            float l = dot(t.rgb, vec3(0.3, 0.5, 0.2));
            // bright points keep their disc instead of dissolving
            float w = (1.0 + min(l, 6.0) * 1.6 + 0.35 * k) * smoothstep(-1.0, 1.0, reach - k * r + 1.0);
            sum += vec4(min(t.rgb, vec3(14.0)), t.a) * w;
            total += w;
          }
          gl_FragColor = sum / max(total, 1e-3);
        }`,
    );
    // second, small pass closes the gaps between samples
    const fillMat = make(
      { tMap: { value: null }, uTexel: { value: new THREE.Vector2() } },
      /* glsl */ `
        uniform sampler2D tMap;
        uniform vec2 uTexel;
        varying vec2 vUv;
        void main() {
          vec4 s = texture2D(tMap, vUv) * 2.0;
          s += texture2D(tMap, vUv + uTexel * vec2(1.3, 0.5));
          s += texture2D(tMap, vUv + uTexel * vec2(-0.5, 1.3));
          s += texture2D(tMap, vUv + uTexel * vec2(-1.3, -0.5));
          s += texture2D(tMap, vUv + uTexel * vec2(0.5, -1.3));
          gl_FragColor = s / 6.0;
        }`,
    );

    // The finished backdrop, drawn first into the main frame.
    const plateMat = make(
      {
        tSharp: { value: back.texture },
        tSoft: { value: soft[1].texture },
        uMix: { value: 0 },
        uRes: { value: new THREE.Vector2(1, 1) },
        uLamps: { value: 0 }, // the Delta picture keeps its lamps sharp
        uExposure: { value: 1 },
      },
      /* glsl */ `
        ${TW.PHOTO_GLSL}
        uniform sampler2D tSharp, tSoft;
        uniform float uMix, uLamps, uExposure;
        uniform vec2 uRes;
        varying vec2 vUv;
        vec3 toned(vec3 c) {
          float x = min(c.r, min(c.g, c.b));
          c -= x < 0.08 ? x - 6.25 * x * x : 0.04;
          float p = max(c.r, max(c.g, c.b));
          if (p < 0.76) return c;
          float q = 1.0 - 0.0576 / (p - 0.52);
          return mix(c * (q / p), vec3(q), 1.0 - 1.0 / (0.15 * (p - q) + 1.0));
        }
        void main() {
          vec4 c = texture2D(tSharp, vUv);
          if (uMix > 0.0) c = mix(c, texture2D(tSoft, vUv), uMix);
          if (uLamps > 0.0) {
            vec3 l = lamps(texel(pictureAt(gl_FragCoord.xy, uRes))) * uLamps;
            if (max(l.r, max(l.g, l.b)) > 0.012)
              c.rgb = untone(toLinear(1.0 - (1.0 - toSrgb(toned(c.rgb * uExposure))) * (1.0 - l))) / uExposure;
          }
          gl_FragColor = c;
        }`,
    );
    const plate = new THREE.Mesh(sky.tri, plateMat);
    plate.frustumCulled = false;
    plate.renderOrder = -1000;

    // ---- bloom ----
    const downMat = make(
      {
        tMap: { value: null },
        uTexel: { value: new THREE.Vector2() },
        uFirst: { value: 0 },
        uKnee: { value: 1 },
      },
      /* glsl */ `
        uniform sampler2D tMap;
        uniform vec2 uTexel;
        uniform float uFirst, uKnee;
        varying vec2 vUv;
        vec3 tap(vec2 o) { return texture2D(tMap, vUv + o * uTexel).rgb; }
        float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
        vec3 bright(vec3 c) {
          c = min(c, vec3(24.0));
          float l = max(c.r, max(c.g, c.b));
          return c * smoothstep(uKnee * 0.72, uKnee * 1.7, l);
        }
        void main() {
          vec3 a = tap(vec2(-2, 2)), b = tap(vec2(0, 2)), c = tap(vec2(2, 2));
          vec3 d = tap(vec2(-2, 0)), e = tap(vec2(0, 0)), f = tap(vec2(2, 0));
          vec3 g = tap(vec2(-2, -2)), h = tap(vec2(0, -2)), i = tap(vec2(2, -2));
          vec3 j = tap(vec2(-1, 1)), k = tap(vec2(1, 1)), l = tap(vec2(-1, -1)), m = tap(vec2(1, -1));
          vec3 g0 = (j + k + l + m) * 0.25, g1 = (a + b + d + e) * 0.25, g2 = (b + c + e + f) * 0.25,
               g3 = (d + e + g + h) * 0.25, g4 = (e + f + h + i) * 0.25;
          vec3 r;
          if (uFirst > 0.5) {
            // weigh by 1 / (1 + luminance): single hot pixels must not flicker
            g0 = bright(g0); g1 = bright(g1); g2 = bright(g2); g3 = bright(g3); g4 = bright(g4);
            float w0 = 0.5 / (1.0 + lum(g0)), w1 = 0.125 / (1.0 + lum(g1)), w2 = 0.125 / (1.0 + lum(g2)),
                  w3 = 0.125 / (1.0 + lum(g3)), w4 = 0.125 / (1.0 + lum(g4));
            r = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
          } else r = g0 * 0.5 + (g1 + g2 + g3 + g4) * 0.125;
          gl_FragColor = vec4(max(r, vec3(0.0)), 1.0);
        }`,
    );
    const upMat = make(
      {
        tMap: { value: null },
        tAdd: { value: null },
        uTexel: { value: new THREE.Vector2() },
        uSpread: { value: 0.72 },
      },
      /* glsl */ `
        uniform sampler2D tMap, tAdd;
        uniform vec2 uTexel;
        uniform float uSpread;
        varying vec2 vUv;
        void main() {
          vec3 s = texture2D(tMap, vUv).rgb * 4.0;
          s += (texture2D(tMap, vUv + uTexel * vec2(1, 0)).rgb + texture2D(tMap, vUv - uTexel * vec2(1, 0)).rgb
              + texture2D(tMap, vUv + uTexel * vec2(0, 1)).rgb + texture2D(tMap, vUv - uTexel * vec2(0, 1)).rgb) * 2.0;
          s += texture2D(tMap, vUv + uTexel).rgb + texture2D(tMap, vUv - uTexel).rgb
             + texture2D(tMap, vUv + uTexel * vec2(1, -1)).rgb + texture2D(tMap, vUv + uTexel * vec2(-1, 1)).rgb;
          gl_FragColor = vec4(texture2D(tAdd, vUv).rgb + s / 16.0 * uSpread, 1.0);
        }`,
    );

    // ---- final picture ----
    const final = {
      tMain: { value: main.texture },
      tBloom: { value: up[0].texture },
      uNoise: kit.shared.uNoise,
      uTime: kit.shared.uTime,
      uRes: { value: new THREE.Vector2(1, 1) },
      uBloom: { value: 0.4 },
      uExposure: { value: 1 },
      uFade: { value: 1 },
      uFadeCol: { value: new THREE.Color(0x061321) },
      uVignette: { value: 0.2 },
      uLens: { value: new THREE.Vector4(0, 0, 100, 0) }, // centre px, radius px, strength
      uFull: { value: new THREE.Vector3(0, 0, 0) }, // centre px, radius px of the full-screen view
      uShimmer: { value: new THREE.Vector4(0, 0, 1, 0) }, // plume base px, size px, strength
      uSpan: { value: new THREE.Vector2(0.04, 0.9) },
    };
    const finalMat = make(
      final,
      /* glsl */ `
        uniform sampler2D tMain, tBloom, uNoise;
        uniform vec2 uRes, uSpan;
        uniform vec3 uFull, uFadeCol;
        uniform vec4 uLens, uShimmer;
        uniform float uBloom, uExposure, uFade, uVignette, uTime;
        varying vec2 vUv;
        ${TW.IRON_GLSL}
        // Neutral tone curve: colours stay as designed up to 0.76, only
        // highlights roll off, so product and brand colours remain true.
        vec3 tone(vec3 c) {
          float x = min(c.r, min(c.g, c.b));
          float o = x < 0.08 ? x - 6.25 * x * x : 0.04;
          c -= o;
          float p = max(c.r, max(c.g, c.b));
          if (p < 0.76) return c;
          float d = 0.24, q = 1.0 - d * d / (p + d - 0.76);
          c *= q / p;
          float g = 1.0 - 1.0 / (0.15 * (p - q) + 1.0);
          return mix(c, vec3(q), g);
        }
        vec3 encode(vec3 c) {
          c = clamp(c, 0.0, 1.0);
          return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
        }
        float glance(vec3 c) { return log2(1.0 + dot(c, vec3(0.3, 0.55, 0.15)) * 4.0); }
        void main() {
          vec2 px = gl_FragCoord.xy, uv = vUv;

          // hot air above the powered exhibit bends the light behind it
          if (uShimmer.w > 0.0) {
            vec2 q = (px - uShimmer.xy) / uShimmer.z;
            float plume = exp(-q.x * q.x * 7.0 / (0.35 + max(q.y, 0.0))) * smoothstep(-0.12, 0.18, q.y) * smoothstep(1.35, 0.35, q.y);
            vec2 n = texture2D(uNoise, vec2(q.x * 0.30, q.y * 0.17 - uTime * 0.115)).rg
                   + texture2D(uNoise, vec2(q.x * 0.73 + 0.4, q.y * 0.41 - uTime * 0.21)).gr - 1.0;
            uv += n * plume * uShimmer.w * vec2(3.4, 2.0) / uRes;
          }

          // thermal camera: a round lens at the pointer, or the full view
          float lens = 0.0, rim = 0.0;
          vec2 dl = px - uLens.xy;
          float r = length(dl) / max(uLens.z, 1.0);
          if (uLens.w > 0.001 && r < 1.06) {
            lens = smoothstep(1.0, 1.0 - 1.6 / uLens.z, r);
            rim = smoothstep(1.0 - 5.0 / uLens.z, 1.0 - 2.5 / uLens.z, r) * lens;
            uv -= dl / uRes * 0.16 * pow(min(r, 1.0), 7.0) * lens; // glass edge
          }
          float df = length(px - uFull.xy);
          float full = uFull.z > 0.0 ? smoothstep(uFull.z, uFull.z - 3.0, df) : 0.0;
          float front = uFull.z > 0.0 ? exp(-abs(df - uFull.z) / 26.0) : 0.0;
          float ir = max(lens * uLens.w, full);

          vec4 m = texture2D(tMain, uv);
          vec3 c = m.rgb + texture2D(tBloom, uv).rgb * uBloom;
          c = tone(max(c, vec3(0.0)) * uExposure);
          float v = length((vUv - 0.5) * vec2(1.0, 0.86));
          c *= 1.0 - uVignette * smoothstep(0.32, 0.86, v);
          vec3 shown = encode(c);

          if (ir > 0.0) {
            // blend in the visible picture's edges, as thermal cameras do to
            // keep parts recognisable
            vec2 e = 1.25 / uRes;
            float here = glance(m.rgb);
            float edge = here - 0.25 * (glance(texture2D(tMain, uv + vec2(e.x, 0.0)).rgb) + glance(texture2D(tMain, uv - vec2(e.x, 0.0)).rgb)
                                      + glance(texture2D(tMain, uv + vec2(0.0, e.y)).rgb) + glance(texture2D(tMain, uv - vec2(0.0, e.y)).rgb));
            float t = (m.a - uSpan.x) / (uSpan.y - uSpan.x);
            float grain = texture2D(uNoise, floor(px * 0.5) / 128.0 + fract(uTime * vec2(7.13, 3.71))).b - 0.5;
            t += clamp(edge, -0.4, 0.4) * 0.20 + (here - 1.2) * 0.018 + grain * 0.014;
            vec3 hot = iron(t);
            shown = mix(shown, hot, ir);
            shown = mix(shown, vec3(1.0), rim * uLens.w * (1.0 - full) * 0.9);
          }
          shown = mix(shown, vec3(1.0, 0.72, 0.35), front * step(0.0, uFull.z) * 0.55 * smoothstep(0.0, 60.0, uFull.z));

          // fine grain also hides banding in the sky
          float g = texture2D(uNoise, px / 256.0 + fract(uTime * vec2(3.17, 5.23))).b - 0.5;
          shown += g * (2.2 / 255.0);
          gl_FragColor = vec4(mix(uFadeCol, shown, uFade), 1.0);
        }`,
    );

    let width = 1,
      height = 1;
    function resize(w, h, samples) {
      width = w;
      height = h;
      for (const t of [back, main]) {
        if (t.samples !== samples) {
          t.dispose();
          t.samples = samples;
        }
        t.setSize(w, h);
      }
      const hw = Math.max(1, w >> 1),
        hh = Math.max(1, h >> 1);
      soft.forEach((t) => t.setSize(hw, hh));
      for (let i = 0; i < LEVELS; i++) {
        const a = Math.max(2, w >> (i + 1)),
          b = Math.max(2, h >> (i + 1));
        down[i].setSize(a, b);
        if (up[i]) up[i].setSize(a, b);
      }
      final.uRes.value.set(w, h);
      plateMat.uniforms.uRes.value.set(w, h);
    }

    function defocus(radiusPx, ray) {
      // radius in full-resolution pixels; 0 leaves the backdrop untouched
      if (radiusPx < 0.6) {
        plateMat.uniforms.uMix.value = 0;
        return;
      }
      blurMat.uniforms.tMap.value = back.texture;
      blurMat.uniforms.uTexel.value.set(1 / soft[0].width, 1 / soft[0].height);
      blurMat.uniforms.uRadius.value = radiusPx / 2;
      blurMat.uniforms.uRay.value.copy(ray);
      pass(blurMat, soft[0]);
      fillMat.uniforms.tMap.value = soft[0].texture;
      fillMat.uniforms.uTexel.value.set(
        TW.clamp(radiusPx / 12, 1, 3) / soft[0].width,
        TW.clamp(radiusPx / 12, 1, 3) / soft[0].height,
      );
      pass(fillMat, soft[1]);
      plateMat.uniforms.uMix.value = TW.smooth(0.6, 5, radiusPx);
    }

    function bloom(knee) {
      let src = main;
      for (let i = 0; i < LEVELS; i++) {
        downMat.uniforms.tMap.value = src.texture;
        downMat.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
        downMat.uniforms.uFirst.value = i === 0 ? 1 : 0;
        downMat.uniforms.uKnee.value = knee;
        pass(downMat, down[i]);
        src = down[i];
      }
      for (let i = LEVELS - 2; i >= 0; i--) {
        const low = i === LEVELS - 2 ? down[LEVELS - 1] : up[i + 1];
        upMat.uniforms.tMap.value = low.texture;
        upMat.uniforms.tAdd.value = down[i].texture;
        upMat.uniforms.uTexel.value.set(1 / low.width, 1 / low.height);
        pass(upMat, up[i]);
      }
    }

    function present(target = null) {
      pass(finalMat, target);
    }

    // ---- spot meter: read one temperature back without stalling the GPU ----
    const spotRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    const spotMat = make(
      { tMain: { value: main.texture }, uAt: { value: new THREE.Vector2() }, uPx: { value: new THREE.Vector2() } },
      /* glsl */ `
        uniform sampler2D tMain;
        uniform vec2 uAt, uPx;
        void main() {
          float t = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
            t += texture2D(tMain, uAt + vec2(x, y) * uPx * 1.5).a;
          t = clamp(t / 9.0, 0.0, 1.0) * 255.0;
          gl_FragColor = vec4(floor(t) / 255.0, fract(t), 0.0, 1.0);
        }`,
    );
    const gl = renderer.getContext();
    let pbo = null,
      fence = null;
    const bytes = new Uint8Array(4);
    let spotValue = null;
    function spot(x, y) {
      if (fence) {
        const s = gl.clientWaitSync(fence, 0, 0);
        if (s === gl.TIMEOUT_EXPIRED) return spotValue;
        gl.deleteSync(fence);
        fence = null;
        if (s !== gl.WAIT_FAILED) {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          spotValue = ((bytes[0] + bytes[1] / 255) / 255) * TW.T_SPAN + TW.T_MIN;
        }
      }
      spotMat.uniforms.uAt.value.set(x / width, y / height);
      spotMat.uniforms.uPx.value.set(1 / width, 1 / height);
      pass(spotMat, spotRT);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, (pbo ||= gl.createBuffer()));
      gl.bufferData(gl.PIXEL_PACK_BUFFER, 4, gl.STREAM_READ); // fresh memory: Chrome then reads it without waiting
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      return spotValue;
    }
    // nobody is looking: the next reading must not start with an old value
    function forgetSpot() {
      if (fence) gl.deleteSync(fence);
      fence = spotValue = null;
      return null;
    }

    // every pass once, for compiling ahead of time
    const line = (...materials) => {
      const s = new THREE.Scene();
      for (const m of materials) s.add(new THREE.Mesh(sky.tri, m));
      return s;
    };
    return {
      back, main, plate, plateMat, final, finalMat, resize, defocus, bloom, present, spot, forgetSpot, pass,
      chain: line(blurMat, fillMat, downMat, upMat, spotMat),
      screen: line(finalMat),
    };
  };
})();
