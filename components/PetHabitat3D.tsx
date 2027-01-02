"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { avatarChoiceById } from "@/lib/avatar";
import { evolutionStageForStreak, habitatTierInfo, homeKindForSpecies } from "@/lib/petHabitat";
import { buildPetModel, canvasTexture, type PetMat as Mat } from "@/lib/petModel";
import { nextPetActivity, petVisualLine, petVisualState, petClipRole, type PetActivity } from "@/lib/petLife";
import { riggedPetFor, riggedScale, gaitStride, advancePhase } from "@/lib/riggedPet";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/**
 * 3D pet habitat (Dec 23 2026): a small natural enclosure that grows
 * with coin upgrades — little house → garden → pond meadow → forest
 * lodge → sky castle. The pet is procedural low-poly in its species
 * colours, scaled by evolution stage (streak milestones). Wave 104:
 * fully autonomous — NO controls of any kind. It walks itself around
 * its home, reads in the library, eats, naps, plays and explores.
 * You just watch; studying (coins) improves its life. Camera drifts
 * slowly on its own. Smooth motion only — zero camera shake.
 * Wave 105: species with a rigged Blender-quality model (dog, cat, lion, tiger,
 * bear, deer, hamster — see lib/riggedPet.ts) load their GLB and
 * walk with a phase-locked gait (clip phase = distance ÷ stride,
 * feet planted, no sliding). The procedural pet is only the
 * loading placeholder / fallback for species with no rigged model.
 * Detailed but light: shared geometries/materials, capped DPR,
 * one rAF loop, full cleanup on unmount.
 */
export default function PetHabitat3D({
  speciesId,
  streak,
  mood,
  habitatTier,
  accessoryIds = [],
  petName = "Your pet",
  onActivity,
}: {
  speciesId: string;
  streak: number;
  mood: "proud" | "excited" | "sleepy";
  habitatTier: number;
  accessoryIds?: string[];
  petName?: string;
  /** Wave 104: reports what the pet chose to do, for the status line. */
  onActivity?: (line: string) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const activityRef = useRef(onActivity);
  activityRef.current = onActivity;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const tier = habitatTierInfo(habitatTier).tier;
    const stage = evolutionStageForStreak(streak);
    const choice = avatarChoiceById(speciesId);
    const face = new THREE.Color(choice?.face ?? "#EA580C");
    const ear = new THREE.Color(choice?.earColor ?? "#7C2D12");
    const muzzle = new THREE.Color(choice?.muzzle ?? "#FFF7ED");

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    // Wave 113 perf: DPR 2 on a phone = 4x the pixels + 2048 soft
    // shadows was the lag/glitch. Cap at 1.5 (1.25 on small/coarse
    // screens) and adapt down further if frames run long (below).
    const coarse = window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth < 640;
    const dpr = Math.min(coarse ? 1.25 : 1.5, window.devicePixelRatio || 1);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x7ed6ff, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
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

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.32;
    const hemi = new THREE.HemisphereLight(0xd8f3ff, 0x5da244, 0.8);
    scene.add(hemi);
    const fill = new THREE.DirectionalLight(0xbfe3ff, 0.55);
    fill.position.set(-10, 7, 10); scene.add(fill);
    const sun = new THREE.DirectionalLight(0xffe9bd, 2.6);
    sun.position.set(9, 14, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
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
      stone.receiveShadow = true; world.add(stone);
    }
    // Grass tufts + flowers (more each tier). Wave 113: INSTANCED —
    // this scatter used to be ~400 individual meshes (a draw call
    // each, redrawn in the shadow pass too): the main lag source.
    // Same look, ~8 draw calls total.
    const rand = mulberry(42 + tier * 7);
    {
      const dummy = new THREE.Object3D();
      const tuftColors = [0x2f9e2e, 0x57c93a, 0x1f8a3a];
      const flowerColors = [0xff4f9a, 0xffc61a, 0xa855f7, 0xff6b4a, 0xffffff];
      const bladeXf: Array<Array<[number, number, number, number, number]>> = [[], [], []];
      const stemXf: Array<[number, number]> = [];
      const petalXf: Array<Array<[number, number]>> = flowerColors.map(() => []);
      const centreXf: Array<[number, number]> = [];
      for (let i = 0; i < 46 + tier * 26; i++) {
        const a = rand() * Math.PI * 2, r = 1 + rand() * (islandR - 1.3);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (Math.abs(x) < 1.1 && z > -0.6) continue; // keep path clear
        for (let b = 0; b < 3; b++) {
          bladeXf[(i + b) % 3].push([x + (b - 1) * 0.09, z + (b % 2) * 0.07, (b - 1) * 0.28, 0.36 + rand() * 0.18, 0]);
        }
        if (i % 3 === 0) {
          const fx = x + 0.16, fz = z + 0.08;
          stemXf.push([fx, fz]);
          for (let petal = 0; petal < 5; petal++) {
            const pa = (petal / 5) * Math.PI * 2;
            petalXf[i % flowerColors.length].push([fx + Math.cos(pa) * 0.09, fz + Math.sin(pa) * 0.09]);
          }
          centreXf.push([fx, fz]);
        }
      }
      const addInstanced = (
        geo: THREE.BufferGeometry, material: THREE.Material,
        list: Array<[number, number] | [number, number, number, number, number]>,
        place: (d: THREE.Object3D, item: number[]) => void,
      ) => {
        if (!list.length) return;
        const inst = new THREE.InstancedMesh(geo, material, list.length);
        list.forEach((item, idx) => { dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); place(dummy, item as number[]); dummy.updateMatrix(); inst.setMatrixAt(idx, dummy.matrix); });
        inst.instanceMatrix.needsUpdate = true;
        world.add(inst);
      };
      bladeXf.forEach((list, ci) => addInstanced(
        new THREE.ConeGeometry(0.045, 1, 6), mat(tuftColors[ci], 0.95), list,
        (d, [x, z, tilt, h]) => { d.position.set(x, h / 2, z); d.rotation.z = tilt; d.scale.set(1, h, 1); },
      ));
      addInstanced(new THREE.CylinderGeometry(0.022, 0.028, 0.34, 6), mat(0x2e8b3a, 0.9), stemXf,
        (d, [x, z]) => d.position.set(x, 0.17, z));
      petalXf.forEach((list, ci) => addInstanced(
        new THREE.SphereGeometry(0.075, 10, 8), mat(flowerColors[ci], 0.6), list,
        (d, [x, z]) => { d.position.set(x, 0.37, z); d.scale.set(1, 0.45, 1); },
      ));
      addInstanced(new THREE.SphereGeometry(0.06, 10, 8), mat(0xffdf3d, 0.55), centreXf,
        (d, [x, z]) => d.position.set(x, 0.4, z));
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
      const postXf: Array<[number, number, number]> = [];
      for (let i = 0; i < posts; i++) {
        const a = (i / posts) * Math.PI * 2;
        if (Math.abs(Math.sin(a)) > 0.965 && Math.cos(a) > 0) continue;
        postXf.push([Math.cos(a) * (islandR - 0.55), Math.sin(a) * (islandR - 0.55), -a + Math.PI / 2]);
      }
      const dummy = new THREE.Object3D();
      const postInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 0.72, 0.06), fenceMat, postXf.length);
      const tipInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.1, 0.16, 4), fenceMat, postXf.length);
      postXf.forEach(([x, z, ry], idx) => {
        dummy.rotation.set(0, ry, 0); dummy.scale.set(1, 1, 1);
        dummy.position.set(x, 0.36, z); dummy.updateMatrix(); postInst.setMatrixAt(idx, dummy.matrix);
        dummy.rotation.y = ry + Math.PI / 4;
        dummy.position.set(x, 0.79, z); dummy.updateMatrix(); tipInst.setMatrixAt(idx, dummy.matrix);
      });
      postInst.instanceMatrix.needsUpdate = true;
      tipInst.instanceMatrix.needsUpdate = true;
      world.add(postInst, tipInst);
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


    // Wave 104 life places: library nook (bookshelf + rug + cushion),
    // food bowl, sunny nap bed. More books as the home tier grows —
    // Coins literally improve its life.
    {
      const shelfMat = new THREE.MeshStandardMaterial({ map: woodTexture("#8a5a3b", "#6f4527"), roughness: 0.9 });
      const shelf = new THREE.Group();
      const back = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.9, 0.12), shelfMat);
      back.position.y = 0.95; back.castShadow = true; shelf.add(back);
      [-0.82, 0.82].forEach((x) => {
        const side = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.9, 0.42), shelfMat);
        side.position.set(x, 0.95, 0.16); side.castShadow = true; shelf.add(side);
      });
      const bookColors = [0xff4757, 0xff9f1a, 0xffd93d, 0x2ed573, 0x1e90ff, 0xa855f7, 0xff4f9a, 0x14b8a6];
      const bookRand = mulberry(99);
      [0.32, 0.92, 1.52].forEach((shelfY, row) => {
        const board = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.09, 0.44), shelfMat);
        board.position.set(0, shelfY, 0.16); board.castShadow = true; shelf.add(board);
        const count = 5 + tier * 2 - row;
        let bx = -0.68;
        for (let i = 0; i < count && bx < 0.62; i++) {
          const bw = 0.1 + bookRand() * 0.07, bh = 0.38 + bookRand() * 0.14;
          const book = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.3), mat(bookColors[(i + row * 3) % bookColors.length], 0.7));
          book.position.set(bx + bw / 2, shelfY + 0.045 + bh / 2, 0.16);
          if (i === count - 1) book.rotation.z = -0.18;
          shelf.add(book);
          bx += bw + 0.025;
        }
      });
      const roofBoard = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.1, 0.52), shelfMat);
      roofBoard.position.set(0, 1.95, 0.16); roofBoard.castShadow = true; shelf.add(roofBoard);
      shelf.position.set(islandR * 0.52, 0, -islandR * 0.5);
      shelf.rotation.y = -0.65;
      world.add(shelf);
      const rug = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.05, 28), mat(0xdb2777, 0.95));
      rug.position.set(islandR * 0.42, 0.03, -islandR * 0.36); rug.receiveShadow = true; world.add(rug);
      const rugInner = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.06, 28), mat(0xf9a8d4, 0.95));
      rugInner.position.copy(rug.position); rugInner.position.y = 0.035; world.add(rugInner);
      // Food + water bowls.
      [[0xff6b4a, 0], [0x38bdf8, 0.62]].forEach(([c, dx]) => {
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.22, 0.2, 18), mat(c as number, 0.5));
        bowl.position.set(islandR * 0.52 + (dx as number), 0.1, islandR * 0.34);
        world.add(bowl);
        const fillTop = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 18), mat(c === 0x38bdf8 ? 0x7dd3fc : 0xb45309, 0.6));
        fillTop.position.set(bowl.position.x, 0.2, bowl.position.z); world.add(fillTop);
      });
      // Sunny nap bed: round cushion + blanket roll.
      const bed = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.95, 0.24, 24), mat(0x6366f1, 0.95));
      bed.position.set(islandR * 0.12, 0.12, islandR * 0.52); bed.receiveShadow = true; world.add(bed);
      const bedTop = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.1, 24), mat(0xa5b4fc, 0.95));
      bedTop.position.set(bed.position.x, 0.26, bed.position.z); world.add(bedTop);
    }

    // ---- The pet ----
    const pet = buildPetModel(choice?.ears ?? "pointy", choice?.extra ?? "none", face, ear, muzzle, mat, accessoryIds, stage.id);
    pet.scale.setScalar(stage.scale);
    const petGroup = new THREE.Group();
    petGroup.position.set(1.6, 0, 1.4);
    petGroup.add(pet);
    world.add(petGroup);
    const bookProp = new THREE.Group();
    {
      const cover = mat(0x7c3aed, 0.6), pages = mat(0xfff7ed, 0.9);
      [-1, 1].forEach((side) => {
        const half = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.56), cover);
        half.position.x = side * 0.2; half.rotation.z = side * -0.22; bookProp.add(half);
        const page = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.03, 0.52), pages);
        page.position.set(side * 0.2, 0.035, 0); page.rotation.z = side * -0.22; bookProp.add(page);
      });
    }
    bookProp.position.set(0, 0.32, 0.95);
    bookProp.rotation.x = -0.5;
    bookProp.visible = false;
    petGroup.add(bookProp);
    const tail = pet.getObjectByName("tail");
    const head = pet.getObjectByName("head");
    const earL = pet.getObjectByName("earL"), earR = pet.getObjectByName("earR");
    const eyeL = pet.getObjectByName("eyeL"), eyeR = pet.getObjectByName("eyeR");
    const browL = pet.getObjectByName("browL"), browR = pet.getObjectByName("browR");
    const mouth = pet.getObjectByName("mouth");
    const moodSpeed = mood === "sleepy" ? 0.35 : mood === "proud" ? 1.25 : 1;

    // Wave 105: rigged Blender-quality model for species that have
    // one. Loads on demand; procedural pet shows until it arrives,
    // then swaps out. Load failure keeps the procedural pet (honest
    // fallback, never a broken scene).
    const riggedSpec = riggedPetFor(speciesId);
    let rigged: {
      mixer: THREE.AnimationMixer;
      actions: Record<string, THREE.AnimationAction>;
      durations: Record<string, number>;
      weights: Record<string, number>;
      scale: number;
      /** Role -> actual clip name in this GLB (resolved once). */
      roleName: Partial<Record<string, string>>;
      neck: THREE.Object3D | null;
      neckPitch: number;
    } | null = null;
    let disposed = false;
    if (riggedSpec) {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      loader.load(riggedSpec.url, (gltf) => {
        if (disposed) return;
        const model = gltf.scene;
        const scale = riggedScale(riggedSpec, stage.scale);
        model.scale.setScalar(scale);
        model.traverse((o) => {
          if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = false; }
        });
        // Collar on the neck bone when the store/stage gives one.
        if (accessoryIds.length > 0 || stage.id === "adult" || stage.id === "legend") {
          let neck: THREE.Object3D | null = null;
          model.traverse((o) => { if (!neck && /neck/i.test(o.name)) neck = o; });
          if (neck) {
            const collar = new THREE.Mesh(
              new THREE.TorusGeometry(0.095, 0.02, 10, 24),
              mat(stage.id === "legend" ? 0xf59e0b : 0x3b82f6, 0.4)
            );
            collar.rotation.x = Math.PI / 2.4;
            (neck as THREE.Object3D).add(collar);
          }
        }
        petGroup.add(model);
        pet.visible = false; // rigged model replaces the procedural draft
        const mixer = new THREE.AnimationMixer(model);
        const actions: Record<string, THREE.AnimationAction> = {};
        const durations: Record<string, number> = {};
        const weights: Record<string, number> = {};
        for (const clip of gltf.animations) {
          const act = mixer.clipAction(clip);
          act.enabled = false; // Wave 113: only blended clips evaluate
          act.setEffectiveWeight(0);
          act.play();
          actions[clip.name] = act;
          durations[clip.name] = clip.duration;
          weights[clip.name] = 0;
        }
        const roleName: Partial<Record<string, string>> = {};
        for (const [role, names] of Object.entries(riggedSpec.clips)) {
          const found = names.find((n) => actions[n]);
          if (found) roleName[role] = found;
        }
        let neckBone: THREE.Object3D | null = null;
        model.traverse((o) => { if (!neckBone && o.name === "neck1") neckBone = o; });
        if (!neckBone) model.traverse((o) => { if (!neckBone && /^neck/i.test(o.name)) neckBone = o; });
        rigged = { mixer, actions, durations, weights, scale, roleName, neck: neckBone, neckPitch: 0 };
      }, undefined, () => { /* keep procedural pet */ });
    }

    // Wave 104: autonomous life. NO controls — no buttons, no
    // tap-to-walk, no WASD, no drag camera. The pet chooses what to
    // do next, walks there itself, and does it. Hearts appear on
    // their own when it is happy (playing / finishing a book).
    const hearts: THREE.Mesh[] = [];
    const heartMat = new THREE.MeshStandardMaterial({ color: 0xff5d8f, emissive: 0xff2e74, emissiveIntensity: 0.55 });
    let heartT = 99;
    for (let i = 0; i < 10; i++) {
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), heartMat);
      h.visible = false; world.add(h); hearts.push(h);
    }
    const burstHearts = () => { heartT = 0; hearts.forEach((h) => (h.visible = true)); };

    let activity: PetActivity = nextPetActivity(null, () => 0); // start: library
    let phase: "walking" | "doing" = "walking";
    let phaseLeft = activity.seconds;
    let reportedKey = "";
    const goal = new THREE.Vector3();
    const setGoal = () => goal.set(activity.place[0] * islandR, 0, activity.place[1] * islandR);
    setGoal();
    // Wave 113: subtitle follows the measured visual state (speed +
    // phase + actual rest clip), so it never says "reading" while
    // walking or "heading there" while standing still.
    const reportVisual = (visual: ReturnType<typeof petVisualState>) => {
      const restClip = rigged?.roleName.rest ?? null;
      const key = `${activity.id}|${visual}|${restClip ?? ""}`;
      if (key === reportedKey) return;
      reportedKey = key;
      activityRef.current?.(petVisualLine(petName, activity, visual, restClip));
    };
    reportVisual("standing");

    // Camera drifts slowly on its own — nothing to operate.
    let azimuth = 0.65;
    const polar = 1.07, radius = 12.4 + tier * 0.38;
    const el = renderer.domElement;
    el.style.display = "block";
    el.setAttribute("aria-hidden", "true");

    let lastW = 0, lastH = 0;
    const resize = () => {
      const w = mount.clientWidth || 640, h = mount.clientHeight || 420;
      // Wave 120 flicker fix: mobile URL-bar show/hide fires resize
      // with tiny height deltas; reallocating the canvas each time
      // flashes. Ignore sub-24px height-only jitter.
      if (w === lastW && Math.abs(h - lastH) < 24) return;
      lastW = w; lastH = h;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    // Wave 113: don't burn battery/GPU when offscreen or tab hidden.
    let onScreen = true;
    const io = new IntersectionObserver((e) => { onScreen = e[0]?.isIntersecting ?? true; });
    io.observe(mount);

    const clock = new THREE.Clock();
    let raf = 0;
    let simTime = 0;
    let frameMsEma = 16, framesSinceAdapt = 0;
    // Wave 105 gait state: body speed eases in/out, heading turns at
    // a limited rate, and clip phase is driven by distance travelled
    // (phase-locked — planted feet do not slide).
    let bodySpeed = 0;
    let walkPhase = 0;
    let runPhase = 0;
    let clipClock = 0; // seconds in current doing-activity, for sit/eat segments
    let lastActivityId: string | null = null;
    const moveGoalV = new THREE.Vector3();
    const toTargetV = new THREE.Vector3();
    const dirV = new THREE.Vector3();
    const animate = () => {
      raf = requestAnimationFrame(animate);
      if (!onScreen || document.hidden) { clock.getDelta(); return; }
      const rawDt = clock.getDelta();
      const dt = Math.min(0.05, rawDt);
      simTime += dt;
      const t = simTime;
      // Wave 120: NO adaptive DPR — setPixelRatio+resize reallocates
      // the drawing buffer and visibly flickers on phones (Aarav).
      // Fixed capped DPR above is the perf/quality balance.
      void frameMsEma; void framesSinceAdapt;
      azimuth += dt * 0.045;
      camera.position.set(
        Math.sin(polar) * Math.sin(azimuth) * radius,
        Math.cos(polar) * radius + 1.6,
        Math.sin(polar) * Math.cos(azimuth) * radius
      );
      camera.lookAt(0, 1.1, 0);

      // Autonomous routine: walk to the chosen place, do the thing
      // for a while, choose the next thing. Nobody steers.
      // Wave 105 movement: speed eases in/out (accel/decel), heading
      // turns at a limited rate and slows in sharp turns, arrival
      // slows down — and the walk clip phase advances by distance
      // travelled, so feet stay planted (no sliding).
      const cruise = rigged && riggedSpec
        ? Math.min(1.6, Math.max(0.55, riggedSpec.nativeWalkSpeed * rigged.scale)) * (mood === "sleepy" ? 0.6 : 1)
        : 1.25 * moodSpeed;
      const playCircling = phase === "doing" && activity.id === "play" && !!rigged;
      if (playCircling) moveGoalV.set(goal.x + Math.cos(t * 0.9) * 1.5, 0, goal.z + Math.sin(t * 0.9) * 1.5);
      else moveGoalV.copy(goal);
      const toTarget = toTargetV.copy(moveGoalV).sub(petGroup.position); toTarget.y = 0;
      const dist = toTarget.length();
      let walking = false;
      let wantSpeed = 0;
      if (phase === "walking" || playCircling) {
        if (playCircling || dist > 0.32) {
          walking = true;
          wantSpeed = playCircling
            ? cruise * 2.1
            : Math.min(cruise, Math.max(0.3, dist * 1.1)); // arrive slowdown
          const dir = dirV.copy(toTarget).normalize();
          const targetRot = Math.atan2(dir.x, dir.z);
          let diff = targetRot - petGroup.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const maxTurn = 2.6 * dt * (bodySpeed < 0.4 ? 1.35 : 1);
          petGroup.rotation.y += Math.max(-maxTurn, Math.min(maxTurn, diff));
          // Slow for sharp turns so feet stay planted through the turn.
          wantSpeed *= Math.max(0.18, Math.cos(Math.min(Math.abs(diff), Math.PI / 2)));
        } else if (bodySpeed < 0.12) {
          phase = "doing";
          phaseLeft = activity.seconds * (mood === "sleepy" && activity.id === "nap" ? 1.6 : 1);
          clipClock = 0;
          if (activity.id === "play" || activity.id === "read") burstHearts();
        }
      }
      const accel = wantSpeed > bodySpeed ? 2.6 : 3.4;
      bodySpeed += Math.max(-accel * dt, Math.min(accel * dt, wantSpeed - bodySpeed));
      if (bodySpeed > 0.001) {
        const step = bodySpeed * dt;
        petGroup.position.x += Math.sin(petGroup.rotation.y) * step;
        petGroup.position.z += Math.cos(petGroup.rotation.y) * step;
        if (rigged && riggedSpec) {
          const walkDur = rigged.durations[riggedSpec.clips.walk.find((n) => rigged!.durations[n]) ?? "walk"] ?? 0.667;
          const runDur = rigged.durations[riggedSpec.clips.run.find((n) => rigged!.durations[n]) ?? "run"] ?? 0.375;
          walkPhase = advancePhase(walkPhase, step,
            gaitStride(riggedSpec.nativeWalkSpeed, rigged.scale, walkDur));
          runPhase = advancePhase(runPhase, step,
            gaitStride(riggedSpec.nativeRunSpeed, rigged.scale, runDur));
        }
        walking = walking || bodySpeed > 0.06;
      }
      if (phase === "doing" && !playCircling) {
        phaseLeft -= dt;
        clipClock += dt;
        // Face the interesting thing: bookshelf, bowls, house.
        const faceYaw = activity.id === "read" ? 2.5 : activity.id === "home" ? -2.6
          : activity.id === "eat" || activity.id === "drink" ? 1.35 : petGroup.rotation.y;
        let diff = faceYaw - petGroup.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const maxTurn = 2.2 * dt;
        petGroup.rotation.y += Math.max(-maxTurn, Math.min(maxTurn, diff));
      }
      if (phase === "doing") {
        if (playCircling) phaseLeft -= dt;
        if (phaseLeft <= 0) {
          activity = nextPetActivity(activity.id);
          phase = "walking";
          setGoal();
        }
      }
      if (activity.id !== lastActivityId) { lastActivityId = activity.id; clipClock = 0; }
      const doing = phase === "doing";
      const visual = petVisualState(phase, bodySpeed, cruise);
      reportVisual(visual);
      bookProp.visible = visual === "doing" && activity.id === "read";
      if (bookProp.visible) bookProp.rotation.z = Math.sin(t * 1.4) * 0.05; // page turns
      // Wave 105: rigged clip blending. Walk/run phase is locked to
      // distance travelled; doing clips run on their own clocks with
      // ~0.3s crossfades. Sit uses its segmented timeline (sit down
      // 1–2s, hold, stand near the end of the activity).
      if (rigged && riggedSpec) {
        // Same role mapping the subtitle uses (lib/petLife) — the
        // words and the clip are chosen from one source of truth.
        const role = petClipRole(activity, visual);
        const roleClip: Record<string, number> = {};
        if (visual === "walking" || visual === "running") {
          const runBlend = Math.max(0, Math.min(1,
            (bodySpeed - cruise * 1.3) / Math.max(0.01, cruise * 1.6)));
          roleClip.walk = 1 - runBlend;
          roleClip[role === "play" ? "play" : "run"] = runBlend;
        } else {
          roleClip[role] = 1;
        }
        const target: Record<string, number> = {};
        for (const [r, w] of Object.entries(roleClip)) {
          const name = rigged.roleName[r];
          if (name) target[name] = (target[name] ?? 0) + w;
        }
        if (Object.keys(target).length === 0 && rigged.roleName.idle) {
          target[rigged.roleName.idle] = 1;
        }
        const k = 1 - Math.exp(-dt / 0.13);
        let sum = 0;
        for (const name of Object.keys(rigged.weights)) {
          rigged.weights[name] += ((target[name] ?? 0) - rigged.weights[name]) * k;
          sum += rigged.weights[name];
        }
        for (const [name, act] of Object.entries(rigged.actions)) {
          const dur = rigged.durations[name] ?? 1;
          const wgt = (rigged.weights[name] ?? 0) / Math.max(sum, 0.0001);
          act.enabled = wgt > 0.002;
          if (!act.enabled) continue;
          act.setEffectiveWeight(wgt);
          if (name === rigged.roleName.walk) act.time = (walkPhase % 1) * dur;
          else if (name === rigged.roleName.run || name === rigged.roleName.play) act.time = (runPhase % 1) * dur;
          else if (name === "sit") {
            // Segmented sit: down 1–2s, hold (gentle), up before leaving.
            const remain = phase === "doing" ? phaseLeft : 0;
            act.time = remain < 1.1 && phase === "doing"
              ? Math.min(dur - 0.05, 5.55 + (1.1 - remain) * 1.25)
              : Math.min(2.15 + Math.sin(clipClock * 0.45) * 0.3, 1 + clipClock);
          } else if (name === "idle") {
            // Idle clips don't loop cleanly — ping-pong the middle.
            const lo = Math.min(1.35, dur * 0.45), hi = Math.max(lo + 0.1, dur - 0.1);
            const span = hi - lo, cyc = (t * 0.55) % (span * 2);
            act.time = lo + (cyc < span ? cyc : span * 2 - cyc);
          } else {
            act.time = clipClock % dur;
          }
        }
        rigged.mixer.update(0);
        // Head-down overlay: lion/tiger eat+sniff clips are idle, so
        // pitch the neck down at the bowl/garden/book — the subtitle
        // ("eating from its bowl") then matches what you see.
        const wantPitch = visual === "doing" && activity.headDown ? 0.42 : 0;
        rigged.neckPitch += (wantPitch - rigged.neckPitch) * (1 - Math.exp(-dt / 0.25));
        if (rigged.neck && rigged.neckPitch > 0.001) {
          rigged.neck.rotateX(rigged.neckPitch);
        }
      }
      const playHop = doing && activity.pose === "hop" ? Math.abs(Math.sin(t * 5.2)) * 0.5 : 0;
      const bob = walking ? Math.abs(Math.sin(t * 9)) * 0.09 : Math.sin(t * 2.2) * 0.03;
      const sitDrop = doing && activity.pose === "sit" ? 0.22 * stage.scale : 0;
      const lieDrop = doing && activity.pose === "lie" ? 0.34 * stage.scale : 0;
      if (!rigged) {
        pet.position.y = playHop + bob - sitDrop - lieDrop + (doing && activity.id === "nap" ? 0.18 : 0);
        pet.rotation.x = doing && activity.pose === "sit" ? -0.18
          : doing && activity.pose === "lie" ? 0.12 : 0;
      }
      if (!rigged && tail) tail.rotation.y = Math.sin(t * (walking ? 10 : 5) * moodSpeed) * (mood === "sleepy" ? 0.18 : 0.55);
      if (!rigged && head) {
        head.rotation.z = Math.sin(t * 1.6 * moodSpeed) * 0.05;
        // Facial movement by mood: proud = chin up, brows raised;
        // sleepy = head droops, slow heavy blinks; excited = bouncy.
        head.rotation.x = doing && activity.headDown ? 0.5 + Math.sin(t * (activity.id === "read" ? 1.4 : 6)) * 0.1
          : mood === "proud" ? -0.16 + Math.sin(t * 2) * 0.03
          : mood === "sleepy" ? 0.34 + Math.sin(t * 0.8) * 0.06
          : Math.sin(t * 3.2) * 0.06;
      }
      const blinkCycle = mood === "sleepy" ? 1.6 : 3.4;
      const blinkPhase = (t % blinkCycle) / blinkCycle;
      const eyeOpen = doing && activity.id === "nap" ? 0.08
        : mood === "sleepy"
        ? 0.35 + Math.max(0, Math.sin(t * 0.8)) * 0.3
        : blinkPhase > 0.96 ? 0.12 : 1;
      if (!rigged && eyeL) eyeL.scale.y = eyeOpen;
      if (!rigged && eyeR) eyeR.scale.y = eyeOpen;
      const browLift = mood === "proud" ? 0.05 : mood === "sleepy" ? -0.045 : Math.sin(t * 3.2) * 0.02;
      if (!rigged && browL) { browL.position.y = 0.27 + browLift; browL.rotation.z = mood === "sleepy" ? 0.22 : 0; }
      if (!rigged && browR) { browR.position.y = 0.27 + browLift; browR.rotation.z = mood === "sleepy" ? -0.22 : 0; }
      if (!rigged && mouth) {
        const smile = mood === "proud" ? 1.35 : mood === "sleepy" ? 0.45 : 1 + Math.sin(t * 3.2) * 0.18;
        mouth.scale.set(smile, smile, 1);
        mouth.rotation.z = mood === "sleepy" ? 0 : Math.PI;
      }
      if (!rigged && earL) earL.rotation.z = 0.12 + Math.sin(t * 3.1) * 0.06;
      if (!rigged && earR) earR.rotation.z = -0.12 - Math.cos(t * 2.7) * 0.06;
      // Hearts float up and fade by scale.
      heartT += dt;
      hearts.forEach((h, i) => {
        if (heartT > 1.4) { h.visible = false; return; }
        const a = (i / hearts.length) * Math.PI * 2;
        h.position.set(
          petGroup.position.x + Math.cos(a) * (0.4 + heartT * 0.5),
          1.5 * stage.scale + heartT * 1.5,
          petGroup.position.z + Math.sin(a) * (0.4 + heartT * 0.5)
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
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      pmrem.dispose();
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

  return <div ref={mountRef} className="h-full w-full" aria-label="Your pet living in its 3D home, all on its own" role="img" />;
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
