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
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#7ED6FF");
    scene.fog = new THREE.Fog(0xbfeaff, 30, 72);
    // Vibrant gradient sky dome (azure → turquoise → warm horizon).
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(58, 32, 18),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: {},
        vertexShader: "varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
        fragmentShader: `varying vec3 vP;
          void main(){
            float h = clamp(normalize(vP).y, -0.25, 1.0);
            vec3 horizon = vec3(0.78, 0.94, 1.0);
            vec3 mid = vec3(0.45, 0.85, 1.0);
            vec3 zenith = vec3(0.10, 0.55, 0.98);
            vec3 c = mix(horizon, mid, smoothstep(-0.22, 0.14, h));
            c = mix(c, zenith, smoothstep(0.3, 0.95, h));
            gl_FragColor = vec4(c, 1.0);
          }`,
      })
    );
    scene.add(sky);
    // Sun glow sprite.
    const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), transparent: true, depthWrite: false, fog: false,
    }));
    sunSprite.position.set(24, 20, -30); sunSprite.scale.setScalar(17);
    scene.add(sunSprite);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);

    const hemi = new THREE.HemisphereLight(0xd8f3ff, 0x5da244, 0.95);
    scene.add(hemi);
    const fill = new THREE.DirectionalLight(0xbfe3ff, 0.55);
    fill.position.set(-10, 7, 10); scene.add(fill);
    const sun = new THREE.DirectionalLight(0xffe9bd, 2.6);
    sun.position.set(9, 14, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 4;
    sun.shadow.camera.left = -12; sun.shadow.camera.right = 12;
    sun.shadow.camera.top = 12; sun.shadow.camera.bottom = -12;
    scene.add(sun);

    // Smooth-shaded PBR materials (no flat facets — that read as cheap).
    const mat = (color: number | string, rough = 0.82) =>
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });
    const islandR = 6.2 + tier * 0.62;
    const world = new THREE.Group();
    scene.add(world);

    // Island: textured vibrant grass, rounded rim, layered earth.
    const grassTop = new THREE.MeshStandardMaterial({
      map: grassTexture(), roughness: 0.95,
    });
    const grassSide = mat(0x3f9e2c, 0.95);
    const grass = new THREE.Mesh(
      new THREE.CylinderGeometry(islandR, islandR * 0.94, 0.72, 56),
      [grassSide, grassTop, grassSide]
    );
    grass.position.y = -0.36; grass.receiveShadow = true; world.add(grass);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(islandR - 0.04, 0.17, 12, 64), mat(0x46b233, 0.95));
    rim.rotation.x = Math.PI / 2; rim.position.y = -0.05; rim.receiveShadow = true; world.add(rim);
    const earth = new THREE.Mesh(
      new THREE.CylinderGeometry(islandR * 0.94, islandR * 0.34, 2.9, 48),
      new THREE.MeshStandardMaterial({ map: soilTexture(), roughness: 1 })
    );
    earth.position.y = -2.12; world.add(earth);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(islandR * 0.34, 2.4, 24), mat(0x7a6a5f, 1));
    spire.rotation.x = Math.PI; spire.position.y = -4.7; world.add(spire);
    // Curved stepping-stone path to the house, pebble borders.
    const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTexture(), roughness: 0.9 });
    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const stone = new THREE.Mesh(new THREE.CylinderGeometry(0.4 - t * 0.05, 0.44 - t * 0.05, 0.1, 18), stoneMat);
      stone.position.set(0.85 - t * 2.15 + Math.sin(t * 2.6) * 0.28, 0.05, 4.15 - t * 5.5);
      stone.scale.set(1.12, 1, 0.88); stone.rotation.y = i * 0.7;
      stone.receiveShadow = true; stone.castShadow = true; world.add(stone);
    }
    // Grass tufts + flowers (more each tier).
    const tuftMats = [mat(0x2f9e2e, 0.95), mat(0x57c93a, 0.95), mat(0x1f8a3a, 0.95)];
    const flowerMats = [mat(0xff4f9a, 0.6), mat(0xffc61a, 0.6), mat(0xa855f7, 0.6), mat(0xff6b4a, 0.6), mat(0xffffff, 0.6)];
    const stemMat = mat(0x2e8b3a, 0.9);
    const rand = mulberry(42 + tier * 7);
    for (let i = 0; i < 46 + tier * 26; i++) {
      const a = rand() * Math.PI * 2, r = 1 + rand() * (islandR - 1.3);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.abs(x) < 1.1 && z > -0.6) continue; // keep path clear
      for (let b = 0; b < 3; b++) {
        const blade = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.36 + rand() * 0.18, 6), tuftMats[(i + b) % 3]);
        blade.position.set(x + (b - 1) * 0.09, 0.18, z + (b % 2) * 0.07);
        blade.rotation.z = (b - 1) * 0.28; world.add(blade);
      }
      if (i % 3 === 0) {
        const fx = x + 0.16, fz = z + 0.08;
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.34, 6), stemMat);
        stem.position.set(fx, 0.17, fz); world.add(stem);
        const fm = flowerMats[i % flowerMats.length];
        for (let petal = 0; petal < 5; petal++) {
          const pa = (petal / 5) * Math.PI * 2;
          const pm = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), fm);
          pm.scale.set(1, 0.45, 1);
          pm.position.set(fx + Math.cos(pa) * 0.09, 0.37, fz + Math.sin(pa) * 0.09);
          world.add(pm);
        }
        const centre = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), mat(0xffdf3d, 0.55));
        centre.position.set(fx, 0.4, fz); world.add(centre);
      }
    }
    // Trees: layered canopies in varied vibrant greens, fruit/blossom dots.
    const trunkMat = new THREE.MeshStandardMaterial({ map: barkTexture(), roughness: 1 });
    const leafMats = [mat(0x1f9d43, 0.9), mat(0x35b84a, 0.9), mat(0x63cf3f, 0.9), mat(0x128a5c, 0.9)];
    const pineMats = [mat(0x0e7a4a, 0.92), mat(0x15935a, 0.92), mat(0x22b06b, 0.92)];
    const treeSpots: Array<[number, number]> = [
      [-islandR + 1.5, -2.6], [islandR - 1.6, -3.1], [-islandR + 1.9, 1.8],
      [islandR - 1.4, 2.2], [-3.4, -islandR + 1.7], [3.8, -islandR + 1.9],
      [-islandR + 2.6, -0.4], [islandR - 2.7, -0.9],
    ];
    const trees: THREE.Group[] = [];
    treeSpots.slice(0, Math.min(8, 2 + tier)).forEach(([x, z], i) => {
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.24, 1.25, 10), trunkMat);
      trunk.position.y = 0.62; trunk.castShadow = true; tree.add(trunk);
      const root = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.46, 0.22, 10), trunkMat);
      root.position.y = 0.1; tree.add(root);
      if (i % 2 === 0) {
        [[0, 1.85, 0, 0.95], [0.55, 1.55, 0.18, 0.62], [-0.52, 1.6, -0.1, 0.66], [0.1, 2.35, -0.15, 0.6], [-0.15, 1.45, 0.48, 0.52]].forEach(([cx, cy, cz, cr], k) => {
          const crown = new THREE.Mesh(new THREE.SphereGeometry(cr, 20, 16), leafMats[(i + k) % leafMats.length]);
          crown.position.set(cx, cy, cz); crown.scale.y = 0.88; crown.castShadow = true; tree.add(crown);
        });
        const fruitMat = mat(i % 4 === 0 ? 0xff4757 : 0xff9f1a, 0.45);
        for (let f = 0; f < 9; f++) {
          const a = rand() * Math.PI * 2, yy = 1.45 + rand() * 0.95;
          const fruit = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), fruitMat);
          fruit.position.set(Math.cos(a) * 0.82, yy, Math.sin(a) * 0.82); tree.add(fruit);
        }
      } else {
        for (let k = 0; k < 4; k++) {
          const cone = new THREE.Mesh(new THREE.ConeGeometry(0.92 - k * 0.19, 1.05, 18), pineMats[k % 3]);
          cone.position.y = 1.15 + k * 0.52; cone.castShadow = true; tree.add(cone);
        }
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), mat(0xffd93d, 0.5));
        tip.position.y = 3.15; tree.add(tip);
      }
      tree.position.set(x, 0, z);
      tree.scale.setScalar(0.92 + rand() * 0.4);
      world.add(tree); trees.push(tree);
    });
    // Rounded bushes with berries + toadstools.
    for (let i = 0; i < 4 + tier; i++) {
      const a = rand() * Math.PI * 2, r = islandR - 1.15 - rand() * 0.8;
      const bush = new THREE.Group();
      [[0, 0.34, 0, 0.44], [0.36, 0.26, 0.12, 0.32], [-0.34, 0.28, -0.08, 0.34]].forEach(([bx, by, bz, br], k) => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(br, 16, 12), leafMats[(i + k) % 4]);
        m.position.set(bx, by, bz); m.scale.y = 0.8; m.castShadow = true; bush.add(m);
      });
      for (let b = 0; b < 7; b++) {
        const berry = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), mat(0xff4f9a, 0.45));
        berry.position.set((rand() - 0.5) * 0.8, 0.3 + rand() * 0.35, 0.34); bush.add(berry);
      }
      bush.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      world.add(bush);
    }
    for (let i = 0; i < 3; i++) {
      const mx = -3.6 + i * 0.55, mz = 3.4 - i * 0.3;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.26, 10), mat(0xfff3d6, 0.9));
      stem.position.set(mx, 0.13, mz); world.add(stem);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(0xff4757, 0.55));
      cap.position.set(mx, 0.26, mz); cap.castShadow = true; world.add(cap);
    }
    // Picket fence with rails + lantern gate posts.
    if (tier >= 1) {
      const fenceMat = new THREE.MeshStandardMaterial({ map: woodTexture("#c98a4b", "#a96f35"), roughness: 0.9 });
      const posts = 40;
      for (let i = 0; i < posts; i++) {
        const a = (i / posts) * Math.PI * 2;
        if (Math.abs(Math.sin(a)) > 0.965 && Math.cos(a) > 0) continue;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.72, 0.06), fenceMat);
        post.position.set(Math.cos(a) * (islandR - 0.55), 0.36, Math.sin(a) * (islandR - 0.55));
        post.rotation.y = -a + Math.PI / 2; post.castShadow = true; world.add(post);
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.16, 4), fenceMat);
        tip.position.copy(post.position); tip.position.y = 0.79; tip.rotation.y = post.rotation.y + Math.PI / 4;
        world.add(tip);
      }
      [0.28, 0.55].forEach((ry) => {
        const rail = new THREE.Mesh(new THREE.TorusGeometry(islandR - 0.58, 0.035, 8, 72), fenceMat);
        rail.rotation.x = Math.PI / 2; rail.position.y = ry; world.add(rail);
      });
    }
    // Pond from Meadow Home up.
    let pond: THREE.Mesh | null = null;
    if (tier >= 2) {
      pond = new THREE.Mesh(
        new THREE.CylinderGeometry(1.35, 1.35, 0.08, 28),
        new THREE.MeshStandardMaterial({ color: 0x14c8e8, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.9 })
      );
      pond.position.set(islandR - 2.5, 0.05, 2.6); world.add(pond);
      const rockMat = mat(0x9ca3af);
      for (let i = 0; i < 6; i++) {
        const rock = new THREE.Mesh(new THREE.SphereGeometry(0.2 + rand() * 0.14, 14, 10), rockMat); rock.scale.y = 0.72;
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
        new THREE.MeshStandardMaterial({ color: 0xff8c42, emissive: 0xff6b1a, emissiveIntensity: 1.4,  })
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
    const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.96 });
    for (let i = 0; i < 5; i++) {
      const cloud = new THREE.Group();
      [[-0.85, 0, 0, 0.62], [0, 0.28, 0, 0.88], [0.85, 0.02, 0.1, 0.66], [0.25, -0.12, 0.35, 0.55]].forEach(([cx, cy, cz, cr]) => {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(cr, 20, 14), cloudMat);
        puff.position.set(cx, cy, cz); puff.scale.y = 0.68; cloud.add(puff);
      });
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
    const heartMat = new THREE.MeshStandardMaterial({ color: 0xff5d8f, emissive: 0xff2e74, emissiveIntensity: 0.55,  });
    let heartT = 99;
    for (let i = 0; i < 10; i++) {
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), heartMat);
      h.visible = false; world.add(h); hearts.push(h);
    }

    // Wave 71 clear controls. Modes: wander (default), stay, sit, eat.
    // Buttons dispatch window "pet-command"; tapping grass walks there;
    // WASD/arrows walk when the habitat is focused.
    let hopT = 99;
    let mode: "wander" | "stay" | "sit" | "eat" = "wander";
    let modeUntil = 0;
    const commandTarget = new THREE.Vector3(1.6, 0, 1.4);
    let hasCommandTarget = false;
    const clampToIsland = (v: THREE.Vector3) => {
      const maxR = Math.max(1.5, islandR - 1.6);
      const len = Math.hypot(v.x, v.z);
      if (len > maxR) { v.x *= maxR / len; v.z *= maxR / len; }
      v.y = 0;
      return v;
    };
    const onCommand = (e: Event) => {
      const cmd = (e as CustomEvent<string>).detail;
      const nowS = performance.now() / 1000;
      if (cmd === "walk") {
        mode = "wander"; hasCommandTarget = true;
        const a = Math.random() * Math.PI * 2;
        commandTarget.copy(clampToIsland(new THREE.Vector3(Math.cos(a) * 3, 0, Math.sin(a) * 2.4 + 0.8)));
      } else if (cmd === "come") {
        mode = "wander"; hasCommandTarget = true;
        commandTarget.set(0, 0, Math.max(2, islandR - 2.2));
      } else if (cmd === "sit") { mode = "sit"; modeUntil = nowS + 4; hasCommandTarget = false; }
      else if (cmd === "stay") { mode = "stay"; modeUntil = nowS + 30; hasCommandTarget = false; }
      else if (cmd === "eat") {
        mode = "eat"; modeUntil = nowS + 6; hasCommandTarget = true;
        commandTarget.copy(clampToIsland(new THREE.Vector3(islandR - 3.4, 0, 2.2)));
      } else if (cmd === "hi") {
        hopT = 0; heartT = 0; hearts.forEach((h) => (h.visible = true));
      }
    };
    window.addEventListener("pet-command", onCommand);

    // Camera orbit (drag) + zoom (wheel), gentle auto-rotate.
    let azimuth = 0.65, polar = 1.07, radius = 12.4 + tier * 0.38, autoRotate = true;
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
        return;
      }
      // Tap the grass: walk there.
      const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const hit = new THREE.Vector3();
      if (ray.ray.intersectPlane(ground, hit)) {
        mode = "wander"; hasCommandTarget = true;
        commandTarget.copy(clampToIsland(hit));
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
    el.tabIndex = 0;
    el.setAttribute("role", "application");
    el.setAttribute("aria-label", "Pet habitat. Use W A S D or arrow keys to walk your pet, drag to look around.");
    const onKey = (e: KeyboardEvent) => {
      const step = 2.2;
      const dirs: Record<string, [number, number]> = {
        w: [0, -step], arrowup: [0, -step], s: [0, step], arrowdown: [0, step],
        a: [-step, 0], arrowleft: [-step, 0], d: [step, 0], arrowright: [step, 0],
      };
      const dir = dirs[e.key.toLowerCase()];
      if (!dir) return;
      e.preventDefault();
      mode = "wander"; hasCommandTarget = true;
      commandTarget.copy(clampToIsland(new THREE.Vector3(pet.position.x + dir[0], 0, pet.position.z + dir[1])));
    };
    el.addEventListener("keydown", onKey);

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
      // Wave 71 modes: stay/sit hold still; eat walks to the pond then
      // nibbles (head down); command targets override wandering.
      const nowS = performance.now() / 1000;
      if ((mode === "stay" || mode === "sit" || mode === "eat") && nowS > modeUntil) mode = "wander";
      const holding = mode === "stay" || mode === "sit";
      wander.wait -= dt;
      const goal = hasCommandTarget ? commandTarget : wander.target;
      const toTarget = goal.clone().sub(pet.position); toTarget.y = 0;
      const dist = toTarget.length();
      let walking = false;
      if (!holding && dist > 0.25 && (hasCommandTarget || wander.wait <= 0)) {
        walking = true;
        const dir = toTarget.normalize();
        pet.position.addScaledVector(dir, dt * 1.15 * moodSpeed);
        const targetRot = Math.atan2(dir.x, dir.z);
        let diff = targetRot - pet.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        pet.rotation.y += diff * Math.min(1, dt * 5);
      } else if (!holding && hasCommandTarget && dist <= 0.25 && mode !== "eat") {
        hasCommandTarget = false;
        wander.wait = 1.2;
      } else if (!holding && !hasCommandTarget && wander.wait <= 0) {
        wander.wait = 1.6 + Math.random() * 2.2;
        const a = Math.random() * Math.PI * 2;
        const r = 1.2 + Math.random() * (islandR - 2.6);
        wander.target.set(Math.cos(a) * r, 0, Math.sin(a) * r * 0.8 + 0.8);
      }
      // Hop on tap + walk bob + idle breathing.
      hopT += dt;
      const hop = hopT < 0.55 ? Math.sin((hopT / 0.55) * Math.PI) * 0.85 : 0;
      const bob = walking ? Math.abs(Math.sin(t * 9)) * 0.09 : Math.sin(t * 2.2) * 0.03;
      pet.position.y = hop + bob - (mode === "sit" ? 0.22 * stage.scale : 0);
      pet.rotation.x = mode === "sit" ? -0.18 : 0;
      if (tail) tail.rotation.y = Math.sin(t * (walking ? 10 : 5) * moodSpeed) * (mood === "sleepy" ? 0.18 : 0.55);
      if (head) {
        head.rotation.z = Math.sin(t * 1.6 * moodSpeed) * 0.05;
        // Facial movement by mood: proud = chin up, brows raised;
        // sleepy = head droops, slow heavy blinks; excited = bouncy.
        head.rotation.x = mode === "eat" && !walking ? 0.55 + Math.sin(t * 6) * 0.12
          : mood === "proud" ? -0.16 + Math.sin(t * 2) * 0.03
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
      if (browL) { browL.position.y = 0.27 + browLift; browL.rotation.z = mood === "sleepy" ? 0.22 : 0; }
      if (browR) { browR.position.y = 0.27 + browLift; browR.rotation.z = mood === "sleepy" ? -0.22 : 0; }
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
      el.removeEventListener("keydown", onKey);
      window.removeEventListener("pet-command", onCommand);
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

/** Gabled roof prism: triangular profile extruded along z, with
 *  overhang. Gable ends get wall material, slopes get shingles. */
function gableRoof(w: number, h: number, d: number, roofMat: THREE.Material, gableMat: THREE.Material) {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0); shape.lineTo(w / 2, 0); shape.lineTo(0, h); shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  geo.translate(0, 0, -d / 2);
  const mesh = new THREE.Mesh(geo, [gableMat, roofMat]);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

function buildHouse(tier: number, mat: Mat): THREE.Group {
  const house = new THREE.Group();
  const wallColors = [0xffd9a0, 0xffcf8f, 0xffe3b3, 0xfff0d6, 0xfff3e0, 0xf3e8ff, 0xfdf4ff];
  const wall = new THREE.MeshStandardMaterial({
    map: sidingTexture(wallColors[Math.min(tier, 6)]), roughness: 0.88,
  });
  const trim = mat(0xffffff, 0.7);
  const roofPalette: Array<[string, string]> = [
    ["#e8542f", "#c53d1e"], ["#e8542f", "#c53d1e"], ["#d64541", "#b23227"],
    ["#c0392b", "#96281b"], ["#8e44ad", "#6c3483"], ["#7d3c98", "#5b2c6f"], ["#6c3483", "#4a235a"],
  ];
  const [roofA, roofB] = roofPalette[Math.min(tier, 6)];
  const roofMat = new THREE.MeshStandardMaterial({ map: shingleTexture(roofA, roofB), roughness: 0.85 });
  const w = 2.0 + tier * 0.34, h = 1.55 + tier * 0.24, d = 1.9 + tier * 0.26;
  const roofH = 0.95 + tier * 0.13;

  // Stone foundation + walls with corner trim.
  const foundation = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.16, 0.34, d + 0.16),
    new THREE.MeshStandardMaterial({ map: stoneTexture(), roughness: 1 })
  );
  foundation.position.y = 0.17; foundation.castShadow = true; foundation.receiveShadow = true;
  house.add(foundation);
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wall);
  body.position.y = 0.34 + h / 2; body.castShadow = true; body.receiveShadow = true;
  house.add(body);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    const corner = new THREE.Mesh(new THREE.BoxGeometry(0.13, h, 0.13), trim);
    corner.position.set(sx * (w / 2 - 0.02), 0.34 + h / 2, sz * (d / 2 - 0.02));
    house.add(corner);
  });
  const roof = gableRoof(w + 0.55, roofH, d + 0.5, roofMat, wall);
  roof.position.y = 0.34 + h; house.add(roof);
  const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, d + 0.55, 10), mat(roofB, 0.8));
  ridge.rotation.x = Math.PI / 2; ridge.position.y = 0.34 + h + roofH + 0.02; house.add(ridge);

  // Arched front door with frame, knob, wreath, steps, porch.
  const doorShape = new THREE.Shape();
  doorShape.moveTo(-0.31, 0); doorShape.lineTo(-0.31, 0.72);
  doorShape.absarc(0, 0.72, 0.31, Math.PI, 0, true);
  doorShape.lineTo(0.31, 0); doorShape.closePath();
  const doorFrame = new THREE.Mesh(
    new THREE.ExtrudeGeometry(doorShape, { depth: 0.07, bevelEnabled: false }), trim
  );
  doorFrame.scale.set(1.18, 1.1, 1); doorFrame.position.set(0, 0.3, d / 2);
  house.add(doorFrame);
  const door = new THREE.Mesh(
    new THREE.ExtrudeGeometry(doorShape, { depth: 0.09, bevelEnabled: false }),
    new THREE.MeshStandardMaterial({ map: woodTexture("#9c4a1f", "#7c3a16"), roughness: 0.8 })
  );
  door.position.set(0, 0.34, d / 2 + 0.01); house.add(door);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), mat(0xffc61a, 0.3));
  knob.position.set(0.2, 0.82, d / 2 + 0.14); house.add(knob);
  const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.055, 10, 22), mat(0x1f9d43, 0.9));
  wreath.position.set(0, 1.12, d / 2 + 0.13); house.add(wreath);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const berry = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), mat(0xff4757, 0.45));
    berry.position.set(Math.cos(a) * 0.16, 1.12 + Math.sin(a) * 0.16, d / 2 + 0.18);
    house.add(berry);
  }
  const porchMat = new THREE.MeshStandardMaterial({ map: woodTexture("#c98a4b", "#a96f35"), roughness: 0.9 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 0.85), porchMat);
  deck.position.set(0, 0.28, d / 2 + 0.45); deck.castShadow = true; deck.receiveShadow = true;
  house.add(deck);
  const step = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.13, 0.42), porchMat);
  step.position.set(0, 0.1, d / 2 + 0.98); step.castShadow = true; house.add(step);
  if (tier >= 1) {
    [-0.66, 0.66].forEach((px) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 1.35, 10), trim);
      post.position.set(px, 0.95, d / 2 + 0.78); post.castShadow = true; house.add(post);
    });
    const porchRoof = gableRoof(1.75, 0.42, 1.0, roofMat, trim);
    porchRoof.position.set(0, 1.68, d / 2 + 0.42); house.add(porchRoof);
    // Lanterns by the door.
    [-0.52, 0.52].forEach((lx) => {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0xffe08a, emissive: 0xffb703, emissiveIntensity: 1.5 }));
      lamp.position.set(lx, 1.32, d / 2 + 0.16); house.add(lamp);
    });
  }

  // Framed windows with muntins + flower boxes.
  const addWindow = (x: number, y: number, z: number, ry = 0, scale = 1) => {
    const win = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.68, 0.07), trim);
    frame.castShadow = true; win.add(frame);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.09),
      new THREE.MeshStandardMaterial({ color: 0xffd93d, emissive: 0xffaa00, emissiveIntensity: 0.75, roughness: 0.25 }));
    win.add(glass);
    const mv = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.58, 0.1), trim); win.add(mv);
    const mh = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.045, 0.1), trim); win.add(mh);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.14, 0.2), mat(0xc0392b, 0.85));
    box.position.set(0, -0.42, 0.08); win.add(box);
    [0xff4f9a, 0xffc61a, 0xa855f7, 0xff6b4a].forEach((c, i) => {
      const fl = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), mat(c, 0.55));
      fl.position.set(-0.21 + i * 0.14, -0.3, 0.1); win.add(fl);
      const lf = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), mat(0x2f9e2e, 0.9));
      lf.position.set(-0.14 + i * 0.14, -0.34, 0.12); win.add(lf);
    });
    win.position.set(x, y, z); win.rotation.y = ry; win.scale.setScalar(scale);
    house.add(win);
  };
  addWindow(-w / 2 + 0.52, 0.34 + h * 0.58, d / 2 + 0.03);
  addWindow(w / 2 - 0.52, 0.34 + h * 0.58, d / 2 + 0.03);
  addWindow(w / 2 + 0.03, 0.34 + h * 0.58, 0, Math.PI / 2);
  // Round attic window in the gable.
  const attic = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.05, 10, 24), trim);
  attic.position.set(0, 0.34 + h + roofH * 0.42, d / 2 + 0.27); house.add(attic);
  const atticGlass = new THREE.Mesh(new THREE.CircleGeometry(0.2, 24),
    new THREE.MeshStandardMaterial({ color: 0x9be7ff, emissive: 0x38bdf8, emissiveIntensity: 0.5, roughness: 0.2 }));
  atticGlass.position.copy(attic.position); house.add(atticGlass);

  if (tier >= 2) {
    // Second-room wing with its own gable, joined to the main body.
    const ww = w * 0.66, wh = h * 0.8, wd = d * 0.88;
    const wingX = w / 2 + ww / 2 - 0.06;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, wd), wall);
    wing.position.set(wingX, 0.34 + wh / 2, 0.05);
    wing.castShadow = true; wing.receiveShadow = true; house.add(wing);
    const wingFound = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.14, 0.34, wd + 0.14), foundation.material);
    wingFound.position.set(wingX, 0.17, 0.05); house.add(wingFound);
    const wingRoof = gableRoof(ww + 0.45, roofH * 0.8, wd + 0.42, roofMat, wall);
    wingRoof.position.set(wingX, 0.34 + wh, 0.05); house.add(wingRoof);
    addWindow(wingX, 0.34 + wh * 0.56, wd / 2 + 0.08, 0, 0.92);
  }
  if (tier >= 3) {
    // Brick chimney with cap.
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.0, 0.4),
      new THREE.MeshStandardMaterial({ map: brickTexture(), roughness: 0.95 }));
    chimney.position.set(w / 2 - 0.5, 0.34 + h + roofH * 0.72, -d * 0.18);
    chimney.castShadow = true; house.add(chimney);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.52), mat(0x8d99ae, 0.8));
    cap.position.set(chimney.position.x, chimney.position.y + 0.55, chimney.position.z);
    house.add(cap);
  }
  if (tier >= 5) {
    // Estate towers with conical caps, banners, gold finials.
    const towerMat = new THREE.MeshStandardMaterial({ map: stoneTexture(), roughness: 0.95 });
    [-1, 1].forEach((side) => {
      const tx = side * (w / 2 + (tier >= 2 ? w * 0.62 : 0.5));
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.68, h + 1.7, 20), towerMat);
      tower.position.set(tx, (h + 1.7) / 2, -0.15);
      tower.castShadow = true; tower.receiveShadow = true; house.add(tower);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.07, 10, 24), trim);
      collar.rotation.x = Math.PI / 2; collar.position.set(tx, h + 1.55, -0.15); house.add(collar);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.8, 1.1, 20), roofMat);
      cap.position.set(tx, h + 2.25, -0.15); cap.castShadow = true; house.add(cap);
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), mat(0xffc61a, 0.3));
      finial.position.set(tx, h + 2.92, -0.15); house.add(finial);
      const banner = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.85, 0.04), mat(side < 0 ? 0xff4f9a : 0x14b8a6, 0.85));
      banner.position.set(tx, h + 0.6, 0.48); house.add(banner);
      const tWin = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.4, 0.06),
        new THREE.MeshStandardMaterial({ color: 0xffd93d, emissive: 0xffaa00, emissiveIntensity: 0.9 }));
      tWin.position.set(tx, h + 1.05, 0.45); house.add(tWin);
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
  body.position.y = 0.6; body.scale.set(0.94, 0.9, 1.12); body.castShadow = true;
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
  head.position.set(0, 1.28, 0.38);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.5, 28, 22), fur);
  skull.scale.set(1, 0.96, 0.98);
  skull.castShadow = true; head.add(skull);
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.27, 14, 12), light);
  muzzle.position.set(0, -0.14, 0.42); muzzle.scale.set(1.05, 0.78, 0.85); head.add(muzzle);
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.028, 8, 16, Math.PI), black);
  mouth.name = "mouth";
  mouth.position.set(0, -0.2, 0.62); mouth.rotation.z = Math.PI; head.add(mouth);
  const tongue = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), mat(0xff7d9c, 0.5));
  tongue.position.set(0, -0.3, 0.58); tongue.scale.set(0.85, 1.15, 0.45); head.add(tongue);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), new THREE.MeshStandardMaterial({ color: 0x2b1a12, roughness: 0.3 }));
  nose.position.set(0, -0.05, 0.66); nose.scale.set(1.25, 0.8, 0.7); head.add(nose);
  // Eyes with shine.
  [-0.2, 0.2].forEach((x) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshStandardMaterial({ color: 0x201612, roughness: 0.15 }));
    eye.scale.set(0.92, 1.12, 0.75);
    eye.name = x < 0 ? "eyeL" : "eyeR";
    eye.position.set(x, 0.13, 0.45); head.add(eye);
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
  if (extra === "mask") {
    const mask = new THREE.Mesh(new THREE.SphereGeometry(0.51, 24, 16, -0.9, 1.8, 1.15, 0.62), dark);
    mask.scale.set(1, 0.96, 0.98); head.add(mask);
  }
  if (extra === "stripes") {
    [-0.22, 0, 0.22].forEach((sx) => {
      const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.045, 8, 24, Math.PI * 0.9), dark);
      stripe.position.set(sx * 0.4, 0.08, 0); stripe.rotation.set(0, sx, Math.PI * 0.05);
      head.add(stripe);
    });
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
  // Wave 83 store wearables beyond cap/crown/glasses.
  if (accessoryIds.includes("bow") || accessoryIds.includes("antenna-bow")) {
    [-0.16, 0.16].forEach((x) => {
      const wing = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.3, 8), mat(0xec4899));
      wing.position.set(x, 0.52, 0.18); wing.rotation.z = x < 0 ? 1.2 : -1.2; head.add(wing);
    });
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), mat(0xdb2777));
    knot.position.set(0, 0.52, 0.22); head.add(knot);
  }
  if (accessoryIds.includes("bell-collar")) {
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.06, 8, 20), mat(0xef4444, 0.4));
    collar.rotation.x = Math.PI / 2 - 0.25; collar.position.set(0, -0.5, 0.02); head.add(collar);
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), mat(0xfbbf24, 0.25));
    bell.position.set(0, -0.72, 0.38); head.add(bell);
  }
  if (accessoryIds.includes("bandana-plus")) {
    const bandana = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.36, 12), mat(0x7c3aed));
    bandana.position.set(0, 0.42, -0.04); head.add(bandana);
  }
  if (accessoryIds.includes("winter-scarf")) {
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.1, 12, 24), mat(0xdc2626, 0.9));
    scarf.rotation.x = Math.PI / 2 - 0.2; scarf.position.set(0, -0.52, 0.03); head.add(scarf);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.55, 0.06), mat(0xb91c1c, 0.9));
    tail.position.set(-0.3, -0.82, 0.36); tail.rotation.z = -0.15; head.add(tail);
  }
  if (accessoryIds.includes("cape")) {
    const cape = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.15, 14, 1, true), mat(0x4f46e5, 0.7));
    cape.position.set(0, -0.55, -0.34); cape.rotation.x = 0.22; head.add(cape);
  }
  // Clothing unlocked by age stage (natural growth only).
  if (stageId === "baby") {
    const bandana = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.34, 12), mat(0xef4444));
    bandana.position.set(0, 0.44, -0.05); head.add(bandana);
  }
  if (stageId === "young" || stageId === "adult" || stageId === "legend") {
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.075, 12, 24), new THREE.MeshStandardMaterial({ map: knitTexture('#14b8a6', '#0d9488'), roughness: 0.95 }));
    scarf.rotation.x = Math.PI / 2 - 0.2; scarf.position.set(0, -0.5, 0.03); head.add(scarf);
    const scarfTail = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.5, 0.06), mat(0x0d9488));
    scarfTail.position.set(0.28, -0.78, 0.36); scarfTail.scale.set(0.9, 0.85, 1); scarfTail.rotation.z = 0.15; head.add(scarfTail);
  }
  pet.add(head);
  if (stageId === "adult" || stageId === "legend") {
    const sweater = new THREE.Mesh(
      new THREE.SphereGeometry(0.64, 28, 20, Math.PI * 0.92, Math.PI * 1.16, Math.PI * 0.16, Math.PI * 0.56),
      new THREE.MeshStandardMaterial({ map: knitTexture('#6366f1', '#4f46e5'), roughness: 0.98, side: THREE.DoubleSide })
    );
    sweater.position.set(0, 0.62, -0.02); sweater.scale.set(0.97, 0.94, 1.13);
    sweater.castShadow = true; pet.add(sweater);
    const hem = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.055, 10, 28), mat(0x4338ca, 0.95));
    hem.rotation.x = Math.PI / 2; hem.position.set(0, 0.42, -0.02); hem.scale.set(1, 1.14, 1);
    pet.add(hem);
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
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.4, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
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

/* ---- Procedural canvas textures: vibrant, detailed, zero downloads ---- */
function canvasTexture(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 256) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d")!;
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function grassTexture() {
  const tex = canvasTexture((g, w, h) => {
    g.fillStyle = "#43b72e"; g.fillRect(0, 0, w, h);
    const r = mulberry(7);
    const patches = ["#57c93a", "#35a32b", "#6ed94a", "#2f9e2e", "#7ee85a"];
    for (let i = 0; i < 260; i++) {
      g.fillStyle = patches[i % patches.length];
      g.globalAlpha = 0.12 + r() * 0.22;
      g.beginPath(); g.ellipse(r() * w, r() * h, 8 + r() * 30, 5 + r() * 16, r() * 3, 0, 7); g.fill();
    }
    g.globalAlpha = 0.85;
    for (let i = 0; i < 2600; i++) {
      g.strokeStyle = patches[i % patches.length];
      const x = r() * w, y = r() * h;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 3, y - 3 - r() * 5); g.stroke();
    }
    g.globalAlpha = 1;
  }, 512, 512);
  tex.repeat.set(3, 3);
  return tex;
}
function soilTexture() {
  const tex = canvasTexture((g, w, h) => {
    const bands = ["#8a5a3b", "#75502f", "#96684a", "#66452a", "#7d5a40"];
    bands.forEach((c, i) => { g.fillStyle = c; g.fillRect(0, (h / bands.length) * i, w, h / bands.length + 2); });
    const r = mulberry(11);
    for (let i = 0; i < 700; i++) {
      g.fillStyle = r() > 0.5 ? "rgba(0,0,0,0.18)" : "rgba(255,230,200,0.14)";
      g.beginPath(); g.ellipse(r() * w, r() * h, 2 + r() * 7, 1.5 + r() * 4, r() * 3, 0, 7); g.fill();
    }
  });
  tex.repeat.set(4, 1);
  return tex;
}
function sidingTexture(base: number) {
  const hex = `#${new THREE.Color(base).getHexString()}`;
  const tex = canvasTexture((g, w, h) => {
    g.fillStyle = hex; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 22) {
      g.fillStyle = "rgba(120,72,20,0.20)"; g.fillRect(0, y + 19, w, 3);
      g.fillStyle = "rgba(255,255,255,0.35)"; g.fillRect(0, y, w, 2);
    }
  });
  tex.repeat.set(2, 2);
  return tex;
}
function shingleTexture(a: string, b: string) {
  const tex = canvasTexture((g, w, h) => {
    g.fillStyle = b; g.fillRect(0, 0, w, h);
    const rowH = 26, colW = 34;
    for (let row = 0; row * rowH < h + rowH; row++) {
      for (let col = -1; col * colW < w + colW; col++) {
        const x = col * colW + (row % 2) * colW / 2, y = row * rowH;
        g.fillStyle = (row + col) % 3 === 0 ? b : a;
        g.beginPath();
        g.moveTo(x, y); g.lineTo(x + colW - 3, y); g.lineTo(x + colW - 3, y + rowH - 4);
        g.quadraticCurveTo(x + colW / 2, y + rowH + 5, x, y + rowH - 4);
        g.closePath(); g.fill();
        g.fillStyle = "rgba(0,0,0,0.22)"; g.fillRect(x, y + rowH - 5, colW - 3, 3);
      }
    }
  });
  tex.repeat.set(3, 2);
  return tex;
}
function stoneTexture() {
  const tex = canvasTexture((g, w, h) => {
    g.fillStyle = "#8d99ae"; g.fillRect(0, 0, w, h);
    const r = mulberry(23);
    const tones = ["#a8b2c1", "#98a4b5", "#b6bfcc", "#8794a8"];
    for (let i = 0; i < 90; i++) {
      g.fillStyle = tones[i % tones.length];
      g.beginPath(); g.ellipse(r() * w, r() * h, 12 + r() * 26, 8 + r() * 16, r() * 3, 0, 7); g.fill();
      g.strokeStyle = "rgba(60,70,85,0.35)"; g.stroke();
    }
  });
  tex.repeat.set(2, 1);
  return tex;
}
function woodTexture(a: string, b: string) {
  return canvasTexture((g, w, h) => {
    g.fillStyle = a; g.fillRect(0, 0, w, h);
    const r = mulberry(31);
    for (let x = 0; x < w; x += 42) {
      g.fillStyle = "rgba(70,40,10,0.4)"; g.fillRect(x, 0, 3, h);
      for (let i = 0; i < 9; i++) {
        g.strokeStyle = b; g.globalAlpha = 0.5;
        const gx = x + 5 + r() * 34;
        g.beginPath(); g.moveTo(gx, 0);
        g.bezierCurveTo(gx + 4, h * 0.33, gx - 4, h * 0.66, gx + 2, h); g.stroke();
      }
      g.globalAlpha = 1;
    }
  });
}
function barkTexture() {
  const tex = canvasTexture((g, w, h) => {
    g.fillStyle = "#7c4a2d"; g.fillRect(0, 0, w, h);
    const r = mulberry(41);
    for (let i = 0; i < 130; i++) {
      g.strokeStyle = i % 2 ? "#5f3820" : "#96684a";
      g.lineWidth = 2 + r() * 4;
      const x = r() * w;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (r() - 0.5) * 22, h); g.stroke();
    }
  });
  tex.repeat.set(1, 2);
  return tex;
}
function brickTexture() {
  return canvasTexture((g, w, h) => {
    g.fillStyle = "#e8dcc8"; g.fillRect(0, 0, w, h);
    const bh = 24, bw = 52;
    for (let row = 0; row * bh < h; row++) {
      for (let col = -1; col * bw < w; col++) {
        g.fillStyle = (row + col) % 3 === 0 ? "#a93226" : "#c0392b";
        g.fillRect(col * bw + (row % 2) * bw / 2 + 2, row * bh + 2, bw - 4, bh - 4);
      }
    }
  });
}
function knitTexture(a: string, b: string) {
  const tex = canvasTexture((g, w, h) => {
    g.fillStyle = a; g.fillRect(0, 0, w, h);
    g.strokeStyle = b; g.lineWidth = 3;
    for (let y = 8; y < h; y += 16) {
      for (let x = 0; x < w; x += 16) {
        g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 8, y + 6); g.lineTo(x + 16, y - 6); g.stroke();
      }
    }
    g.fillStyle = "rgba(255,255,255,0.85)"; g.fillRect(0, h * 0.62, w, 9);
    g.fillStyle = "#ffc61a"; g.fillRect(0, h * 0.62 + 12, w, 6);
  });
  tex.repeat.set(3, 2);
  return tex;
}
function glowTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(128, 128, 8, 128, 128, 128);
  grad.addColorStop(0, "rgba(255,246,200,1)");
  grad.addColorStop(0.25, "rgba(255,220,120,0.75)");
  grad.addColorStop(1, "rgba(255,200,80,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
