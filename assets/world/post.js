/* From the HDR frame to the screen: backdrop defocus, bloom, tone curve.

   The frame is usually larger than the screen: several rendered pixels make one
   visible pixel, which is what keeps cables, fins and lettering free of steps. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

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
        uLamps: { value: 0 }, // the Delta picture keeps its lamps sharp
        uExposure: { value: 1 },
      },
      /* glsl */ `
        ${TW.PHOTO_GLSL}
        uniform sampler2D tSharp, tSoft;
        uniform float uMix, uLamps, uExposure;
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
            vec3 l = lamps(texel(pictureAt(vUv))) * uLamps;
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
      uRes: { value: new THREE.Vector2(1, 1) }, // rendered pixels
      uScale: { value: 1 }, // rendered pixels per pixel on the screen
      uBloom: { value: 0.4 },
      uExposure: { value: 1 },
      uFade: { value: 1 },
      uFadeCol: { value: new THREE.Color(0x061321) },
      uVignette: { value: 0.2 },
      uShimmer: { value: new THREE.Vector4(0, 0, 1, 0) }, // plume base px, size px, strength px
    };
    const finalMat = make(
      final,
      /* glsl */ `
        uniform sampler2D tMain, tBloom, uNoise;
        uniform vec2 uRes;
        uniform vec3 uFadeCol;
        uniform vec4 uShimmer;
        uniform float uScale, uBloom, uExposure, uFade, uVignette, uTime;
        varying vec2 vUv;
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
        vec4 cubic(float f) { // Catmull-Rom
          float f2 = f * f, f3 = f2 * f;
          return vec4(-0.5 * f3 + f2 - 0.5 * f, 1.5 * f3 - 2.5 * f2 + 1.0, -1.5 * f3 + 2.0 * f2 + 0.5 * f, 0.5 * f3 - 0.5 * f2);
        }
        // One pixel of the screen from its rendered neighbours. They are weighed by
        // 1 / (1 + brightness): a lamp or the sky must not swallow a thin dark edge.
        vec3 picture(vec2 uv) {
          if (abs(uScale - 1.0) < 0.02) return texture2D(tMain, uv).rgb;
          vec2 p = uv * uRes - 0.5, f = fract(p);
          ivec2 at = ivec2(floor(p)), last = ivec2(uRes) - 1;
          bool more = uScale > 1.0;
          vec4 cx = cubic(f.x), cy = cubic(f.y);
          float fall = 3.4 / (uScale * uScale); // sigma = 0.38 pixels of the screen
          vec3 sum = vec3(0.0), low = vec3(1e4), high = vec3(0.0);
          float total = 0.0;
          for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
            vec3 c = max(texelFetch(tMain, clamp(at + ivec2(x - 1, y - 1), ivec2(0), last), 0).rgb, vec3(0.0));
            vec2 d = vec2(x - 1, y - 1) - f;
            float w = (more ? exp(-dot(d, d) * fall) : cx[x] * cy[y]) / (1.0 + max(c.r, max(c.g, c.b)) * uExposure);
            sum += c * w;
            total += w;
            if (x > 0 && x < 3 && y > 0 && y < 3) {
              low = min(low, c);
              high = max(high, c);
            }
          }
          sum /= max(total, 1e-4);
          return more ? sum : clamp(sum, low, high);
        }
        void main() {
          vec2 uv = vUv;
          // hot air above the powered exhibit bends the light behind it
          if (uShimmer.w > 0.0) {
            vec2 q = (vUv * uRes - uShimmer.xy) / uShimmer.z;
            float plume = exp(-q.x * q.x * 7.0 / (0.35 + max(q.y, 0.0))) * smoothstep(-0.12, 0.18, q.y) * smoothstep(1.35, 0.35, q.y);
            vec2 n = texture2D(uNoise, vec2(q.x * 0.30, q.y * 0.17 - uTime * 0.115)).rg
                   + texture2D(uNoise, vec2(q.x * 0.73 + 0.4, q.y * 0.41 - uTime * 0.21)).gr - 1.0;
            uv += n * plume * uShimmer.w * vec2(3.4, 2.0) / uRes;
          }
          vec3 c = picture(uv) + texture2D(tBloom, uv).rgb * uBloom;
          c = tone(max(c, vec3(0.0)) * uExposure);
          float v = length((vUv - 0.5) * vec2(1.0, 0.86));
          c *= 1.0 - uVignette * smoothstep(0.32, 0.86, v);
          vec3 shown = mix(uFadeCol, encode(c), uFade);
          // half a step of an 8-bit screen, against bands in the sky; too little to see
          shown += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
          gl_FragColor = vec4(shown, 1.0);
        }`,
    );

    // w x h: rendered picture; sw x sh: pixels of the screen; bw x bh: the
    // backdrop when it is drawn on its own
    function resize(w, h, samples, sw, sh, bw, bh) {
      for (const [t, a, b] of [[back, bw, bh], [main, w, h]]) {
        if (t.samples !== samples) {
          t.dispose();
          t.samples = samples;
        }
        t.setSize(a, b);
      }
      soft.forEach((t) => t.setSize(Math.max(1, bw >> 1), Math.max(1, bh >> 1)));
      // glow is measured on the screen: it must not shrink in a larger picture
      for (let i = 0; i < LEVELS; i++) {
        const a = Math.max(2, sw >> (i + 1)),
          b = Math.max(2, sh >> (i + 1));
        down[i].setSize(a, b);
        if (up[i]) up[i].setSize(a, b);
      }
      final.uRes.value.set(w, h);
      final.uScale.value = w / sw;
    }

    function defocus(radiusPx, ray) {
      // radius in pixels of `back`; 0 leaves the backdrop untouched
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
        downMat.uniforms.uTexel.value.set(0.5 / down[i].width, 0.5 / down[i].height);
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

    // every pass once, for compiling ahead of time
    const line = (...materials) => {
      const s = new THREE.Scene();
      for (const m of materials) s.add(new THREE.Mesh(sky.tri, m));
      return s;
    };
    return {
      back, main, plate, plateMat, final, finalMat, resize, defocus, bloom, present, pass,
      chain: line(blurMat, fillMat, downMat, upMat),
      screen: line(finalMat),
    };
  };
})();
