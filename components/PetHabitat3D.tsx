"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { avatarChoiceById } from "@/lib/avatar";
import { evolutionStageForStreak, habitatTierInfo, homeKindForSpecies } from "@/lib/petHabitat";

/**
 * 3D pet habitat (Dec 23 2026): a small natural enclosure that grows
 * with XP upgrades — little house → garden → pond meadow → forest
 * lodge → sky castle. The pet is procedural low-poly in its species
 * colours, scaled by evolution stage (streak milestones), wandering,
 * tail wagging, hopping with hearts when tapped. Drag to orbit,
 * scroll/pinch to zoom. Smooth motion only — zero camera shake.
 * Detailed but light: shared geometries/materials, capped DPR,
 * one rAF loop, full cleanup on unmount.
 */
export default function PetHabitat3D({
  speciesId,
  streak,
  mood,
  habitatTier,
  accessoryIds = [],
  onPetTap,
}: {
  speciesId: string;
  streak: number;
  mood: "proud" | "excited" | "sleepy";
  habitatTier: number;
  accessoryIds?: string[];
  onPetTap?: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const tapRef = useRef(onPetTap);
  tapRef.current = onPetTap;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const tier = habitatTierInfo(habitatTier).tier;
    const stage = evolutionStageForStreak(streak);
    const choice = avatarChoiceById(speciesId);
    const face = new THREE.Color(choice?.face ?? "#EA580C");
    const ear = new THREE.Color(choice?.earColor ?? "#7C2D12");
    const muzzle = new THREE.Color(choice?.muzzle ?? "#FFF7ED");

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(tier >= 4 ? "#BFE3FF" : "#CDEFFF");
    scene.fog = new THREE.Fog(scene.background, 26, 60);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);

    const hemi = new THREE.HemisphereLight(0xeaf6ff, 0x8fbf6f, 1.05);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff2d8, 2.1);
    sun.position.set(9, 14, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -12; sun.shadow.camera.right = 12;
    sun.shadow.camera.top = 12; sun.shadow.camera.bottom = -12;
    scene.add(sun);

    const mat = (color: number | string, rough = 0.85) =>
      new THREE.MeshStandardMaterial({ color, roughness: rough, flatShading: true });
    const islandR = 6.2 + tier * 0.62;
    const world = new THREE.Group();
    scene.add(world);

    // Island: grass top, earth sides, floating rock point at castle tier.
    const grass = new THREE.Mesh(
      new THREE.CylinderGeometry(islandR, islandR * 0.92, 0.7, 40),
      mat(0x6abe30)
    );
    grass.position.y = -0.35; grass.receiveShadow = true; world.add(grass);
    const earth = new THREE.Mesh(
      new THREE.CylinderGeometry(islandR * 0.92, islandR * 0.35, 2.6, 40),
      mat(0x8a5a3b)
    );
    earth.position.y = -2; world.add(earth);
    // Path of stepping stones to the house.
    const stoneMat = mat(0xd8d3c8);
    for (let i = 0; i < 5; i++) {
      const stone = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.09, 9), stoneMat);
      stone.position.set(0.5 - i * 0.12, 0.045, 3.6 - i * 0.85);
      stone.receiveShadow = true; world.add(stone);
    }
    // Grass tufts + flowers (more each tier).
    const tuftMat = mat(0x4e9b2a);
    const flowerMats = [mat(0xff6b9d), mat(0xffd93d), mat(0xc084fc), mat(0xffffff)];
    const rand = mulberry(42 + tier * 7);
    for (let i = 0; i < 46 + tier * 26; i++) {
      const a = rand() * Math.PI * 2, r = 1 + rand() * (islandR - 1.3);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.abs(x) < 1.1 && z > -0.6) continue; // keep path clear
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 5), tuftMat);
      tuft.position.set(x, 0.16, z); world.add(tuft);
      if (i % 3 === 0) {
        const f = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), flowerMats[i % 4]);
        f.position.set(x + 0.12, 0.24, z + 0.05); world.add(f);
      }
    }
    // Trees: round + pine, count grows with tier.
    const trunkMat = mat(0x7c4a2d), leafMat = mat(0x3e8e2f), pineMat = mat(0x2d6a3f);
    const treeSpots: Array<[number, number]> = [
      [-islandR + 1.5, -2.6], [islandR - 1.6, -3.1], [-islandR + 1.9, 1.8],
      [islandR - 1.4, 2.2], [-3.4, -islandR + 1.7], [3.8, -islandR + 1.9],
      [-islandR + 2.6, -0.4], [islandR - 2.7, -0.9],
    ];
    const trees: THREE.Group[] = [];
    treeSpots.slice(0, Math.min(8, 2 + tier)).forEach(([x, z], i) => {
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.9, 7), trunkMat);
      trunk.position.y = 0.45; trunk.castShadow = true; tree.add(trunk);
      if (i % 2 === 0) {
        const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(0.85, 0), leafMat);
        crown.position.y = 1.55; crown.castShadow = true; tree.add(crown);
        const crown2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), leafMat);
        crown2.position.set(0.45, 1.95, 0.2); crown2.castShadow = true; tree.add(crown2);
      } else {
        for (let k = 0; k < 3; k++) {
          const cone = new THREE.Mesh(new THREE.ConeGeometry(0.78 - k * 0.18, 0.95, 8), pineMat);
          cone.position.y = 1.05 + k * 0.55; cone.castShadow = true; tree.add(cone);
        }
      }
      tree.position.set(x, 0, z);
      tree.scale.setScalar(0.9 + rand() * 0.45);
      world.add(tree); trees.push(tree);
    });
    // Fence ring from Garden Nook up.
    if (tier >= 1) {
      const fenceMat = mat(0xb08968);
      const posts = 34;
      for (let i = 0; i < posts; i++) {
        const a = (i / posts) * Math.PI * 2;
        if (Math.abs(Math.sin(a)) > 0.96 && Math.cos(a) > 0) continue; // gate gap front
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.62, 0.11), fenceMat);
        post.position.set(Math.cos(a) * (islandR - 0.55), 0.31, Math.sin(a) * (islandR - 0.55));
        post.castShadow = true; world.add(post);
      }
    }
    // Pond from Meadow Home up.
    let pond: THREE.Mesh | null = null;
    if (tier >= 2) {
      pond = new THREE.Mesh(
        new THREE.CylinderGeometry(1.35, 1.35, 0.08, 28),
        new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.88 })
      );
      pond.position.set(islandR - 2.5, 0.05, 2.6); world.add(pond);
      const rockMat = mat(0x9ca3af);
      for (let i = 0; i < 6; i++) {
        const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2 + rand() * 0.14, 0), rockMat);
        const a = (i / 6) * Math.PI * 2;
        rock.position.set(islandR - 2.5 + Math.cos(a) * 1.45, 0.1, 2.6 + Math.sin(a) * 1.45);
        rock.castShadow = true; world.add(rock);
      }
    }
    // Campfire at Forest Lodge+.
    let fire: THREE.Mesh | null = null;
    if (tier >= 3) {
      const logMat = mat(0x6b4423);
      for (let i = 0; i < 4; i++) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.7, 6), logMat);
        log.rotation.z = Math.PI / 2; log.rotation.y = (i / 4) * Math.PI;
        log.position.set(-islandR + 2.7, 0.1, 2.9); world.add(log);
      }
      fire = new THREE.Mesh(
        new THREE.ConeGeometry(0.3, 0.75, 8),
        new THREE.MeshStandardMaterial({ color: 0xff8c42, emissive: 0xff6b1a, emissiveIntensity: 1.4, flatShading: true })
      );
      fire.position.set(-islandR + 2.7, 0.48, 2.9); world.add(fire);
      const fireLight = new THREE.PointLight(0xff9a3c, 6, 7);
      fireLight.position.copy(fire.position).y += 0.5; world.add(fireLight);
    }
    // House: little kennel → lodge → castle. Back-left, door facing path.
    const house = buildHome(homeKindForSpecies(speciesId), tier, mat);
    house.position.set(-1.7, 0, -2.7);
    house.rotation.y = 0.5;
    world.add(house);
    // Clouds + sun disc.
    const clouds: THREE.Group[] = [];
    const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, transparent: true, opacity: 0.92 });
    for (let i = 0; i < 5; i++) {
      const cloud = new THREE.Group();
      for (let k = 0; k < 3; k++) {
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(0.7 - k * 0.16, 0), cloudMat);
        puff.position.set(k * 0.75 - 0.7, k === 1 ? 0.22 : 0, 0);
        cloud.add(puff);
      }
      cloud.position.set(-14 + i * 7, 7.5 + (i % 3), -10 - (i % 2) * 5);
      scene.add(cloud); clouds.push(cloud);
    }
    // Butterflies.
    const butterflies: THREE.Group[] = [];
    const wingMats = [mat(0xf472b6), mat(0x60a5fa), mat(0xfbbf24)];
    for (let i = 0; i < 3 + tier; i++) {
      const b = new THREE.Group();
      const wl = new THREE.Mesh(new THREE.CircleGeometry(0.16, 8), wingMats[i % 3]);
      const wr = wl.clone();
      wl.position.x = -0.14; wr.position.x = 0.14;
      const wm = wingMats[i % 3].clone();
      wm.side = THREE.DoubleSide;
      wl.material = wm; wr.material = wm;
      b.add(wl, wr); b.userData = { wl, wr, seed: i * 1.7 };
      world.add(b); butterflies.push(b);
    }

    // ---- The pet ----
    const pet = buildPet(choice?.ears ?? "pointy", choice?.extra ?? "none", face, ear, muzzle, mat, accessoryIds, stage.id);
    pet.scale.setScalar(stage.scale);
    pet.position.set(1.6, 0, 1.4);
    world.add(pet);
    const tail = pet.getObjectByName("tail");
    const head = pet.getObjectByName("head");
    const earL = pet.getObjectByName("earL"), earR = pet.getObjectByName("earR");
    const eyeL = pet.getObjectByName("eyeL"), eyeR = pet.getObjectByName("eyeR");
    const browL = pet.getObjectByName("browL"), browR = pet.getObjectByName("browR");
    const mouth = pet.getObjectByName("mouth");
    const moodSpeed = mood === "sleepy" ? 0.35 : mood === "proud" ? 1.25 : 1;

    // Hearts burst on tap.
    const hearts: THREE.Mesh[] = [];
    const heartMat = new THREE.MeshStandardMaterial({ color: 0xff5d8f, emissive: 0xff2e74, emissiveIntensity: 0.55, flatShading: true });
    let heartT = 99;
    for (let i = 0; i < 10; i++) {
      const h = new THREE.Mesh(new THREE.IcosahedronGeometry(0.11, 0), heartMat);
      h.visible = false; world.add(h); hearts.push(h);
    }

    // Camera orbit (drag) + zoom (wheel), gentle auto-rotate.
    let azimuth = 0.65, polar = 0.98, radius = 13.2, autoRotate = true;
    let dragging = false, lastX = 0, lastY = 0, moved = 0;
    const el = renderer.domElement;
    el.style.touchAction = "none"; el.style.cursor = "grab"; el.style.display = "block";
    const onDown = (e: PointerEvent) => { dragging = true; moved = 0; lastX = e.clientX; lastY = e.clientY; autoRotate = false; el.setPointerCapture(e.pointerId); };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      moved += Math.abs(dx) + Math.abs(dy);
      azimuth -= dx * 0.006;
      polar = THREE.MathUtils.clamp(polar - dy * 0.005, 0.55, 1.35);
      lastX = e.clientX; lastY = e.clientY;
    };
    let hopT = 99;
    const ray = new THREE.Raycaster();
    const onUp = (e: PointerEvent) => {
      dragging = false;
      if (moved > 6) return; // it was a drag, not a tap
      const rect = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      ray.setFromCamera(ndc, camera);
      if (ray.intersectObject(pet, true).length > 0) {
        hopT = 0; heartT = 0;
        hearts.forEach((h) => (h.visible = true));
        tapRef.current?.();
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      radius = THREE.MathUtils.clamp(radius + e.deltaY * 0.02, 9, 24);
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("wheel", onWheel, { passive: false });

    const resize = () => {
      const w = mount.clientWidth || 640, h = mount.clientHeight || 420;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    const clock = new THREE.Clock();
    let raf = 0;
    const wander = { angle: 0.6, target: new THREE.Vector3(1.6, 0, 1.4), wait: 0 };
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const t = clock.elapsedTime;
      if (autoRotate) azimuth += dt * 0.07;
      camera.position.set(
        Math.sin(polar) * Math.sin(azimuth) * radius,
        Math.cos(polar) * radius + 1.6,
        Math.sin(polar) * Math.cos(azimuth) * radius
      );
      camera.lookAt(0, 1.1, 0);

      // Wander: stroll to a point, pause, pick another. Smooth turns.
      wander.wait -= dt;
      const toTarget = wander.target.clone().sub(pet.position); toTarget.y = 0;
      const dist = toTarget.length();
      let walking = false;
      if (dist > 0.25 && wander.wait <= 0) {
        walking = true;
        const dir = toTarget.normalize();
        pet.position.addScaledVector(dir, dt * 1.15 * moodSpeed);
        const targetRot = Math.atan2(dir.x, dir.z);
        let diff = targetRot - pet.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        pet.rotation.y += diff * Math.min(1, dt * 5);
      } else if (wander.wait <= 0) {
        wander.wait = 1.6 + Math.random() * 2.2;
        const a = Math.random() * Math.PI * 2;
        const r = 1.2 + Math.random() * (islandR - 2.6);
        wander.target.set(Math.cos(a) * r, 0, Math.sin(a) * r * 0.8 + 0.8);
      }
      // Hop on tap + walk bob + idle breathing.
      hopT += dt;
      const hop = hopT < 0.55 ? Math.sin((hopT / 0.55) * Math.PI) * 0.85 : 0;
      const bob = walking ? Math.abs(Math.sin(t * 9)) * 0.09 : Math.sin(t * 2.2) * 0.03;
      pet.position.y = hop + bob;
      if (tail) tail.rotation.y = Math.sin(t * (walking ? 10 : 5) * moodSpeed) * (mood === "sleepy" ? 0.18 : 0.55);
      if (head) {
        head.rotation.z = Math.sin(t * 1.6 * moodSpeed) * 0.05;
        // Facial movement by mood: proud = chin up, brows raised;
        // sleepy = head droops, slow heavy blinks; excited = bouncy.
        head.rotation.x = mood === "proud" ? -0.16 + Math.sin(t * 2) * 0.03
          : mood === "sleepy" ? 0.34 + Math.sin(t * 0.8) * 0.06
          : Math.sin(t * 3.2) * 0.06;
      }
      const blinkCycle = mood === "sleepy" ? 1.6 : 3.4;
      const blinkPhase = (t % blinkCycle) / blinkCycle;
      const eyeOpen = mood === "sleepy"
        ? 0.35 + Math.max(0, Math.sin(t * 0.8)) * 0.3
        : blinkPhase > 0.96 ? 0.12 : 1;
      if (eyeL) eyeL.scale.y = eyeOpen;
      if (eyeR) eyeR.scale.y = eyeOpen;
      const browLift = mood === "proud" ? 0.05 : mood === "sleepy" ? -0.045 : Math.sin(t * 3.2) * 0.02;
      if (browL) { browL.position.y = 0.27 + browLift; browL.rotation.z = mood === "sleepy" ? -0.3 : 0.12; }
      if (browR) { browR.position.y = 0.27 + browLift; browR.rotation.z = mood === "sleepy" ? 0.3 : -0.12; }
      if (mouth) {
        const smile = mood === "proud" ? 1.35 : mood === "sleepy" ? 0.45 : 1 + Math.sin(t * 3.2) * 0.18;
        mouth.scale.set(smile, smile, 1);
        mouth.rotation.z = mood === "sleepy" ? 0 : Math.PI;
      }
      if (earL) earL.rotation.z = 0.12 + Math.sin(t * 3.1) * 0.06;
      if (earR) earR.rotation.z = -0.12 - Math.cos(t * 2.7) * 0.06;
      // Hearts float up and fade by scale.
      heartT += dt;
      hearts.forEach((h, i) => {
        if (heartT > 1.4) { h.visible = false; return; }
        const a = (i / hearts.length) * Math.PI * 2;
        h.position.set(
          pet.position.x + Math.cos(a) * (0.4 + heartT * 0.5),
          1.5 * stage.scale + heartT * 1.5,
          pet.position.z + Math.sin(a) * (0.4 + heartT * 0.5)
        );
        h.scale.setScalar(Math.max(0.01, 1 - heartT / 1.4));
        h.rotation.y = t * 3 + i;
      });
      trees.forEach((tree, i) => { tree.rotation.z = Math.sin(t * 0.9 + i) * 0.018; });
      clouds.forEach((c, i) => {
        c.position.x += dt * (0.25 + i * 0.05);
        if (c.position.x > 20) c.position.x = -20;
      });
      butterflies.forEach((b) => {
        const s = b.userData.seed as number;
        b.position.set(
          Math.sin(t * 0.35 + s) * (islandR - 2),
          1.5 + Math.sin(t * 1.7 + s * 2) * 0.45,
          Math.cos(t * 0.28 + s) * (islandR - 2.4)
        );
        const flap = Math.sin(t * 16 + s) * 0.95;
        (b.userData.wl as THREE.Mesh).rotation.y = flap;
        (b.userData.wr as THREE.Mesh).rotation.y = -flap;
      });
      if (pond) (pond.material as THREE.MeshStandardMaterial).opacity = 0.84 + Math.sin(t * 2) * 0.06;
      if (fire) {
        fire.scale.set(1 + Math.sin(t * 11) * 0.14, 1 + Math.sin(t * 13) * 0.2, 1);
        fire.rotation.y = t * 2.4;
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("wheel", onWheel);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const m = obj.material as THREE.Material | THREE.Material[];
          (Array.isArray(m) ? m : [m]).forEach((mm) => mm.dispose());
        }
      });
      renderer.dispose();
      mount.removeChild(el);
    };
    // Rebuild the world when identity/growth/home changes.
  }, [speciesId, streak, mood, habitatTier, accessoryIds.join(",")]);

  return <div ref={mountRef} className="h-full w-full" aria-label="Your pet's 3D habitat — drag to look around, tap your pet" role="img" />;
}

function mulberry(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Mat = (color: number | string, rough?: number) => THREE.MeshStandardMaterial;

function buildHouse(tier: number, mat: Mat): THREE.Group {
  const house = new THREE.Group();
  const wall = mat(tier >= 4 ? 0xe8e0d0 : 0xf3e2c7);
  const roofMat = mat(tier >= 4 ? 0x7c3aed : tier >= 3 ? 0x92400e : 0xc2410c);
  const w = 1.7 + tier * 0.42, h = 1.25 + tier * 0.3, d = 1.6 + tier * 0.3;
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wall);
  body.position.y = h / 2; body.castShadow = true; body.receiveShadow = true;
  house.add(body);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.82, 0.85 + tier * 0.16, 4), roofMat);
  roof.position.y = h + (0.85 + tier * 0.16) / 2 - 0.04;
  roof.rotation.y = Math.PI / 4; roof.castShadow = true;
  house.add(roof);
  // Arched door (dark inset + half-cylinder top) facing +z.
  const doorMat = mat(0x5b3a29);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.85, 0.08), doorMat);
  door.position.set(0, 0.43, d / 2 + 0.02); house.add(door);
  const arch = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.08, 14, 1, false, 0, Math.PI), doorMat);
  arch.rotation.x = Math.PI / 2; arch.rotation.z = Math.PI;
  arch.position.set(0, 0.85, d / 2 + 0.02); house.add(arch);
  // Round window with warm glow.
  const win = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.2, 0.07, 16),
    new THREE.MeshStandardMaterial({ color: 0xffd93d, emissive: 0xffb703, emissiveIntensity: 0.85 })
  );
  win.rotation.x = Math.PI / 2;
  win.position.set(w / 2 - 0.42, h - 0.38, d / 2 + 0.02); house.add(win);
  if (tier >= 2) {
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.7, 0.3), mat(0x9a3412));
    chimney.position.set(w / 2 - 0.35, h + 0.55, -0.2); chimney.castShadow = true;
    house.add(chimney);
  }
  if (tier >= 2) {
    // Second room wing (two-room house).
    const wing = new THREE.Mesh(new THREE.BoxGeometry(w * 0.62, h * 0.78, d * 0.85), wall);
    wing.position.set(w / 2 + w * 0.3, (h * 0.78) / 2, 0.1);
    wing.castShadow = true; house.add(wing);
    const wingRoof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.52, 0.6, 4), roofMat);
    wingRoof.position.set(w / 2 + w * 0.3, h * 0.78 + 0.28, 0.1);
    wingRoof.rotation.y = Math.PI / 4; wingRoof.castShadow = true; house.add(wingRoof);
    const wingWin = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.07, 14),
      new THREE.MeshStandardMaterial({ color: 0xffd93d, emissive: 0xffb703, emissiveIntensity: 0.85 }));
    wingWin.rotation.x = Math.PI / 2;
    wingWin.position.set(w / 2 + w * 0.3, h * 0.5, d * 0.43 + 0.13); house.add(wingWin);
  }
  if (tier >= 3) {
    // Second floor (whole house).
    const upper = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, h * 0.62, d * 0.8), wall);
    upper.position.set(-w * 0.08, h + h * 0.3, 0); upper.castShadow = true; house.add(upper);
  }
  if (tier >= 4) {
    // Castle towers + banners.
    const towerMat = mat(0xd6cdb8);
    [-1, 1].forEach((side) => {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.62, h + 1.5, 12), towerMat);
      tower.position.set(side * (w / 2 + 0.35), (h + 1.5) / 2, 0);
      tower.castShadow = true; house.add(tower);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.72, 0.95, 12), roofMat);
      cap.position.set(side * (w / 2 + 0.35), h + 1.95, 0); cap.castShadow = true;
      house.add(cap);
      const banner = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.8, 0.04), mat(0xdb2777));
      banner.position.set(side * (w / 2 + 0.35), h + 0.55, 0.6); house.add(banner);
    });
  }
  return house;
}

function buildPet(
  ears: string,
  extra: string,
  face: THREE.Color,
  earColor: THREE.Color,
  muzzleColor: THREE.Color,
  mat: Mat,
  accessoryIds: string[],
  stageId: string
): THREE.Group {
  const pet = new THREE.Group();
  const fur = mat(`#${face.getHexString()}`);
  const dark = mat(`#${earColor.getHexString()}`);
  const light = mat(`#${muzzleColor.getHexString()}`);
  const black = mat(0x1f2937, 0.4);

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 16), fur);
  body.position.y = 0.62; body.scale.set(1, 0.92, 1.08); body.castShadow = true;
  pet.add(body);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.46, 16, 12), light);
  belly.position.set(0, 0.55, 0.3); belly.scale.set(0.85, 0.9, 0.7); pet.add(belly);
  // Legs + paws.
  [[-0.34, 0.34], [0.34, 0.34], [-0.34, -0.36], [0.34, -0.36]].forEach(([x, z]) => {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.42, 10), fur);
    leg.position.set(x, 0.21, z); leg.castShadow = true; pet.add(leg);
    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), light);
    paw.position.set(x, 0.09, z + 0.07); paw.scale.set(1, 0.6, 1.25); pet.add(paw);
  });
  // Tail (wagged by name).
  const tail = new THREE.Group(); tail.name = "tail";
  tail.position.set(0, 0.78, -0.58);
  const tailMesh = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.78, 9), fur);
  tailMesh.position.set(0, 0.3, -0.16); tailMesh.rotation.x = -0.7; tailMesh.castShadow = true;
  tail.add(tailMesh);
  const tailTip = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), light);
  tailTip.position.set(0, 0.58, -0.42); tail.add(tailTip);
  pet.add(tail);

  const head = new THREE.Group(); head.name = "head";
  head.position.set(0, 1.32, 0.34);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.52, 22, 18), fur);
  skull.castShadow = true; head.add(skull);
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.27, 14, 12), light);
  muzzle.position.set(0, -0.14, 0.42); muzzle.scale.set(1.05, 0.78, 0.85); head.add(muzzle);
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.028, 8, 16, Math.PI), black);
  mouth.name = "mouth";
  mouth.position.set(0, -0.2, 0.62); mouth.rotation.z = Math.PI; head.add(mouth);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), black);
  nose.position.set(0, -0.05, 0.66); nose.scale.set(1.25, 0.8, 0.7); head.add(nose);
  // Eyes with shine.
  [-0.2, 0.2].forEach((x) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), black);
    eye.name = x < 0 ? "eyeL" : "eyeR";
    eye.position.set(x, 0.12, 0.46); head.add(eye);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.03), black);
    brow.name = x < 0 ? "browL" : "browR";
    brow.position.set(x, 0.27, 0.48); head.add(brow);
    const shine = new THREE.Mesh(
      new THREE.SphereGeometry(0.028, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    shine.position.set(x + 0.03, 0.17, 0.52); head.add(shine);
    const cheek = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xffa4b8, roughness: 1, transparent: true, opacity: 0.75 })
    );
    cheek.position.set(x * 1.9, -0.12, 0.4); cheek.scale.set(1, 0.7, 0.5); head.add(cheek);
  });
  // Ears by species style.
  const mkEar = (side: number) => {
    const g = new THREE.Group();
    g.name = side < 0 ? "earL" : "earR";
    if (ears === "pointy") {
      const e = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.5, 8), dark);
      e.position.y = 0.22; e.castShadow = true; g.add(e);
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 8), mat(0xffc2d4));
      inner.position.set(0, 0.18, 0.07); g.add(inner);
      g.position.set(side * 0.32, 0.42, 0);
    } else if (ears === "round") {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), dark);
      e.castShadow = true; g.add(e);
      const inner = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), light);
      inner.position.z = 0.12; g.add(inner);
      g.position.set(side * 0.4, 0.4, 0);
    } else if (ears === "floppy") {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), dark);
      e.scale.set(0.65, 1.5, 0.9); e.position.y = -0.18; e.castShadow = true; g.add(e);
      g.position.set(side * 0.48, 0.3, 0);
    } else {
      g.position.set(side * 0.32, 0.42, 0);
    }
    head.add(g);
  };
  mkEar(-1); mkEar(1);
  if (extra === "horn") {
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.55, 9), mat(0xfbbf24, 0.35));
    horn.position.set(0, 0.68, 0.14); horn.rotation.x = 0.25; head.add(horn);
  }
  if (extra === "antenna") {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 6), dark);
    stem.position.set(0, 0.66, 0); head.add(stem);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.1, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xffd93d, emissive: 0xffb703, emissiveIntensity: 1.1 })
    );
    bulb.position.set(0, 0.92, 0); head.add(bulb);
  }
  if (extra === "mane") {
    const mane = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.2, 10, 20), dark);
    mane.position.z = -0.08; mane.castShadow = true; head.add(mane);
  }
  // Legend stage: golden collar. Adult: simple collar.
  if (stageId === "adult" || stageId === "legend") {
    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.4, 0.07, 8, 20),
      mat(stageId === "legend" ? 0xf59e0b : 0x3b82f6, 0.4)
    );
    collar.rotation.x = Math.PI / 2 - 0.25;
    collar.position.set(0, -0.48, 0.02); head.add(collar);
  }
  // Accessories owned: cap / crown / glasses / cape.
  if (accessoryIds.includes("cap")) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.54, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2.4), mat(0x2563eb));
    cap.position.y = 0.1; head.add(cap);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.05, 14), mat(0x1d4ed8));
    brim.position.set(0, 0.34, 0.55); brim.scale.set(1, 1, 0.75); head.add(brim);
  }
  if (accessoryIds.includes("crown")) {
    const crown = new THREE.Group();
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.36, 0.2, 12, 1, true), mat(0xfbbf24, 0.3));
    crown.add(band);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.26, 6), mat(0xf59e0b, 0.3));
      spike.position.set(Math.cos(a) * 0.33, 0.2, Math.sin(a) * 0.33); crown.add(spike);
    }
    crown.position.set(0, 0.58, 0); crown.rotation.z = 0.1; head.add(crown);
  }
  if (accessoryIds.includes("glasses")) {
    [-0.2, 0.2].forEach((x) => {
      const lens = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.028, 8, 18), black);
      lens.position.set(x, 0.12, 0.5); head.add(lens);
    });
  }
  // Clothing unlocked by age stage (natural growth only).
  if (stageId === "baby") {
    const bandana = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.34, 12), mat(0xef4444));
    bandana.position.set(0, 0.44, -0.05); head.add(bandana);
  }
  if (stageId === "young" || stageId === "adult" || stageId === "legend") {
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.11, 9, 20), mat(0x14b8a6));
    scarf.rotation.x = Math.PI / 2 - 0.2; scarf.position.set(0, -0.5, 0.03); head.add(scarf);
    const scarfTail = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.5, 0.06), mat(0x0d9488));
    scarfTail.position.set(0.3, -0.82, 0.34); scarfTail.rotation.z = 0.15; head.add(scarfTail);
  }
  pet.add(head);
  if (stageId === "adult" || stageId === "legend") {
    const sweater = new THREE.Mesh(new THREE.SphereGeometry(0.66, 18, 14), mat(0x6366f1));
    sweater.position.set(0, 0.66, -0.04); sweater.scale.set(1, 0.88, 1.05); sweater.castShadow = true;
    pet.add(sweater);
  }
  return pet;
}

function buildHome(kind: string, tier: number, mat: Mat): THREE.Group {
  if (kind === "house") return buildHouse(tier, mat);
  const g = new THREE.Group();
  const scale = 0.8 + tier * 0.22;
  if (kind === "cage") {
    // Bird cage → aviary: barred dome, perches, feeding area tier>=2.
    const R = 1.05 * scale, H = 1.9 * scale;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.15, R + 0.22, 0.22, 24), mat(0xb08968));
    base.position.y = 0.11; base.castShadow = true; g.add(base);
    const barMat = mat(0xd4af37, 0.35);
    const bars = 18 + tier * 4;
    for (let i = 0; i < bars; i++) {
      const a = (i / bars) * Math.PI * 2;
      if (Math.abs(a - Math.PI / 2) < 0.34) continue; // open door front
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, H, 6), barMat);
      bar.position.set(Math.cos(a) * R, H / 2 + 0.2, Math.sin(a) * R); g.add(bar);
    }
    [0.25, H * 0.55, H + 0.18].forEach((y) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.035, 8, 36), barMat);
      ring.rotation.x = Math.PI / 2; ring.position.y = y; g.add(ring);
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(R, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2.6),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.4, flatShading: true, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
    dome.position.y = H + 0.18; g.add(dome);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), barMat);
    knob.position.y = H + R * 0.72 + 0.2; g.add(knob);
    // Perches (more each tier).
    for (let i = 0; i < 1 + tier; i++) {
      const perch = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, R * 1.5, 8), mat(0x8a5a3b));
      perch.rotation.z = Math.PI / 2; perch.rotation.y = i * 0.7;
      perch.position.y = 0.75 + i * 0.42 * scale; g.add(perch);
    }
    if (tier >= 2) {
      // Feeding area: seed bowl + water bowl on a side tray.
      const tray = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.5), mat(0xb08968));
      tray.position.set(R + 0.45, 0.55, 0.3); tray.castShadow = true; g.add(tray);
      [[0xffd93d, -0.22], [0x38bdf8, 0.22]].forEach(([c, dx]) => {
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.13, 0.13, 14), mat(c as number));
        bowl.position.set(R + 0.45 + (dx as number), 0.66, 0.3); g.add(bowl);
      });
    }
    if (tier >= 3) {
      const swing = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.04, 8, 20), mat(0xdb2777));
      swing.position.set(0, H - 0.35, 0); g.add(swing);
    }
    return g;
  }
  if (kind === "pond") {
    const water = new THREE.Mesh(new THREE.CylinderGeometry(1.5 * scale, 1.5 * scale, 0.16, 26),
      new THREE.MeshStandardMaterial({ color: 0x2dd4bf, roughness: 0.15, transparent: true, opacity: 0.9 }));
    water.position.y = 0.1; g.add(water);
    for (let i = 0; i < 3 + tier * 2; i++) {
      const lily = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 12), mat(0x22c55e));
      const a = i * 1.35;
      lily.position.set(Math.cos(a) * scale, 0.2, Math.sin(a) * scale); g.add(lily);
    }
    const cave = new THREE.Mesh(new THREE.SphereGeometry(0.85 * scale, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x78716c));
    cave.position.set(-0.7, 0.12, -0.7); cave.castShadow = true; g.add(cave);
    return g;
  }
  if (kind === "dock") {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.3 * scale, 1.45 * scale, 0.24, 24), mat(0x475569, 0.5));
    pad.position.y = 0.12; pad.castShadow = true; g.add(pad);
    const ringGlow = new THREE.Mesh(new THREE.TorusGeometry(1.05 * scale, 0.05, 8, 36),
      new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x06b6d4, emissiveIntensity: 1.2 }));
    ringGlow.rotation.x = Math.PI / 2; ringGlow.position.y = 0.26; g.add(ringGlow);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(1.15 * scale, 0.12, 10, 24, Math.PI), mat(0x94a3b8, 0.4));
    arch.position.y = 0.24; arch.castShadow = true; g.add(arch);
    if (tier >= 2) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.55), mat(0x64748b, 0.5));
      bench.position.set(1.5 * scale, 0.62, 0.4); bench.castShadow = true; g.add(bench);
      const screen = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 0.05),
        new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.9 }));
      screen.position.set(1.5 * scale, 1.05, 0.28); screen.rotation.x = -0.2; g.add(screen);
    }
    return g;
  }
  if (kind === "pod") {
    const saucer = new THREE.Mesh(new THREE.SphereGeometry(1.45 * scale, 22, 12), mat(0xcbd5e1, 0.35));
    saucer.scale.y = 0.42; saucer.position.y = 0.55 * scale; saucer.castShadow = true; g.add(saucer);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.85 * scale, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xa5f3fc, roughness: 0.1, transparent: true, opacity: 0.55 }));
    dome.position.y = 0.72 * scale; g.add(dome);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0xf472b6, emissive: 0xec4899, emissiveIntensity: 1.3 }));
      light.position.set(Math.cos(a) * 1.42 * scale, 0.5 * scale, Math.sin(a) * 1.42 * scale); g.add(light);
    }
    if (tier >= 2) {
      const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.9, 10), mat(0xfbbf24, 0.35));
      scope.position.set(1.5 * scale, 0.85, 0.5); scope.rotation.z = -0.8; g.add(scope);
    }
    return g;
  }
  // stable (unicorn)
  const posts = mat(0x92400e);
  [[-1, -0.7], [1, -0.7], [-1, 0.7], [1, 0.7]].forEach(([x, z]) => {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.7 * scale, 0.14), posts);
    post.position.set(x * scale, 0.85 * scale, z * scale); post.castShadow = true; g.add(post);
  });
  const roof = new THREE.Mesh(new THREE.ConeGeometry(1.85 * scale, 0.8 * scale, 4), mat(0xdb2777));
  roof.position.y = 2.05 * scale; roof.rotation.y = Math.PI / 4; roof.castShadow = true; g.add(roof);
  const back = new THREE.Mesh(new THREE.BoxGeometry(2.1 * scale, 1.5 * scale, 0.1), mat(0xf3e2c7));
  back.position.set(0, 0.85 * scale, -0.72 * scale); g.add(back);
  const hay = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.7, 12), mat(0xfde68a));
  hay.rotation.z = Math.PI / 2; hay.position.set(0.75 * scale, 0.42, 0.45); hay.castShadow = true; g.add(hay);
  return g;
}
