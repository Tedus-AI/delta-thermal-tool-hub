/* The engine: puts sky, scenery, water, wheel and exhibits in front of one
   camera and turns them into a picture. It knows nothing about tools, storage
   or the DOM; app.js tells it what to show and where.

   The camera is always level. Where things land on screen is decided by an
   off-axis projection built from the page layout, so the wheel sits exactly in
   its column on a desktop, on a phone and while the page scrolls. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

  const TIERS = {
    // ss: rendered pixels per pixel of the screen, each way; max: rendered pixels
    // per css pixel; mega: megapixels; MSAA; soft shadows; the mirror image in the
    // water: its size, drawn every n-th frame; back: the backdrop likewise.
    // On a graphics card no level draws fewer pixels than an ordinary screen has;
    // "draft" is for computers without one.
    high: { ss: 2, max: 2.6, mega: 8.4, samples: 2, shadow: 1024, mirror: 0.75, every: 1, back: 1 },
    medium: { ss: 1.4, max: 2, mega: 5.2, samples: 4, shadow: 1024, mirror: 0.6, every: 2, back: 1 },
    low: { ss: 1, max: 1.5, mega: 3.8, samples: 4, shadow: 512, mirror: 0.45, every: 2, back: 2 },
    draft: { ss: 1, max: 1, mega: 0.75, samples: 2, shadow: 0, mirror: 0.35, every: 2, back: 2 },
  };
  TW.TIERS = TIERS;
  const PHASES = { day: 0, dusk: 1, night: 2 };
  TW.PHASES = PHASES;

  TW.createWorld = async function (canvas, options = {}) {
    const THREE = await window.DeltaTetra.loadThree();
    const V3 = THREE.Vector3;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    if (!renderer.capabilities.isWebGL2) throw Error("WebGL 2 is required");
    // half floats are enough here, and all that some phones can draw to
    if (!["EXT_color_buffer_float", "EXT_color_buffer_half_float"].some((name) => renderer.extensions.has(name)))
      throw Error("No float render targets");
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.setPixelRatio(1);
    renderer.info.autoReset = false;

    const kit = TW.createKit(THREE, renderer, options.tier === "draft" ? 512 : 1024),
      sky = TW.createSky(THREE, kit),
      post = TW.createPost(THREE, kit, sky, renderer),
      water = TW.createWater(THREE, kit, sky, renderer),
      panes = TW.createGlass(THREE, post, sky, renderer),
      photo = TW.createPhoto(THREE, kit, sky, water, post);
    Object.assign(post.plateMat.uniforms, photo.pics, { uExposure: post.final.uExposure });

    // Shadow edges: a round, weighted kernel instead of three's 2 x 2 one, whose
    // steps show on the turntable.
    const { ShaderChunk } = THREE,
      SOFT = "#elif defined( SHADOWMAP_TYPE_PCF_SOFT )";
    if (!ShaderChunk.shadowmap_pars_fragment.includes("kernelSize")) {
      const [before, after] = ShaderChunk.shadowmap_pars_fragment.split(SOFT);
      ShaderChunk.shadowmap_pars_fragment =
        before +
        SOFT +
        `
        int kernelSize = shadowRadius > 2.5 ? 3 : 2;
        vec2 st = shadowCoord.xy * shadowMapSize - 0.5, cell = floor( st ), part = st - cell;
        float total = 0.0, reach = float( kernelSize * kernelSize );
        shadow = 0.0;
        for ( int y = 1 - kernelSize; y <= kernelSize; y ++ ) for ( int x = 1 - kernelSize; x <= kernelSize; x ++ ) {
          vec2 d = vec2( x, y ) - part;
          float k = max( 0.0, 1.0 - dot( d, d ) / reach );
          if ( k > 0.0 ) {
            shadow += k * k * texture2DCompare( shadowMap, ( cell + vec2( x, y ) + 0.5 ) / shadowMapSize, shadowCoord.z );
            total += k * k;
          }
        }
        shadow /= total;
        ` +
        after.slice(after.indexOf("#elif defined( SHADOWMAP_TYPE_VSM )"));
    }

    // ---- scenes ---------------------------------------------------------------------
    const world = new THREE.Scene(),
      stage = new THREE.Scene(), // exhibits, with studio light of their own
      glass = new THREE.Scene(); // cabin glass, after the exhibits
    const wheel = TW.createWheel(THREE, kit, sky);
    const places = TW.createPlaces ? TW.createPlaces(THREE, kit, sky) : null;
    const backdrop = new THREE.Group();
    backdrop.add(sky.mesh, water.mesh, photo.mesh);
    if (places) backdrop.add(places.group);
    world.add(backdrop, wheel.group, photo.podium, post.plate);
    glass.add(wheel.glassGroup);
    post.plate.visible = false;
    const sun = new THREE.DirectionalLight(0xffffff, 1);
    world.add(sun, sun.target);

    const pmrem = new THREE.PMREMGenerator(renderer);
    let envRT = null,
      envPhase = -1,
      envAt = 0;
    function refreshEnv() {
      const next = pmrem.fromScene(sky.envScene, 0, 0.1, 100);
      world.environment = next.texture;
      envRT?.dispose();
      envRT = next;
      envPhase = sky.state.phase;
    }

    // Studio for the exhibits: soft boxes on a grey sweep.
    const YAW = (24 * Math.PI) / 180;
    const studioU = { uEvening: { value: 0 } };
    const studioScene = new THREE.Scene(),
      studioMesh = new THREE.Mesh(
        sky.tri,
        new THREE.ShaderMaterial({
          uniforms: studioU,
          vertexShader: sky.VERT,
          fragmentShader: /* glsl */ `
            uniform float uEvening;
            varying vec3 vDir;
            float panel(vec3 d, vec3 a, vec2 size, float soft) {
              a = normalize(a);
              float k = dot(d, a);
              if (k < 0.05) return 0.0;
              vec3 t = normalize(cross(vec3(0.0, 1.0, 0.0001), a)), b = cross(a, t);
              vec2 p = abs(vec2(dot(d, t), dot(d, b)) / k);
              vec2 e = smoothstep(size + soft, size - soft, p);
              return e.x * e.y;
            }
            void main() {
              vec3 d = normalize(vDir);
              float c = ${Math.cos(YAW).toFixed(5)}, s = ${Math.sin(YAW).toFixed(5)};
              d = vec3(d.x * c + d.z * s, d.y, -d.x * s + d.z * c);
              vec3 day = mix(vec3(0.13, 0.155, 0.18), vec3(0.40, 0.48, 0.56), smoothstep(-0.5, 0.8, d.y));
              vec3 eve = mix(vec3(0.045, 0.060, 0.085), vec3(0.17, 0.23, 0.33), smoothstep(-0.5, 0.8, d.y));
              vec3 col = mix(day, eve, uEvening);
              col += vec3(1.0, 0.985, 0.96) * 5.2 * panel(d, vec3(-0.55, 0.95, 0.75), vec2(0.62, 0.42), 0.10);
              col += vec3(0.80, 0.92, 1.0) * 2.6 * panel(d, vec3(-1.0, 0.12, 0.15), vec2(0.20, 0.95), 0.08);
              col += vec3(1.0, 0.86, 0.70) * mix(2.0, 2.8, uEvening) * panel(d, vec3(1.0, 0.22, -0.28), vec2(0.18, 0.95), 0.08);
              col += vec3(0.95, 0.97, 1.0) * 1.2 * panel(d, vec3(0.35, 0.25, 1.0), vec2(0.30, 0.55), 0.22);
              gl_FragColor = vec4(col, 1.0);
            }`,
          side: THREE.DoubleSide,
          depthTest: false,
          depthWrite: false,
        }),
      );
    studioMesh.frustumCulled = false;
    studioScene.add(studioMesh);
    let studioRT = null,
      studioAt = -1;
    function refreshStudio(k) {
      studioU.uEvening.value = k;
      const next = pmrem.fromScene(studioScene, 0, 0.1, 100);
      stage.environment = next.texture;
      wheel.setStudio(next.texture);
      studioRT?.dispose();
      studioRT = next;
      studioAt = k;
    }
    refreshStudio(0);
    const key = new THREE.DirectionalLight(0xfff6ea, 2.5),
      rim = new THREE.DirectionalLight(0xbfe2ff, 0.7);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0012;
    key.shadow.normalBias = 0.012;
    stage.add(key, key.target, rim, rim.target);

    // ---- camera -------------------------------------------------------------------------
    const HUB_Y = TW.WHEEL.HUB_Y;
    const camera = new THREE.PerspectiveCamera(28, 1.6, 1.5, 4200);
    camera.matrixAutoUpdate = false;
    camera.updateProjectionMatrix = () => {};
    const layout = { W: 1440, H: 900, hx: 400, hy: 400, k: 26, ex: 1080, ey: 320, er: 180 };
    const DIST = 70,
      EYE = 5,
      HERO_DEPTH = 40;
    const cam = { yaw: YAW, height: EYE, dist: DIST, px: 0, py: 0 };
    // entrance: t 0 = close to the tetrahedron, 1 = final view;
    // soft 0 = the backdrop is in focus, 1 = blurred as chosen
    const shot = { t: 1, soft: 1 },
      SWING = 0.72;

    // Where the hub and the horizon are on the screen at `e` of the way.
    function pose(e, out) {
      const L = layout;
      out.dist = TW.lerp(17, DIST, e);
      out.scale = (L.k * DIST) / out.dist; // px per unit in the wheel's plane
      out.hx = TW.lerp(L.W / 2, L.hx, e);
      out.hy = TW.lerp((L.view ?? L.H) * 0.47, L.hy, e);
      out.now = TW.lerp(HUB_Y - 0.4, EYE, e * e) + cam.py * 0.55 * e;
      out.horizon = out.hy + (HUB_Y - out.now) * out.scale; // css px from the top
      out.swing = Math.sin(SWING * (1 - e)) / Math.sin(SWING);
      return out;
    }
    cam.rest = {}; // the end and the beginning of the way: photo.js needs them
    cam.start = {};

    function setCamera() {
      const L = layout,
        near = camera.near,
        e = shot.t;
      pose(1, cam.rest);
      pose(0, cam.start);
      const { dist, scale, hx, hy, now: height } = pose(e, cam),
        yaw = cam.yaw - SWING * (1 - e) + cam.px * 0.055 * e;
      cam.nowYaw = yaw;
      camera.position.set(-Math.sin(yaw) * dist, height, Math.cos(yaw) * dist);
      camera.rotation.set(0, -yaw, 0);
      camera.updateMatrix();
      camera.matrixWorld.copy(camera.matrix);
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      const f = near / dist / scale,
        rise = HUB_Y - height;
      camera.projectionMatrix.makePerspective(
        -hx * f,
        (L.W - hx) * f,
        (rise * scale + hy) * f,
        (rise * scale - (L.H - hy)) * f,
        near,
        camera.far,
      );
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    // World point that appears at css pixel (x, y), `depth` units ahead.
    function place(x, y, depth, out) {
      const s = depth / cam.dist / cam.scale;
      out.set((x - cam.hx) * s, ((HUB_Y - cam.now) * cam.scale - (y - cam.hy)) * s, -depth);
      return out.applyMatrix4(camera.matrixWorld);
    }
    const tmp = new V3();
    function project(p, out) {
      tmp.copy(p).applyMatrix4(camera.matrixWorldInverse);
      const s = (cam.dist * cam.scale) / -tmp.z;
      out.x = cam.hx + tmp.x * s;
      out.y = cam.hy + (HUB_Y - cam.now) * cam.scale - tmp.y * s;
      out.s = s;
      return out;
    }

    // ---- size and quality -----------------------------------------------------------------
    let tier = options.tier || "high",
      ratio = 1, // rendered pixels per css pixel
      backRatio = 1, // the same for the backdrop when it is drawn on its own
      mirrorAge = Infinity, // seconds
      skipped = 0,
      stale = Infinity; // frames since the backdrop was drawn on its own
    function resize() {
      const T = TIERS[tier],
        L = layout,
        real = window.devicePixelRatio || 1,
        dpr = Math.min(real, 2.5),
        max = renderer.capabilities.maxTextureSize,
        // the size the browser has measured, unless the window has just changed
        pixels = (measured, css) => (dpr === real && Math.abs((measured || 0) - css * real) < 2 ? measured : Math.round(css * dpr));
      // The canvas has exactly the pixels of the screen; how many are rendered for
      // each of them is a matter of quality.
      const sw = Math.max(2, Math.min(max, pixels(L.pw, L.W))),
        sh = Math.max(2, Math.min(max, pixels(L.ph, L.H))),
        own = sw / L.W;
      let ss = Math.min(T.ss, T.max / own, Math.sqrt((T.mega * 1e6) / (sw * sh)), max / sw, max / sh);
      if (ss > 0.94 && ss < 1.22) ss = 1; // one to one is sharper than nearly so
      const w = Math.round(sw * ss),
        h = Math.round(sh * ss),
        k = Math.min(1, 1 / ss),
        bw = Math.round(w * k),
        bh = Math.round(h * k);
      ratio = w / L.W;
      backRatio = bw / L.W;
      renderer.setSize(sw, sh, false);
      post.resize(w, h, Math.min(T.samples, renderer.capabilities.maxSamples || 4), sw, sh, bw, bh);
      water.target.setSize(Math.max(2, Math.round(bw * T.mirror)), Math.max(2, Math.round(bh * T.mirror)));
      if (key.shadow.mapSize.x !== T.shadow && T.shadow) {
        key.shadow.mapSize.set(T.shadow, T.shadow);
        key.shadow.map?.dispose();
        key.shadow.map = null;
      }
      key.shadow.radius = T.shadow > 512 ? 3 : 2;
      key.castShadow = !!T.shadow;
      renderer.shadowMap.needsUpdate = true;
      mirrorAge = stale = Infinity;
    }
    function setLayout(l) {
      const sized = ["W", "H", "pw", "ph"].some((k) => l[k] !== layout[k]) || !resize.done;
      Object.assign(layout, l);
      if (sized) {
        resize.done = true;
        resize();
      }
    }
    function setTier(name) {
      if (!TIERS[name] || name === tier) return;
      tier = name;
      resize();
    }

    // ---- state driven from outside --------------------------------------------------------------
    const state = {
      rotation: 0,
      active: 0,
      build: 1,
      moving: true,
      phase: 0,
      blur: 0, // percent, 100 = 26 px on a 1600 px wide picture
      power: 1,
      panes: null, // the glass controls, see glass.js
    };
    let placeName = "";
    function setPlace(name) {
      placeName = name;
      photo.show(name === "delta");
      // the Delta picture fades in over whatever is there; see frame()
      if (name === "delta") return;
      sky.U.uPlain.value = name === "none" ? 1 : 0;
      water.uniforms.uMirror.value = name === "none" ? 1 : 0;
      places?.show(name);
      envPhase = -1;
    }
    function setPhase(p) {
      state.phase = p;
      sky.setPhase(p);
      const s = sky.U;
      const moonlit = s.uNight.value;
      sun.position.copy(s.uKey.value).multiplyScalar(100);
      sun.color.copy(s.uSunCol.value);
      sun.intensity = 1;
      wheel.setLight(sky.state.led, s.uLit.value);
      const g = water.uniforms;
      if (moonlit > 0.35) {
        g.uGlint.value.copy(s.uMoon.value);
        g.uGlintCol.value.setRGB(0.55, 0.68, 0.9).multiplyScalar(0.34 * s.uMoonOn.value);
      } else {
        g.uGlint.value.copy(s.uSun.value);
        g.uGlintCol.value.copy(s.uGlow.value).multiplyScalar(1.5 * s.uDisc.value * (1 - moonlit * 2.8));
      }
      places?.setPhase?.(p);
      const k = TW.smooth(0.5, 1.5, p);
      key.intensity = TW.lerp(3.0, 2.1, k);
      rim.intensity = TW.lerp(0.5, 1.5, k);
      rim.color.setHex(0xcfe6ff).lerp(new THREE.Color(0xffb27a), TW.smooth(0.4, 1, p) * (1 - moonlit));
    }

    // ---- exhibits ------------------------------------------------------------------------------------------
    const show = TW.createShow ? TW.createShow(THREE, kit, { stage, wheel, renderer, key }) : null;

    // ---- one frame ------------------------------------------------------------------------------------------
    const heroPos = new V3(),
      hero = { x: 0, y: 0, s: 1 };
    let time = 0,
      blurNow = -1;
    const rayV = new THREE.Vector4();
    function frame(dt, draw = true) {
      renderer.info.reset();
      if (state.moving) time += dt;
      kit.shared.uTime.value = time;
      // one-pole smoothing for the pointer parallax
      const ease = 1 - Math.exp(-dt * 3.2);
      cam.px += ((state.moving ? (state.lookX ?? 0) : 0) - cam.px) * ease;
      cam.py += ((state.moving ? (state.lookY ?? 0) : 0) - cam.py) * ease;
      setCamera();
      photo.update(dt, layout, cam, camera);
      wheel.piles.visible = photo.amount < 0.5;
      if (photo.solid && placeName === "delta" && places?.current !== "delta") {
        // nothing of the old place can be seen any more
        sky.U.uPlain.value = water.uniforms.uMirror.value = 0;
        places?.show("delta");
        places?.settle();
        envPhase = -1;
      }
      const blurAim = placeName === "none" ? 0 : state.blur * shot.soft;
      blurNow = blurNow < 0 || !state.moving ? blurAim : blurNow + (blurAim - blurNow) * (1 - Math.exp(-dt * 9));

      if (envPhase !== sky.state.phase) {
        const now = performance.now();
        if (envPhase < 0 || Math.abs(envPhase - sky.state.phase) > 0.35 || now - envAt > 130) {
          refreshEnv();
          envAt = now;
        }
      }
      const evening = Math.round(TW.smooth(0.4, 1.4, state.phase) * 8) / 8;
      if (evening !== studioAt) refreshStudio(evening);

      wheel.update(dt, {
        rotation: state.rotation,
        build: state.build,
        active: state.active,
        moving: state.moving,
      });
      places?.update?.(dt, time, camera);
      if (show) {
        // low on the screen it has to come closer, or it would stand under water
        const low = layout.ey + layout.er * 1.35 - cam.horizon,
          depth = low > 0 ? TW.clamp((0.62 * cam.now * cam.scale * cam.dist) / low, 5, HERO_DEPTH) : HERO_DEPTH;
        place(layout.ex, layout.ey, depth, heroPos);
        const radius = ((layout.er / cam.scale) * depth) / cam.dist;
        show.update(dt, time, {
          hero: heroPos,
          radius,
          camera,
          yaw: cam.nowYaw,
          state,
          intro: shot.t,
        });
        rim.position.copy(heroPos).add(tmp.set(6, 3, -5).applyQuaternion(camera.quaternion));
        rim.target.position.copy(heroPos);
        rim.target.updateMatrixWorld();
        if (key.castShadow) renderer.shadowMap.needsUpdate = true;
      }

      mirrorAge += dt;
      if (!draw) return;

      // 1. mirror image for the water, or of the wheel alone for the plaza
      const open = !photo.solid,
        { every, back: slow } = TIERS[tier];
      sky.mesh.visible = open;
      if (places) places.group.visible = open;
      post.plate.visible = false;
      if (++skipped >= every || mirrorAge > 0.15 || !state.moving) {
        const mirror = water.aim(camera, open ? 0 : photo.level),
          pictured = photo.mesh.visible;
        water.mesh.visible = false;
        photo.mesh.visible = false;
        wheel.halo.visible = false;
        renderer.autoClear = true;
        renderer.setClearAlpha(open ? 1 : 0);
        renderer.setRenderTarget(water.target);
        renderer.render(world, mirror);
        renderer.autoClear = false;
        if (every === 1) renderer.render(glass, mirror);
        renderer.setClearAlpha(1);
        photo.mesh.visible = pictured;
        wheel.halo.visible = true;
        mirrorAge = 0;
        skipped = slow > 1 && stale >= slow - 1 ? 1 : 0; // not in the same frame as the backdrop
      }
      water.mesh.visible = open;

      // 2. the backdrop, on its own when it has to be defocused or cross-faded
      const sigma = (26 * blurNow) / 100,
        soft = sigma > 0.4 || photo.fading || slow > 1,
        lamps = sigma > 0.4 ? photo.amount : 0;
      photo.uniforms.uSharp.value = lamps ? 0 : 1;
      post.plateMat.uniforms.uLamps.value = lamps;
      renderer.autoClear = true;
      // Nothing in it moves fast: weaker graphics cards draw it every other frame,
      // in turn with the mirror image, except while the camera travels.
      if (soft && (++stale >= slow || !state.moving || shot.t < 1 || photo.fading)) {
        stale = 0;
        backdrop.visible = true;
        wheel.group.visible = false;
        photo.podium.visible = false;
        renderer.setRenderTarget(post.back);
        renderer.render(world, camera);
        const scale = Math.max(layout.W / 1600, layout.H / 1000) * backRatio;
        rayV.set(
          1 - cam.horizon / layout.H,
          layout.H / cam.scale / cam.dist,
          cam.now,
          photo.amount > 0.5 ? 0 : 46, // the picture is blurred evenly
        );
        // a disc of radius r has the same spread as a Gaussian of sigma r / 2
        post.defocus(sigma > 0.4 ? sigma * 1.55 * scale : 0, rayV);
        wheel.group.visible = true;
        photo.podium.visible = photo.amount > 0;
      }
      if (soft) {
        backdrop.visible = false;
        post.plate.visible = true;
      } else stale = Infinity;
      // 3. the picture
      renderer.setRenderTarget(post.main);
      renderer.render(world, camera);
      renderer.autoClear = false;
      if (show) renderer.render(stage, camera);
      renderer.render(glass, camera);
      renderer.autoClear = true;
      if (soft) {
        backdrop.visible = true;
        post.plate.visible = false;
      }
      post.bloom(sky.state.knee * (1 + 1.1 * photo.amount)); // the picture has its glow painted in

      // 4. finishing
      const F = post.final,
        H = layout.H;
      F.uExposure.value = state.exposure ?? 1;
      F.uBloom.value = 0.055 + 0.075 * sky.state.bloom;
      F.uVignette.value = (0.10 + 0.20 * sky.U.uLit.value) * (1 - 0.55 * photo.amount);
      F.uShimmer.value.set(
        layout.ex * ratio,
        (H - layout.ey + layout.er * 0.66) * ratio, // air above the exhibit
        layout.er * 1.25 * ratio,
        state.moving && show ? show.plume * ratio : 0,
      );
      post.present(null);
      if (state.panes) panes.draw(state.panes, layout.W, H);
    }

    // Compile all shaders in the background, so that nothing stutters later.
    async function warm() {
      setCamera();
      if (envPhase < 0) refreshEnv();
      renderer.setRenderTarget(post.main);
      const jobs = [world, stage, glass, post.chain].map((s) => renderer.compileAsync(s, camera));
      renderer.setRenderTarget(null);
      jobs.push(renderer.compileAsync(post.screen, camera), renderer.compileAsync(panes.scene, camera));
      await Promise.all(jobs);
    }

    setPhase(0);
    setLayout(layout);

    return {
      THREE, renderer, kit, sky, post, water, wheel, places, photo, show, camera, cam, layout, state, shot,
      setLayout, setTier, setPhase, setPlace, frame, place, resize, warm,
      get tier() {
        return tier;
      },
      get ratio() {
        return ratio;
      },
      // screen position of cabin i: { x, y, r } in css pixels
      cabin(i, out = {}) {
        project(wheel.cabins[i].world, out);
        out.r = TW.WHEEL.R_GLOBE * out.s;
        return out;
      },
      // css pixel -> point in the wheel's own (rotating) plane
      onWheel(x, y) {
        const o = camera.position,
          d = place(x, y, 10, tmp).clone().sub(o),
          t = -o.z / d.z;
        const px = o.x + d.x * t,
          py = o.y + d.y * t - HUB_Y,
          c = Math.cos(state.rotation),
          s = Math.sin(state.rotation);
        return { x: px * c - py * s, y: px * s + py * c, px, py };
      },
      dispose() {
        renderer.dispose();
      },
    };
  };
})();
