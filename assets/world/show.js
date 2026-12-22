/* The show: which exhibit rides in which cabin, which one stands on stage, and
   how it gets there. Exhibits fly between their (moving) cabin and the
   turntable on a critically damped spring, so a change of mind halfway simply
   bends the path. */
(function () {
  "use strict";
  const TW = (window.ThermalWorld = window.ThermalWorld || {});

  TW.createShow = function (THREE, kit, { stage, wheel, key }) {
    const { Parts, surface, glow, box, lathe, TEX } = kit;
    const V3 = THREE.Vector3,
      Quat = THREE.Quaternion;
    const TAU = Math.PI * 2,
      MAX = 8;
    const { clamp, lerp, smooth } = TW;
    const models = TW.createModels(THREE, kit);
    const cache = new Map(); // id -> exhibit; models are built once
    let slots = [], // exhibits of the visible group, by cabin
      leaving = []; // exhibits shrinking away after a change of group
    let chosen = -1;
    const warmth = new Float32Array(MAX).fill(8);

    // ---- turntable -----------------------------------------------------------------
    const table = new THREE.Group(),
      plate = new THREE.Group();
    table.add(plate);
    stage.add(table);
    const metal = surface();
    {
      const P = new Parts();
      P.add(
        lathe(
          [
            [0, -0.115],
            [0.72, -0.115],
            [0.96, -0.085],
            [1.0, -0.06],
            [1.0, -0.018],
            [0.985, 0],
            [0.905, 0],
            [0.895, -0.007],
            [0.8, -0.007],
            [0.79, 0],
            [0, 0],
          ],
          120,
          0.35,
        ),
        {
          c: "#cfd8dd", r: 0.3, m: 0.85, t: 25,
          ao: (x, y, z) => {
            const r = Math.hypot(x, z);
            return y < -0.05 ? 0.7 : r > 0.795 && r < 0.9 ? 0.72 : 1;
          },
        },
      );
      // protractor: a tick every 5 degrees, longer every 15 and 45
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * TAU,
          long = i % 9 === 0 ? 0.075 : i % 3 === 0 ? 0.052 : 0.03;
        const r = 0.888 - long / 2;
        P.add(
          box(i % 9 ? 0.0045 : 0.008, 0.004, long, 0.001),
          { c: i % 9 ? "#25404f" : "#0b7fd0", r: 0.5, m: 0.1, t: 25 },
          { p: [Math.sin(a) * r, -0.005, Math.cos(a) * r], r: [0, a, 0] },
        );
      }
      const m = P.mesh(metal);
      m.receiveShadow = true;
      plate.add(m);
      const rim = new Parts().add(new THREE.TorusGeometry(1.003, 0.0085, 6, 128), { c: "#bff0ff", r: 0.4, m: 0, e: 2.2, t: 27 }, {
        p: [0, -0.038, 0],
        r: [Math.PI / 2, 0, 0],
      });
      table.add(rim.mesh(metal, false));
    }
    // light the lamp ring throws downwards into the haze
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.0, 0.62, 0.9, 64, 1, true).translate(0, -0.5, 0),
      glow(
        { uGain: { value: 0 } },
        `varying float vY; varying vec3 vN, vV;
         void main() { vY = uv.y; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -normalize(mv.xyz); vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * mv; }`,
        `uniform float uGain; varying float vY; varying vec3 vN, vV;
         void main() { float e = pow(abs(dot(normalize(vN), normalize(vV))), 1.4); gl_FragColor = vec4(vec3(0.30, 0.78, 1.0) * uGain * pow(vY, 2.6) * e, 1.0); }`,
        { side: THREE.DoubleSide },
      ),
    );
    beam.renderOrder = 3;
    table.add(beam);

    // ---- who is where ----------------------------------------------------------------
    function exhibit(id, kind, tool) {
      let x = cache.get(id);
      if (x && x.stamp === (tool?.image || "")) return x;
      if (x) discard(x);
      const model = models.make(kind, tool);
      const pose = new THREE.Group();
      pose.add(model.group);
      pose.visible = false;
      stage.add(pose);
      const meshes = [];
      model.group.traverse((o) => o.isMesh && o.castShadow && meshes.push(o));
      x = {
        id, model, pose, meshes,
        stamp: tool?.image || "",
        out: 0, rate: 0, // flight: 0 in the cabin .. 1 on stage
        side: 0, // bends the path towards (+) or away from (-) the visitor
        clock: 0, on: 0, live: false, shadow: true, size: 0,
      };
      cache.set(id, x);
      return x;
    }
    function discard(x) {
      stage.remove(x.pose);
      x.model.dispose?.();
      x.pose.traverse((o) => {
        if (o.isMesh) o.geometry.dispose();
      });
      if (cache.get(x.id) === x) cache.delete(x.id);
    }
    // items: [{ id, kind, tool }] in cabin order; kind 1..7, "+" or "custom"
    function setItems(items) {
      const next = items.map((it) => exhibit(it.id, it.kind, it.tool));
      for (const x of slots)
        if (x && !next.includes(x)) {
          leaving.push(x);
          x.cabin = -1;
        }
      next.forEach((x, i) => {
        x.cabin = i;
        const k = leaving.indexOf(x);
        if (k >= 0) leaving.splice(k, 1);
      });
      slots = next;
      if (chosen >= slots.length) chosen = -1;
    }
    function select(i) {
      if (i === chosen) return;
      chosen = i;
      turn.x = turn.y = turn.vx = turn.vy = 0;
      turn.idle = 9;
    }
    // Put the chosen exhibit on stage without the flight.
    function settle() {
      slots.forEach((x, i) => {
        x.out = i === chosen ? 1 : 0;
        x.rate = 0;
        x.size = 1;
        x.on = x.out;
        if (x.out) x.clock = Math.max(x.clock, 2.5);
      });
      for (const x of leaving) x.pose.visible = false;
      leaving = [];
      show.ready = show.wantReady;
      const m = slots[chosen]?.model;
      if (m) [pitch, floor] = [m.pitch, m.floor];
    }

    // ---- turning the exhibit by hand -----------------------------------------------------
    const turn = { x: 0, y: 0, vx: 0, vy: 0, held: false, idle: 9 };
    function grab() {
      turn.held = true;
      turn.vx = turn.vy = 0;
    }
    function drag(dx, dy, dt) {
      // dx, dy in exhibit radii
      turn.x += dx * 1.15;
      turn.y = clamp(turn.y + dy * 0.85, -0.75, 1.0);
      const k = clamp(dt * 18, 0.05, 1);
      turn.vx = lerp(turn.vx, clamp((dx * 1.15) / Math.max(dt, 0.004), -9, 9), k);
      turn.vy = lerp(turn.vy, clamp((dy * 0.85) / Math.max(dt, 0.004), -6, 6), k);
      turn.idle = 0;
    }
    function release() {
      turn.held = false;
      turn.idle = 0;
    }

    // ---- per frame ----------------------------------------------------------------------------
    const mCab = new THREE.Matrix4(),
      qCab = new Quat(),
      qStage = new Quat(),
      qRay = new Quat(),
      qTmp = new Quat(),
      p = new V3(),
      q = new V3(),
      h = new V3(),
      f = new V3(),
      right = new V3(),
      up = new V3(),
      X = new V3(1, 0, 0),
      Y = new V3(0, 1, 0),
      Z = new V3(0, 0, 1),
      size = new V3();
    let pitch = 0.2,
      floor = -0.7,
      yawSeen = 0;

    const show = {
      warmth,
      plume: 0,
      ready: 0, // turntable 0..1
      wantReady: 1,
      tilt: 0,
      setItems,
      select,
      settle,
      grab,
      drag,
      release,
      turn,
      update,
      get slots() {
        return slots;
      },
      get chosen() {
        return chosen;
      },
      demo(i) {
        setItems([1, 2, 3, 4, 5, 6, 7].map((k) => ({ id: "t" + k, kind: k })).concat({ id: "+", kind: "+" }));
        select(i);
        settle();
      },
    };

    function update(dt, time, ctx) {
      const { hero, radius, camera, yaw, state } = ctx,
        moving = state.moving !== false;
      const step = Math.min(dt, 0.05);
      // frame of reference on stage: looks along the ray through the exhibit
      f.copy(camera.position).sub(hero).normalize();
      right.crossVectors(Y, f).normalize();
      up.crossVectors(f, right);
      qRay.setFromRotationMatrix(mCab.makeBasis(right, up, f));
      const inverse = camera.matrixWorldInverse;
      h.copy(hero).applyMatrix4(inverse);
      const hu = h.x / -h.z,
        hv = h.y / -h.z,
        hd = -h.z;

      // the hand, inertia, and the way back to the resting pose
      if (!turn.held) {
        turn.idle += step;
        turn.x += turn.vx * step;
        turn.y = clamp(turn.y + turn.vy * step, -0.75, 1.0);
        const drag = Math.exp(-step * 2.4);
        turn.vx *= drag;
        turn.vy *= drag * drag;
        if (turn.idle > 3.4) {
          const home = Math.round(turn.x / TAU) * TAU,
            k = 1 - Math.exp(-step * 1.6 * smooth(3.4, 4.6, turn.idle));
          turn.x += (home - turn.x) * k;
          turn.y -= turn.y * k;
        }
      }
      show.ready += (show.wantReady - show.ready) * (1 - Math.exp(-step * 3.4));
      if (!moving) show.ready = show.wantReady;

      let plume = 0,
        seen = null;
      const all = leaving.length ? slots.concat(leaving) : slots;
      for (const x of all) {
        const gone = x.cabin < 0,
          want = x.cabin === chosen && !gone ? 1 : 0,
          m = x.model;
        // critically damped spring; slower on the way out, for the entrance
        const w = want ? 5.0 : 6.2;
        if (moving) {
          for (let k = 0; k < 2; k++) {
            const hs = step / 2;
            x.rate += (w * w * (want - x.out) - 2 * w * x.rate) * hs;
            x.out += x.rate * hs;
          }
          if (Math.abs(x.out - want) < 0.0006 && Math.abs(x.rate) < 0.004) {
            x.out = want;
            x.rate = 0;
          }
        } else {
          x.out = want;
          x.rate = 0;
        }
        const e = clamp(x.out, 0, 1),
          arc = Math.sin(Math.PI * e);
        x.side += ((want ? 1 : -0.7) - x.side) * (1 - Math.exp(-step * 5));
        const cabin = gone ? null : wheel.cabins[x.cabin];
        const wantSize = gone ? 0 : 1;
        x.size += (wantSize - x.size) * (1 - Math.exp(-step * (gone ? 9 : 5)));
        if (!moving) x.size = wantSize;
        const inCabin = cabin ? cabin.scale * smooth(0.86, 0.99, state.build ?? 1) : 0;
        const s = x.size * lerp(inCabin, 1, e);
        if (gone && x.size < 0.02) {
          x.pose.visible = false;
          x.gone = true;
          continue;
        }
        x.pose.visible = s > 0.004;
        if (cabin && e < 0.5) warmth[x.cabin] = lerp(warmth[x.cabin], (m.warmth || 5) * inCabin, 0.2);
        else if (cabin) warmth[x.cabin] = lerp(warmth[x.cabin], 3, 0.05);
        if (!x.pose.visible) continue;

        // resting place in the cabin: floats just above the lit floor
        const cs = 1.2;
        if (cabin) {
          const low = Math.max(-0.1, -1.0 - m.floor * cs);
          p.set(0, low, 0).applyQuaternion(cabin.quat).add(cabin.world);
          x.last = (x.last || new V3()).copy(p);
          qCab.copy(cabin.quat);
        } else {
          p.copy(x.last || hero);
          qCab.identity();
        }
        qCab.multiply(qTmp.setFromAxisAngle(Y, -yaw)).multiply(qTmp.setFromAxisAngle(X, Math.min(0.42, 0.1 + m.pitch * 0.55)));

        // fly in view space: straight on screen, in perspective in depth
        q.copy(p).applyMatrix4(inverse);
        const cu = q.x / -q.z,
          cv = q.y / -q.z,
          cd = -q.z;
        const depth = Math.exp(lerp(Math.log(cd), Math.log(hd), e)) * (1 - 0.17 * arc * x.side);
        const angular = Math.exp(lerp(Math.log(cs / cd), Math.log(radius / hd), e));
        const u = lerp(cu, hu, e),
          v = lerp(cv, hv, e) + 0.016 * arc * x.side;
        x.pose.position.set(u * depth, v * depth, -depth).applyMatrix4(camera.matrixWorld);
        size.setScalar(angular * depth * s);
        x.pose.scale.copy(size);

        const stagePitch = m.pitch + (want ? turn.y + show.tilt * 0.06 : 0) * smooth(0.6, 1, e);
        qStage.copy(qRay).multiply(qTmp.setFromAxisAngle(X, stagePitch));
        x.pose.quaternion.copy(qCab).slerp(qStage, smooth(0, 1, e));
        const sway = moving ? Math.sin(x.clock * 0.42 + 0.4) * (m.sway ?? 0.35) : 0;
        const own = m.yaw + e * sway + TAU * smooth(0, 1, e) + (want ? turn.x + (state.lookX || 0) * 0.16 * e : 0);
        x.pose.quaternion.multiply(qTmp.setFromAxisAngle(Y, own));

        // the machine starts once it has arrived
        const live = e > 0.02;
        x.on = smooth(0.9, 0.998, e) * (moving ? 1 : 0);
        if (live) {
          if (e < 0.5 && want) x.clock = 0;
          x.clock += moving ? step : 0;
          m.update(moving ? x.clock : 3, step, x.on);
        } else if (x.live) m.update(3, step, 0);
        x.live = live;
        const shadow = e > 0.6;
        if (shadow !== x.shadow) {
          x.shadow = shadow;
          for (const o of x.meshes) o.castShadow = shadow;
        }
        plume += (m.plume || 0) * x.on;
        if (want) {
          seen = m;
          yawSeen = own;
        }
      }
      if (leaving.length) leaving = leaving.filter((x) => !x.gone || (x.gone = false));
      show.plume = plume;

      // turntable follows the height and tilt of whatever stands on it
      if (seen) {
        const k = moving ? 1 - Math.exp(-step * 4.5) : 1;
        pitch += (seen.pitch - pitch) * k;
        floor += (seen.floor - floor) * k;
      }
      const r = show.ready;
      table.visible = r > 0.01;
      if (table.visible) {
        const tilt = pitch + (seen ? turn.y + show.tilt * 0.06 : 0);
        table.quaternion.copy(qRay).multiply(qTmp.setFromAxisAngle(X, tilt));
        const ease = 1 - Math.pow(1 - clamp(r, 0, 1), 3);
        p.set(0, floor - 0.035 - (1 - ease) * 0.5, 0).multiplyScalar(radius).applyQuaternion(table.quaternion);
        table.position.copy(hero).add(p);
        table.scale.setScalar(radius * 1.06 * lerp(0.72, 1, ease) * smooth(0, 0.25, r));
        plate.rotation.y = yawSeen;
        const night = smooth(0.35, 1.5, state.phase);
        metal.userData.u.uEmit.value = lerp(0.55, 1.5, night) * ease;
        beam.material.uniforms.uGain.value = lerp(0.0, 0.30, night) * ease;
        beam.visible = night > 0.02;
      }

      // key light: over the visitor's left shoulder, its shadow map cut to size
      f.set(-0.62, 0.98, 0.86).normalize().applyQuaternion(qRay);
      key.position.copy(hero).addScaledVector(f, radius * 6);
      key.target.position.copy(hero);
      key.target.updateMatrixWorld();
      const c = key.shadow.camera,
        half = radius * 1.5;
      if (Math.abs(c.right - half) > 0.01) {
        c.left = c.bottom = -half;
        c.right = c.top = half;
        c.near = radius * 3.6;
        c.far = radius * 8.4;
        c.updateProjectionMatrix();
      }
    }
    return show;
  };
})();
