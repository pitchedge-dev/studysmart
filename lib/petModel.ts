/**
 * THE pet model (Wave 89, Dec 27 2026) — one procedural 3D pet,
 * built once here and used everywhere: the 3D habitat renders it
 * live, and lib/petPortrait.ts snapshots this exact model for the
 * chooser, header/logo, profile, Arena and Friends portraits.
 * Egg = pet = habitat pet = logo: same species id, same colors,
 * same ears/extra, same accessories. No cartoon face art anywhere.
 */
import * as THREE from "three";
import { avatarChoiceById } from "./avatar";

export type PetMat = (color: number | string, rough?: number) => THREE.MeshStandardMaterial;

export const petMaterial: PetMat = (color, rough = 0.82) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });

/** Build the pet for a species id (unknown id -> fox colors, the
 *  habitat's long-standing fallback). Stage/accessories match the
 *  habitat so portraits age and dress with the real pet. */
export function buildPetForSpecies(
  speciesId: string,
  accessoryIds: string[] = [],
  stageId = "young"
): THREE.Group {
  const choice = avatarChoiceById(speciesId);
  return buildPetModel(
    choice?.ears ?? "pointy",
    choice?.extra ?? "none",
    new THREE.Color(choice?.face ?? "#EA580C"),
    new THREE.Color(choice?.earColor ?? "#7C2D12"),
    new THREE.Color(choice?.muzzle ?? "#FFF7ED"),
    petMaterial,
    accessoryIds,
    stageId
  );
}

export function canvasTexture(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 256) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d")!;
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function knitTexture(a: string, b: string) {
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

export function buildPetModel(
  ears: string,
  extra: string,
  face: THREE.Color,
  earColor: THREE.Color,
  muzzleColor: THREE.Color,
  mat: PetMat,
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
