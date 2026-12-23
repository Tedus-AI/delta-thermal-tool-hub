/* Water: a planar mirror broken up by ripples.

   The world is rendered once more from below the surface into `target`; the
   surface shader samples it along the wave slopes, so the wheel's lamps pull
   out into the long vertical streaks you see on a real harbour at night. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

  TW.createWater = function (THREE, kit, sky, renderer) {
    // ---- tileable wave slopes, computed once on the GPU ----
    const waves = new THREE.WebGLRenderTarget(512, 512, {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
      anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    });
    const bake = new THREE.ShaderMaterial({
      vertexShader: `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        float h(float n) { return fract(sin(n * 91.345) * 47453.5453); }
        void main() {
          vec2 slope = vec2(0.0);
          float height = 0.0;
          for (int i = 0; i < 44; i++) {
            float f = float(i);
            float k = 2.0 + pow(h(f + 1.0), 1.6) * 26.0;
            float a = (h(f + 9.0) - 0.5) * 2.5 + 1.2;
            vec2 v = floor(vec2(cos(a), sin(a)) * k + 0.5);
            float kk = max(length(v), 1.0), amp = 1.0 / pow(kk, 1.35);
            float ph = dot(v, vUv) * 6.2831853 + h(f + 23.0) * 6.2831853;
            slope += v * amp * cos(ph);
            height += amp * sin(ph);
          }
          gl_FragColor = vec4(slope * 0.11 + 0.5, height * 0.25 + 0.5, 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    const bakeScene = new THREE.Scene(),
      bakeMesh = new THREE.Mesh(sky.tri, bake);
    bakeMesh.frustumCulled = false;
    bakeScene.add(bakeMesh);
    renderer.setRenderTarget(waves);
    renderer.render(bakeScene, new THREE.Camera());
    renderer.setRenderTarget(null);

    const target = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearMipmapLinearFilter, // smaller copies for where the waves squeeze it
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
    });

    const uniforms = {
      ...sky.U,
      uWave: { value: waves.texture },
      uRefl: { value: target.texture },
      uRes: { value: new THREE.Vector2(1, 1) },
      uChop: { value: 1 },
      uMirror: { value: 0 }, // 1 = polished studio floor (backdrop "none")
      uGlint: { value: new THREE.Vector3(0, 1, 0) }, // sun or moon
      uGlintCol: { value: new THREE.Color(0, 0, 0) },
    };
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        ${TW.SKY_GLSL}
        uniform sampler2D uWave, uRefl;
        uniform vec3 uWater, uHaze, uSunCol, uGlint, uGlintCol;
        uniform vec2 uRes;
        uniform float uChop, uMirror;
        varying vec3 vWorld;
        vec2 slopeAt(vec2 p) {
          float t = uTime;
          vec2 a = texture2D(uWave, p * 0.016 + t * vec2(0.0045, 0.0060)).xy - 0.5;
          vec2 b = texture2D(uWave, p * 0.047 - t * vec2(0.0100, 0.0035)).yx - 0.5;
          vec2 c = texture2D(uWave, p * 0.131 + t * vec2(0.0160, -0.0190)).xy - 0.5;
          return a * 0.9 + b * 0.75 + c * 0.55;
        }
        void main() {
          vec3 toEye = cameraPosition - vWorld;
          float dist = length(toEye);
          vec3 v = toEye / dist;
          float chop = uChop * (1.0 - uMirror);
          vec2 s = slopeAt(vWorld.xz) * chop;
          float gust = texture2D(uNoise, vWorld.xz * 0.0045 + uTime * 0.0012).r;
          s *= 0.55 + 0.9 * smoothstep(0.35, 0.7, gust);
          vec3 n = normalize(vec3(-s.x * 0.34, 1.0, -s.y * 0.34));

          vec2 uv = gl_FragCoord.xy / uRes;
          uv.x = 1.0 - uv.x;
          float far = clamp(dist / 160.0, 0.0, 1.0);
          vec2 push = vec2(s.x * 0.030, -s.y * 0.085) * mix(1.0, 0.32, far);
          // facets smaller than a pixel smear the picture vertically
          float smear = (0.010 + 0.034 * (1.0 - far)) * chop + uMirror * 0.004;
          vec3 refl = vec3(0.0);
          float w = 0.0;
          // Each sample reads a copy of the mirror image just small enough that
          // neither the gaps between samples nor the slope of the waves shows dots.
          vec2 size = vec2(textureSize(uRefl, 0)), at = uv + push;
          float stretch = max(length(dFdx(at) * size), length(dFdy(at) * size));
          float level = clamp(log2(max(max(stretch, smear * size.y * 0.25), 1.0)), 0.0, 4.0);
          for (int i = 0; i < 8; i++) {
            float k = (float(i) + 0.5) / 4.0 - 1.0;
            float g = exp(-k * k * 1.8);
            vec2 q = at + vec2(k * smear * 0.10, k * smear);
            q = clamp(q, vec2(0.002), vec2(0.998));
            refl += min(textureLod(uRefl, q, level).rgb, vec3(12.0)) * g;
            w += g;
          }
          refl /= w;

          float cosine = clamp(dot(n, v), 0.0, 1.0);
          float fres = 0.025 + 0.975 * pow(1.0 - cosine, 5.0);
          fres = mix(fres, 0.05 + 0.30 * pow(1.0 - cosine, 2.5), uMirror);
          vec3 body = uWater * (0.62 + 0.55 * max(-s.y, 0.0) + 0.25 * gust);
          body += uSunCol * uWater * 0.10 * max(uSun.y, 0.0);
          vec3 floorCol = mix(uHor, uHaze, 0.45) * mix(0.94, 1.0, far);
          vec3 c = mix(mix(body, floorCol, uMirror), refl, fres);
          // glitter path: steep little facets throw the light at the viewer
          vec3 ng = normalize(vec3(-s.x * 0.20, 1.0, -s.y * 0.66));
          float gl = max(dot(reflect(-v, ng), uGlint), 0.0);
          // facets finer than a pixel make one broad gleam, not a crowd of sparks
          float sharp = mix(900.0, 420.0, far), rough = 1.0 / (1.0 + sharp * 0.5 * dot(fwidth(ng), fwidth(ng)));
          c += uGlintCol * (1.0 - uMirror) * (pow(gl, sharp * rough) * 6.0 * rough + pow(gl, 60.0) * 0.10);

          // horizon mist so the far edge never cuts a hard line
          float mist = 1.0 - exp(-pow(dist / 620.0, 1.6));
          c = mix(c, skyBase(normalize(vec3(-v.x, 0.012, -v.z))), mist * 0.92);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3200, 2400), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(300, 0, -900);
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (r) => {
      const t = r.getRenderTarget();
      uniforms.uRes.value.set(t.width, t.height);
      material.uniformsNeedUpdate = true;
    };

    // The mirrored camera: same lens, looking up from under the surface.
    const mirror = new THREE.PerspectiveCamera();
    mirror.matrixAutoUpdate = false;
    const right = new THREE.Vector3(),
      up = new THREE.Vector3(),
      back = new THREE.Vector3();
    function aim(camera, level = 0) {
      camera.matrixWorld.extractBasis(right, up, back);
      right.y *= -1;
      up.y *= -1;
      back.y *= -1;
      right.negate();
      mirror.matrix.makeBasis(right, up, back);
      const p = camera.position;
      mirror.matrix.setPosition(p.x, 2 * level - p.y, p.z);
      mirror.matrixWorld.copy(mirror.matrix);
      mirror.matrixWorldInverse.copy(mirror.matrixWorld).invert();
      mirror.position.set(p.x, 2 * level - p.y, p.z);
      mirror.projectionMatrix.copy(camera.projectionMatrix);
      mirror.projectionMatrix.elements[8] *= -1;
      mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
      return mirror;
    }
    mirror.updateMatrixWorld = () => {}; // aim() already did it

    return { mesh, uniforms, target, aim, waves };
  };
})();
