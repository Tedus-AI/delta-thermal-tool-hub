/* Liquid glass for the controls at the top right.

   The panes are part of the picture: thick, clear glass with a rounded rim that
   bends what is behind it, splits the colours a little and catches the light.
   hub3d.js says where the controls are; their lettering stays ordinary text on
   top. The body lightens or darkens just enough to keep that text readable,
   whatever drifts by behind it. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});
  const PANES = 3,
    DROPS = 3,
    MARGIN = 30; // css px around the panes, for their shadow

  TW.createGlass = function (THREE, post, sky, renderer) {
    const V4 = THREE.Vector4;
    // the finished picture around the panes, with softer copies of itself
    const copy = new THREE.WebGLRenderTarget(4, 4, {
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
    });
    const hidden = () => new V4(0, 0, -1, -1);
    const U = {
      tPic: { value: copy.texture },
      uArea: { value: new V4(0, 0, 1, 1) }, // css px: left, top, width, height
      uPx: { value: 1 }, // pixels per css px
      uPane: { value: Array.from({ length: PANES }, hidden) }, // centre, half size
      uDrop: { value: Array.from({ length: DROPS }, hidden) },
      uJoin: { value: 0 }, // css px over which neighbouring panes flow together
      uShow: { value: 1 },
      uDark: { value: 0 }, // 1 = light lettering
    };
    const material = new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tPic;
        uniform vec4 uArea, uPane[${PANES}], uDrop[${DROPS}];
        uniform float uPx, uJoin, uShow, uDark;
        varying vec2 vUv;
        const vec2 LIGHT = vec2(-0.514, -0.857); // from the upper left
        float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
        vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
        vec3 toScreen(vec3 c) { return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)); }
        float pill(vec2 p, vec4 b) {
          float r = min(b.z, b.w);
          vec2 q = abs(p - b.xy) - b.zw + r;
          return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
        }
        float join(float a, float b) {
          if (uJoin < 0.5) return min(a, b);
          float h = max(uJoin - abs(a - b), 0.0) / uJoin;
          return min(a, b) - h * h * uJoin * 0.25;
        }
        float panes(vec2 p) {
          float d = 1e4;
          for (int i = 0; i < ${PANES}; i++) if (uPane[i].z > 0.0) d = join(d, pill(p, uPane[i]));
          return d;
        }
        float drops(vec2 p) {
          float d = 1e4;
          for (int i = 0; i < ${DROPS}; i++) if (uDrop[i].z > 0.0) d = min(d, pill(p, uDrop[i]));
          return d;
        }
        vec3 pic(vec2 p, float level) {
          vec2 uv = (p - uArea.xy) / uArea.zw;
          return textureLod(tPic, vec2(uv.x, 1.0 - uv.y), level).rgb;
        }
        // blurred by about "size" css px, in linear light
        vec3 soft(vec2 p, float size) {
          float level = max(log2(size * uPx), 0.0);
          vec3 c = toLinear(pic(p, level)) * 2.0;
          for (int i = 0; i < 8; i++) {
            float a = 0.7853982 * float(i) + 0.39;
            c += toLinear(pic(p + vec2(cos(a), sin(a)) * size * (i % 2 == 0 ? 1.0 : 1.7), level));
          }
          return c * 0.1;
        }
        // The rim is a quarter of a squircle. How far does it push the picture?
        // g: outward, x: 0 at the edge, 1 where the glass becomes flat.
        vec3 bend(vec2 g, float x, float depth, out vec2 shift) {
          float k = 1.0 - x, k2 = k * k;
          float slope = min(k2 * k / pow(max(1.0 - k2 * k2, 1e-3), 0.75), 3.2);
          float high = pow(max(1.0 - k2 * k2, 0.0), 0.25);
          vec3 n = normalize(vec3(g * slope, 1.0)), t = refract(vec3(0.0, 0.0, -1.0), n, 0.66);
          shift = t.xy / -t.z * depth * (0.35 + high);
          return n;
        }
        vec3 through(vec2 p, vec2 shift, float size) {
          vec3 c = soft(p + shift, size);
          if (dot(shift, shift) < 0.2) return c;
          c.r = soft(p + shift * 0.90, size).r; // glass bends blue more than red
          c.b = soft(p + shift * 1.12, size).b;
          return c;
        }
        // light along the edge: strong towards the lamp, and once more where it leaves
        float gleam(float d, vec2 g, float width) {
          float side = dot(g, LIGHT);
          float line = smoothstep(-width, -width * 0.25, d) * smoothstep(0.55, -0.25, d);
          return line * (0.14 + (side > 0.0 ? 1.1 : 0.80) * pow(abs(side), 2.2));
        }
        void main() {
          vec2 p = uArea.xy + vec2(vUv.x, 1.0 - vUv.y) * uArea.zw;
          vec3 behind = pic(p, 0.0);
          float d = panes(p), one = 1.0 / uPx;
          float away = panes(p - vec2(0.0, 7.0));
          vec3 col = toLinear(behind);
          // shadow on whatever is behind, and a little light gathered below the pane
          float shade = exp(-pow(max(away + 5.0, 0.0) / 15.0, 1.5)) * mix(0.26, 0.42, uDark);
          col = mix(col, col * vec3(0.10, 0.20, 0.30), shade * uShow);
          if (d < one) {
            vec2 e = vec2(0.6, 0.0), g = vec2(panes(p + e) - panes(p - e), panes(p + e.yx) - panes(p - e.yx));
            g /= max(length(g), 1e-3);
            float x = clamp(-d / 14.0, 0.0, 1.0);
            vec2 shift;
            vec3 n = bend(g, x, 30.0, shift);
            vec3 glass = through(p, shift, mix(0.7, 2.4, x));
            float l = lum(glass);
            glass = max(mix(vec3(l), glass, mix(1.28, 0.9, uDark)), vec3(0.0));
            // clear glass, but never too dark or too bright for the lettering
            vec3 pale = mix(glass, vec3(0.93, 0.97, 1.0), 0.13 + 0.60 * smoothstep(0.55, 0.08, l));
            vec3 deep = mix(glass, vec3(0.010, 0.030, 0.055), 0.20) * min(1.0, 0.115 / max(l * 0.80, 1e-3));
            glass = mix(pale, deep, uDark);
            // the rim mirrors the sky above and the dark below
            float mirror = pow(1.0 - n.z, 2.2);
            vec3 sky = mix(vec3(1.0), vec3(0.42, 0.60, 0.80), uDark);
            glass = mix(glass, sky * (0.52 + 0.48 * dot(g, LIGHT)), mirror * 0.75);
            // light gathered on the far side of the rim, shade on the near one
            float side = dot(g, LIGHT);
            glass += mix(vec3(0.34), vec3(0.08, 0.14, 0.20), uDark) * pow(max(-side, 0.0), 2.0) * smoothstep(0.85, 0.15, x);
            glass *= 1.0 - (0.30 + 0.22 * side) * smoothstep(0.02, 0.14, x) * smoothstep(0.62, 0.14, x);
            // a soft window of light on the upper half
            glass += mix(vec3(0.10), vec3(0.030, 0.045, 0.060), uDark) * smoothstep(0.95, 0.30, x) * smoothstep(0.10, 0.34, x) * pow(max(side, 0.0), 2.0) * 1.6;

            // the chosen option: a drop of blue glass lying on the pane
            float b = drops(p), lift = drops(p - vec2(0.0, 2.5));
            glass *= 1.0 - 0.30 * exp(-pow(max(lift + 1.0, 0.0) / 5.0, 1.4)) * smoothstep(-one, one, b);
            if (b < one) {
              vec2 h = vec2(drops(p + e) - drops(p - e), drops(p + e.yx) - drops(p - e.yx));
              h /= max(length(h), 1e-3);
              float y = clamp(-b / 15.0, 0.0, 1.0);
              vec2 push;
              vec3 m = bend(h, y, 15.0, push);
              vec3 under = through(p, push, mix(1.2, 4.0, y));
              float u = lum(under);
              vec3 blue = vec3(0.0, 0.140, 0.468) * (0.80 + 0.34 * min(u, 1.0)) + under * vec3(0.004, 0.05, 0.10);
              // thick glass: deeper at the top, lit from inside at the bottom
              float fall = smoothstep(0.0, 0.85, 1.0 - y);
              blue *= 1.0 - 0.22 * fall * max(dot(h, LIGHT), 0.0);
              blue += vec3(0.02, 0.30, 0.52) * fall * pow(max(dot(h, -LIGHT), 0.0), 1.5) * 0.9;
              blue = mix(blue, vec3(0.72, 0.90, 1.0), pow(1.0 - m.z, 2.4) * 0.42);
              blue = mix(blue, vec3(0.97, 0.99, 1.0), clamp(gleam(b, h, 1.5) * 0.85, 0.0, 1.0));
              glass = mix(glass, blue, smoothstep(one * 0.5, -one * 0.5, b));
            }
            glass = mix(glass, vec3(1.0), clamp(gleam(d, g, 1.9) * mix(1.15, 0.86, uDark), 0.0, 1.0));
            col = mix(col, glass, smoothstep(one * 0.5, -one * 0.5, d) * uShow);
          }
          gl_FragColor = vec4(toScreen(col), 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    const quad = new THREE.Mesh(sky.tri, material);
    quad.frustumCulled = false;
    const scene = new THREE.Scene(),
      camera = new THREE.Camera(),
      size = new THREE.Vector2();
    scene.add(quad);

    const fill = (uniform, list) =>
      uniform.value.forEach((v, i) => {
        const b = list[i];
        if (b) v.set(b.x, b.y, b.w, b.h);
        else v.set(0, 0, -1, -1);
      });

    // panes, drops: [{ x, y: centre, w, h: half the size }] in css px of the picture
    function draw({ panes = [], drops = [], show = 0, join = 0, dark = 0 }, W, H) {
      if (show <= 0 || !panes.length) return;
      renderer.getDrawingBufferSize(size);
      const px = size.x / W,
        py = size.y / H;
      let l = Infinity,
        t = Infinity,
        r = -Infinity,
        b = -Infinity;
      for (const p of panes) {
        l = Math.min(l, p.x - p.w);
        r = Math.max(r, p.x + p.w);
        t = Math.min(t, p.y - p.h);
        b = Math.max(b, p.y + p.h);
      }
      // whole pixels, so that everything outside the panes stays as it was
      const x0 = Math.max(0, Math.floor((l - MARGIN) * px)),
        x1 = Math.min(size.x, Math.ceil((r + MARGIN) * px)),
        y0 = Math.max(0, Math.floor((t - MARGIN) * py)),
        y1 = Math.min(size.y, Math.ceil((b + MARGIN) * py)),
        w = x1 - x0,
        h = y1 - y0;
      if (w < 2 || h < 2) return;
      copy.setSize(w, h); // does nothing while the size stays
      copy.viewport.set(-x0, y1 - size.y, size.x, size.y);
      post.present(copy);
      U.uArea.value.set(x0 / px, y0 / py, w / px, h / py);
      U.uPx.value = px;
      U.uShow.value = show;
      U.uJoin.value = join;
      U.uDark.value = dark;
      fill(U.uPane, panes);
      fill(U.uDrop, drops);
      renderer.setRenderTarget(null);
      renderer.setViewport(x0, size.y - y1, w, h);
      const clear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = clear;
      renderer.setViewport(0, 0, size.x, size.y);
    }
    return { draw, scene, U };
  };
})();
